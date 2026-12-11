import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  AppWindow,
  Bell,
  Camera,
  Clipboard,
  Clock,
  Compass,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  MapPin,
  Mic,
  Monitor,
  Music,
  Puzzle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Volume2,
  Wifi,
  X
} from 'lucide-react';
import type { BrowserSnapshot, OverlayState, SitePermissionType } from '@shared/types';

type CertPromptState = Extract<NonNullable<OverlayState>, { type: 'cert-prompt' }>;
type AuthPromptState = Extract<NonNullable<OverlayState>, { type: 'auth-prompt' }>;
type PermissionPromptState = Extract<NonNullable<OverlayState>, { type: 'permission-prompt' }>;
type ExtensionPermissionPromptState = Extract<
  NonNullable<OverlayState>,
  { type: 'extension-permission-prompt' }
>;
type PasswordEditorState = Extract<NonNullable<OverlayState>, { type: 'password-editor' }>;
type PasswordSavePromptState = Extract<NonNullable<OverlayState>, { type: 'password-save-prompt' }>;

export function renderPermissionIcon(
  permission: SitePermissionType,
  className = 'w-4 h-4'
): React.ReactNode {
  switch (permission) {
    case 'camera':
    case 'media':
      return <Camera className={`${className} text-sky-300`} />;
    case 'microphone':
      return <Mic className={`${className} text-cyan-300`} />;
    case 'display-capture':
      return <Monitor className={`${className} text-amber-300`} />;
    case 'notifications':
      return <Bell className={`${className} text-indigo-300`} />;
    case 'clipboard-read':
      return <Clipboard className={`${className} text-emerald-300`} />;
    case 'geolocation':
      return <MapPin className={`${className} text-rose-300`} />;
    case 'midi':
      return <Music className={`${className} text-purple-300`} />;
    case 'sensors':
      return <Compass className={`${className} text-sky-300`} />;
    case 'window-management':
      return <AppWindow className={`${className} text-indigo-300`} />;
    case 'idle-detection':
      return <Clock className={`${className} text-amber-300`} />;
    case 'speaker-selection':
      return <Volume2 className={`${className} text-emerald-300`} />;
    case 'local-network':
      return <Wifi className={`${className} text-amber-300`} />;
    case 'openExternal':
      return <ExternalLink className={`${className} text-amber-300`} />;
    default:
      return <Globe className={`${className} text-white/60`} />;
  }
}

