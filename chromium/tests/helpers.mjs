import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..', '..');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function resolveAppBin() {
  if (process.env.VELVY_APP_BIN) {
    return path.resolve(process.env.VELVY_APP_BIN);
  }
  return path.join(
    REPO_ROOT,
    'release',
    'mac-arm64',
    'Velvy.app',
    'Contents',
    'MacOS',
    'Chromium'
  );
}

export function getPackageVersion() {
  return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).version;
}

export function createIsolatedEnv(prefix = 'velvy-chromium-test-') {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const fakeHome = path.join(tmpRoot, 'home');
  const userDataDir = path.join(tmpRoot, 'profile');
  fs.mkdirSync(path.join(fakeHome, '.config', 'velvy'), { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });
  return {
    tmpRoot,
    fakeHome,
    userDataDir,
    cleanup() {
      try {
        fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
      } catch {
        // Ignore transient macOS file lock during forced test teardown
      }
    }
  };
}

export function launchVelvy({
  appBin,
  userDataDir,
  fakeHome,
  cdpPort,
  windowSize = '1280,820',
  extraEnv = {}
}) {
  let stderr = '';
  const proc = spawn(
    appBin,
    [
      `--user-data-dir=${userDataDir}`,
      `--remote-debugging-port=${cdpPort}`,
      '--use-mock-keychain',
      '--no-first-run',
      '--no-default-browser-check',
      `--window-size=${windowSize}`
    ],
    {
      env: { ...process.env, ...extraEnv, HOME: fakeHome },
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );
  proc.stderr.on('data', (d) => {
    stderr += d.toString();
  });
  return {
    proc,
    getStderr: () => stderr
  };
}

export async function terminateProcess(proc, timeoutMs = 6000) {
  if (!proc || proc.exitCode !== null) return proc?.exitCode ?? 0;
  return new Promise((resolve) => {
    const kt = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {}
    }, timeoutMs);
    proc.once('exit', (code) => {
      clearTimeout(kt);
      resolve(code);
    });
    try {
      proc.kill('SIGTERM');
    } catch {
      clearTimeout(kt);
      resolve(proc.exitCode ?? 0);
    }
  });
}

export async function fetchTargets(cdpPort) {
  const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
  return res.json();
}

export async function waitForTargets(cdpPort, predicate, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await fetchTargets(cdpPort);
      if (predicate(list)) return list;
    } catch {}
    await sleep(150);
  }
  throw new Error(`Timed out waiting for CDP targets on port ${cdpPort}`);
}

export class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.consoleErrors = [];
    this.exceptions = [];
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.exceptions.push(msg.params?.exceptionDetails?.text || JSON.stringify(msg.params));
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        this.consoleErrors.push(
          msg.params.args?.map((a) => a.value || a.description).join(' ')
        );
      }
    });
    await this.send('Runtime.enable');
  }

  send(method, params = {}, timeoutMs = 8000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP timeout (${timeoutMs}ms) on ${method}`));
        }
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        }
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  fire(method, params = {}) {
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ id, method, params }));
  }

  async eval(expr, userGesture = false, timeoutMs = 15000) {
    const res = await this.send(
      'Runtime.evaluate',
      {
        expression: expr,
        awaitPromise: true,
        returnByValue: true,
        userGesture
      },
      timeoutMs
    );
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          JSON.stringify(res.exceptionDetails)
      );
    }
    return res.result?.value;
  }

  close() {
    try {
      this.ws?.close();
    } catch {}
  }
}

export const MAC_NATIVE_VK = {
  KeyT: 17,
  KeyL: 37,
  KeyW: 13,
  KeyF: 3,
  KeyD: 2,
  KeyY: 16,
  KeyE: 14,
  KeyM: 46,
  KeyK: 40,
  Digit0: 29,
  Equal: 24,
  Period: 47,
  Comma: 43,
  Slash: 44,
  Tab: 48,
  Enter: 36,
  ArrowLeft: 123,
  ArrowRight: 124,
  ArrowDown: 125,
  ArrowUp: 126
};

// CDP modifiers bitmask: Alt=1, Ctrl=2, Meta=4, Shift=8.
// Uses non-blocking fire() with non-zero macOS nativeVirtualKeyCode so
// PreHandleKeyboardEvent runs cleanly without waiting on a short-circuited ack.
export function dispatchMacKey(cdp, { key, code, vk, modifiers = 0, type = 'rawKeyDown' }) {
  cdp.fire('Input.dispatchKeyEvent', {
    type,
    modifiers,
    windowsVirtualKeyCode: vk,
    nativeVirtualKeyCode: MAC_NATIVE_VK[code] ?? 1,
    key,
    code
  });
}

export function createRecorder() {
  const results = [];
  return {
    results,
    record(name, ok, detail = '') {
      results.push({ name, ok, detail });
      console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`);
      if (!ok) {
        throw new Error(`FAILED: ${name}${detail ? `: ${detail}` : ''}`);
      }
    }
  };
}
