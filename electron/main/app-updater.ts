import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { app, dialog, net, shell, type BaseWindow } from 'electron';
import type { AppUpdateInfo, AppUpdateState } from '@shared/types';
import {
  DEFAULT_UPDATE_MANIFEST_URL,
  GITHUB_OWNER,
  GITHUB_RELEASES_PAGE_URL,
  GITHUB_REPO,
  isNewerVersion,
  isTrustedGithubReleasePageUrl,
  isTrustedReleaseDownloadUrl,
  isValidSha256,
  parseReleaseManifest,
  parseSemver,
  type ParsedReleaseManifest
} from '@shared/update';

const execFileAsync = promisify(execFile);

const EXPECTED_BUNDLE_ID = 'studio.supervise.velvy';
const MAX_MANIFEST_BYTES = 256 * 1024; // 256 KB
const MAX_ZIP_BYTES = 512 * 1024 * 1024; // 512 MB safety cap
const MAX_REDIRECTS = 5;
const PROGRESS_BROADCAST_INTERVAL_MS = 150;
const GITHUB_API_LATEST_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;

// POSIX /bin/sh swap script — receives all paths strictly as positional parameters ($1..$4),
// never interpolated into shell source, preventing any shell-injection risk.
const APPLY_UPDATE_SCRIPT = `#!/bin/sh
set -u

OLD_PID="$1"
TARGET_APP="$2"
STAGED_APP="$3"
STAGING_DIR="$4"
NO_RELAUNCH="\${5:-0}"
BACKUP_APP="\${TARGET_APP}.velvy-backup-\${OLD_PID}"

# Wait up to 30 seconds for the old Velvy process to flush config/history and exit
i=0
while kill -0 "$OLD_PID" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 150 ]; then
    exit 1
  fi
  sleep 0.2
done

# Brief settle pause for file handles
sleep 0.25

if [ -e "$BACKUP_APP" ]; then
  rm -rf "$BACKUP_APP" 2>/dev/null || true
fi

if ! mv "$TARGET_APP" "$BACKUP_APP"; then
  exit 1
fi

if ! mv "$STAGED_APP" "$TARGET_APP"; then
  mv "$BACKUP_APP" "$TARGET_APP" 2>/dev/null || true
  exit 1
fi

# Defensively clear any quarantine attribute so macOS launches cleanly
/usr/bin/xattr -dr com.apple.quarantine "$TARGET_APP" 2>/dev/null || true

if [ "$NO_RELAUNCH" != "1" ]; then
  /usr/bin/open -n "$TARGET_APP" 2>/dev/null || true
fi

sleep 1
rm -rf "$BACKUP_APP" "$STAGING_DIR" 2>/dev/null || true
`;

interface InstallTargetDetection {
  canSelfReplace: boolean;
  installTargetPath: string | null;
  fallbackReason: string | null;
}

function detectInstallTarget(): InstallTargetDetection {
  // Dev/E2E test override ONLY when not packaged and strictly confined to os.tmpdir()
  if (!app.isPackaged && process.env.VELVY_TEST_INSTALL_TARGET) {
    const candidate = path.resolve(process.env.VELVY_TEST_INSTALL_TARGET);
    const tmpRoot = fs.realpathSync(os.tmpdir());
    try {
      const realParent = fs.realpathSync(path.dirname(candidate));
      if (
        (realParent === tmpRoot || realParent.startsWith(`${tmpRoot}${path.sep}`)) &&
        candidate.endsWith('.app') &&
        fs.existsSync(candidate)
      ) {
        fs.accessSync(path.dirname(candidate), fs.constants.W_OK);
        fs.accessSync(candidate, fs.constants.W_OK);
        return {
          canSelfReplace: true,
          installTargetPath: candidate,
          fallbackReason: null
        };
      }
    } catch {
      // fall through to normal dev message
    }
  }

  if (!app.isPackaged) {
    return {
      canSelfReplace: false,
      installTargetPath: null,
      fallbackReason: 'Running in development mode — download from GitHub Releases manually.'
    };
  }

  const exePath = app.getPath('exe');
  // /Applications/Velvy.app/Contents/MacOS/Velvy -> /Applications/Velvy.app
  const bundlePath = path.resolve(exePath, '..', '..', '..');
  const plistPath = path.join(bundlePath, 'Contents', 'Info.plist');

  if (!bundlePath.endsWith('.app') || !fs.existsSync(plistPath)) {
    return {
      canSelfReplace: false,
      installTargetPath: null,
      fallbackReason: 'Could not locate running Velvy.app bundle.'
    };
  }

  if (bundlePath.includes('/AppTranslocation/')) {
    return {
      canSelfReplace: false,
      installTargetPath: bundlePath,
      fallbackReason: 'Move Velvy.app into /Applications to enable 1-click updates.'
    };
  }

  if (bundlePath.startsWith('/Volumes/')) {
    return {
      canSelfReplace: false,
      installTargetPath: bundlePath,
      fallbackReason: 'Velvy is running from a disk image — copy it to /Applications first.'
    };
  }

  try {
    fs.accessSync(path.dirname(bundlePath), fs.constants.W_OK);
    fs.accessSync(bundlePath, fs.constants.W_OK);
    return {
      canSelfReplace: true,
      installTargetPath: bundlePath,
      fallbackReason: null
    };
  } catch {
    return {
      canSelfReplace: false,
      installTargetPath: bundlePath,
      fallbackReason: `No write permission for ${path.dirname(bundlePath)} — download the DMG to update.`
    };
  }
}