export function describePermission(
  permission: SitePermissionType,
  mediaTypes?: string[]
): { title: string; detail: string; icon: React.ReactNode } {
  switch (permission) {
    case 'camera':
      return {
        title: 'Access Camera',
        detail: 'wants to use your camera.',
        icon: renderPermissionIcon('camera')
      };
    case 'microphone':
      return {
        title: 'Access Microphone',
        detail: 'wants to use your microphone.',
        icon: renderPermissionIcon('microphone')
      };
    case 'media': {
      const wantsVideo = mediaTypes?.includes('video');
      const wantsAudio = mediaTypes?.includes('audio');
      const target =
        wantsVideo && wantsAudio
          ? 'Camera & Microphone'
          : wantsVideo
            ? 'Camera'
            : wantsAudio
              ? 'Microphone'
              : 'Camera & Microphone';
      return {
        title: `Access ${target}`,
        detail: `wants to use your ${target.toLowerCase()}.`,
        icon: renderPermissionIcon(wantsAudio && !wantsVideo ? 'microphone' : 'camera')
      };
    }
    case 'display-capture':
      return {
        title: 'Share Your Screen',
        detail: 'wants to capture your screen or a window.',
        icon: renderPermissionIcon('display-capture')
      };
    case 'notifications':
      return {
        title: 'Show Notifications',
        detail: 'wants to send macOS desktop notifications.',
        icon: renderPermissionIcon('notifications')
      };
    case 'clipboard-read':
      return {
        title: 'Read Clipboard',
        detail: 'wants to read text or images copied to your clipboard.',
        icon: renderPermissionIcon('clipboard-read')
      };
    case 'geolocation':
      return {
        title: 'Access Your Location',
        detail: 'wants to know your physical location.',
        icon: renderPermissionIcon('geolocation')
      };
    case 'midi':
      return {
        title: 'Access MIDI Devices',
        detail: 'wants to communicate with connected MIDI devices.',
        icon: renderPermissionIcon('midi')
      };
    case 'sensors':
      return {
        title: 'Access Motion Sensors',
        detail: 'wants to read motion and orientation sensors.',
        icon: renderPermissionIcon('sensors')
      };
    case 'window-management':
      return {
        title: 'Manage Windows & Displays',
        detail: 'wants to inspect connected screens and place windows across displays.',
        icon: renderPermissionIcon('window-management')
      };
    case 'idle-detection':
      return {
        title: 'Detect Idle State',
        detail: 'wants to know when your device is active or idle.',
        icon: renderPermissionIcon('idle-detection')
      };
    case 'speaker-selection':
      return {
        title: 'Select Audio Output',
        detail: 'wants to choose an audio output device.',
        icon: renderPermissionIcon('speaker-selection')
      };
    case 'local-network':
      return {
        title: 'Access Local Network',
        detail: 'wants to connect to devices or services on localhost or your local network.',
        icon: renderPermissionIcon('local-network')
      };
    case 'openExternal':
      return {
        title: 'Open External Application',
        detail: 'wants to launch an external macOS application.',
        icon: renderPermissionIcon('openExternal')
      };
  }
}

