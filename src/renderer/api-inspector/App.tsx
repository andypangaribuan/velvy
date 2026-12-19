import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  Radio,
  Search,
  Terminal,
  Trash2,
  X
} from 'lucide-react';
import type {
  ApiEntryKind,
  ApiInspectorDockSide,
  ApiInspectorEntry,
  ApiInspectorMessage,
  ApiInspectorResponseBody,
  ApiInspectorState
} from '@shared/types';
import { useSnapshot } from '../shared/useSnapshot';

type KindFilter = 'all' | ApiEntryKind;
type DetailTab = 'request' | 'response' | 'data';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function formatTime(epochMs: number): string {
  const d = new Date(epochMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function parseUrlParts(rawUrl: string): {
  host: string;
  pathAndQuery: string;
  queryParams: Array<[string, string]>;
} {
  try {
    const u = new URL(rawUrl);
    const pathAndQuery = `${u.pathname || '/'}${u.search}`;
    const queryParams: Array<[string, string]> = [];
    u.searchParams.forEach((v, k) => queryParams.push([k, v]));
    return { host: u.host, pathAndQuery, queryParams };
  } catch {
    return { host: '', pathAndQuery: rawUrl, queryParams: [] };
  }
}

function tryPrettyJson(raw: string): { isJson: boolean; formatted: string } {
  const trimmed = raw.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) {
    return { isJson: false, formatted: raw };
  }
  try {
    const parsed = JSON.parse(trimmed);
    return { isJson: true, formatted: JSON.stringify(parsed, null, 2) };
  } catch {
    return { isJson: false, formatted: raw };
  }
}

function parseRawSseBodyToMessages(body: string, baseTs: number): ApiInspectorMessage[] {
  if (!body.trim()) return [];
  const blocks = body.split(/\r?\n\r?\n/);
  const out: ApiInspectorMessage[] = [];
  let idx = 0;
  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventName = 'message';
    let eventId: string | undefined;
    const dataLines: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      let val = colon === -1 ? '' : line.slice(colon + 1);
      if (val.startsWith(' ')) val = val.slice(1);
      if (field === 'event') eventName = val || 'message';
      else if (field === 'id') eventId = val;
      else if (field === 'data') dataLines.push(val);
    }
    if (dataLines.length > 0) {
      out.push({
        id: `parsed-sse-${idx++}`,
        direction: 'received',
        timestamp: baseTs,
        data: dataLines.join('\n'),
        eventName,
        eventId
      });
    }
  }
  return out;
}

