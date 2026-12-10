import type { Input, WebContents } from 'electron';
import {
  buildComboFromEvent,
  getPrimaryModifierForCombo,
  normalizeComboString,
  type ShortcutMap
} from '@shared/shortcuts';

export interface ShortcutActions {
  getShortcuts: () => ShortcutMap;
  isRecordingShortcut: () => boolean;
  onModifierState?: (meta: boolean, shift: boolean) => void;
  isAppModeActive: (wc: WebContents) => boolean;
  isOverlayOpen: () => boolean;
  hasDomOverlayOpen?: () => boolean;
  isBlockingModalOpen: () => boolean;
  isTransientBarOpen?: () => boolean;
  isDraggingResize?: () => boolean;
  endResizeDrag?: () => void;
  isTabSwitcherOpen: () => boolean;
  stepTabSwitcher: (delta: -1 | 1) => void;
  commitTabSwitcher: (inSplit?: boolean) => void;
  hideOverlay: () => void;
  toggleSidebar: () => void;
  newWindow: () => void;
  newPrivateWindow: () => void;
  openHistory: () => void;
  openCommandBar: (target: 'new-tab' | 'current-tab' | 'split-right') => void;
  closeActiveTab: () => void;
  reopenClosedTab: () => void;
  toggleMuteTab: () => void;
  printPage: () => void;
  autofillPassword: () => void;
  reloadActiveTab: (ignoreCache: boolean) => void;
  openFindBar: () => void;
  toggleDevTools: () => void;
  toggleSplitView: () => void;
  toggleAppMode: () => void;
  copyCurrentUrl: () => void;
  goBack: () => void;
  goForward: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomReset: () => void;
  openFavoriteIndex: (index: number) => void;
  cycleSpace: (delta: -1 | 1) => void;
  openSettings: () => void;
  openExtensions: () => void;
  openShortcutsHelp: () => void;
}

interface NormalizedShortcutIndex {
  source: ShortcutMap;
  norm: Record<keyof ShortcutMap, string>;
}

const normalizedCache = new WeakMap<ShortcutMap, NormalizedShortcutIndex>();

function getNormalizedShortcuts(shortcuts: ShortcutMap): Record<keyof ShortcutMap, string> {
  const cached = normalizedCache.get(shortcuts);
  if (cached && cached.source === shortcuts) return cached.norm;
  const norm = {} as Record<keyof ShortcutMap, string>;
  for (const [k, v] of Object.entries(shortcuts) as Array<[keyof ShortcutMap, string]>) {
    norm[k] = v ? normalizeComboString(v).toLowerCase() : '';
  }
  normalizedCache.set(shortcuts, { source: shortcuts, norm });
  return norm;
}

/**
 * Intercepts keyboard shortcuts via `before-input-event` using live user-configured
 * shortcuts from `~/.config/velvy/config.json`.
 *
 * - Computes the canonical combo string ONCE per `keyDown` and bails out immediately on
 *   plain character typing for minimal CPU overhead inside editors like `code-server`.
 * - Universal / IDE-Safe shortcuts work in both Normal Mode and `code-server` IDE Mode.
 * - Normal Mode shortcuts pass straight through to the web app when `appMode` is enabled.
 * - Bypassed completely while the user is recording a new keybinding in Settings.
 */