export const CertPromptModal: React.FC<{
  prompt: CertPromptState;
  isPrivateWindow?: boolean;
}> = ({ prompt, isPrivateWindow = false }) => {
  const fingerprintChanged =
    Boolean(prompt.previouslyTrustedFingerprint) &&
    prompt.previouslyTrustedFingerprint !== prompt.fingerprint;

  return (
    <div className="h-full w-full flex items-center justify-center p-6 bg-[var(--velvy-scrim)] backdrop-blur-[4px]">
      <div className="w-full max-w-lg rounded-2xl border border-amber-400/25 bg-[var(--velvy-surface-glass)] shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden">
        <div className="px-5 py-4 border-b border-white/10 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/35 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5 text-amber-300" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Untrusted TLS Certificate</h2>
            <p className="text-[11px] text-white/55">
              Internal HTTPS service <code className="text-amber-200">{prompt.host}</code>
            </p>
          </div>
        </div>

        <div className="p-5 space-y-3 text-xs">
          {fingerprintChanged && (
            <div className="p-3 rounded-xl bg-rose-500/18 border border-rose-400/40 text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
              <div>
                <strong>Certificate fingerprint changed!</strong> This host previously had a
                different trusted certificate. Verify you rotated the cert before trusting again.
              </div>
            </div>
          )}

          <div className="rounded-xl bg-[var(--velvy-inset-tint)] border border-white/10 p-3 space-y-1.5 text-[11px]">
            <div className="flex justify-between gap-2">
              <span className="text-white/45">Error</span>
              <span className="text-amber-200 font-mono">{prompt.error}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-white/45">Subject</span>
              <span className="text-white/85 truncate">{prompt.subjectName}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-white/45">Issuer</span>
              <span className="text-white/85 truncate">{prompt.issuerName}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-white/45">Valid Until</span>
              <span className="text-white/85">
                {new Date(prompt.validExpiry * 1000).toLocaleDateString()}
              </span>
            </div>
            <div className="pt-1 border-t border-white/10">
              <div className="text-white/45 mb-1">SHA-256 Fingerprint</div>
              <code className="block text-[10px] text-emerald-300 break-all font-mono select-text">
                {prompt.fingerprint}
              </code>
            </div>
          </div>

          {isPrivateWindow && (
            <div className="px-3 py-2 rounded-lg bg-purple-500/12 border border-purple-400/30 text-[11px] text-purple-200">
              Private window: certificate trust applies only until this window closes and is never
              saved to disk.
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              onClick={() => void window.velvy.respondCertPrompt(prompt.requestId, 'deny')}
              className="px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-white/80"
            >
              Cancel
            </button>
            <button
              onClick={() => void window.velvy.respondCertPrompt(prompt.requestId, 'trust-once')}
              className={
                isPrivateWindow
                  ? 'flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-medium'
                  : 'px-3.5 py-2 rounded-lg bg-white/12 hover:bg-white/20 text-white'
              }
            >
              {isPrivateWindow && <ShieldCheck className="w-3.5 h-3.5" />}
              Trust This Session
            </button>
            {!isPrivateWindow && (
              <button
                onClick={() =>
                  void window.velvy.respondCertPrompt(prompt.requestId, 'trust-permanent')
                }
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-medium"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Trust Permanently
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const AuthPromptModal: React.FC<{
  prompt: AuthPromptState;
  isPrivateWindow?: boolean;
}> = ({ prompt, isPrivateWindow = false }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(!isPrivateWindow);

  const onSubmit = (e: React.FormEvent): void => {
    e.preventDefault();
    void window.velvy.respondAuthPrompt(prompt.requestId, {
      username,
      password,
      remember: isPrivateWindow ? false : remember
    });
  };

  return (
    <div className="h-full w-full flex items-center justify-center p-6 bg-[var(--velvy-scrim)] backdrop-blur-[4px]">
      <form
        onSubmit={onSubmit}
        className="w-full max-w-md rounded-2xl border border-white/[0.09] bg-[var(--velvy-surface-glass)] shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-white/10 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center">
            <KeyRound className="w-4 h-4 text-indigo-300" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">HTTP Authentication Required</h2>
            <p className="text-[11px] text-white/55">
              {prompt.host} {prompt.realm ? `• ${prompt.realm}` : ''}
            </p>
          </div>
        </div>

        <div className="p-5 space-y-3 text-xs">
          {prompt.hasSavedCredential && (
            <button
              type="button"
              onClick={() =>
                void window.velvy.respondAuthPrompt(prompt.requestId, { useSaved: true })
              }
              className="w-full py-2 px-3 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-200 font-medium"
            >
              Sign in with macOS Keychain Saved Credential
            </button>
          )}

          <div>
            <label className="block text-[11px] text-white/60 mb-1">Username</label>
            <input
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.09] text-white outline-none focus:border-indigo-400 select-text"
            />
          </div>

          <div>
            <label className="block text-[11px] text-white/60 mb-1">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.09] text-white outline-none focus:border-indigo-400 select-text"
            />
          </div>

          {isPrivateWindow ? (
            <div className="text-[11px] text-purple-200/85">
              Private window: credentials are not saved to macOS Keychain.
            </div>
          ) : (
            <label className="flex items-center gap-2 text-[11px] text-white/70 cursor-pointer">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                className="accent-indigo-500"
              />
              Remember in macOS Keychain (encrypted via Electron safeStorage)
            </label>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() =>
                void window.velvy.respondAuthPrompt(prompt.requestId, { cancelled: true })
              }
              className="px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-white/80"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium"
            >
              Sign In
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};

export const PermissionPromptModal: React.FC<{
  prompt: PermissionPromptState;
  isPrivateWindow?: boolean;
}> = ({ prompt, isPrivateWindow = false }) => {
  const info = describePermission(prompt.permission, prompt.mediaTypes);
  const isExternalApp = prompt.permission === 'openExternal';

  return (
    <div className="h-full w-full flex items-center justify-center p-6 bg-[var(--velvy-scrim)] backdrop-blur-[4px]">
      <div className="w-full max-w-md rounded-2xl border border-white/[0.1] bg-[var(--velvy-surface-glass)] shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden">
        <div className="px-5 py-4 border-b border-white/10 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-white/[0.06] border border-white/10 flex items-center justify-center shrink-0">
            {info.icon}
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white">{info.title}</h2>
            <p className="text-[11px] text-white/55 truncate">
              <code className="text-indigo-200">{prompt.host}</code> {info.detail}
            </p>
          </div>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {isExternalApp && prompt.targetUrl && (
            <div className="rounded-xl bg-amber-500/12 border border-amber-400/30 px-3 py-2.5 space-y-1">
              <div className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider font-semibold text-amber-200">
                <span>External Target URL</span>
                {prompt.externalScheme && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/20 font-mono lowercase">
                    {prompt.externalScheme}
                  </span>
                )}
              </div>
              <code className="block text-[11px] text-white/90 font-mono break-all select-text max-h-20 overflow-y-auto velvy-scroll">
                {prompt.targetUrl}
              </code>
            </div>
          )}

          <div className="rounded-xl bg-[var(--velvy-input)] border border-white/[0.08] px-3 py-2.5 text-[11px] text-white/55">
            {isPrivateWindow ? (
              <>
                Private window: permissions apply only to this window and are cleared automatically
                when it closes.
              </>
            ) : isExternalApp ? (
              <>
                External protocol launches always ask before opening macOS apps. You can block this
                site permanently anytime in{' '}
                <strong className="text-white/80">Site Settings</strong>.
              </>
            ) : (
              <>
                You can change or reset this anytime via the URL bar{' '}
                <strong className="text-white/80">Site Info</strong> button or{' '}
                <strong className="text-white/80">Settings → Site Settings</strong>.
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  void window.velvy.respondPermissionPrompt(prompt.requestId, 'deny-always')
                }
                className="px-3 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 transition-colors"
              >
                {isPrivateWindow ? 'Deny for Window' : 'Always Deny'}
              </button>
              <button
                type="button"
                onClick={() =>
                  void window.velvy.respondPermissionPrompt(prompt.requestId, 'deny-once')
                }
                className="px-3 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-white/80 transition-colors"
              >
                Deny
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  void window.velvy.respondPermissionPrompt(prompt.requestId, 'allow-once')
                }
                className={
                  isExternalApp
                    ? 'px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium transition-colors'
                    : 'px-3 py-2 rounded-lg bg-white/12 hover:bg-white/20 text-white transition-colors'
                }
              >
                {isExternalApp ? 'Open App Once' : 'Allow Once'}
              </button>
              {!isExternalApp && (
                <button
                  type="button"
                  onClick={() =>
                    void window.velvy.respondPermissionPrompt(prompt.requestId, 'allow-always')
                  }
                  className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium transition-colors"
                >
                  {isPrivateWindow ? 'Allow for Window' : 'Always Allow'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ExtensionPermissionPromptModal: React.FC<{
  prompt: ExtensionPermissionPromptState;
}> = ({ prompt }) => {
  return (
    <div className="h-full w-full flex items-center justify-center p-6 bg-[var(--velvy-scrim)] backdrop-blur-[4px]">
      <div className="w-full max-w-md rounded-2xl border border-amber-400/25 bg-[var(--velvy-surface-glass)] shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden">
        <div className="px-5 py-4 border-b border-white/10 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/30 flex items-center justify-center shrink-0">
            <Puzzle className="w-4 h-4 text-amber-300" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white">Extension Permission Request</h2>
            <p className="text-[11px] text-white/55 truncate">
              <strong className="text-white/85">{prompt.extensionName}</strong> requests additional
              access
            </p>
          </div>
        </div>

        <div className="p-5 space-y-3 text-xs">
          {prompt.permissions.length > 0 && (
            <div className="rounded-xl bg-[var(--velvy-input)] border border-white/[0.08] p-3 space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider text-white/45 font-semibold">
                Requested API Permissions
              </div>
              <div className="flex flex-wrap gap-1.5">
                {prompt.permissions.map((perm) => (
                  <span
                    key={perm}
                    className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/25 font-mono text-[10px] text-amber-200"
                  >
                    {perm}
                  </span>
                ))}
              </div>
            </div>
          )}

          {prompt.origins.length > 0 && (
            <div className="rounded-xl bg-[var(--velvy-input)] border border-white/[0.08] p-3 space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider text-white/45 font-semibold">
                Site Access Origins
              </div>
              <div className="space-y-1 max-h-28 overflow-y-auto velvy-scroll">
                {prompt.origins.map((origin) => (
                  <div
                    key={origin}
                    className="font-mono text-[10px] text-white/75 truncate"
                    title={origin}
                  >
                    {origin}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="text-[10px] text-white/40 font-mono truncate">
            Extension ID: {prompt.extensionId}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() =>
                void window.velvy.respondExtensionPermissionPrompt(prompt.requestId, false)
              }
              className="px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-white/80 transition-colors"
            >
              Deny
            </button>
            <button
              type="button"
              onClick={() =>
                void window.velvy.respondExtensionPermissionPrompt(prompt.requestId, true)
              }
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium transition-colors"
            >
              Allow Permission
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

function generateStrongPassword(length = 20): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*()-_=+';
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export const PasswordEditorModal: React.FC<{
  snapshot: BrowserSnapshot;
  state: PasswordEditorState;
  nested?: boolean;
  onClose?: () => void;
  onChanged?: (passwordId?: string) => void;
}> = ({ snapshot, state, nested = false, onClose, onChanged }) => {
  const passwordId = state.passwordId;
  const existing = passwordId
    ? snapshot.savedPasswords.find((p) => p.id === passwordId)
    : undefined;

  const [urlOrHost, setUrlOrHost] = useState(existing?.origin || state.initialUrl || '');
  const [username, setUsername] = useState(existing?.username || state.initialUsername || '');
  const [password, setPassword] = useState(state.initialPassword || '');
  const [note, setNote] = useState(existing?.note || '');
  const [showPassword, setShowPassword] = useState(false);
  const [loadingExisting, setLoadingExisting] = useState(Boolean(passwordId));
  const [decryptFailed, setDecryptFailed] = useState(false);
  const [decryptAttempt, setDecryptAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  const handleClose = (): void => {
    if (onClose) {
      onClose();
    } else {
      void window.velvy.hideOverlay();
    }
  };

  useEffect(() => {
    if (!nested) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nested, onClose]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Sync host once vault unlocks for an edited entry without wiping user edits
  useEffect(() => {
    if (existing?.origin) {
      setUrlOrHost((prev) => (prev ? prev : existing.origin));
    }
  }, [existing?.origin]);

  // Depend strictly on `passwordId` & retry trigger (never the cloned `existing` object from snapshot broadcasts)
  useEffect(() => {
    if (!passwordId) return;
    let cancelled = false;
    setLoadingExisting(true);
    setDecryptFailed(false);
    setError(null);
    void window.velvy
      .revealPassword(passwordId)
      .then((res) => {
        if (cancelled) return;
        if (res) {
          setUsername(res.username);
          setPassword(res.password);
          setNote(res.note ?? '');
          setDecryptFailed(false);
        } else {
          setDecryptFailed(true);
          setError('Could not decrypt saved password from macOS Keychain.');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setDecryptFailed(true);
        setError(
          err instanceof Error ? err.message : 'Failed to decrypt saved password from Keychain.'
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingExisting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [passwordId, decryptAttempt]);

  const blockedByFailedDecrypt = Boolean(passwordId && decryptFailed && !password);

  const onSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (loadingExisting || saving || deleting || blockedByFailedDecrypt) return;
    setSaving(true);
    setError(null);
    try {
      const res = await window.velvy.savePassword({
        id: passwordId,
        urlOrHost,
        username,
        password,
        note
      });
      if (!mountedRef.current) return;
      if (!res.ok) {
        setError(res.error || 'Could not save password');
      } else {
        onChanged?.(passwordId);
        if (onClose) onClose();
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Could not save password');
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleDelete = async (): Promise<void> => {
    if (!existing || saving || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await window.velvy.deletePassword(existing.id);
      if (!mountedRef.current) return;
      onChanged?.(existing.id);
      handleClose();
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Could not delete password');
    } finally {
      if (mountedRef.current) setDeleting(false);
    }
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
      className={
        nested
          ? 'fixed inset-0 z-50 flex items-center justify-center p-6 bg-[var(--velvy-scrim)] backdrop-blur-[4px]'
          : 'h-full w-full flex items-center justify-center p-6 bg-[var(--velvy-scrim)] backdrop-blur-[4px]'
      }
    >
      <form
        onSubmit={(e) => void onSubmit(e)}
        className="w-full max-w-md rounded-2xl border border-white/[0.1] bg-[var(--velvy-surface-glass)] shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/18 border border-emerald-400/30 flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4 text-emerald-300" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                {passwordId ? 'Edit Saved Password' : 'Save Local Password'}
              </h2>
              <p className="text-[10px] text-white/45">
                Encrypted locally via macOS Keychain (never synced)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1.5 rounded-lg hover:bg-white/10 text-white/50 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs">
          {!snapshot.passwordVaultAvailable && (
            <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-400/30 text-rose-200 text-[11px]">
              macOS Keychain encryption (safeStorage) is unavailable. Passwords cannot be stored
              safely.
            </div>
          )}

          {error && (
            <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-400/30 text-rose-200 text-[11px] flex items-center justify-between gap-2">
              <span>{error}</span>
              {passwordId && decryptFailed && (
                <button
                  type="button"
                  onClick={() => setDecryptAttempt((n) => n + 1)}
                  className="px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 text-[10px] font-medium shrink-0"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          <div>
            <label className="block text-[11px] text-white/60 mb-1">Website / Host</label>
            <input
              value={urlOrHost}
              onChange={(e) => setUrlOrHost(e.target.value)}
              placeholder="https://grafana.internal or http://localhost:8081"
              className="w-full px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-white font-mono text-[11px] outline-none focus:border-indigo-400 select-text"
            />
          </div>

          <div>
            <label className="block text-[11px] text-white/60 mb-1">
              Username / Email (optional)
            </label>
            <input
              autoFocus={!existing}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Optional (leave blank for password-only apps)"
              className="w-full px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-white outline-none focus:border-indigo-400 select-text"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] text-white/60">Password</label>
              <button
                type="button"
                disabled={loadingExisting}
                onClick={() => {
                  setPassword(generateStrongPassword(20));
                  setShowPassword(true);
                }}
                className="inline-flex items-center gap-1 text-[10px] text-indigo-300 hover:text-indigo-200 disabled:opacity-40"
              >
                <RefreshCw className="w-2.5 h-2.5" />
                Generate strong password
              </button>
            </div>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                disabled={loadingExisting}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={loadingExisting ? 'Decrypting…' : 'Enter password'}
                className="w-full pl-3 pr-9 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-white font-mono text-[11px] outline-none focus:border-indigo-400 select-text"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                title={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-white/45 hover:text-white"
              >
                {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-white/60 mb-1">Note (optional)</label>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Homelab admin account"
              className="w-full px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-white outline-none focus:border-indigo-400 select-text"
            />
          </div>

          <div className="flex items-center justify-between pt-2">
            {existing ? (
              <button
                type="button"
                disabled={saving || deleting}
                onClick={() => void handleDelete()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-40 text-rose-300"
              >
                <Trash2 className="w-3.5 h-3.5" /> {deleting ? 'Deleting…' : 'Delete'}
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving || deleting}
                onClick={handleClose}
                className="px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 disabled:opacity-40 text-white/80"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  !snapshot.passwordVaultAvailable ||
                  loadingExisting ||
                  saving ||
                  deleting ||
                  blockedByFailedDecrypt
                }
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white font-medium"
              >
                {saving ? 'Saving…' : existing ? 'Update Password' : 'Save Password'}
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};

export const PasswordSavePromptModal: React.FC<{
  prompt: PasswordSavePromptState;
}> = ({ prompt }) => {
  const [username, setUsername] = useState(prompt.username);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const timer = setTimeout(() => {
      saveButtonRef.current?.focus();
    }, 10);
    return () => {
      mountedRef.current = false;
      clearTimeout(timer);
    };
  }, [prompt.requestId]);

  const handleDismiss = (action: 'not-now' | 'never'): void => {
    if (saving) return;
    void window.velvy.respondPasswordSavePrompt(prompt.requestId, { action });
  };

  const handleSave = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await window.velvy.respondPasswordSavePrompt(prompt.requestId, {
        action: 'save',
        username
      });
      if (!mountedRef.current) return;
      if (!res.ok) {
        setError(res.error || 'Could not save password to macOS Keychain.');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Could not save password to macOS Keychain.');
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const maskedDots = '•'.repeat(Math.min(18, Math.max(8, prompt.passwordLength)));

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleDismiss('not-now');
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          handleDismiss('not-now');
        }
      }}
      className="h-full w-full flex items-start justify-end p-5 pointer-events-auto"
    >
      <form
        onSubmit={(e) => void handleSave(e)}
        className="w-full max-w-[344px] rounded-2xl border border-white/[0.12] bg-[var(--velvy-surface-glass)] shadow-[0_16px_48px_rgba(0,0,0,0.8)] overflow-hidden"
      >
        <div className="px-4 py-3.5 border-b border-white/10 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/18 border border-emerald-400/30 flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4 text-emerald-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[13px] font-semibold text-white leading-tight">
                {prompt.isUpdate ? 'Update password?' : 'Save password?'}
              </h2>
              <p
                className="text-[11px] text-white/55 font-mono truncate mt-0.5"
                title={prompt.origin}
              >
                {prompt.host}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleDismiss('not-now')}
            title="Not now (Esc)"
            className="p-1 rounded-lg hover:bg-white/10 text-white/45 hover:text-white shrink-0 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs">
          {error && (
            <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-400/30 text-rose-200 text-[11px]">
              {error}
            </div>
          )}

          <div>
            <label className="block text-[10px] uppercase tracking-wider font-medium text-white/45 mb-1">
              Username (optional)
            </label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={saving}
              placeholder="Password-only site"
              className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-white text-xs placeholder-white/35 outline-none focus:border-indigo-400 select-text"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] uppercase tracking-wider font-medium text-white/45">
                Password
              </span>
              <span className="text-[10px] text-white/40 tabular-nums">
                {prompt.passwordLength} {prompt.passwordLength === 1 ? 'char' : 'chars'}
              </span>
            </div>
            <div className="px-2.5 py-1.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.08] text-white/80 font-mono text-xs tracking-wider truncate">
              {maskedDots}
            </div>
          </div>

          <p className="text-[10px] text-white/45">
            Stored locally and encrypted via macOS Keychain.
          </p>

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              disabled={saving}
              onClick={() => handleDismiss('never')}
              title={`Never ask to save passwords for ${prompt.host}`}
              className="px-2.5 py-1.5 rounded-lg text-[11px] text-white/55 hover:text-rose-300 hover:bg-rose-500/15 disabled:opacity-40 transition-colors"
            >
              Never
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleDismiss('not-now')}
                className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-white/80 text-[11px] disabled:opacity-40 transition-colors"
              >
                Not Now
              </button>
              <button
                ref={saveButtonRef}
                type="submit"
                disabled={saving}
                className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/70 transition-colors"
              >
                {saving ? 'Saving…' : prompt.isUpdate ? 'Update' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};
