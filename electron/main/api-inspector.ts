import type { WebContents } from 'electron';
import type {
  ApiEntryKind,
  ApiInspectorDockSide,
  ApiInspectorDockedSide,
  ApiInspectorEntry,
  ApiInspectorMessage,
  ApiInspectorResponseBody,
  ApiInspectorState
} from '@shared/types';

const MAX_ENTRIES = 500;
const MAX_MESSAGES_PER_ENTRY = 500;
const MAX_REQUEST_BODY_CHARS = 128 * 1024;
const MAX_MESSAGE_CHARS = 64 * 1024;
const MAX_RESPONSE_BODY_CHARS = 2 * 1024 * 1024;
const MAX_PENDING_META = 600;
const EMIT_DEBOUNCE_MS = 50;

interface PendingMeta {
  method: string;
  url: string;
  requestHeaders: Record<string, string>;
  requestBody: string | null;
  startedAt: number;
  monotonicTs: number;
  resourceType: string;
}

function isApiResourceType(rt: string): boolean {
  const lower = rt.toLowerCase();
  return lower === 'fetch' || lower === 'xhr' || lower === 'eventsource';
}

function isSseMimeOrHeaders(mimeType: string, headers: Record<string, string>): boolean {
  if (mimeType.toLowerCase().includes('text/event-stream')) return true;
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === 'content-type' && v.toLowerCase().includes('text/event-stream')) {
      return true;
    }
  }
  return false;
}

function isApiMimeType(mimeType: string, headers: Record<string, string>): boolean {
  const lower = mimeType.toLowerCase();
  if (
    lower.includes('application/json') ||
    lower.includes('+json') ||
    lower.includes('application/graphql') ||
    lower.includes('application/grpc-web') ||
    lower.includes('text/event-stream')
  ) {
    return true;
  }
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === 'content-type') {
      const val = v.toLowerCase();
      if (
        val.includes('application/json') ||
        val.includes('+json') ||
        val.includes('application/graphql') ||
        val.includes('application/grpc-web') ||
        val.includes('text/event-stream')
      ) {
        return true;
      }
    }
  }
  return false;
}

function normalizeHeaders(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
  }
  return out;
}

function truncateText(raw: string, limit: number): string {
  if (raw.length <= limit) return raw;
  return `${raw.slice(0, limit)}\n… [truncated ${raw.length - limit} chars]`;
}

/**
 * Per-window CDP Network API Inspector (Electron Host).
 *
 * Uses Electron's native `webContents.debugger` (`Network` domain) to capture
 * ONLY HTTP API (`Fetch`/`XHR`/JSON/GraphQL/gRPC-web), WebSocket frames, and
 * Server-Sent Events (SSE) with zero page JS injection and zero idle overhead.
 */
export class ApiInspectorManager {
  private open = false;
  private tabId: string | null = null;
  private tabTitle = '';
  private tabUrl = '';
  private attachedWc: WebContents | null = null;
  private attachedByUs = false;
  private dockSide: ApiInspectorDockSide = 'right';
  private lastDockedSide: ApiInspectorDockedSide = 'right';
  private sizeRatio = 0.42;
  private paused = false;
  private preserveLog = false;

  private entries: ApiInspectorEntry[] = [];
  private entryById = new Map<string, ApiInspectorEntry>();
  private entryStartMonotonic = new Map<string, number>();
  private pendingMeta = new Map<string, PendingMeta>();
  private nextMsgSeq = 1;
  private emitTimer: NodeJS.Timeout | null = null;

  private readonly handleDebuggerMessage = (
    _event: Electron.Event,
    method: string,
    params: Record<string, unknown>
  ): void => {
    this.onCdpEvent(method, params);
  };

  private readonly handleDebuggerDetach = (): void => {
    this.attachedByUs = false;
    this.attachedWc = null;
  };

  constructor(private readonly onStateChanged: (state: ApiInspectorState) => void) {}

  isOpen(): boolean {
    return this.open;
  }

  getInspectedTabId(): string | null {
    return this.tabId;
  }

  getDockSide(): ApiInspectorDockSide {
    return this.dockSide;
  }

  getSizeRatio(): number {
    return this.sizeRatio;
  }

