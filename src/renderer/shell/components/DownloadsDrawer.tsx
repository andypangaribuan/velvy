import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FolderOpen,
  Trash2,
  X,
  XCircle
} from 'lucide-react';
import type { DownloadItemInfo } from '@shared/types';

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** idx).toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export const DownloadsDrawer: React.FC<{ downloads: DownloadItemInfo[] }> = ({ downloads }) => {
  const [expanded, setExpanded] = useState(true);

  if (downloads.length === 0) return null;

  const activeCount = downloads.filter((d) => d.state === 'progressing').length;

  return (
    <div className="mx-2 mb-2 rounded-xl border border-white/[0.08] bg-[var(--velvy-chrome-drawer)] backdrop-blur-md overflow-hidden">
      <div className="flex items-center justify-between px-2.5 py-1.5 text-[11px] font-medium text-white/75">
        <button
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-1.5 hover:text-white transition-colors"
        >
          <Download className="w-3.5 h-3.5 text-indigo-400" />
          <span>
            Downloads{activeCount > 0 ? ` (${activeCount} active)` : ` (${downloads.length})`}
          </span>
          {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
        </button>
        <button
          onClick={() => void window.velvy.clearDownloads()}
          title="Clear completed downloads"
          className="p-1 rounded hover:bg-white/10 text-white/50 hover:text-white/90"
        >
          <Trash2 className="w-3 h-3" />
        </button>
      </div>

      {expanded && (
        <div className="max-h-36 overflow-y-auto velvy-scroll divide-y divide-white/5 border-t border-white/10">
          {downloads.map((d) => {
            const pct =
              d.totalBytes > 0 ? Math.min(100, Math.round((d.receivedBytes / d.totalBytes) * 100)) : 0;
            return (
              <div key={d.id} className="px-2.5 py-1.5 text-[11px]">
                <div className="flex items-center justify-between gap-1.5">
                  <button
                    onClick={() => d.state === 'completed' && void window.velvy.openDownload(d.id)}
                    className="truncate text-left text-white/85 hover:text-white flex-1"
                    title={d.savePath || d.filename}
                  >
                    {d.filename}
                  </button>
                  <div className="flex items-center gap-0.5 shrink-0">
                    {d.state === 'progressing' ? (
                      <button
                        onClick={() => void window.velvy.cancelDownload(d.id)}
                        title="Cancel"
                        className="p-0.5 rounded hover:bg-white/10 text-white/50 hover:text-rose-400"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    ) : d.state === 'completed' ? (
                      <>
                        <CheckCircle2 className="w-3 h-3 text-emerald-400 mr-0.5" />
                        <button
                          onClick={() => void window.velvy.revealDownload(d.id)}
                          title="Reveal in Finder"
                          className="p-0.5 rounded hover:bg-white/10 text-white/55 hover:text-white"
                        >
                          <FolderOpen className="w-3 h-3" />
                        </button>
                      </>
                    ) : (
                      <XCircle className="w-3 h-3 text-rose-400" />
                    )}
                  </div>
                </div>
                <div className="mt-1 flex items-center justify-between text-[10px] text-white/45">
                  <span>
                    {d.state === 'progressing'
                      ? `${formatBytes(d.receivedBytes)} / ${d.totalBytes > 0 ? formatBytes(d.totalBytes) : '?'}`
                      : d.state === 'completed'
                        ? formatBytes(d.totalBytes || d.receivedBytes)
                        : d.state}
                  </span>
                  {d.state === 'progressing' && d.totalBytes > 0 && <span>{pct}%</span>}
                </div>
                {d.state === 'progressing' && (
                  <div className="mt-1 h-1 w-full rounded-full bg-white/10 overflow-hidden">
                    {d.totalBytes > 0 ? (
                      <div
                        className="h-full bg-indigo-400 transition-all duration-150"
                        style={{ width: `${pct}%` }}
                      />
                    ) : (
                      <div className="h-full w-1/2 rounded-full bg-indigo-400/80 animate-pulse" />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
