import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { safeStorage, systemPreferences } from 'electron';
import type { SavedPasswordSummary, SavePasswordInput } from '@shared/types';
import { VELVY_CONFIG_DIR } from './config-store';

export const VELVY_PASSWORDS_PATH = path.join(VELVY_CONFIG_DIR, 'passwords.enc.json');

export interface StoredPasswordEntry {
  id: string;
  host: string;
  origin: string;
  username: string;
  password: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

interface EncryptedVaultFile {
  schemaVersion: 1;
  encrypted: string; // base64 safeStorage ciphertext of StoredPasswordEntry[] JSON
}

/**
 * Normalizes a website URL or host[:port] into `{ host, origin }` using port-aware
 * default scheme rules matching `normalizeUrlInput` (`:443` -> https, `:80` -> http).
 */
export function normalizeCredentialTarget(raw: string): { host: string; origin: string } | null {
  const input = raw.trim();
  if (!input) return null;
  try {
    let withScheme: string;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input)) {
      withScheme = input;
    } else if (/^\[[0-9a-fA-F:]+\](:\d+)?([/?#].*)?$/.test(input)) {
      const portMatch = input.match(/\]:(\d+)/);
      const port = portMatch ? Number(portMatch[1]) : 80;
      withScheme = `${port === 443 ? 'https' : 'http'}://${input}`;
    } else if (
      /^localhost(:\d+)?([/?#].*)?$/i.test(input) ||
      /^(\d{1,3}\.){3}\d{1,3}(:\d+)?([/?#].*)?$/.test(input)
    ) {
      const portMatch = input.match(/^[^/?#]+:(\d+)/);
      const port = portMatch ? Number(portMatch[1]) : 80;
      withScheme = `${port === 443 ? 'https' : 'http'}://${input}`;
    } else {
      const portMatch = input.match(/^[^/?#]+:(\d+)/);
      if (portMatch) {
        const port = Number(portMatch[1]);
        withScheme = `${port === 443 ? 'https' : 'http'}://${input}`;
      } else {
        withScheme = `https://${input}`;
      }
    }

    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.host) return null;
    return {
      host: parsed.host.toLowerCase(),
      origin: parsed.origin.toLowerCase()
    };
  } catch {
    return null;
  }
}

/**
 * Enforces exact `host[:port]` matching AND prevents HTTPS -> HTTP credential downgrade:
 * an entry saved for `https://host` will never autofill on plaintext `http://host`,
 * while `http://host` entries may still upgrade to `https://host`.
 */
export function isCredentialCompatibleWithPage(
  entry: { host: string; origin?: string },
  pageUrl: string
): boolean {
  const pageTarget = normalizeCredentialTarget(pageUrl);
  if (!pageTarget) return false;
  if (entry.host.toLowerCase() !== pageTarget.host) return false;

  const entryOrigin = (entry.origin || '').toLowerCase();
  if (entryOrigin.startsWith('https://') && pageTarget.origin.startsWith('http://')) {
    return false;
  }
  return true;
}

export class PasswordStore {
  private entries: StoredPasswordEntry[] = [];
  private unlocked = false;
  private lockGeneration = 0;
  private unlockInFlight: Promise<{ ok: boolean; cancelled?: boolean; error?: string }> | null = null;
  private mutationQueue: Promise<unknown> = Promise.resolve();
  private lastKnownAvailable = true;
  private vaultFileExistsCache: boolean;
  private summariesCache: SavedPasswordSummary[] | null = null;
  private touchIdCache: { value: boolean; checkedAt: number } | null = null;

  constructor() {
    this.vaultFileExistsCache = fs.existsSync(VELVY_PASSWORDS_PATH);
  }

  hasVaultFile(): boolean {
    return this.vaultFileExistsCache;
  }

  /**
   * True when an encrypted vault exists on disk and has not yet been unlocked
   * via macOS Keychain during this session (lazy unlock prevents startup Keychain prompts).
   */
  isLocked(): boolean {
    return !this.unlocked && this.vaultFileExistsCache;
  }

  /**
   * Non-blocking platform capability flag. Actual Keychain availability is verified
   * asynchronously via `safeStorage.isAsyncEncryptionAvailable()` on first unlock/write.
   */
  isAvailable(): boolean {
    return this.lastKnownAvailable;
  }

  /**
   * Returns true on macOS when Touch ID biometric authentication is currently available
   * (cached for 15s so hot snapshot broadcasts never pay the ~7ms LAContext ObjC check).
   */
  isTouchIdAvailable(forceRefresh = false): boolean {
    if (process.platform !== 'darwin') return false;
    const now = Date.now();
    if (!forceRefresh && this.touchIdCache && now - this.touchIdCache.checkedAt < 15_000) {
      return this.touchIdCache.value;
    }
    let available = false;
    try {
      available =
        typeof systemPreferences.canPromptTouchID === 'function' &&
        systemPreferences.canPromptTouchID();
    } catch {
      available = false;
    }
    this.touchIdCache = { value: available, checkedAt: now };
    return available;
  }

  lock(): void {
    this.lockGeneration += 1;
    this.unlockInFlight = null;
    this.entries = [];
    this.summariesCache = null;
    this.unlocked = false;
  }

  private enqueueMutation<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.mutationQueue.then(fn, fn);
    this.mutationQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async ensureUnlocked(): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> {
    if (this.unlocked) return { ok: true };
    this.vaultFileExistsCache = fs.existsSync(VELVY_PASSWORDS_PATH);
    if (!this.vaultFileExistsCache) {
      this.entries = [];
      this.summariesCache = null;
      this.unlocked = true;
      return { ok: true };
    }
    if (this.unlockInFlight) return this.unlockInFlight;

    const gen = this.lockGeneration;
    const job = this.unlockFromDisk(gen).finally(() => {
      if (this.unlockInFlight === job) {
        this.unlockInFlight = null;
      }
    });
    this.unlockInFlight = job;
    return job;
  }

  private backupMalformedVault(): void {
    try {
      if (fs.existsSync(VELVY_PASSWORDS_PATH)) {
        fs.copyFileSync(
          VELVY_PASSWORDS_PATH,
          `${VELVY_PASSWORDS_PATH}.corrupt-${Date.now()}.bak`
        );
      }
    } catch {
      // ignore backup error
    }
  }

  private async unlockFromDisk(
    gen: number
  ): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> {
    try {
      const available = await safeStorage.isAsyncEncryptionAvailable();
      this.lastKnownAvailable = available;
      if (this.lockGeneration !== gen) {
        return { ok: false, error: 'Vault was locked while unlocking.' };
      }
      if (!available) {
        return {
          ok: false,
          error: 'macOS Keychain encryption (safeStorage) is unavailable in this session.'
        };
      }
      if (!fs.existsSync(VELVY_PASSWORDS_PATH)) {
        if (this.lockGeneration !== gen) {
          return { ok: false, error: 'Vault was locked while unlocking.' };
        }
        this.entries = [];
        this.unlocked = true;
        return { ok: true };
      }

      // Require native macOS Touch ID verification before decrypting an existing locked vault
      if (this.isTouchIdAvailable(true)) {
        try {
          await systemPreferences.promptTouchID('unlock your saved passwords');
        } catch (touchErr) {
          const msg = touchErr instanceof Error ? touchErr.message : '';
          if (/cancel|user/i.test(msg)) {
            return { ok: false, cancelled: true, error: 'Touch ID authentication was cancelled.' };
          }
          return {
            ok: false,
            error: msg || 'Touch ID authentication failed.'
          };
        }
        if (this.lockGeneration !== gen) {
          return { ok: false, error: 'Vault was locked while unlocking.' };
        }
      }

      const raw = JSON.parse(
        fs.readFileSync(VELVY_PASSWORDS_PATH, 'utf8')
      ) as Partial<EncryptedVaultFile>;
      if (typeof raw.encrypted !== 'string' || !raw.encrypted) {
        this.backupMalformedVault();
        return {
          ok: false,
          error: 'Password vault file is malformed. A backup was saved alongside passwords.enc.json.'
        };
      }

      const { result: decrypted, shouldReEncrypt } = await safeStorage.decryptStringAsync(
        Buffer.from(raw.encrypted, 'base64')
      );
      if (this.lockGeneration !== gen) {
        return { ok: false, error: 'Vault was locked while unlocking.' };
      }

      const parsed = JSON.parse(decrypted) as unknown;
      if (!Array.isArray(parsed)) {
        this.backupMalformedVault();
        return {
          ok: false,
          error: 'Decrypted password vault payload is malformed. A backup was saved.'
        };
      }

      const validEntries = parsed.filter(
        (item): item is StoredPasswordEntry =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof (item as StoredPasswordEntry).id === 'string' &&
              typeof (item as StoredPasswordEntry).host === 'string' &&
              typeof (item as StoredPasswordEntry).username === 'string' &&
              typeof (item as StoredPasswordEntry).password === 'string'
          )
      );

      this.entries = validEntries;
      this.summariesCache = null;
      this.unlocked = true;

      if (shouldReEncrypt && this.lockGeneration === gen) {
        try {
          await this.writeEntriesAtomic(validEntries, gen);
        } catch (reEncryptErr) {
          console.warn('[velvy] Skipped vault re-encryption after unlock:', reEncryptErr);
        }
      }
      return { ok: true };
    } catch (err) {
      console.error('[velvy] Failed to unlock encrypted password vault:', err);
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Could not unlock password vault from macOS Keychain.'
      };
    }
  }

  private async writeEntriesAtomic(snapshot: StoredPasswordEntry[], expectedGen: number): Promise<void> {
    const available = await safeStorage.isAsyncEncryptionAvailable();
    this.lastKnownAvailable = available;
    if (this.lockGeneration !== expectedGen) {
      throw new Error('Vault was locked before saving completed.');
    }
    if (!available) {
      throw new Error('macOS Keychain encryption (safeStorage) is unavailable.');
    }
    fs.mkdirSync(VELVY_CONFIG_DIR, { recursive: true });
    const ciphertext = await safeStorage.encryptStringAsync(JSON.stringify(snapshot));
    if (this.lockGeneration !== expectedGen) {
      throw new Error('Vault was locked before saving completed.');
    }
    const payload: EncryptedVaultFile = {
      schemaVersion: 1,
      encrypted: ciphertext.toString('base64')
    };
    const tmpPath = `${VELVY_PASSWORDS_PATH}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600
      });
      fs.renameSync(tmpPath, VELVY_PASSWORDS_PATH);
      this.vaultFileExistsCache = true;
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
      throw err;
    }
  }

  private toSummary(entry: StoredPasswordEntry): SavedPasswordSummary {
    return {
      id: entry.id,
      host: entry.host,
      origin: entry.origin,
      username: entry.username,
      note: entry.note,
      updatedAt: entry.updatedAt
    };
  }

  listSummaries(): SavedPasswordSummary[] {
    if (this.isLocked()) return [];
    if (!this.summariesCache) {
      this.summariesCache = [...this.entries]
        .sort((a, b) => a.host.localeCompare(b.host) || a.username.localeCompare(b.username))
        .map((e) => this.toSummary(e));
    }
    return this.summariesCache;
  }

  findForHost(host: string): SavedPasswordSummary[] {
    if (this.isLocked()) return [];
    const clean = host.trim().toLowerCase();
    if (!clean) return [];
    return this.entries
      .filter((e) => e.host === clean)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((e) => this.toSummary(e));
  }

  findForPageUrl(pageUrl: string): SavedPasswordSummary[] {
    if (this.isLocked()) return [];
    return this.entries
      .filter((e) => isCredentialCompatibleWithPage(e, pageUrl))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((e) => this.toSummary(e));
  }

  getEntry(id: string): StoredPasswordEntry | null {
    if (this.isLocked()) return null;
    const found = this.entries.find((e) => e.id === id);
    return found ? { ...found } : null;
  }

  /**
   * Finds an existing saved entry matching exact `host[:port]` and case-insensitive `username`
   * (including empty `username === ''` for password-only apps such as `code-server`).
   * Only reads in-memory entries when the vault is already unlocked (never prompts Keychain).
   */
  findExactMatch(host: string, username: string): StoredPasswordEntry | null {
    if (this.isLocked()) return null;
    const cleanHost = host.trim().toLowerCase();
    const cleanUser = username.trim().toLowerCase();
    if (!cleanHost) return null;
    const found = this.entries.find(
      (e) => e.host === cleanHost && e.username.toLowerCase() === cleanUser
    );
    return found ? { ...found } : null;
  }

  listAllDecrypted(): StoredPasswordEntry[] {
    if (this.isLocked()) return [];
    return [...this.entries]
      .sort((a, b) => a.host.localeCompare(b.host) || a.username.localeCompare(b.username))
      .map((e) => ({ ...e }));
  }

  upsertMany(items: SavePasswordInput[]): Promise<{ imported: number; skipped: number }> {
    return this.enqueueMutation(async () => {
      const unlockRes = await this.ensureUnlocked();
      if (!unlockRes.ok) {
        throw new Error(unlockRes.error || 'Failed to unlock password vault.');
      }
      const gen = this.lockGeneration;
      if (!this.unlocked) {
        throw new Error('Password vault was locked before importing.');
      }

      const nextEntries = this.entries.map((e) => ({ ...e }));
      // Build O(1) lookup index so importing thousands of CSV logins is O(N + M) instead of O(N * M)
      const indexByKey = new Map<string, number>();
      for (let i = 0; i < nextEntries.length; i += 1) {
        const e = nextEntries[i];
        indexByKey.set(`${e.host}\0${e.username.toLowerCase()}`, i);
      }
      let imported = 0;
      let skipped = 0;
      const now = new Date().toISOString();

      for (const input of items) {
        const target = normalizeCredentialTarget(input.urlOrHost);
        const username = input.username?.trim() ?? '';
        const password = input.password ?? '';
        if (!target || !password) {
          skipped += 1;
          continue;
        }
        const note = input.note?.trim() || undefined;
        const key = `${target.host}\0${username.toLowerCase()}`;
        const existingIdx = indexByKey.get(key);
        if (existingIdx !== undefined) {
          nextEntries[existingIdx] = {
            ...nextEntries[existingIdx],
            host: target.host,
            origin: target.origin,
            username,
            password,
            note: note ?? nextEntries[existingIdx].note,
            updatedAt: now
          };
        } else {
          indexByKey.set(key, nextEntries.length);
          nextEntries.push({
            id: `pwd-${crypto.randomUUID().slice(0, 10)}`,
            host: target.host,
            origin: target.origin,
            username,
            password,
            note,
            createdAt: now,
            updatedAt: now
          });
        }
        imported += 1;
      }

      if (imported > 0) {
        await this.writeEntriesAtomic(nextEntries, gen);
        if (this.lockGeneration === gen && this.unlocked) {
          this.entries = nextEntries;
          this.summariesCache = null;
        }
      }
      return { imported, skipped };
    });
  }

  upsert(input: SavePasswordInput): Promise<SavedPasswordSummary> {
    return this.enqueueMutation(async () => {
      const unlockRes = await this.ensureUnlocked();
      if (!unlockRes.ok) {
        throw new Error(unlockRes.error || 'Failed to unlock password vault.');
      }
      const gen = this.lockGeneration;
      if (!this.unlocked) {
        throw new Error('Password vault was locked before saving.');
      }

      const target = normalizeCredentialTarget(input.urlOrHost);
      if (!target) {
        throw new Error('Enter a valid http:// or https:// URL or hostname.');
      }
      const username = (input.username ?? '').trim();
      const password = input.password;
      if (!password) {
        throw new Error('Password is required.');
      }
      const note = input.note?.trim() || undefined;
      const now = new Date().toISOString();

      const nextEntries = this.entries.map((e) => ({ ...e }));
      let existingIdx = input.id ? nextEntries.findIndex((e) => e.id === input.id) : -1;
      if (existingIdx < 0) {
        existingIdx = nextEntries.findIndex(
          (e) => e.host === target.host && e.username.toLowerCase() === username.toLowerCase()
        );
      }

      let saved: StoredPasswordEntry;
      if (existingIdx >= 0) {
        saved = {
          ...nextEntries[existingIdx],
          host: target.host,
          origin: target.origin,
          username,
          password,
          note,
          updatedAt: now
        };
        nextEntries[existingIdx] = saved;
      } else {
        saved = {
          id: `pwd-${crypto.randomUUID().slice(0, 10)}`,
          host: target.host,
          origin: target.origin,
          username,
          password,
          note,
          createdAt: now,
          updatedAt: now
        };
        nextEntries.push(saved);
      }

      // Encrypt & persist atomically BEFORE committing to in-memory entries
      await this.writeEntriesAtomic(nextEntries, gen);
      if (this.lockGeneration === gen && this.unlocked) {
        this.entries = nextEntries;
        this.summariesCache = null;
      }
      return this.toSummary(saved);
    });
  }

  delete(id: string): Promise<boolean> {
    return this.enqueueMutation(async () => {
      const unlockRes = await this.ensureUnlocked();
      if (!unlockRes.ok || !this.unlocked) return false;
      const gen = this.lockGeneration;
      const nextEntries = this.entries.filter((e) => e.id !== id);
      if (nextEntries.length === this.entries.length) return false;

      try {
        await this.writeEntriesAtomic(nextEntries, gen);
        if (this.lockGeneration === gen && this.unlocked) {
          this.entries = nextEntries;
          this.summariesCache = null;
        }
        return true;
      } catch (err) {
        console.error('[velvy] Failed to delete password from vault:', err);
        return false;
      }
    });
  }
}