  getState(): ApiInspectorState {
    return {
      open: this.open,
      tabId: this.tabId,
      tabTitle: this.tabTitle,
      tabUrl: this.tabUrl,
      dockSide: this.dockSide,
      lastDockedSide: this.lastDockedSide,
      sizeRatio: this.sizeRatio,
      paused: this.paused,
      preserveLog: this.preserveLog,
      entries: this.entries
    };
  }

  updateTabMetadata(tabId: string, title: string, url: string): void {
    if (!this.open || this.tabId !== tabId) return;
    if (this.tabTitle === title && this.tabUrl === url) return;
    this.tabTitle = title;
    this.tabUrl = url;
    this.scheduleEmit();
  }

  onTabNavigated(tabId: string, url: string): void {
    if (!this.open || this.tabId !== tabId) return;
    this.tabUrl = url;
    if (!this.preserveLog) {
      this.clearEntriesInternal();
    }
    this.scheduleEmit();
  }

  async attachToTab(
    tabId: string,
    wc: WebContents,
    meta: { title: string; url: string }
  ): Promise<void> {
    const switchingTabs = this.tabId !== tabId || this.attachedWc !== wc;
    if (switchingTabs) {
      this.detachDebugger();
      this.clearEntriesInternal();
    }
    this.open = true;
    this.tabId = tabId;
    this.tabTitle = meta.title;
    this.tabUrl = meta.url;
    this.paused = false;

    if (!wc.isDestroyed() && this.attachedWc !== wc) {
      try {
        if (!wc.debugger.isAttached()) {
          wc.debugger.attach('1.3');
          this.attachedByUs = true;
        } else {
          this.attachedByUs = false;
        }
        wc.debugger.on('message', this.handleDebuggerMessage);
        wc.debugger.on('detach', this.handleDebuggerDetach);
        this.attachedWc = wc;
        await wc.debugger.sendCommand('Network.enable', {
          maxTotalBufferSize: 20_000_000,
          maxResourceBufferSize: 5_000_000,
          maxPostDataSize: 65536
        });
      } catch (err) {
        console.warn('[velvy] ApiInspector debugger attach failed:', err);
      }
    }

    this.emitNow();
  }

  close(): void {
    this.detachDebugger();
    this.open = false;
    this.tabId = null;
    this.tabTitle = '';
    this.tabUrl = '';
    this.paused = false;
    this.clearEntriesInternal();
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
  }

  setDockSide(side: ApiInspectorDockSide): void {
    this.dockSide = side;
    if (side !== 'detached') {
      this.lastDockedSide = side;
    }
    this.emitNow();
  }

  setSizeRatio(ratio: number): void {
    if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return;
    const next = Math.max(0.2, Math.min(0.78, ratio));
    if (Math.abs(next - this.sizeRatio) < 0.001) return;
    this.sizeRatio = next;
    this.scheduleEmit();
  }

  setPaused(paused: boolean): void {
    this.paused = Boolean(paused);
    this.emitNow();
  }

  setPreserveLog(preserve: boolean): void {
    this.preserveLog = Boolean(preserve);
    this.emitNow();
  }

  clear(): void {
    this.clearEntriesInternal();
    this.emitNow();
  }

