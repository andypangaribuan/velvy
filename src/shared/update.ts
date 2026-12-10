export const GITHUB_OWNER = 'andypangaribuan';
export const GITHUB_REPO = 'velvy';
export const GITHUB_RELEASES_PAGE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
export const DEFAULT_UPDATE_MANIFEST_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest/download/latest.json`;

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
  normalized: string;
}

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const MAX_NOTES_LEN = 8_000;

export function parseSemver(raw: string): ParsedSemver | null {
  const trimmed = raw.trim();
  const match = SEMVER_RE.exec(trimmed);
  if (!match) return null;
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = Number.parseInt(match[3], 10);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  const preRaw = match[4]?.trim() || '';
  const prerelease = preRaw ? preRaw.split('.').filter(Boolean) : [];
  const normalized = prerelease.length > 0
    ? `${major}.${minor}.${patch}-${prerelease.join('.')}`
    : `${major}.${minor}.${patch}`;
  return { major, minor, patch, prerelease, normalized };
}

/**
 * Standard SemVer 2.0.0 comparison (`-1` if `a < b`, `0` if equal, `1` if `a > b`).
 * Pre-releases sort lower than the corresponding stable release (`0.2.0-beta.1 < 0.2.0`).
 */
export function compareSemver(aRaw: string, bRaw: string): number {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  if (!a || !b) return 0;
  if (a.major !== b.major) return a.major > b.major ? 1 : -1;
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1;
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1;

  const aPre = a.prerelease;
  const bPre = b.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i += 1) {
    if (i >= aPre.length) return -1;
    if (i >= bPre.length) return 1;
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === bi) continue;
    const aNum = /^\d+$/.test(ai) ? Number.parseInt(ai, 10) : null;
    const bNum = /^\d+$/.test(bi) ? Number.parseInt(bi, 10) : null;
    if (aNum !== null && bNum !== null) {
      return aNum > bNum ? 1 : -1;
    }
    if (aNum !== null) return -1;
    if (bNum !== null) return 1;
    return ai > bi ? 1 : -1;
  }
  return 0;
}

export function isNewerVersion(remote: string, current: string): boolean {
  return compareSemver(remote, current) > 0;
}

export function isValidSha256(raw: unknown): raw is string {
  return typeof raw === 'string' && SHA256_RE.test(raw.trim());
}

/**
 * Validates that a release page URL points strictly to this GitHub repository's releases.
 */
export function isTrustedGithubReleasePageUrl(raw: unknown, allowLocalDev = false): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1024) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return false;
    if (
      allowLocalDev &&
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return true;
    }
    if (parsed.protocol !== 'https:') return false;
    const expectedPrefix = `/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
    return (
      parsed.hostname.toLowerCase() === 'github.com' &&
      (parsed.pathname === expectedPrefix || parsed.pathname.startsWith(`${expectedPrefix}/`))
    );
  } catch {
    return false;
  }
}

/**
 * Validates that an update archive download URL (`zipUrl` / `dmgUrl`) points strictly to
 * GitHub Releases for `andypangaribuan/velvy` (or GitHub's official release asset CDN hosts).
 * In non-packaged development/test mode only, `allowLocalDev` permits `http://127.0.0.1` / `localhost`.
 */
export function isTrustedReleaseDownloadUrl(raw: unknown, allowLocalDev = false): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return false;
    if (
      allowLocalDev &&
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return true;
    }
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'github.com') {
      return parsed.pathname.startsWith(`/${GITHUB_OWNER}/${GITHUB_REPO}/releases/`);
    }
    if (host === 'objects.githubusercontent.com' || host === 'release-assets.githubusercontent.com') {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export interface ParsedReleaseManifest {
  version: string;
  publishedAt: string | null;
  notes: string;
  releaseUrl: string;
  zipUrl: string | null;
  dmgUrl: string | null;
  sha256: string | null;
  size: number | null;
}

export function parseReleaseManifest(
  rawJson: unknown,
  allowLocalDev = false
): ParsedReleaseManifest | null {
  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) return null;
  const obj = rawJson as Record<string, unknown>;
  const parsedVer = typeof obj.version === 'string' ? parseSemver(obj.version) : null;
  if (!parsedVer) return null;

  const archObj =
    obj.arm64 && typeof obj.arm64 === 'object' && !Array.isArray(obj.arm64)
      ? (obj.arm64 as Record<string, unknown>)
      : obj;

  const rawZipUrl = archObj.zipUrl ?? obj.zipUrl;
  const rawDmgUrl = archObj.dmgUrl ?? obj.dmgUrl;
  const rawSha256 = archObj.sha256 ?? obj.sha256;
  const rawSize = archObj.size ?? obj.size;

  const zipUrl = isTrustedReleaseDownloadUrl(rawZipUrl, allowLocalDev) ? rawZipUrl.trim() : null;
  const dmgUrl = isTrustedReleaseDownloadUrl(rawDmgUrl, allowLocalDev) ? rawDmgUrl.trim() : null;
  const sha256 = isValidSha256(rawSha256) ? rawSha256.trim().toLowerCase() : null;
  const size =
    typeof rawSize === 'number' && Number.isFinite(rawSize) && rawSize > 0
      ? Math.round(rawSize)
      : null;

  const defaultTagUrl = `${GITHUB_RELEASES_PAGE_URL}/tag/v${parsedVer.normalized}`;
  const releaseUrl = isTrustedGithubReleasePageUrl(obj.releaseUrl, allowLocalDev)
    ? obj.releaseUrl.trim()
    : defaultTagUrl;

  const publishedAt =
    typeof obj.publishedAt === 'string' && !Number.isNaN(Date.parse(obj.publishedAt))
      ? obj.publishedAt
      : null;

  const notes =
    typeof obj.notes === 'string'
      ? obj.notes.replace(/\r\n/g, '\n').trim().slice(0, MAX_NOTES_LEN)
      : '';

  return {
    version: parsedVer.normalized,
    publishedAt,
    notes,
    releaseUrl,
    zipUrl,
    dmgUrl,
    sha256,
    size
  };
}
