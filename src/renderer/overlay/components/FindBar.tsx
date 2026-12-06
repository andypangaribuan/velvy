import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';

interface Props {
  initialQuery: string;
  activeMatchOrdinal: number;
  matches: number;
  openNonce?: number;
}

export const FindBar: React.FC<Props> = ({
  initialQuery,
  activeMatchOrdinal,
  matches,
  openNonce
}) => {
  const [query, setQuery] = useState(initialQuery);
  const inputRef = useRef<HTMLInputElement>(null);

  const hasMatches = query.length > 0 && matches > 0;

  useEffect(() => {
    const timer = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 10);
    return () => clearTimeout(timer);
  }, [openNonce]);

  const handleChange = (val: string): void => {
    setQuery(val);
    void window.velvy.findInPage(val, true, false);
  };

  const stepMatch = (forward: boolean): void => {
    if (!query || matches === 0) return;
    void window.velvy.findInPage(query, forward, true);
    inputRef.current?.focus();
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) void window.velvy.stopFind();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          void window.velvy.stopFind();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          stepMatch(!e.shiftKey);
        }
      }}
      className="h-full w-full flex items-start justify-end p-5 pointer-events-auto"
    >
      <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-white/[0.1] bg-[var(--velvy-surface-glass)] shadow-[0_16px_48px_rgba(0,0,0,0.8)]">
        <Search className="w-3.5 h-3.5 text-white/45" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => handleChange(e.target.value)}
          placeholder="Find in page…"
          className="w-48 bg-transparent text-xs text-white placeholder-white/40 outline-none select-text"
        />
        <span className="text-[11px] text-white/45 min-w-[44px] text-right tabular-nums">
          {query ? `${activeMatchOrdinal}/${matches}` : ''}
        </span>
        <button
          type="button"
          disabled={!hasMatches}
          onClick={() => stepMatch(false)}
          title="Previous (Shift+Enter)"
          className="p-1 rounded hover:bg-white/10 text-white/65 hover:text-white disabled:opacity-30 disabled:pointer-events-none"
        >
          <ChevronUp className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={!hasMatches}
          onClick={() => stepMatch(true)}
          title="Next (Enter)"
          className="p-1 rounded hover:bg-white/10 text-white/65 hover:text-white disabled:opacity-30 disabled:pointer-events-none"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => void window.velvy.stopFind()}
          title="Close (Esc)"
          className="p-1 rounded hover:bg-white/10 text-white/65 hover:text-white"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