function shellQuote(val: string): string {
  return `'${val.replace(/'/g, `'\\''`)}'`;
}

function buildCurlCommand(entry: ApiInspectorEntry): string {
  const parts = [`curl -X ${entry.method || 'GET'} ${shellQuote(entry.url)}`];
  for (const [k, v] of Object.entries(entry.requestHeaders)) {
    const low = k.toLowerCase();
    if (low.startsWith(':') || low === 'content-length') continue;
    parts.push(`  -H ${shellQuote(`${k}: ${v}`)}`);
  }
  if (entry.requestBody) {
    parts.push(`  --data-raw ${shellQuote(entry.requestBody)}`);
  }
  return parts.join(' \\\n');
}

function methodBadgeClass(entry: ApiInspectorEntry): string {
  if (entry.kind === 'websocket') {
    return 'bg-purple-500/15 text-purple-300 border-purple-500/30';
  }
  if (entry.kind === 'sse') {
    return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30';
  }
  switch (entry.method.toUpperCase()) {
    case 'GET':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'POST':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'PUT':
    case 'PATCH':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'DELETE':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    default:
      return 'bg-white/10 text-white/75 border-white/15';
  }
}

function statusClass(entry: ApiInspectorEntry): string {
  if (entry.state === 'error') return 'text-rose-400';
  if (entry.state === 'open') {
    return entry.kind === 'websocket' ? 'text-purple-300' : 'text-cyan-300';
  }
  if (entry.status === null) return 'text-white/45';
  if (entry.status >= 500) return 'text-rose-400';
  if (entry.status >= 400) return 'text-amber-300';
  if (entry.status >= 300) return 'text-sky-300';
  if (entry.status >= 200) return 'text-emerald-400';
  return 'text-white/60';
}

function matchesSearchQuery(entry: ApiInspectorEntry, rawQuery: string): boolean {
  const q = rawQuery.trim();
  if (!q) return true;
  const hay = `${entry.method} ${entry.status ?? ''} ${entry.kind} ${entry.url} ${entry.mimeType}`;
  if (q.length >= 2 && q.startsWith('/')) {
    const lastSlash = q.lastIndexOf('/');
    if (lastSlash > 0) {
      const pattern = q.slice(1, lastSlash);
      const flags = q.slice(lastSlash + 1) || 'i';
      try {
        return new RegExp(pattern, flags).test(hay);
      } catch {
        // fall through to substring match
      }
    }
  }
  return hay.toLowerCase().includes(q.toLowerCase());
}

export const ApiInspectorApp: React.FC = () => {
  // Keeps Light/Dark theme synced live via document.documentElement.dataset.theme
  useSnapshot();

  const [state, setState] = useState<ApiInspectorState | null>(null);
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('data');
  const [prettyPrint, setPrettyPrint] = useState(true);
  const [msgQuery, setMsgQuery] = useState('');
  const [expandedMsgId, setExpandedMsgId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(window.innerWidth);

  const [bodyResult, setBodyResult] = useState<ApiInspectorResponseBody | null>(null);
  const [bodyLoading, setBodyLoading] = useState(false);
  const [listSplitRatioV, setListSplitRatioV] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem('velvy.apiInspector.splitV'));
      if (Number.isFinite(v) && v >= 0.14 && v <= 0.82) return v;
    } catch {
      // ignore storage errors
    }
    return 0.38;
  });
  const [listSplitRatioH, setListSplitRatioH] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem('velvy.apiInspector.splitH'));
      if (Number.isFinite(v) && v >= 0.18 && v <= 0.78) return v;
    } catch {
      // ignore storage errors
    }
    return 0.42;
  });
  const [draggingListSplit, setDraggingListSplit] = useState(false);
  const bodyCacheRef = useRef<Map<string, ApiInspectorResponseBody>>(new Map());
  const rootRef = useRef<HTMLDivElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const resizeRafRef = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    let receivedLiveUpdate = false;
    const unsub = window.velvy.onApiInspectorUpdated((next) => {
      receivedLiveUpdate = true;
      setState(next);
    });
    void window.velvy
      .getApiInspectorState()
      .then((initial) => {
        if (alive && !receivedLiveUpdate && initial && initial.open) {
          setState(initial);
        }
      })
      .catch(() => {
        // ignore transient startup bridge errors
      });
    return () => {
      alive = false;
      unsub();
      if (resizeRafRef.current !== null) cancelAnimationFrame(resizeRafRef.current);
    };
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setContainerWidth(Math.round(rect.width));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const entries = state?.entries ?? [];

  // Clear cached bodies whenever the inspected tab changes
  useEffect(() => {
    bodyCacheRef.current.clear();
    setSelectedId(null);
    setBodyResult(null);
    setBodyLoading(false);
  }, [state?.tabId]);

  // Prune stale body cache when entries are cleared
  useEffect(() => {
    if (entries.length === 0) {
      bodyCacheRef.current.clear();
      setSelectedId(null);
      setBodyResult(null);
      setBodyLoading(false);
    }
  }, [entries.length]);

  const counts = useMemo(() => {
    let http = 0;
    let websocket = 0;
    let sse = 0;
    let errors = 0;
    for (const e of entries) {
      if (e.kind === 'http') http++;
      else if (e.kind === 'websocket') websocket++;
      else if (e.kind === 'sse') sse++;
      if (e.state === 'error' || (e.status !== null && e.status >= 400)) errors++;
    }
    return { all: entries.length, http, websocket, sse, errors };
  }, [entries]);

  const filteredEntries = useMemo(() => {
    return entries.filter((e) => {
      if (kindFilter !== 'all' && e.kind !== kindFilter) return false;
      if (errorsOnly && e.state !== 'error' && (e.status === null || e.status < 400)) return false;
      return matchesSearchQuery(e, query);
    });
  }, [entries, kindFilter, errorsOnly, query]);

  const selectedEntry = useMemo(() => {
    if (!selectedId) return null;
    return entries.find((e) => e.id === selectedId) ?? null;
  }, [entries, selectedId]);

  const handleSelectEntry = useCallback((entry: ApiInspectorEntry) => {
    setSelectedId(entry.id);
    setExpandedMsgId(null);
    setMsgQuery('');
    // Preserve active detailTab ('request' | 'response' | 'data') across API item switches.
  }, []);

  // Lazy-load response body for HTTP entries (and fetch-based SSE streams without EventSource events)
  const needsBodyFetch =
    selectedEntry !== null &&
    detailTab === 'data' &&
    (selectedEntry.kind === 'http' ||
      (selectedEntry.kind === 'sse' && selectedEntry.messages.length === 0));

  useEffect(() => {
    if (!needsBodyFetch || !selectedEntry) {
      setBodyResult(null);
      setBodyLoading(false);
      return;
    }
    if (selectedEntry.state === 'pending') {
      setBodyResult(null);
      setBodyLoading(false);
      return;
    }
    const cacheKey = `${selectedEntry.id}:${selectedEntry.state}:${selectedEntry.encodedDataLength}`;
    const cached = bodyCacheRef.current.get(cacheKey);
    if (cached) {
      setBodyResult(cached);
      setBodyLoading(false);
      return;
    }
    let active = true;
    setBodyResult(null);
    setBodyLoading(true);
    void window.velvy
      .getApiInspectorResponseBody(selectedEntry.id)
      .then((res) => {
        if (!active) return;
        if (!res.error) {
          bodyCacheRef.current.set(cacheKey, res);
        }
        setBodyResult(res);
        setBodyLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setBodyResult({
          body: '',
          base64Encoded: false,
          error: err instanceof Error ? err.message : 'Failed to load response body.'
        });
        setBodyLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    needsBodyFetch,
    selectedEntry?.id,
    selectedEntry?.state,
    selectedEntry?.encodedDataLength
  ]);

  const copyText = useCallback((key: string, text: string) => {
    const finish = () => {
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((cur) => (cur === key ? null : cur));
      }, 1400);
    };
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(finish, () => {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
          finish();
        } catch {
          // ignore
        }
      });
    }
  }, []);

  // Smooth edge-splitter resize drag when docked (Right / Left / Bottom)
  const startEdgeResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!state || state.dockSide === 'detached') return;
      e.preventDefault();
      const target = e.currentTarget;
      try {
        target.setPointerCapture(e.pointerId);
      } catch {
        // ignore if pointer capture is unavailable
      }
      const dockSide = state.dockSide;
      const startRatio =
        typeof state.sizeRatio === 'number' && Number.isFinite(state.sizeRatio)
          ? state.sizeRatio
          : 0.36;
      const startX = e.screenX;
      const startY = e.screenY;
      const panelDim = dockSide === 'bottom' ? window.innerHeight : window.innerWidth;
      const estTotal = Math.max(420, panelDim / Math.max(0.2, startRatio));

      const onMove = (ev: PointerEvent) => {
        const deltaPx =
          dockSide === 'right'
            ? startX - ev.screenX
            : dockSide === 'left'
              ? ev.screenX - startX
              : startY - ev.screenY;
        const nextRatio = Math.max(0.2, Math.min(0.78, startRatio + deltaPx / estTotal));
        if (resizeRafRef.current !== null) cancelAnimationFrame(resizeRafRef.current);
        resizeRafRef.current = requestAnimationFrame(() => {
          resizeRafRef.current = null;
          void window.velvy.setApiInspectorSizeRatio(nextRatio);
        });
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [state]
  );

  const dockSide: ApiInspectorDockSide = state?.dockSide ?? 'right';
  const lastDockedSide = state?.lastDockedSide ?? 'right';
  const isDetached = dockSide === 'detached';
  const isWideLayout = isDetached || dockSide === 'bottom' || containerWidth >= 760;

  // Smooth internal split-pane drag between API Request List and Detail Inspector
  const startListSplitResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const ws = workspaceRef.current;
      if (!ws) return;
      e.preventDefault();
      e.stopPropagation();
      const target = e.currentTarget;
      try {
        target.setPointerCapture(e.pointerId);
      } catch {
        // ignore if pointer capture is unavailable
      }
      setDraggingListSplit(true);
      const horizontal = isWideLayout;

      const applyFromEvent = (ev: PointerEvent) => {
        const rect = ws.getBoundingClientRect();
        if (horizontal) {
          if (rect.width <= 0) return;
          const minListPx = Math.min(180, rect.width * 0.25);
          const minDetailPx = Math.min(240, rect.width * 0.3);
          const clampedPx = Math.max(
            minListPx,
            Math.min(rect.width - minDetailPx, ev.clientX - rect.left)
          );
          const ratio = Math.max(0.18, Math.min(0.78, clampedPx / rect.width));
          setListSplitRatioH(ratio);
          try {
            localStorage.setItem('velvy.apiInspector.splitH', ratio.toFixed(4));
          } catch {
            // ignore
          }
        } else {
          if (rect.height <= 0) return;
          const minListPx = Math.min(92, rect.height * 0.2);
          const minDetailPx = Math.min(140, rect.height * 0.25);
          const clampedPx = Math.max(
            minListPx,
            Math.min(rect.height - minDetailPx, ev.clientY - rect.top)
          );
          const ratio = Math.max(0.14, Math.min(0.82, clampedPx / rect.height));
          setListSplitRatioV(ratio);
          try {
            localStorage.setItem('velvy.apiInspector.splitV', ratio.toFixed(4));
          } catch {
            // ignore
          }
        }
      };

      const onUp = () => {
        setDraggingListSplit(false);
        window.removeEventListener('pointermove', applyFromEvent);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };

      window.addEventListener('pointermove', applyFromEvent);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [isWideLayout]
  );

  const resetListSplitRatio = useCallback(() => {
    if (isWideLayout) {
      setListSplitRatioH(0.42);
      try {
        localStorage.setItem('velvy.apiInspector.splitH', '0.42');
      } catch {
        // ignore
      }
    } else {
      setListSplitRatioV(0.38);
      try {
        localStorage.setItem('velvy.apiInspector.splitV', '0.38');
      } catch {
        // ignore
      }
    }
  }, [isWideLayout]);

  const inspectedHost = useMemo(() => {
    if (!state?.tabUrl) return state?.tabTitle || 'Active Page';
    try {
      const u = new URL(state.tabUrl);
      return u.host || state.tabTitle || state.tabUrl;
    } catch {
      return state.tabTitle || state.tabUrl;
    }
  }, [state?.tabUrl, state?.tabTitle]);

  const effectiveMessages = useMemo(() => {
    if (!selectedEntry) return [];
    if (selectedEntry.messages.length > 0) return selectedEntry.messages;
    if (selectedEntry.kind === 'sse' && bodyResult?.body) {
      return parseRawSseBodyToMessages(bodyResult.body, selectedEntry.startedAt);
    }
    return [];
  }, [selectedEntry, bodyResult]);

  const filteredMessages = useMemo(() => {
    const q = msgQuery.trim().toLowerCase();
    if (!q) return effectiveMessages;
    return effectiveMessages.filter(
      (m) =>
        m.data.toLowerCase().includes(q) ||
        (m.eventName && m.eventName.toLowerCase().includes(q)) ||
        (m.eventId && m.eventId.toLowerCase().includes(q))
    );
  }, [effectiveMessages, msgQuery]);

  const selectedParts = useMemo(
    () => (selectedEntry ? parseUrlParts(selectedEntry.url) : null),
    [selectedEntry]
  );

  const formattedResponse = useMemo(() => {
    if (!bodyResult || !bodyResult.body) return null;
    if (bodyResult.base64Encoded) {
      return { isJson: false, text: `[Base64 binary payload — ${bodyResult.body.length} chars]` };
    }
    const parsed = tryPrettyJson(bodyResult.body);
    return { isJson: parsed.isJson, text: prettyPrint ? parsed.formatted : bodyResult.body };
  }, [bodyResult, prettyPrint]);

  const formattedPayload = useMemo(() => {
    if (!selectedEntry?.requestBody) return null;
    const parsed = tryPrettyJson(selectedEntry.requestBody);
    return {
      isJson: parsed.isJson,
      text: prettyPrint ? parsed.formatted : selectedEntry.requestBody
    };
  }, [selectedEntry?.requestBody, prettyPrint]);

  const dockButtonClass = (active: boolean) =>
    `flex h-6 w-6 items-center justify-center rounded-md transition-colors ${
      active
        ? 'bg-indigo-600 text-white shadow-xs'
        : 'text-white/60 hover:bg-white/10 hover:text-white'
    }`;

  return (
    <div
      ref={rootRef}
      data-velvy-api-inspector="true"
      data-dock-side={dockSide}
      className="relative flex h-full w-full flex-col overflow-hidden bg-[var(--velvy-surface)] text-[12px] text-white"
    >
      {/* Interactive edge resize handle when docked */}
      {dockSide === 'right' && (
        <div
          onPointerDown={startEdgeResize}
          title="Drag to resize Inspect API"
          className="absolute bottom-0 left-0 top-0 z-30 w-1.5 cursor-col-resize bg-transparent transition-colors hover:bg-indigo-500/50"
        />
      )}
      {dockSide === 'left' && (
        <div
          onPointerDown={startEdgeResize}
          title="Drag to resize Inspect API"
          className="absolute bottom-0 right-0 top-0 z-30 w-1.5 cursor-col-resize bg-transparent transition-colors hover:bg-indigo-500/50"
        />
      )}
      {dockSide === 'bottom' && (
        <div
          onPointerDown={startEdgeResize}
          title="Drag to resize Inspect API"
          className="absolute left-0 right-0 top-0 z-30 h-1.5 cursor-row-resize bg-transparent transition-colors hover:bg-indigo-500/50"
        />
      )}

      {/* Top Toolbar */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[var(--velvy-chrome-bar)] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              state?.paused ? 'bg-amber-400' : 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.65)]'
            }`}
            title={state?.paused ? 'Capture paused' : 'Recording API calls'}
          />
          <span className="shrink-0 font-semibold tracking-tight text-white">Inspect API</span>
          <span
            className="truncate rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[11px] text-white/60"
            title={state?.tabUrl || state?.tabTitle || ''}
          >
            {inspectedHost}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {/* Capture controls */}
          <button
            type="button"
            onClick={() => void window.velvy.setApiInspectorPaused(!state?.paused)}
            title={state?.paused ? 'Resume recording' : 'Pause recording'}
            className={`flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors ${
              state?.paused
                ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                : 'text-white/70 hover:bg-white/10 hover:text-white'
            }`}
          >
            {state?.paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
            <span className="hidden sm:inline">{state?.paused ? 'Paused' : 'Live'}</span>
          </button>

          <button
            type="button"
            onClick={() => void window.velvy.clearApiInspector()}
            title="Clear captured API log"
            className="flex h-6 w-6 items-center justify-center rounded-md text-white/65 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void window.velvy.setApiInspectorPreserveLog(!state?.preserveLog)}
            title="Preserve API log across page navigations"
            className={`flex h-6 items-center rounded-md border px-2 text-[11px] font-medium transition-colors ${
              state?.preserveLog
                ? 'border-indigo-500/40 bg-indigo-500/20 text-indigo-200'
                : 'border-white/10 bg-transparent text-white/55 hover:bg-white/10 hover:text-white'
            }`}
          >
            Preserve
          </button>

          <div className="mx-1 h-4 w-px bg-white/10" />

          {/* Dock side switcher (Left / Bottom / Right) + Detach / Re-dock */}
          <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5">
            <button
              type="button"
              data-dock-btn="left"
              onClick={() => void window.velvy.setApiInspectorDock('left')}
              title="Dock to left"
              className={dockButtonClass(dockSide === 'left')}
            >
              <PanelLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-dock-btn="bottom"
              onClick={() => void window.velvy.setApiInspectorDock('bottom')}
              title="Dock to bottom"
              className={dockButtonClass(dockSide === 'bottom')}
            >
              <PanelBottom className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-dock-btn="right"
              onClick={() => void window.velvy.setApiInspectorDock('right')}
              title="Dock to right"
              className={dockButtonClass(dockSide === 'right')}
            >
              <PanelRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {isDetached ? (
            <button
              type="button"
              data-dock-btn="redock"
              onClick={() => void window.velvy.setApiInspectorDock(lastDockedSide)}
              title={`Dock back into page (${lastDockedSide})`}
              className="flex h-6 items-center gap-1 rounded-md bg-indigo-600 px-2 text-[11px] font-medium text-white transition-colors hover:bg-indigo-500"
            >
              {lastDockedSide === 'left' ? (
                <PanelLeft className="h-3 w-3" />
              ) : lastDockedSide === 'bottom' ? (
                <PanelBottom className="h-3 w-3" />
              ) : (
                <PanelRight className="h-3 w-3" />
              )}
              <span>Dock</span>
            </button>
          ) : (
            <button
              type="button"
              data-dock-btn="detached"
              onClick={() => void window.velvy.setApiInspectorDock('detached')}
              title="Detach into separate window"
              className="flex h-6 items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 text-[11px] font-medium text-white/75 transition-colors hover:bg-white/10 hover:text-white"
            >
              <ExternalLink className="h-3 w-3" />
              <span className="hidden sm:inline">Detach</span>
            </button>
          )}

          <button
            type="button"
            data-close-inspector="true"
            onClick={() => void window.velvy.closeApiInspector()}
            title="Close Inspect API"
            className="ml-0.5 flex h-6 w-6 items-center justify-center rounded-md text-white/60 transition-colors hover:bg-rose-500/20 hover:text-rose-300"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Filter & Protocol Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-white/10 bg-[var(--velvy-surface-subtle)] px-3 py-1.5">
        <div className="relative min-w-[160px] flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/40" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter URL, method, status, or /regex/"
            className="h-7 w-full rounded-md border border-white/10 bg-[var(--velvy-input)] pl-7 pr-6 text-[11.5px] text-white placeholder-white/40 outline-none transition-colors focus:border-indigo-500/60"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-white/45 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          {(
            [
              { id: 'all', label: 'All', count: counts.all },
              { id: 'http', label: 'HTTP', count: counts.http },
              { id: 'websocket', label: 'WS', count: counts.websocket },
              { id: 'sse', label: 'SSE', count: counts.sse }
            ] as const
          ).map((pill) => {
            const active = kindFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                data-filter-kind={pill.id}
                onClick={() => setKindFilter(pill.id)}
                className={`flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-indigo-500/50 bg-indigo-600 text-white'
                    : 'border-white/10 bg-white/[0.03] text-white/65 hover:bg-white/10 hover:text-white'
                }`}
              >
                <span>{pill.label}</span>
                <span className={`text-[10px] ${active ? 'opacity-85' : 'text-white/40'}`}>
                  {pill.count}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setErrorsOnly((v) => !v)}
            className={`flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors ${
              errorsOnly
                ? 'border-rose-500/50 bg-rose-600 text-white'
                : 'border-white/10 bg-white/[0.03] text-white/65 hover:bg-white/10 hover:text-white'
            }`}
          >
            <span>Errors</span>
            {counts.errors > 0 && (
              <span className={`text-[10px] ${errorsOnly ? 'opacity-90' : 'text-rose-400'}`}>
                {counts.errors}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Main Split Workspace (Request List + Draggable Splitter + Detail Inspector) */}
      <div
        ref={workspaceRef}
        className={`flex min-h-0 flex-1 overflow-hidden ${
          isWideLayout ? 'flex-row' : 'flex-col'
        }`}
      >
        {/* Request / Stream List */}
        <div
          data-api-list-pane="true"
          style={
            selectedEntry
              ? isWideLayout
                ? { width: `${(listSplitRatioH * 100).toFixed(2)}%` }
                : { height: `${(listSplitRatioV * 100).toFixed(2)}%` }
              : undefined
          }
          className={`velvy-scroll overflow-y-auto ${
            selectedEntry
              ? isWideLayout
                ? 'min-w-[180px] shrink-0'
                : 'min-h-[92px] shrink-0'
              : 'flex-1'
          }`}
        >
          {filteredEntries.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2.5 p-6 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-indigo-300">
                <Activity className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <p className="text-[13px] font-medium text-white/85">
                  {entries.length === 0 ? 'Waiting for API traffic…' : 'No matching API calls'}
                </p>
                <p className="max-w-[300px] text-[11px] leading-relaxed text-white/45">
                  {entries.length === 0
                    ? 'Captures Fetch / XHR, JSON / GraphQL, WebSocket frames, and Server-Sent Events (SSE). Static images, CSS, fonts, and JS are ignored.'
                    : 'Try clearing your filter or switching protocol tabs.'}
                </p>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {filteredEntries.map((entry) => {
                const isSelected = entry.id === selectedId;
                const { host, pathAndQuery } = parseUrlParts(entry.url);
                const isLiveStream =
                  (entry.kind === 'websocket' || entry.kind === 'sse') && entry.state === 'open';
                const statusLabel =
                  entry.state === 'error'
                    ? 'ERR'
                    : isLiveStream
                      ? entry.kind === 'websocket'
                        ? '101'
                        : 'LIVE'
                      : entry.status !== null
                        ? String(entry.status)
                        : '…';

                return (
                  <button
                    key={entry.id}
                    type="button"
                    data-api-entry-id={entry.id}
                    data-api-entry-kind={entry.kind}
                    onClick={() => handleSelectEntry(entry)}
                    className={`flex w-full items-center gap-2 px-3 py-2 text-left transition-colors ${
                      isSelected
                        ? 'bg-indigo-500/15'
                        : 'hover:bg-[var(--velvy-surface-hover)]'
                    }`}
                  >
                    <span
                      className={`inline-flex w-[44px] shrink-0 items-center justify-center rounded border px-1 py-0.5 font-mono text-[10px] font-semibold tracking-tight ${methodBadgeClass(
                        entry
                      )}`}
                    >
                      {entry.kind === 'websocket'
                        ? 'WS'
                        : entry.kind === 'sse'
                          ? 'SSE'
                          : entry.method.slice(0, 6)}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono text-[11.5px] text-white/90">
                        {pathAndQuery}
                      </div>
                      <div className="flex items-center gap-2 text-[10.5px] text-white/40">
                        {host && <span className="truncate">{host}</span>}
                        {(entry.kind === 'websocket' || entry.kind === 'sse') && (
                          <span className="shrink-0 text-white/55">
                            {entry.messages.length}{' '}
                            {entry.messages.length === 1 ? 'msg' : 'msgs'}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-0.5 font-mono text-[10.5px]">
                      <div className="flex items-center gap-1">
                        {isLiveStream && (
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                        )}
                        <span className={`font-semibold ${statusClass(entry)}`}>{statusLabel}</span>
                      </div>
                      <span className="text-[10px] text-white/40">
                        {entry.durationMs !== null
                          ? formatDuration(entry.durationMs)
                          : entry.encodedDataLength > 0
                            ? formatBytes(entry.encodedDataLength)
                            : 'open'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Draggable Splitter between Request List & Detail Inspector */}
        {selectedEntry && (
          <div
            role="separator"
            aria-orientation={isWideLayout ? 'vertical' : 'horizontal'}
            data-list-splitter="true"
            onPointerDown={startListSplitResize}
            onDoubleClick={resetListSplitRatio}
            title="Drag to resize · Double-click to reset"
            className={`group relative z-20 flex shrink-0 select-none items-center justify-center transition-colors ${
              isWideLayout
                ? 'w-2 cursor-col-resize'
                : 'h-2 cursor-row-resize'
            }`}
          >
            <div
              className={`pointer-events-none transition-colors ${
                isWideLayout ? 'h-full w-px' : 'h-px w-full'
              } ${
                draggingListSplit
                  ? 'bg-indigo-500'
                  : 'bg-white/10 group-hover:bg-indigo-500/70'
              }`}
            />
            <div
              className={`pointer-events-none absolute rounded-full transition-colors ${
                isWideLayout ? 'h-8 w-1' : 'h-1 w-8'
              } ${
                draggingListSplit
                  ? 'bg-indigo-400'
                  : 'bg-white/20 group-hover:bg-indigo-400'
              }`}
            />
          </div>
        )}

        {/* Detail Inspector Panel */}
        {selectedEntry && selectedParts && (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--velvy-surface-elevated)]">
            {/* Selected Entry Summary Header */}
            <div className="flex shrink-0 items-start justify-between gap-2 border-b border-white/10 px-3 py-2">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${methodBadgeClass(
                      selectedEntry
                    )}`}
                  >
                    {selectedEntry.kind === 'websocket'
                      ? 'WS'
                      : selectedEntry.kind === 'sse'
                        ? `SSE · ${selectedEntry.method}`
                        : selectedEntry.method}
                  </span>
                  <span className={`font-mono text-[11px] font-semibold ${statusClass(selectedEntry)}`}>
                    {selectedEntry.state === 'error'
                      ? selectedEntry.errorText || 'Failed'
                      : selectedEntry.status !== null
                        ? `${selectedEntry.status}${selectedEntry.statusText ? ` ${selectedEntry.statusText}` : ''}`
                        : 'Pending'}
                  </span>
                  <span className="text-[10.5px] text-white/40">
                    {formatDuration(selectedEntry.durationMs)} ·{' '}
                    {formatBytes(selectedEntry.encodedDataLength)}
                  </span>
                </div>
                <div className="select-text break-all font-mono text-[11px] text-white/80">
                  {selectedEntry.url}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => copyText('url', selectedEntry.url)}
                  title="Copy URL"
                  className="flex h-6 items-center gap-1 rounded-md border border-white/10 bg-white/[0.03] px-1.5 text-[10.5px] text-white/70 hover:bg-white/10 hover:text-white"
                >
                  {copiedKey === 'url' ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>URL</span>
                </button>
                {selectedEntry.kind !== 'websocket' && (
                  <button
                    type="button"
                    onClick={() => copyText('curl', buildCurlCommand(selectedEntry))}
                    title="Copy request as cURL command"
                    className="flex h-6 items-center gap-1 rounded-md border border-white/10 bg-white/[0.03] px-1.5 text-[10.5px] text-white/70 hover:bg-white/10 hover:text-white"
                  >
                    {copiedKey === 'curl' ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Terminal className="h-3 w-3" />
                    )}
                    <span>cURL</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  title="Close detail view"
                  className="flex h-6 w-6 items-center justify-center rounded-md text-white/45 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Detail Sub-tabs: Request · Response · Body (or Frames/Events for WS/SSE) */}
            <div className="flex shrink-0 items-center justify-between border-b border-white/10 bg-[var(--velvy-surface-subtle)] px-3">
              <div className="flex items-center gap-1">
                <TabButton
                  tabId="request"
                  active={detailTab === 'request'}
                  onClick={() => setDetailTab('request')}
                  label="Request"
                  badge={
                    selectedParts.queryParams.length > 0 || selectedEntry.requestBody
                      ? '•'
                      : undefined
                  }
                />
                <TabButton
                  tabId="response"
                  active={detailTab === 'response'}
                  onClick={() => setDetailTab('response')}
                  label="Response"
                />
                <TabButton
                  tabId="data"
                  active={detailTab === 'data'}
                  onClick={() => setDetailTab('data')}
                  label={
                    selectedEntry.kind === 'websocket'
                      ? 'Frames'
                      : selectedEntry.kind === 'sse'
                        ? 'Events'
                        : 'Body'
                  }
                  badge={
                    selectedEntry.kind === 'websocket' || selectedEntry.kind === 'sse'
                      ? String(effectiveMessages.length)
                      : undefined
                  }
                />
              </div>

              {((detailTab === 'data' && selectedEntry.kind === 'http') ||
                (detailTab === 'request' && Boolean(selectedEntry.requestBody))) && (
                <div className="flex items-center gap-1 py-1">
                  <button
                    type="button"
                    onClick={() => setPrettyPrint((p) => !p)}
                    className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium transition-colors ${
                      prettyPrint
                        ? 'bg-indigo-500/20 text-indigo-200'
                        : 'text-white/50 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {prettyPrint ? 'Pretty' : 'Raw'}
                  </button>
                  {detailTab === 'data' &&
                    selectedEntry.kind === 'http' &&
                    formattedResponse?.text && (
                      <button
                        type="button"
                        onClick={() => copyText('body', formattedResponse.text)}
                        className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-white/60 hover:bg-white/10 hover:text-white"
                      >
                        {copiedKey === 'body' ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>Copy</span>
                      </button>
                    )}
                </div>
              )}
            </div>

            {/* Detail Tab Body */}
            <div className="velvy-scroll min-h-0 flex-1 overflow-y-auto p-3">
              {/* Tab 1: Request (URL, Method, Type, Query Params, Payload, Request Headers) */}
              {detailTab === 'request' && (
                <div className="space-y-4">
                  <HeaderSection
                    title="Request"
                    entries={[
                      ['Request URL', selectedEntry.url],
                      ['Method', selectedEntry.method],
                      ['Type', `${selectedEntry.kind.toUpperCase()} (${selectedEntry.resourceType})`],
                      ['Started', formatTime(selectedEntry.startedAt)]
                    ]}
                  />

                  {selectedParts.queryParams.length > 0 && (
                    <section className="space-y-1.5">
                      <h4 className="text-[10.5px] font-semibold uppercase tracking-wider text-white/45">
                        Query Parameters ({selectedParts.queryParams.length})
                      </h4>
                      <div className="divide-y divide-white/[0.06] rounded-lg border border-white/10 bg-[var(--velvy-input)]">
                        {selectedParts.queryParams.map(([k, v], i) => (
                          <div
                            key={`${k}-${i}`}
                            className="flex gap-2 px-2.5 py-1.5 font-mono text-[11px]"
                          >
                            <span className="shrink-0 font-medium text-indigo-300">{k}</span>
                            <span className="select-text break-all text-white/85">{v}</span>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {formattedPayload && (
                    <section className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <h4 className="text-[10.5px] font-semibold uppercase tracking-wider text-white/45">
                          Payload
                        </h4>
                        <button
                          type="button"
                          onClick={() => copyText('reqBody', formattedPayload.text)}
                          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-white/60 hover:bg-white/10 hover:text-white"
                        >
                          {copiedKey === 'reqBody' ? (
                            <Check className="h-3 w-3 text-emerald-400" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>Copy</span>
                        </button>
                      </div>
                      <pre className="select-text whitespace-pre-wrap break-words rounded-lg border border-white/10 bg-[var(--velvy-input)] p-3 font-mono text-[11px] leading-relaxed text-white/90">
                        {formattedPayload.text}
                      </pre>
                    </section>
                  )}

                  <HeaderSection
                    title={`Request Headers (${Object.keys(selectedEntry.requestHeaders).length})`}
                    entries={Object.entries(selectedEntry.requestHeaders).sort(([a], [b]) =>
                      a.localeCompare(b)
                    )}
                  />
                </div>
              )}

              {/* Tab 2: Response (Status, Content Type, Timing, Size, Response Headers — no body) */}
              {detailTab === 'response' && (
                <div className="space-y-4">
                  <HeaderSection
                    title="Response"
                    entries={[
                      [
                        'Status',
                        selectedEntry.status !== null
                          ? `${selectedEntry.status} ${selectedEntry.statusText}`.trim()
                          : selectedEntry.errorText || selectedEntry.state
                      ],
                      ['Content Type', selectedEntry.mimeType || '—'],
                      ['Type', `${selectedEntry.kind.toUpperCase()} (${selectedEntry.resourceType})`],
                      ['Duration', formatDuration(selectedEntry.durationMs)],
                      ['Transfer Size', formatBytes(selectedEntry.encodedDataLength)],
                      ...(selectedEntry.errorText
                        ? ([['Error', selectedEntry.errorText]] as Array<[string, string]>)
                        : [])
                    ]}
                  />
                  <HeaderSection
                    title={`Response Headers (${Object.keys(selectedEntry.responseHeaders).length})`}
                    entries={Object.entries(selectedEntry.responseHeaders).sort(([a], [b]) =>
                      a.localeCompare(b)
                    )}
                  />
                </div>
              )}

              {/* Tab 3: Body (HTTP response data) / Frames (WebSocket) / Events (SSE) */}
              {detailTab === 'data' && selectedEntry.kind === 'http' && (
                <div>
                  {selectedEntry.state === 'pending' ? (
                    <p className="text-white/45">Waiting for response…</p>
                  ) : selectedEntry.state === 'error' ? (
                    <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-rose-300">
                      {selectedEntry.errorText || 'Request failed'}
                    </div>
                  ) : bodyLoading ? (
                    <p className="text-white/45">Loading response body…</p>
                  ) : bodyResult?.error ? (
                    <p className="text-white/45">{bodyResult.error}</p>
                  ) : formattedResponse ? (
                    <pre className="select-text whitespace-pre-wrap break-words rounded-lg border border-white/10 bg-[var(--velvy-input)] p-3 font-mono text-[11px] leading-relaxed text-white/90">
                      {formattedResponse.text}
                    </pre>
                  ) : (
                    <p className="text-white/45">Empty response body.</p>
                  )}
                </div>
              )}

              {detailTab === 'data' && selectedEntry.kind !== 'http' && (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-white/40" />
                    <input
                      type="text"
                      value={msgQuery}
                      onChange={(e) => setMsgQuery(e.target.value)}
                      placeholder={
                        selectedEntry.kind === 'websocket'
                          ? 'Filter WebSocket frames…'
                          : 'Filter SSE events or data…'
                      }
                      className="h-7 w-full rounded-md border border-white/10 bg-[var(--velvy-input)] pl-6 pr-2 text-[11px] text-white placeholder-white/40 outline-none focus:border-indigo-500/60"
                    />
                  </div>

                  {filteredMessages.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-1.5 py-8 text-center text-white/45">
                      <Radio className="h-4 w-4" />
                      <p>
                        {effectiveMessages.length === 0
                          ? selectedEntry.kind === 'websocket'
                            ? 'No WebSocket frames yet.'
                            : 'No SSE events received yet.'
                          : 'No matching messages.'}
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.06] overflow-hidden rounded-lg border border-white/10 bg-[var(--velvy-input)]">
                      {filteredMessages.map((msg) => {
                        const isOpen = expandedMsgId === msg.id;
                        const pretty = isOpen ? tryPrettyJson(msg.data) : null;
                        return (
                          <div key={msg.id} data-api-msg-id={msg.id}>
                            <button
                              type="button"
                              onClick={() => setExpandedMsgId(isOpen ? null : msg.id)}
                              className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors ${
                                isOpen ? 'bg-indigo-500/15' : 'hover:bg-white/[0.04]'
                              }`}
                            >
                              {selectedEntry.kind === 'websocket' ? (
                                msg.direction === 'sent' ? (
                                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-300">
                                    <ArrowUp className="h-2.5 w-2.5" />
                                    Sent
                                  </span>
                                ) : (
                                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-indigo-300">
                                    <ArrowDown className="h-2.5 w-2.5" />
                                    Recv
                                  </span>
                                )
                              ) : (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-cyan-300">
                                  {msg.eventName || 'message'}
                                  {msg.eventId ? `#${msg.eventId}` : ''}
                                </span>
                              )}

                              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-white/85">
                                {msg.data || '(empty)'}
                              </span>

                              <span className="shrink-0 font-mono text-[10px] text-white/40">
                                {formatTime(msg.timestamp)}
                              </span>
                            </button>

                            {isOpen && pretty && (
                              <div className="border-t border-white/[0.06] bg-[var(--velvy-surface)] p-2.5">
                                <div className="mb-1.5 flex items-center justify-between">
                                  <span className="text-[10px] text-white/45">
                                    {formatBytes(msg.data.length)}
                                    {msg.opcode !== undefined ? ` · opcode ${msg.opcode}` : ''}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => copyText(msg.id, pretty.formatted)}
                                    className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-white/65 hover:bg-white/10 hover:text-white"
                                  >
                                    {copiedKey === msg.id ? (
                                      <Check className="h-3 w-3 text-emerald-400" />
                                    ) : (
                                      <Copy className="h-3 w-3" />
                                    )}
                                    <span>Copy</span>
                                  </button>
                                </div>
                                <pre className="select-text whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-white/90">
                                  {pretty.formatted}
                                </pre>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const TabButton: React.FC<{
  tabId: DetailTab;
  active: boolean;
  label: string;
  badge?: string;
  onClick: () => void;
}> = ({ tabId, active, label, badge, onClick }) => (
  <button
    type="button"
    data-detail-tab={tabId}
    data-active={active ? 'true' : 'false'}
    onClick={onClick}
    className={`relative flex items-center gap-1 px-2 py-2 text-[11.5px] font-medium transition-colors ${
      active ? 'text-white' : 'text-white/50 hover:text-white/80'
    }`}
  >
    <span>{label}</span>
    {badge && (
      <span
        className={`rounded px-1 text-[10px] ${
          active ? 'bg-indigo-500/25 text-indigo-200' : 'bg-white/10 text-white/45'
        }`}
      >
        {badge}
      </span>
    )}
    {active && (
      <span className="absolute bottom-0 left-1 right-1 h-0.5 rounded-full bg-indigo-500" />
    )}
  </button>
);

const HeaderSection: React.FC<{ title: string; entries: Array<[string, string]> }> = ({
  title,
  entries
}) => (
  <section className="space-y-1.5">
    <h4 className="text-[10.5px] font-semibold uppercase tracking-wider text-white/45">{title}</h4>
    {entries.length === 0 ? (
      <p className="text-[11px] text-white/40">None</p>
    ) : (
      <div className="divide-y divide-white/[0.06] rounded-lg border border-white/10 bg-[var(--velvy-input)]">
        {entries.map(([k, v], i) => (
          <div key={`${k}-${i}`} className="flex gap-2 px-2.5 py-1.5 font-mono text-[11px]">
            <span className="w-[140px] shrink-0 break-all font-medium text-indigo-300">{k}</span>
            <span className="min-w-0 flex-1 select-text break-all text-white/85">{v}</span>
          </div>
        ))}
      </div>
    )}
  </section>
);