async function readBoundedResponseText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new Error(`Response exceeded ${maxBytes} byte limit`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

function findExtractedAppBundle(extractDir: string): string | null {
  const direct = path.join(extractDir, 'Velvy.app');
  if (fs.existsSync(direct) && fs.statSync(direct).isDirectory()) {
    return direct;
  }

  // Search up to one directory deep in case archive wrapped Velvy.app in a subfolder
  try {
    for (const entry of fs.readdirSync(extractDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name.endsWith('.app')) {
        return path.join(extractDir, entry.name);
      }
      const nested = path.join(extractDir, entry.name, 'Velvy.app');
      if (fs.existsSync(nested) && fs.statSync(nested).isDirectory()) {
        return nested;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

async function computeFileSha256AndSize(
  filePath: string
): Promise<{ sha256: string; size: number }> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let size = 0;
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      size += buf.byteLength;
      hash.update(buf);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve({ sha256: hash.digest('hex'), size }));
  });
}

async function verifyStagedAppBundle(
  extractedApp: string
): Promise<{ bundleId: string; version: string; executable: string }> {
  const plistPath = path.join(extractedApp, 'Contents', 'Info.plist');
  if (!fs.existsSync(plistPath)) {
    throw new Error('Selected Velvy.app bundle is missing Contents/Info.plist.');
  }

  const { stdout: plistJson } = await execFileAsync(
    '/usr/bin/plutil',
    ['-convert', 'json', '-o', '-', plistPath],
    { timeout: 15_000, maxBuffer: 1024 * 1024 }
  );
  const plist = JSON.parse(plistJson) as {
    CFBundleIdentifier?: string;
    CFBundleShortVersionString?: string;
    CFBundleExecutable?: string;
  };

  if (plist.CFBundleIdentifier !== EXPECTED_BUNDLE_ID) {
    throw new Error(
      `Unexpected bundle identifier (${plist.CFBundleIdentifier ?? 'missing'}) — expected ${EXPECTED_BUNDLE_ID}.`
    );
  }

  const executable =
    typeof plist.CFBundleExecutable === 'string' && plist.CFBundleExecutable.trim().length > 0
      ? plist.CFBundleExecutable.trim()
      : 'Velvy';
  if (executable.includes('/') || executable.includes('..')) {
    throw new Error('Invalid CFBundleExecutable in Velvy.app.');
  }
  const exeBinPath = path.join(extractedApp, 'Contents', 'MacOS', executable);
  if (!fs.existsSync(exeBinPath) || !fs.statSync(exeBinPath).isFile()) {
    throw new Error(`Velvy.app bundle is incomplete (missing Contents/MacOS/${executable}).`);
  }

  const rawVer =
    typeof plist.CFBundleShortVersionString === 'string'
      ? plist.CFBundleShortVersionString.trim()
      : '';
  const version = parseSemver(rawVer)?.normalized ?? rawVer;
  if (!version) {
    throw new Error('Velvy.app is missing CFBundleShortVersionString.');
  }

  return { bundleId: plist.CFBundleIdentifier, version, executable };
}

export function resolveVelvyVersion(): string {
  const electronAppVer = app.getVersion();
  if (app.isPackaged || electronAppVer !== process.versions.electron) {
    return parseSemver(electronAppVer)?.normalized ?? electronAppVer;
  }
  try {
    const pkgPath = path.join(process.cwd(), 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    if (typeof pkg.version === 'string' && parseSemver(pkg.version)) {
      return parseSemver(pkg.version)!.normalized;
    }
  } catch {
    // fallback below
  }
  return parseSemver(electronAppVer)?.normalized ?? electronAppVer;
}

export class AppUpdater {
  private state: AppUpdateState;
  private checkInFlight: Promise<AppUpdateState> | null = null;
  private downloadAbort: AbortController | null = null;
  private stagingDir: string | null = null;
  private stagedAppPath: string | null = null;
  private installingUpdate = false;
  private startupTimer: NodeJS.Timeout | null = null;
  private lastProgressEmitAt = 0;

  constructor(
    private onChanged: () => void,
    private onPrepareQuit: () => void
  ) {
    const target = detectInstallTarget();
    const currentVersion = resolveVelvyVersion();
    this.state = {
      status: 'idle',
      currentVersion,
      checkedAt: null,
      available: null,
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      error: null,
      canSelfReplace: target.canSelfReplace,
      installTargetPath: target.installTargetPath,
      fallbackReason: target.fallbackReason
    };
  }

  getState(): AppUpdateState {
    return {
      ...this.state,
      available: this.state.available ? { ...this.state.available } : null
    };
  }

  scheduleStartupCheck(enabled: boolean): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
    if (!enabled || !app.isPackaged) return;
    // Delayed one-shot check 15s after launch so startup stays instant (zero recurring polling)
    this.startupTimer = setTimeout(() => {
      this.startupTimer = null;
      void this.checkForUpdates({ silent: true });
    }, 15_000);
  }

  cancelScheduledChecks(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
  }

  private getManifestUrlAndDevFlag(): { url: string; allowLocalDev: boolean } {
    if (!app.isPackaged && process.env.VELVY_UPDATE_MANIFEST_URL) {
      const override = process.env.VELVY_UPDATE_MANIFEST_URL.trim();
      try {
        const parsed = new URL(override);
        if (
          parsed.protocol === 'http:' &&
          (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
        ) {
          return { url: override, allowLocalDev: true };
        }
      } catch {
        // fall through to default
      }
    }
    return { url: DEFAULT_UPDATE_MANIFEST_URL, allowLocalDev: false };
  }

  private setState(patch: Partial<AppUpdateState>): void {
    this.state = { ...this.state, ...patch };
    this.onChanged();
  }

  private cleanupStagingDir(): void {
    if (this.stagingDir) {
      try {
        fs.rmSync(this.stagingDir, { recursive: true, force: true });
      } catch {
        // best-effort cleanup
      }
      this.stagingDir = null;
      this.stagedAppPath = null;
    }
  }

  cleanupOnQuit(): void {
    this.cancelScheduledChecks();
    if (this.downloadAbort) {
      this.downloadAbort.abort();
      this.downloadAbort = null;
    }
    // Only remove staging dir on normal exit; when installingUpdate is true, apply-update.sh owns cleanup
    if (!this.installingUpdate) {
      this.cleanupStagingDir();
    }
  }

  private requestTrustedText(
    startUrl: string,
    allowLocalDev: boolean,
    signal: AbortSignal,
    acceptHeader: string,
    maxBytes: number
  ): Promise<{ status: number; text: string }> {
    return new Promise((resolve, reject) => {
      if (!isTrustedReleaseDownloadUrl(startUrl, allowLocalDev)) {
        reject(new Error('Blocked untrusted update download host'));
        return;
      }
      if (signal.aborted) {
        reject(new Error('Aborted'));
        return;
      }

      let settled = false;
      let hops = 0;
      const req = net.request({
        method: 'GET',
        url: startUrl,
        redirect: 'manual',
        cache: 'no-store'
      });
      req.setHeader('Accept', acceptHeader);
      req.setHeader('Cache-Control', 'no-cache, no-store, max-age=0');
      req.setHeader('Pragma', 'no-cache');
      req.setHeader('User-Agent', `Velvy/${this.state.currentVersion}`);

      const cleanup = (): void => {
        signal.removeEventListener('abort', onAbort);
      };
      const fail = (err: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          req.abort();
        } catch {
          // ignore
        }
        reject(err);
      };
      const onAbort = (): void => fail(new Error('Request timed out or aborted'));
      signal.addEventListener('abort', onAbort, { once: true });

      req.on('redirect', (_statusCode, _method, redirectUrl) => {
        hops += 1;
        if (hops > MAX_REDIRECTS) {
          fail(new Error('Too many redirects while fetching update'));
          return;
        }
        if (!isTrustedReleaseDownloadUrl(redirectUrl, allowLocalDev)) {
          fail(new Error('Blocked untrusted update download host'));
          return;
        }
        req.followRedirect();
      });

      req.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));

      req.on('response', (res) => {
        const status = res.statusCode ?? 0;
        const chunks: Buffer[] = [];
        let total = 0;

        res.on('data', (chunk: Buffer) => {
          if (settled) return;
          total += chunk.byteLength;
          if (total > maxBytes) {
            fail(new Error(`Response exceeded ${maxBytes} byte limit`));
            return;
          }
          chunks.push(chunk);
        });

        res.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));

        res.on('end', () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve({ status, text: Buffer.concat(chunks).toString('utf8') });
        });
      });

      req.end();
    });
  }

  private downloadTrustedFileWithSha256(
    startUrl: string,
    destPath: string,
    allowLocalDev: boolean,
    signal: AbortSignal,
    expectedSize: number,
    onProgress: (downloadedBytes: number, totalBytes: number) => void
  ): Promise<{ downloadedBytes: number; totalBytes: number; sha256: string }> {
    return new Promise((resolve, reject) => {
      if (!isTrustedReleaseDownloadUrl(startUrl, allowLocalDev)) {
        reject(new Error('Blocked untrusted update download host'));
        return;
      }
      if (signal.aborted) {
        reject(new Error('Aborted'));
        return;
      }

      let settled = false;
      let hops = 0;
      let fd: number | null = null;
      const hash = crypto.createHash('sha256');
      const req = net.request({
        method: 'GET',
        url: startUrl,
        redirect: 'manual'
      });
      req.setHeader('Accept', 'application/octet-stream');
      req.setHeader('User-Agent', `Velvy/${this.state.currentVersion}`);

      const closeFd = (): void => {
        if (fd !== null) {
          try {
            fs.closeSync(fd);
          } catch {
            // ignore
          }
          fd = null;
        }
      };
      const cleanup = (): void => {
        signal.removeEventListener('abort', onAbort);
        closeFd();
      };
      const fail = (err: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          req.abort();
        } catch {
          // ignore
        }
        reject(err);
      };
      const onAbort = (): void => fail(new Error('Download cancelled'));
      signal.addEventListener('abort', onAbort, { once: true });

      req.on('redirect', (_statusCode, _method, redirectUrl) => {
        hops += 1;
        if (hops > MAX_REDIRECTS) {
          fail(new Error('Too many redirects while downloading update'));
          return;
        }
        if (!isTrustedReleaseDownloadUrl(redirectUrl, allowLocalDev)) {
          fail(new Error('Blocked untrusted update download host'));
          return;
        }
        req.followRedirect();
      });

      req.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));

      req.on('response', (res) => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          fail(new Error(`Failed to download update archive (HTTP ${status})`));
          return;
        }

        const rawHeaderLen = res.headers['content-length'];
        const headerLenStr = Array.isArray(rawHeaderLen) ? rawHeaderLen[0] : rawHeaderLen;
        const headerLen = Number.parseInt(headerLenStr ?? '', 10);
        const totalBytes =
          Number.isFinite(headerLen) && headerLen > 0 ? headerLen : expectedSize;
        if (totalBytes > MAX_ZIP_BYTES) {
          fail(new Error('Update archive exceeds maximum allowed size (512 MB)'));
          return;
        }

        try {
          fd = fs.openSync(destPath, 'wx', 0o600);
        } catch (err) {
          fail(err instanceof Error ? err : new Error('Could not create temp update file'));
          return;
        }

        let downloadedBytes = 0;

        res.on('data', (chunk: Buffer) => {
          if (settled || fd === null) return;
          downloadedBytes += chunk.byteLength;
          if (downloadedBytes > MAX_ZIP_BYTES) {
            fail(new Error('Update archive exceeded maximum allowed size (512 MB)'));
            return;
          }
          try {
            hash.update(chunk);
            fs.writeSync(fd, chunk);
          } catch (err) {
            fail(err instanceof Error ? err : new Error('Disk write error while downloading update'));
            return;
          }
          onProgress(downloadedBytes, totalBytes);
        });

        res.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));

        res.on('end', () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve({
            downloadedBytes,
            totalBytes: totalBytes || downloadedBytes,
            sha256: hash.digest('hex').toLowerCase()
          });
        });
      });

      req.end();
    });
  }

  private async fetchGithubApiFallback(
    allowLocalDev: boolean,
    signal: AbortSignal
  ): Promise<ParsedReleaseManifest | 'no-releases' | null> {
    if (allowLocalDev) return null;
    const res = await net.fetch(GITHUB_API_LATEST_URL, {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
      signal,
      headers: {
        Accept: 'application/vnd.github+json',
        'Cache-Control': 'no-cache',
        'User-Agent': `Velvy/${this.state.currentVersion}`
      }
    });
    if (res.status === 404) return 'no-releases';
    if (!res.ok) return null;

    const text = await readBoundedResponseText(res, MAX_MANIFEST_BYTES);
    const data = JSON.parse(text) as {
      tag_name?: string;
      published_at?: string;
      body?: string;
      html_url?: string;
      assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>;
    };
    const parsedVer = typeof data.tag_name === 'string' ? parseSemver(data.tag_name) : null;
    if (!parsedVer) return null;

    const assets = Array.isArray(data.assets) ? data.assets : [];
    const zipAsset = assets.find(
      (a) => typeof a.name === 'string' && /arm64\.zip$/i.test(a.name)
    );
    const dmgAsset = assets.find(
      (a) => typeof a.name === 'string' && /arm64\.dmg$/i.test(a.name)
    );
    const sumsAsset = assets.find(
      (a) => typeof a.name === 'string' && /^sha256sums\.txt$/i.test(a.name)
    );

    let sha256: string | null = null;
    if (
      zipAsset?.name &&
      sumsAsset?.browser_download_url &&
      isTrustedReleaseDownloadUrl(sumsAsset.browser_download_url, false)
    ) {
      try {
        const sumRes = await this.requestTrustedText(
          sumsAsset.browser_download_url,
          false,
          signal,
          'text/plain',
          64 * 1024
        );
        if (sumRes.status >= 200 && sumRes.status < 300) {
          for (const line of sumRes.text.split(/\r?\n/)) {
            const match = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim());
            if (match && path.basename(match[2].trim()) === zipAsset.name) {
              sha256 = match[1].toLowerCase();
              break;
            }
          }
        }
      } catch {
        // keep sha256 null -> falls back safely to DMG/Release page
      }
    }

    return parseReleaseManifest(
      {
        version: parsedVer.normalized,
        publishedAt: data.published_at ?? null,
        notes: data.body ?? '',
        releaseUrl: data.html_url ?? `${GITHUB_RELEASES_PAGE_URL}/tag/v${parsedVer.normalized}`,
        arm64: {
          zipUrl: zipAsset?.browser_download_url ?? null,
          dmgUrl: dmgAsset?.browser_download_url ?? null,
          sha256,
          size: typeof zipAsset?.size === 'number' ? zipAsset.size : null
        }
      },
      false
    );
  }

  async checkForUpdates(opts?: { silent?: boolean }): Promise<AppUpdateState> {
    // Don't clobber an active download, verification, ready-to-install, or installing state
    if (
      this.state.status === 'downloading' ||
      this.state.status === 'verifying' ||
      this.state.status === 'ready' ||
      this.state.status === 'installing'
    ) {
      return this.getState();
    }
    if (this.checkInFlight) {
      return this.checkInFlight;
    }

    const silent = Boolean(opts?.silent);
    const run = async (): Promise<AppUpdateState> => {
      // Re-detect install target on each check (in case permissions changed)
      const target = detectInstallTarget();
      if (!silent) {
        this.setState({
          status: 'checking',
          error: null,
          canSelfReplace: target.canSelfReplace,
          installTargetPath: target.installTargetPath,
          fallbackReason: target.fallbackReason
        });
      }

      const { url: manifestUrl, allowLocalDev } = this.getManifestUrlAndDevFlag();
      const signal = AbortSignal.timeout(15_000);

      try {
        let manifest: ParsedReleaseManifest | null = null;
        let noReleasesYet = false;

        const res = await this.requestTrustedText(
          manifestUrl,
          allowLocalDev,
          signal,
          'application/json',
          MAX_MANIFEST_BYTES
        );

        if (res.status === 404) {
          const fallback = await this.fetchGithubApiFallback(allowLocalDev, signal);
          if (fallback === 'no-releases') {
            noReleasesYet = true;
          } else {
            manifest = fallback;
          }
        } else if (res.status < 200 || res.status >= 300) {
          throw new Error(`GitHub Releases returned HTTP ${res.status}`);
        } else {
          manifest = parseReleaseManifest(JSON.parse(res.text), allowLocalDev);
          if (!manifest) {
            throw new Error('Release manifest (latest.json) is invalid');
          }
          // If latest.json matches or is older than currentVersion (e.g. GitHub CDN redirect lag
          // right after publishing a new release), cross-check the live GitHub Releases API.
          if (!allowLocalDev && !isNewerVersion(manifest.version, this.state.currentVersion)) {
            try {
              const apiFallback = await this.fetchGithubApiFallback(false, signal);
              if (
                apiFallback &&
                apiFallback !== 'no-releases' &&
                isNewerVersion(apiFallback.version, manifest.version)
              ) {
                manifest = apiFallback;
              }
            } catch {
              // keep latest.json result
            }
          }
        }

        const checkedAt = new Date().toISOString();

        if (noReleasesYet || !manifest || !isNewerVersion(manifest.version, this.state.currentVersion)) {
          this.setState({
            status: 'up-to-date',
            checkedAt,
            available: null,
            progress: 0,
            downloadedBytes: 0,
            totalBytes: 0,
            error: null,
            canSelfReplace: target.canSelfReplace,
            installTargetPath: target.installTargetPath,
            fallbackReason: target.fallbackReason
          });
          return this.getState();
        }

        const available: AppUpdateInfo = {
          version: manifest.version,
          publishedAt: manifest.publishedAt,
          notes: manifest.notes,
          releaseUrl: manifest.releaseUrl,
          zipUrl: manifest.zipUrl,
          dmgUrl: manifest.dmgUrl,
          sha256: manifest.sha256,
          size: manifest.size,
          canAutoInstall: Boolean(
            target.canSelfReplace &&
              manifest.zipUrl &&
              manifest.sha256 &&
              isValidSha256(manifest.sha256)
          )
        };

        this.setState({
          status: 'available',
          checkedAt,
          available,
          progress: 0,
          downloadedBytes: 0,
          totalBytes: manifest.size ?? 0,
          error: null,
          canSelfReplace: target.canSelfReplace,
          installTargetPath: target.installTargetPath,
          fallbackReason: target.fallbackReason
        });
        return this.getState();
      } catch (err) {
        if (silent) {
          // Never disturb startup when offline or GitHub is unreachable
          return this.getState();
        }
        const message = err instanceof Error ? err.message : 'Failed to check GitHub Releases';
        this.setState({
          status: 'error',
          checkedAt: new Date().toISOString(),
          error: message,
          canSelfReplace: target.canSelfReplace,
          installTargetPath: target.installTargetPath,
          fallbackReason: target.fallbackReason
        });
        return this.getState();
      } finally {
        this.checkInFlight = null;
      }
    };

    this.checkInFlight = run();
    return this.checkInFlight;
  }

  async downloadUpdate(): Promise<AppUpdateState> {
    const avail = this.state.available;
    if (!avail) {
      return this.getState();
    }
    if (this.state.status === 'downloading' || this.state.status === 'verifying' || this.state.status === 'installing') {
      return this.getState();
    }
    if (this.state.status === 'ready' && this.stagedAppPath && fs.existsSync(this.stagedAppPath)) {
      return this.getState();
    }

    const target = detectInstallTarget();
    if (!target.canSelfReplace || !avail.zipUrl || !isValidSha256(avail.sha256)) {
      this.setState({
        status: 'error',
        error:
          target.fallbackReason ||
          'This release does not include a SHA-256 verified zip archive. Please download the DMG from GitHub Releases.'
      });
      return this.getState();
    }

    const { allowLocalDev } = this.getManifestUrlAndDevFlag();
    this.cleanupStagingDir();

    const abortController = new AbortController();
    this.downloadAbort = abortController;
    this.lastProgressEmitAt = 0;

    this.setState({
      status: 'downloading',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: avail.size ?? 0,
      error: null,
      canSelfReplace: target.canSelfReplace,
      installTargetPath: target.installTargetPath,
      fallbackReason: target.fallbackReason
    });

    try {
      const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'velvy-update-'));
      fs.chmodSync(stagingDir, 0o700);
      this.stagingDir = stagingDir;

      const zipPath = path.join(stagingDir, 'update.zip');
      const extractDir = path.join(stagingDir, 'extracted');
      fs.mkdirSync(extractDir, { mode: 0o700 });

      const { downloadedBytes, totalBytes, sha256: computedHex } =
        await this.downloadTrustedFileWithSha256(
          avail.zipUrl,
          zipPath,
          allowLocalDev,
          abortController.signal,
          avail.size ?? 0,
          (dlBytes, totBytes) => {
            const now = Date.now();
            if (now - this.lastProgressEmitAt >= PROGRESS_BROADCAST_INTERVAL_MS) {
              this.lastProgressEmitAt = now;
              const progress =
                totBytes > 0 ? Math.min(99, Math.round((dlBytes / totBytes) * 100)) : 0;
              this.setState({
                status: 'downloading',
                downloadedBytes: dlBytes,
                totalBytes: totBytes,
                progress
              });
            }
          }
        );

      // Step 2: Verify SHA-256 checksum (constant-time)
      this.setState({
        status: 'verifying',
        downloadedBytes,
        totalBytes,
        progress: 100
      });

      const expectedHex = avail.sha256.toLowerCase();
      const match =
        computedHex.length === expectedHex.length &&
        crypto.timingSafeEqual(Buffer.from(computedHex, 'hex'), Buffer.from(expectedHex, 'hex'));

      if (!match) {
        throw new Error('SHA-256 checksum verification failed — update aborted for safety.');
      }

      // Step 3: Extract with macOS native `ditto` (preserves symlinks, Chromium frameworks & permissions)
      await execFileAsync('/usr/bin/ditto', ['-x', '-k', zipPath, extractDir], {
        timeout: 120_000,
        maxBuffer: 4 * 1024 * 1024
      });

      // Remove archive promptly to reclaim temporary disk space
      try {
        fs.unlinkSync(zipPath);
      } catch {
        // ignore
      }

      const extractedApp = findExtractedAppBundle(extractDir);
      if (!extractedApp) {
        throw new Error('Update archive did not contain Velvy.app');
      }

      // Step 4: Verify extracted Info.plist bundle ID, version, and main executable
      // (supports both Electron-host `Velvy` and Chromium-host `Chromium` executables!)
      const verified = await verifyStagedAppBundle(extractedApp);
      if (verified.version !== avail.version) {
        throw new Error(
          `Update bundle version (${verified.version}) does not match manifest (${avail.version})`
        );
      }

      this.stagedAppPath = extractedApp;
      this.downloadAbort = null;
      this.setState({
        status: 'ready',
        progress: 100,
        downloadedBytes,
        totalBytes: totalBytes || downloadedBytes,
        error: null
      });
      return this.getState();
    } catch (err) {
      const aborted = abortController.signal.aborted;
      this.downloadAbort = null;
      this.cleanupStagingDir();

      if (aborted) {
        this.setState({
          status: 'available',
          progress: 0,
          downloadedBytes: 0,
          error: null
        });
        return this.getState();
      }

      const message = err instanceof Error ? err.message : 'Update download failed';
      this.setState({
        status: 'error',
        progress: 0,
        error: message
      });
      return this.getState();
    }
  }

  async selectLocalUpdate(parentWindow?: BaseWindow): Promise<AppUpdateState> {
    if (
      this.state.status === 'downloading' ||
      this.state.status === 'verifying' ||
      this.state.status === 'installing'
    ) {
      return this.getState();
    }

    const target = detectInstallTarget();
    if (!target.canSelfReplace || !target.installTargetPath) {
      this.setState({
        status: 'error',
        error:
          target.fallbackReason ||
          'Cannot replace this Velvy installation automatically. Move Velvy.app to /Applications first.',
        canSelfReplace: false,
        installTargetPath: target.installTargetPath,
        fallbackReason: target.fallbackReason
      });
      return this.getState();
    }

    let pickedPath: string | null = null;
    if (!app.isPackaged && process.env.VELVY_TEST_LOCAL_UPDATE_PATH) {
      const candidate = path.resolve(process.env.VELVY_TEST_LOCAL_UPDATE_PATH);
      const tmpRoot = fs.realpathSync(os.tmpdir());
      try {
        const realPath = fs.realpathSync(candidate);
        if (realPath === tmpRoot || realPath.startsWith(`${tmpRoot}${path.sep}`)) {
          pickedPath = realPath;
        }
      } catch {
        // ignore invalid test path
      }
    }

    if (!pickedPath) {
      const openOpts = {
        title: 'Select Local Velvy Update (.zip, .dmg, or Velvy.app)',
        message: 'Choose a local Velvy .zip archive, .dmg image, or Velvy.app bundle to install.',
        buttonLabel: 'Select Update',
        properties: ['openFile'] as Array<'openFile'>,
        filters: [{ name: 'Velvy Update (.zip, .app, .dmg)', extensions: ['zip', 'app', 'dmg'] }]
      };
      const result =
        parentWindow && !parentWindow.isDestroyed()
          ? await dialog.showOpenDialog(parentWindow, openOpts)
          : await dialog.showOpenDialog(openOpts);
      if (result.canceled || result.filePaths.length === 0) {
        return this.getState();
      }
      pickedPath = result.filePaths[0];
    }

    const lower = pickedPath.toLowerCase();
    const isZip = lower.endsWith('.zip');
    const isApp = lower.endsWith('.app');
    const isDmg = lower.endsWith('.dmg');
    if (!isZip && !isApp && !isDmg) {
      this.setState({
        status: 'error',
        error: 'Unsupported file type — choose a Velvy .zip, .dmg, or Velvy.app bundle.'
      });
      return this.getState();
    }

    try {
      if (isApp && fs.realpathSync(pickedPath) === fs.realpathSync(target.installTargetPath)) {
        this.setState({
          status: 'error',
          error: 'Selected Velvy.app is the currently running app bundle.'
        });
        return this.getState();
      }
    } catch {
      // continue to stat/stage check below
    }

    this.cleanupStagingDir();
    this.setState({
      status: 'verifying',
      progress: 100,
      downloadedBytes: 0,
      totalBytes: 0,
      error: null,
      canSelfReplace: target.canSelfReplace,
      installTargetPath: target.installTargetPath,
      fallbackReason: target.fallbackReason
    });

    let dmgMountDir: string | null = null;
    try {
      const stat = fs.statSync(pickedPath);
      if ((isZip || isDmg) && stat.size > MAX_ZIP_BYTES) {
        throw new Error('Selected archive exceeds the 512 MB safety limit.');
      }

      const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'velvy-update-'));
      fs.chmodSync(stagingDir, 0o700);
      this.stagingDir = stagingDir;

      const extractDir = path.join(stagingDir, 'extracted');
      fs.mkdirSync(extractDir, { mode: 0o700 });

      let stagedApp: string | null = null;
      let fileSha256: string | null = null;
      let fileSize: number | null = stat.isFile() ? stat.size : null;

      if (isZip) {
        const digest = await computeFileSha256AndSize(pickedPath);
        fileSha256 = digest.sha256;
        fileSize = digest.size;
        await execFileAsync('/usr/bin/ditto', ['-x', '-k', pickedPath, extractDir], {
          timeout: 120_000,
          maxBuffer: 4 * 1024 * 1024
        });
        stagedApp = findExtractedAppBundle(extractDir);
      } else if (isApp) {
        if (!stat.isDirectory()) {
          throw new Error('Selected .app path is not an application bundle.');
        }
        // Validate bundle ID before copying so wrong apps fail fast
        await verifyStagedAppBundle(pickedPath);
        const destApp = path.join(extractDir, 'Velvy.app');
        await execFileAsync('/usr/bin/ditto', [pickedPath, destApp], {
          timeout: 120_000,
          maxBuffer: 4 * 1024 * 1024
        });
        stagedApp = destApp;
      } else if (isDmg) {
        const digest = await computeFileSha256AndSize(pickedPath);
        fileSha256 = digest.sha256;
        fileSize = digest.size;
        dmgMountDir = path.join(stagingDir, 'dmg-mount');
        fs.mkdirSync(dmgMountDir, { mode: 0o700 });
        await execFileAsync(
          '/usr/bin/hdiutil',
          ['attach', '-nobrowse', '-readonly', '-mountpoint', dmgMountDir, pickedPath],
          { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 }
        );
        const dmgApp = findExtractedAppBundle(dmgMountDir);
        if (!dmgApp) {
          throw new Error('Disk image did not contain Velvy.app.');
        }
        await verifyStagedAppBundle(dmgApp);
        const destApp = path.join(extractDir, 'Velvy.app');
        await execFileAsync('/usr/bin/ditto', [dmgApp, destApp], {
          timeout: 120_000,
          maxBuffer: 4 * 1024 * 1024
        });
        stagedApp = destApp;
      }

      if (!stagedApp) {
        throw new Error('Selected local package did not contain Velvy.app.');
      }

      const verified = await verifyStagedAppBundle(stagedApp);
      const basename = path.basename(pickedPath);
      const available: AppUpdateInfo = {
        version: verified.version,
        publishedAt: null,
        notes: `Local package: ${basename}`,
        releaseUrl: '',
        zipUrl: null,
        dmgUrl: null,
        sha256: fileSha256,
        size: fileSize,
        canAutoInstall: true
      };

      this.stagedAppPath = stagedApp;
      this.setState({
        status: 'ready',
        checkedAt: new Date().toISOString(),
        available,
        progress: 100,
        downloadedBytes: fileSize ?? 0,
        totalBytes: fileSize ?? 0,
        error: null
      });
      return this.getState();
    } catch (err) {
      this.cleanupStagingDir();
      const message = err instanceof Error ? err.message : 'Failed to prepare local Velvy update';
      this.setState({
        status: 'error',
        progress: 0,
        error: message
      });
      return this.getState();
    } finally {
      if (dmgMountDir) {
        try {
          await execFileAsync('/usr/bin/hdiutil', ['detach', '-force', dmgMountDir], {
            timeout: 15_000
          });
        } catch {
          // best-effort detach
        }
      }
    }
  }

  cancelDownload(): AppUpdateState {
    if (this.downloadAbort) {
      this.downloadAbort.abort();
      this.downloadAbort = null;
    }
    if (this.state.status === 'downloading' || this.state.status === 'ready') {
      const isLocal = Boolean(this.state.available && !this.state.available.releaseUrl);
      this.cleanupStagingDir();
      this.setState({
        status: isLocal ? 'idle' : this.state.available ? 'available' : 'idle',
        available: isLocal ? null : this.state.available,
        progress: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        error: null
      });
    }
    return this.getState();
  }

  installAndRelaunch(): { ok: boolean; error?: string } {
    if (this.installingUpdate) return { ok: true };
    if (
      this.state.status !== 'ready' ||
      !this.stagingDir ||
      !this.stagedAppPath ||
      !fs.existsSync(this.stagedAppPath)
    ) {
      return { ok: false, error: 'No verified update is staged and ready to install.' };
    }

    const target = detectInstallTarget();
    if (!target.canSelfReplace || !target.installTargetPath) {
      this.setState({
        status: 'error',
        canSelfReplace: false,
        fallbackReason: target.fallbackReason,
        error: target.fallbackReason || 'Cannot replace running Velvy.app automatically.'
      });
      return { ok: false, error: target.fallbackReason || 'Cannot replace app automatically.' };
    }

    try {
      const scriptPath = path.join(this.stagingDir, 'apply-update.sh');
      fs.writeFileSync(scriptPath, APPLY_UPDATE_SCRIPT, { mode: 0o700 });

      this.installingUpdate = true;
      this.setState({ status: 'installing', error: null });

      // Flush sessionRestore, windowBounds, and history before spawning swap & quitting
      this.onPrepareQuit();

      const noRelaunchFlag =
        !app.isPackaged && process.env.VELVY_TEST_NO_RELAUNCH === '1' ? '1' : '0';

      const child = spawn(
        '/bin/sh',
        [
          scriptPath,
          String(process.pid),
          target.installTargetPath,
          this.stagedAppPath,
          this.stagingDir,
          noRelaunchFlag
        ],
        {
          detached: true,
          stdio: 'ignore'
        }
      );
      child.unref();

      // Quit cleanly after brief tick so IPC reply reaches renderer first
      setTimeout(() => {
        app.quit();
      }, 60);

      return { ok: true };
    } catch (err) {
      this.installingUpdate = false;
      const message = err instanceof Error ? err.message : 'Failed to start update installer';
      this.setState({ status: 'error', error: message });
      return { ok: false, error: message };
    }
  }

  openReleasePage(preferDmg = false): void {
    const avail = this.state.available;
    const candidate = preferDmg && avail?.dmgUrl ? avail.dmgUrl : avail?.releaseUrl;
    const safeUrl =
      candidate &&
      (isTrustedGithubReleasePageUrl(candidate, false) ||
        isTrustedReleaseDownloadUrl(candidate, false))
        ? candidate
        : GITHUB_RELEASES_PAGE_URL;
    void shell.openExternal(safeUrl);
  }
}
