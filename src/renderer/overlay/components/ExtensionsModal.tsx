import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  FolderOpen,
  Loader2,
  Pin,
  PinOff,
  Plus,
  Puzzle,
  RefreshCw,
  Settings,
  Store,
  Trash2,
  X
} from 'lucide-react';
import type { BrowserSnapshot } from '@shared/types';

export const ExtensionsModal: React.FC<{ snapshot: BrowserSnapshot }> = ({ snapshot }) => {
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleInstallId = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!input.trim() || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await window.velvy.installExtensionId(input.trim());
      if (!mountedRef.current) return;
      if (res.ok) {
        setInput('');
        setStatus({ kind: 'ok', text: `Opened Chrome Web Store page for "${res.id}".` });
      } else {
        setStatus({ kind: 'err', text: res.error || 'Failed to install extension.' });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setStatus({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to install extension.'
      });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleLoadUnpacked = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await window.velvy.installUnpackedExtension();
      if (!mountedRef.current) return;
      if (res.ok) {
        setStatus({ kind: 'ok', text: `Loaded unpacked extension "${res.name || res.id}".` });
      } else if (res.error && res.error !== 'Cancelled' && res.error !== 'Cancelled.') {
        setStatus({ kind: 'err', text: res.error });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setStatus({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to load unpacked extension.'
      });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleCheckUpdates = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setStatus(null);
    try {
      await window.velvy.updateExtensions();
      if (!mountedRef.current) return;
      setStatus({ kind: 'ok', text: 'Checked for extension updates.' });
    } catch (err) {
      if (!mountedRef.current) return;
      setStatus({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Extension update check failed.'
      });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) void window.velvy.hideOverlay();
      }}
      className="h-full w-full flex items-center justify-center p-6 bg-[var(--velvy-scrim)] backdrop-blur-[4px]"
    >
      <div className="w-full max-w-2xl max-h-[82vh] flex flex-col rounded-2xl border border-white/[0.09] bg-[var(--velvy-surface-glass)] shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center">
              <Puzzle className="w-4 h-4 text-indigo-300" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Chrome Extensions</h2>
              <p className="text-[11px] text-white/45">
                Pinned icons appear in your sidebar toolbar · click any icon or Open below
              </p>
            </div>
          </div>

          <button
            onClick={() => void window.velvy.hideOverlay()}
            className="p-1.5 rounded-lg hover:bg-white/10 text-white/55 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Install Actions */}
        <div className="px-5 py-4 border-b border-white/10 space-y-3 bg-white/[0.02]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void window.velvy.openWebStore()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white transition-colors"
            >
              <Store className="w-3.5 h-3.5" />
              Open Chrome Web Store
              <ExternalLink className="w-3 h-3 opacity-75" />
            </button>
            <button
              onClick={() => void handleLoadUnpacked()}
              disabled={busy}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 border border-white/10 text-xs text-white/85 disabled:opacity-50"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Load Unpacked Folder…
            </button>
            <button
              onClick={() => void handleCheckUpdates()}
              disabled={busy}
              className="ml-auto flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-white/70 hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              Check Updates
            </button>
          </div>

          <form onSubmit={(e) => void handleInstallId(e)} className="flex items-center gap-2">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Paste Chrome Web Store URL or 32-char Extension ID (e.g. eimadpbcbfnmbkopoojfekhnkhdbieeh)…"
              className="flex-1 px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.09] text-xs text-white placeholder-white/35 outline-none focus:border-indigo-400 select-text"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/12 hover:bg-white/20 text-xs font-medium text-white disabled:opacity-40"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              Install
            </button>
          </form>

          {status && (
            <div
              className={`px-3 py-2 rounded-lg text-xs border ${
                status.kind === 'ok'
                  ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-200'
                  : 'bg-rose-500/15 border-rose-400/30 text-rose-200'
              }`}
            >
              {status.text}
            </div>
          )}
        </div>

        {/* Installed List */}
        <div className="flex-1 overflow-y-auto velvy-scroll p-5 space-y-2.5">
          {snapshot.extensions.length === 0 ? (
            <div className="py-10 text-center text-xs text-white/45">
              No Chrome extensions installed yet. Click <strong>Open Chrome Web Store</strong> to
              click &ldquo;Add to Chrome&rdquo; directly, or paste an Extension ID above.
            </div>
          ) : (
            snapshot.extensions.map((ext) => (
              <div
                key={ext.id}
                className="flex items-start gap-3 p-3 rounded-xl border border-white/[0.07] bg-[var(--velvy-surface-subtle)]"
              >
                <div className="w-9 h-9 rounded-lg bg-white/8 flex items-center justify-center shrink-0 overflow-hidden">
                  {ext.iconDataUrl ? (
                    <img src={ext.iconDataUrl} alt="" className="w-6 h-6 object-contain" />
                  ) : (
                    <Puzzle className="w-4 h-4 text-white/50" />
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-white truncate">{ext.name}</span>
                    <span className="text-[10px] text-white/45">v{ext.version}</span>
                    <span
                      className={`text-[9px] px-1.5 py-0.5 rounded ${
                        ext.isUnpacked
                          ? 'bg-amber-500/15 text-amber-300'
                          : 'bg-indigo-500/15 text-indigo-300'
                      }`}
                    >
                      {ext.isUnpacked ? 'Unpacked' : 'Web Store'}
                    </span>
                  </div>
                  {ext.description && (
                    <p className="mt-0.5 text-[11px] text-white/55 line-clamp-2">
                      {ext.description}
                    </p>
                  )}
                  <div className="mt-1 text-[10px] text-white/35 font-mono truncate">
                    ID: {ext.id}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {ext.enabled && ext.hasAction && (
                    <>
                      <button
                        type="button"
                        onClick={() => void window.velvy.triggerExtensionAction(ext.id)}
                        title={`Open ${ext.actionTitle || ext.name}`}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-medium border bg-indigo-500/20 border-indigo-400/35 text-indigo-200 hover:bg-indigo-500/30 transition-colors"
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={() => void window.velvy.toggleExtensionPin(ext.id)}
                        title={ext.pinned === false ? 'Pin to Sidebar' : 'Unpin from Sidebar'}
                        className={`p-1.5 rounded-lg transition-colors ${
                          ext.pinned === false
                            ? 'hover:bg-white/10 text-white/40 hover:text-white'
                            : 'bg-white/8 hover:bg-white/14 text-indigo-300'
                        }`}
                      >
                        {ext.pinned === false ? (
                          <PinOff className="w-3.5 h-3.5" />
                        ) : (
                          <Pin className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </>
                  )}
                  {ext.optionsUrl && ext.enabled && (
                    <button
                      onClick={() => void window.velvy.openExtensionOptions(ext.id)}
                      title="Extension Options"
                      className="p-1.5 rounded-lg hover:bg-white/10 text-white/60 hover:text-white"
                    >
                      <Settings className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    onClick={() => void window.velvy.toggleExtension(ext.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                      ext.enabled
                        ? 'bg-emerald-500/20 border-emerald-400/35 text-emerald-200 hover:bg-emerald-500/30'
                        : 'bg-white/5 border-white/10 text-white/50 hover:text-white'
                    }`}
                  >
                    {ext.enabled ? 'Enabled' : 'Disabled'}
                  </button>
                  <button
                    onClick={() => void window.velvy.uninstallExtension(ext.id)}
                    title="Uninstall extension"
                    className="p-1.5 rounded-lg hover:bg-rose-500/20 text-white/50 hover:text-rose-300"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