export function attachShortcutHandler(
  wc: WebContents,
  actions: ShortcutActions,
  isShellOrOverlay = false,
  isOverlayView = false
): void {
  wc.on('before-input-event', (event, input: Input) => {
    // Allow every keystroke straight into the Settings shortcut recorder while recording
    if (actions.isRecordingShortcut()) return;

    const key = input.key.toLowerCase();
    const cmd = input.meta;
    const alt = input.alt;
    const shift = input.shift;
    const ctrl = input.control;

    // Track live Cmd/Shift modifier state so Cmd+Click on JS-handled links opens in background
    if (actions.onModifierState) {
      const isMetaKey =
        key === 'meta' || input.code === 'MetaLeft' || input.code === 'MetaRight';
      const isShiftKey =
        key === 'shift' || input.code === 'ShiftLeft' || input.code === 'ShiftRight';
      const effectiveMeta =
        input.type === 'keyUp' && isMetaKey ? false : input.type === 'keyDown' && isMetaKey ? true : cmd;
      const effectiveShift =
        input.type === 'keyUp' && isShiftKey
          ? false
          : input.type === 'keyDown' && isShiftKey
            ? true
            : shift;
      actions.onModifierState(effectiveMeta, effectiveShift);
    }

    // Release primary modifier of the switcher shortcut commits the Ctrl+Tab switcher HUD
    if (input.type === 'keyUp') {
      if (actions.isTabSwitcherOpen()) {
        const shortcuts = actions.getShortcuts();
        const commitMod = getPrimaryModifierForCombo(shortcuts.switchPageNext) ?? 'control';
        const releasedCommitMod =
          (commitMod === 'control' &&
            (key === 'control' || input.code === 'ControlLeft' || input.code === 'ControlRight')) ||
          (commitMod === 'alt' &&
            (key === 'alt' || input.code === 'AltLeft' || input.code === 'AltRight')) ||
          (commitMod === 'meta' &&
            (key === 'meta' || input.code === 'MetaLeft' || input.code === 'MetaRight'));

        if (releasedCommitMod) {
          event.preventDefault();
          actions.commitTabSwitcher(false);
        }
      }
      return;
    }

    if (input.type !== 'keyDown') return;

    // Escape closes active Resize Drag, Tab Switcher (including Ctrl+Esc), or Overlay/Glance.
    // When overlayView itself has focus and a DOM overlay is active, let Escape reach the DOM so
    // nested dialogs & inline confirmation banners dismiss one layer at a time before closing the modal.
    if (key === 'escape' && !cmd && !alt) {
      if (!ctrl && actions.isDraggingResize?.()) {
        event.preventDefault();
        actions.endResizeDrag?.();
        return;
      }
      if (actions.isTabSwitcherOpen()) {
        event.preventDefault();
        actions.hideOverlay();
        return;
      }
      if (!ctrl && actions.isOverlayOpen()) {
        if (isOverlayView && actions.hasDomOverlayOpen?.()) {
          return;
        }
        event.preventDefault();
        actions.hideOverlay();
        return;
      }
    }

    // Do not hijack ANY global/tab/space/switcher shortcuts while a blocking modal
    // (Cert/Auth/Permission prompt, Settings, Extensions, Editors) is open.
    if (actions.isBlockingModalOpen()) {
      if (!input.isAutoRepeat && cmd && !alt && !ctrl && !shift && key === 'w') {
        event.preventDefault();
        actions.hideOverlay();
      }
      return;
    }

    const tabSwitcherOpen = actions.isTabSwitcherOpen();

    // Fast O(1) bailout for regular text typing (no Cmd/Ctrl/Opt modifier, not Fn key, switcher closed)
    const rawCombo = buildComboFromEvent(input);
    const eventCombo = rawCombo ? rawCombo.toLowerCase() : null;

    if (!eventCombo) {
      if (tabSwitcherOpen && !cmd && !alt) {
        if (key === 'arrowdown' || key === 'arrowright') {
          event.preventDefault();
          actions.stepTabSwitcher(1);
        } else if (key === 'arrowup' || key === 'arrowleft') {
          event.preventDefault();
          actions.stepTabSwitcher(-1);
        } else if (key === 'enter') {
          event.preventDefault();
          actions.commitTabSwitcher(shift);
        }
      }
      return;
    }

    const s = getNormalizedShortcuts(actions.getShortcuts());
    const hit = (expected: string): boolean => Boolean(expected && eventCombo === expected);

    // Space Page Switcher (works in both Normal & IDE Mode; repeatable while holding)
    if (hit(s.switchPagePrev)) {
      event.preventDefault();
      actions.stepTabSwitcher(-1);
      return;
    }
    if (hit(s.switchPageNext)) {
      event.preventDefault();
      actions.stepTabSwitcher(1);
      return;
    }

    // While Tab Switcher HUD is open, ignore other modified shortcuts
    if (tabSwitcherOpen) {
      return;
    }

    // While transient bar (Command Bar or Find Bar) is open:
    // - Cmd+W / Cmd+Opt+W closes the bar (never the tab behind it)
    // - Re-pressing Command Bar / Edit URL / Find re-focuses or switches the bar
    // - All other tab/navigation shortcuts (Cmd+1..9, Cmd+R, etc.) are blocked behind the bar
    if (actions.isTransientBarOpen?.()) {
      if (input.isAutoRepeat) return;
      if (hit(s.closeTab) || hit(s.ideCloseTab)) {
        event.preventDefault();
        actions.hideOverlay();
        return;
      }
      if (hit(s.commandBar) || hit(s.ideCommandBar)) {
        event.preventDefault();
        actions.openCommandBar('new-tab');
        return;
      }
      if (hit(s.editUrl) || hit(s.ideEditUrl)) {
        event.preventDefault();
        actions.openCommandBar('current-tab');
        return;
      }
      if (hit(s.findInPage) || hit(s.ideFindInPage)) {
        event.preventDefault();
        actions.openFindBar();
        return;
      }
      return;
    }

    // -----------------------------------------------------------------------
    // 1. Universal / IDE-Safe Shortcuts (always active, even inside code-server)
    // -----------------------------------------------------------------------
    if (input.isAutoRepeat) {
      // Only allow zoom shortcuts to auto-repeat on key hold
      if (!(!isShellOrOverlay && actions.isAppModeActive(wc)) && hit(s.zoomIn)) {
        event.preventDefault();
        actions.zoomIn();
      } else if (!(!isShellOrOverlay && actions.isAppModeActive(wc)) && hit(s.zoomOut)) {
        event.preventDefault();
        actions.zoomOut();
      }
      return;
    }

    if (hit(s.ideToggleSidebar)) {
      event.preventDefault();
      actions.toggleSidebar();
      return;
    }
    if (hit(s.toggleDevTools)) {
      event.preventDefault();
      actions.toggleDevTools();
      return;
    }
    if (hit(s.ideCommandBar)) {
      event.preventDefault();
      actions.openCommandBar('new-tab');
      return;
    }
    if (hit(s.ideEditUrl)) {
      event.preventDefault();
      actions.openCommandBar('current-tab');
      return;
    }
    if (hit(s.ideCloseTab)) {
      event.preventDefault();
      actions.closeActiveTab();
      return;
    }
    if (hit(s.ideReloadTab)) {
      event.preventDefault();
      actions.reloadActiveTab(false);
      return;
    }
    if (hit(s.ideFindInPage)) {
      event.preventDefault();
      actions.openFindBar();
      return;
    }
    if (hit(s.ideToggleSplitView)) {
      event.preventDefault();
      actions.toggleSplitView();
      return;
    }
    if (hit(s.toggleAppMode)) {
      event.preventDefault();
      actions.toggleAppMode();
      return;
    }
    if (hit(s.openExtensions)) {
      event.preventDefault();
      actions.openExtensions();
      return;
    }
    if (hit(s.prevSpace)) {
      event.preventDefault();
      actions.cycleSpace(-1);
      return;
    }
    if (hit(s.nextSpace)) {
      event.preventDefault();
      actions.cycleSpace(1);
      return;
    }

    // Cmd+Option+1..9 -> Favorites even in App Mode
    if (cmd && alt && !ctrl && !shift) {
      const digitMatch = input.code.match(/^Digit([1-9])$/);
      if (digitMatch) {
        event.preventDefault();
        actions.openFavoriteIndex(Number(digitMatch[1]) - 1);
        return;
      }
    }

    // If focused tab is in App Passthrough Mode (e.g. code-server), let all Normal Mode shortcuts pass!
    if (!isShellOrOverlay && actions.isAppModeActive(wc)) {
      return;
    }

    // -----------------------------------------------------------------------
    // 2. Normal Mode Shortcuts
    // -----------------------------------------------------------------------
    if (hit(s.toggleSidebar)) {
      event.preventDefault();
      actions.toggleSidebar();
      return;
    }
    if (hit(s.newPrivateWindow)) {
      event.preventDefault();
      actions.newPrivateWindow();
      return;
    }
    if (hit(s.newWindow)) {
      event.preventDefault();
      actions.newWindow();
      return;
    }
    if (hit(s.openHistory)) {
      event.preventDefault();
      actions.openHistory();
      return;
    }
    if (hit(s.commandBar)) {
      event.preventDefault();
      actions.openCommandBar('new-tab');
      return;
    }
    if (hit(s.editUrl)) {
      event.preventDefault();
      actions.openCommandBar('current-tab');
      return;
    }
    if (hit(s.closeTab)) {
      event.preventDefault();
      actions.closeActiveTab();
      return;
    }
    if (hit(s.reopenClosedTab)) {
      event.preventDefault();
      actions.reopenClosedTab();
      return;
    }
    if (hit(s.toggleMuteTab)) {
      event.preventDefault();
      actions.toggleMuteTab();
      return;
    }
    if (hit(s.printPage)) {
      event.preventDefault();
      actions.printPage();
      return;
    }
    if (hit(s.autofillPassword)) {
      event.preventDefault();
      actions.autofillPassword();
      return;
    }
    if (hit(s.hardReloadTab)) {
      event.preventDefault();
      actions.reloadActiveTab(true);
      return;
    }
    if (hit(s.reloadTab)) {
      event.preventDefault();
      actions.reloadActiveTab(false);
      return;
    }
    if (hit(s.findInPage)) {
      event.preventDefault();
      actions.openFindBar();
      return;
    }
    if (hit(s.toggleSplitView)) {
      event.preventDefault();
      actions.toggleSplitView();
      return;
    }
    if (hit(s.copyCurrentUrl)) {
      event.preventDefault();
      actions.copyCurrentUrl();
      return;
    }
    if (hit(s.goBack)) {
      event.preventDefault();
      actions.goBack();
      return;
    }
    if (hit(s.goForward)) {
      event.preventDefault();
      actions.goForward();
      return;
    }
    if (hit(s.zoomIn)) {
      event.preventDefault();
      actions.zoomIn();
      return;
    }
    if (hit(s.zoomOut)) {
      event.preventDefault();
      actions.zoomOut();
      return;
    }
    if (hit(s.zoomReset)) {
      event.preventDefault();
      actions.zoomReset();
      return;
    }
    if (hit(s.openSettings)) {
      event.preventDefault();
      actions.openSettings();
      return;
    }
    if (hit(s.openShortcutsHelp)) {
      event.preventDefault();
      actions.openShortcutsHelp();
      return;
    }

    // Cmd+1..9 -> Space Favorites in Normal Mode
    if (cmd && !alt && !ctrl && !shift && /^[1-9]$/.test(key)) {
      event.preventDefault();
      actions.openFavoriteIndex(Number(key) - 1);
      return;
    }
  });
}
