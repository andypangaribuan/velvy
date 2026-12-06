import { useEffect, useState } from 'react';
import type { BrowserSnapshot } from '@shared/types';

function applyThemeToDocument(snap: BrowserSnapshot): void {
  const nextTheme = snap.resolvedTheme === 'light' ? 'light' : 'dark';
  if (document.documentElement.dataset.theme !== nextTheme) {
    document.documentElement.dataset.theme = nextTheme;
  }
}

export function useSnapshot(): BrowserSnapshot | null {
  const [snapshot, setSnapshot] = useState<BrowserSnapshot | null>(null);

  useEffect(() => {
    let active = true;
    let receivedLiveUpdate = false;

    const unsubscribe = window.velvy.onSnapshotUpdated((next) => {
      if (!active) return;
      receivedLiveUpdate = true;
      applyThemeToDocument(next);
      setSnapshot(next);
    });

    void window.velvy
      .getSnapshot()
      .then((initial) => {
        if (!active || receivedLiveUpdate) return;
        applyThemeToDocument(initial);
        setSnapshot(initial);
      })
      .catch(() => {
        // Ignore transient IPC error if window is tearing down
      });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return snapshot;
}