  async getResponseBody(requestId: string): Promise<ApiInspectorResponseBody> {
    if (!this.attachedWc || this.attachedWc.isDestroyed()) {
      return { body: '', base64Encoded: false, error: 'Tab is no longer attached.' };
    }
    try {
      const res = (await this.attachedWc.debugger.sendCommand('Network.getResponseBody', {
        requestId
      })) as { body?: string; base64Encoded?: boolean };
      const body = typeof res?.body === 'string' ? truncateText(res.body, MAX_RESPONSE_BODY_CHARS) : '';
      return { body, base64Encoded: Boolean(res?.base64Encoded) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Response body unavailable';
      return { body: '', base64Encoded: false, error: msg };
    }
  }

  private detachDebugger(): void {
    const wc = this.attachedWc;
    this.attachedWc = null;
    if (!wc || wc.isDestroyed()) {
      this.attachedByUs = false;
      return;
    }
    try {
      wc.debugger.removeListener('message', this.handleDebuggerMessage);
      wc.debugger.removeListener('detach', this.handleDebuggerDetach);
      if (this.attachedByUs && wc.debugger.isAttached()) {
        wc.debugger.detach();
      }
    } catch {
      // ignore teardown errors
    }
    this.attachedByUs = false;
  }

  private clearEntriesInternal(): void {
    this.entries = [];
    this.entryById.clear();
    this.entryStartMonotonic.clear();
    this.pendingMeta.clear();
  }

  private pushEntry(entry: ApiInspectorEntry, monotonicTs?: number): void {
    if (this.entryById.has(entry.id)) return;
    this.entries.push(entry);
    this.entryById.set(entry.id, entry);
    if (typeof monotonicTs === 'number') {
      this.entryStartMonotonic.set(entry.id, monotonicTs);
    }
    while (this.entries.length > MAX_ENTRIES) {
      const removed = this.entries.shift();
      if (removed) {
        this.entryById.delete(removed.id);
        this.entryStartMonotonic.delete(removed.id);
      }
    }
  }

  private appendMessage(entry: ApiInspectorEntry, msg: ApiInspectorMessage): void {
    entry.messages.push(msg);
    if (entry.messages.length > MAX_MESSAGES_PER_ENTRY) {
      entry.messages.shift();
    }
  }

  private scheduleEmit(): void {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.onStateChanged(this.getState());
    }, EMIT_DEBOUNCE_MS);
  }

  private emitNow(): void {
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    this.onStateChanged(this.getState());
  }

  private onCdpEvent(method: string, params: Record<string, unknown>): void {
    if (!this.open || this.paused) return;

    if (method === 'Network.requestWillBeSent') {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      const req = (params.request ?? {}) as Record<string, unknown>;
      const url = typeof req.url === 'string' ? req.url : '';
      if (!requestId || !url || url.startsWith('data:') || url.startsWith('chrome-extension://')) {
        return;
      }
      const reqMethod = typeof req.method === 'string' ? req.method.toUpperCase() : 'GET';
      const resourceType = typeof params.type === 'string' ? params.type : 'Other';
      const requestHeaders = normalizeHeaders(req.headers);
      const postData =
        typeof req.postData === 'string' ? truncateText(req.postData, MAX_REQUEST_BODY_CHARS) : null;
      const wallTimeSec = typeof params.wallTime === 'number' ? params.wallTime : Date.now() / 1000;
      const monotonicTs = typeof params.timestamp === 'number' ? params.timestamp : 0;
      const startedAt = Math.round(wallTimeSec * 1000);

      const meta: PendingMeta = {
        method: reqMethod,
        url,
        requestHeaders,
        requestBody: postData,
        startedAt,
        monotonicTs,
        resourceType
      };
      if (this.pendingMeta.size >= MAX_PENDING_META) {
        const firstKey = this.pendingMeta.keys().next().value;
        if (firstKey) this.pendingMeta.delete(firstKey);
      }
      this.pendingMeta.set(requestId, meta);

      if (isApiResourceType(resourceType)) {
        const isEventSource = resourceType.toLowerCase() === 'eventsource';
        const kind: ApiEntryKind = isEventSource ? 'sse' : 'http';
        const existing = this.entryById.get(requestId);
        if (existing) {
          existing.url = url;
          existing.method = reqMethod;
          existing.requestHeaders = requestHeaders;
          existing.requestBody = postData;
        } else {
          this.pushEntry(
            {
              id: requestId,
              kind,
              method: reqMethod,
              url,
              status: null,
              statusText: '',
              mimeType: isEventSource ? 'text/event-stream' : '',
              resourceType,
              startedAt,
              durationMs: null,
              encodedDataLength: 0,
              requestHeaders,
              responseHeaders: {},
              requestBody: postData,
              errorText: null,
              state: isEventSource ? 'open' : 'pending',
              messages: []
            },
            monotonicTs
          );
        }
        this.scheduleEmit();
      }
      return;
    }

    if (method === 'Network.responseReceived') {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      const resp = (params.response ?? {}) as Record<string, unknown>;
      if (!requestId) return;
      const mimeType = typeof resp.mimeType === 'string' ? resp.mimeType : '';
      const responseHeaders = normalizeHeaders(resp.headers);
      const status = typeof resp.status === 'number' ? resp.status : null;
      const statusText = typeof resp.statusText === 'string' ? resp.statusText : '';
      const resourceType = typeof params.type === 'string' ? params.type : '';

      let entry = this.entryById.get(requestId);
      const meta = this.pendingMeta.get(requestId);
      if (!entry && meta && (isApiResourceType(resourceType) || isApiMimeType(mimeType, responseHeaders))) {
        const isSse = isSseMimeOrHeaders(mimeType, responseHeaders);
        entry = {
          id: requestId,
          kind: isSse ? 'sse' : 'http',
          method: meta.method,
          url: typeof resp.url === 'string' && resp.url ? resp.url : meta.url,
          status,
          statusText,
          mimeType,
          resourceType: resourceType || meta.resourceType,
          startedAt: meta.startedAt,
          durationMs: null,
          encodedDataLength: 0,
          requestHeaders: meta.requestHeaders,
          responseHeaders,
          requestBody: meta.requestBody,
          errorText: null,
          state: isSse ? 'open' : 'pending',
          messages: []
        };
        this.pushEntry(entry, meta.monotonicTs);
      }
      if (!entry) return;

      entry.status = status;
      entry.statusText = statusText;
      if (mimeType) entry.mimeType = mimeType;
      entry.responseHeaders = responseHeaders;
      if (isSseMimeOrHeaders(mimeType, responseHeaders)) {
        entry.kind = 'sse';
        if (entry.state === 'pending') entry.state = 'open';
      }
      this.scheduleEmit();
      return;
    }

    if (method === 'Network.loadingFinished') {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      this.pendingMeta.delete(requestId);
      const entry = this.entryById.get(requestId);
      if (!entry) return;
      if (typeof params.encodedDataLength === 'number') {
        entry.encodedDataLength = params.encodedDataLength;
      }
      const startMono = this.entryStartMonotonic.get(requestId);
      if (typeof params.timestamp === 'number' && typeof startMono === 'number' && startMono > 0) {
        entry.durationMs = Math.max(0, Math.round((params.timestamp - startMono) * 1000));
      } else {
        entry.durationMs = Math.max(0, Date.now() - entry.startedAt);
      }
      entry.state = 'complete';
      this.scheduleEmit();
      return;
    }

    if (method === 'Network.loadingFailed') {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      this.pendingMeta.delete(requestId);
      const entry = this.entryById.get(requestId);
      if (!entry) return;
      const startMono = this.entryStartMonotonic.get(requestId);
      if (typeof params.timestamp === 'number' && typeof startMono === 'number' && startMono > 0) {
        entry.durationMs = Math.max(0, Math.round((params.timestamp - startMono) * 1000));
      } else {
        entry.durationMs = Math.max(0, Date.now() - entry.startedAt);
      }
      const canceled = params.canceled === true;
      if (
        entry.kind === 'sse' &&
        canceled &&
        entry.status !== null &&
        entry.status >= 200 &&
        entry.status < 400
      ) {
        entry.state = 'complete';
      } else {
        entry.errorText = typeof params.errorText === 'string' ? params.errorText : 'Network error';
        entry.state = 'error';
      }
      this.scheduleEmit();
      return;
    }

    if (method === 'Network.webSocketCreated') {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      const url = typeof params.url === 'string' ? params.url : '';
      if (!requestId || !url) return;
      this.pushEntry(
        {
          id: requestId,
          kind: 'websocket',
          method: 'WS',
          url,
          status: 101,
          statusText: 'Switching Protocols',
          mimeType: 'websocket',
          resourceType: 'WebSocket',
          startedAt: Date.now(),
          durationMs: null,
          encodedDataLength: 0,
          requestHeaders: {},
          responseHeaders: {},
          requestBody: null,
          errorText: null,
          state: 'open',
          messages: []
        },
        0
      );
      this.scheduleEmit();
      return;
    }

    if (method === 'Network.webSocketWillSendHandshakeRequest') {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      const entry = this.entryById.get(requestId);
      if (!entry) return;
      const req = (params.request ?? {}) as Record<string, unknown>;
      entry.requestHeaders = normalizeHeaders(req.headers);
      if (typeof params.wallTime === 'number') {
        entry.startedAt = Math.round(params.wallTime * 1000);
      }
      if (typeof params.timestamp === 'number') {
        this.entryStartMonotonic.set(requestId, params.timestamp);
      }
      this.scheduleEmit();
      return;
    }

    if (method === 'Network.webSocketHandshakeResponseReceived') {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      const entry = this.entryById.get(requestId);
      if (!entry) return;
      const resp = (params.response ?? {}) as Record<string, unknown>;
      if (typeof resp.status === 'number') entry.status = resp.status;
      if (typeof resp.statusText === 'string') entry.statusText = resp.statusText;
      entry.responseHeaders = normalizeHeaders(resp.headers);
      this.scheduleEmit();
      return;
    }

    if (method === 'Network.webSocketFrameSent' || method === 'Network.webSocketFrameReceived') {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      const entry = this.entryById.get(requestId);
      if (!entry) return;
      const frame = (params.response ?? {}) as Record<string, unknown>;
      const payload = typeof frame.payloadData === 'string' ? frame.payloadData : '';
      const opcode = typeof frame.opcode === 'number' ? frame.opcode : 1;
      entry.encodedDataLength += payload.length;
      this.appendMessage(entry, {
        id: `m-${this.nextMsgSeq++}`,
        direction: method === 'Network.webSocketFrameSent' ? 'sent' : 'received',
        timestamp: Date.now(),
        data: truncateText(payload, MAX_MESSAGE_CHARS),
        opcode
      });
      this.scheduleEmit();
      return;
    }

    if (method === 'Network.webSocketFrameError') {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      const entry = this.entryById.get(requestId);
      if (!entry) return;
      const errMsg = typeof params.errorMessage === 'string' ? params.errorMessage : 'WebSocket error';
      entry.errorText = errMsg;
      this.appendMessage(entry, {
        id: `m-${this.nextMsgSeq++}`,
        direction: 'received',
        timestamp: Date.now(),
        data: `[Error] ${errMsg}`
      });
      this.scheduleEmit();
      return;
    }

    if (method === 'Network.webSocketClosed') {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      const entry = this.entryById.get(requestId);
      if (!entry) return;
      const startMono = this.entryStartMonotonic.get(requestId);
      if (typeof params.timestamp === 'number' && typeof startMono === 'number' && startMono > 0) {
        entry.durationMs = Math.max(0, Math.round((params.timestamp - startMono) * 1000));
      } else {
        entry.durationMs = Math.max(0, Date.now() - entry.startedAt);
      }
      entry.state = 'complete';
      this.scheduleEmit();
      return;
    }

    if (method === 'Network.eventSourceMessageReceived') {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      if (!requestId) return;
      let entry = this.entryById.get(requestId);
      if (!entry) {
        const meta = this.pendingMeta.get(requestId);
        entry = {
          id: requestId,
          kind: 'sse',
          method: meta?.method ?? 'GET',
          url: meta?.url ?? '(event-stream)',
          status: 200,
          statusText: 'OK',
          mimeType: 'text/event-stream',
          resourceType: 'EventSource',
          startedAt: meta?.startedAt ?? Date.now(),
          durationMs: null,
          encodedDataLength: 0,
          requestHeaders: meta?.requestHeaders ?? {},
          responseHeaders: {},
          requestBody: meta?.requestBody ?? null,
          errorText: null,
          state: 'open',
          messages: []
        };
        this.pushEntry(entry, meta?.monotonicTs ?? 0);
      } else {
        entry.kind = 'sse';
      }
      const data = typeof params.data === 'string' ? params.data : '';
      const eventName = typeof params.eventName === 'string' ? params.eventName : 'message';
      const eventId = typeof params.eventId === 'string' ? params.eventId : '';
      entry.encodedDataLength += data.length;
      this.appendMessage(entry, {
        id: `m-${this.nextMsgSeq++}`,
        direction: 'received',
        timestamp: Date.now(),
        data: truncateText(data, MAX_MESSAGE_CHARS),
        eventName,
        eventId: eventId || undefined
      });
      this.scheduleEmit();
    }
  }
}
