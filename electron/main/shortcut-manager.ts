import type { Input, WebContents } from 'electron';
import {
  buildComboFromEvent,
  normalizeComboString,
  type ShortcutMap
} from '@shared/shortcuts';

export interface ShortcutActions {
  getShortcuts: () => ShortcutMap;
  isRecordingShortcut: () => boolean;
  onModifierState?: (meta: boolean, shift: boolean) => void;
  isAppModeActive: (wc: WebContents) => boolean;
  isFocusedTabAppMode?: () => boolean;
  isOverlayOpen: () => boolean;
  hasDomOverlayOpen?: () => boolean;
  isBlockingModalOpen: () => boolean;
  isTransientBarOpen?: () => boolean;
  isDraggingResize?: () => boolean;
  endResizeDrag?: () => void;
  isTabSwitcherOpen: () => boolean;
  stepTabSwitcher: (delta: -1 | 1) => void;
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
  hideApp?: () => void;
  minimizeWindow?: () => void;
  toggleFullScreen?: () => void;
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
 * - Full IDE Mode passthrough: when an IDE tab (`appMode: true`) has focus and no Velvy
 *   overlay/Glance is open, EVERY keyboard shortcut (except `Cmd+Q` to quit Velvy) is
 *   passed straight through to the IDE page — including `Ctrl+Tab` and `Cmd+Opt+*`.
 * - When the Sidebar/Shell or an Overlay has focus (or in Normal Mode), all Velvy
 *   shortcuts work normally.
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

    // Full IDE Mode passthrough: whenever the active focused tab is in IDE Mode
    // (e.g. code-server) and no Velvy overlay/Glance/drag is open, NEVER intercept
    // ANY shortcut (except Cmd+Q, handled by macOS App Menu) — even if the user
    // just clicked the Sidebar!
    if (
      !actions.isOverlayOpen() &&
      !actions.isDraggingResize?.() &&
      (actions.isFocusedTabAppMode?.() ?? (!isShellOrOverlay && actions.isAppModeActive(wc)))
    ) {
      return;
    }

    const tabSwitcherOpen = actions.isTabSwitcherOpen();

    // Fast O(1) bailout for regular text typing (no Cmd/Ctrl/Opt modifier, not Fn key).
    // When Tab Switcher is open, Tab / Shift+Tab / ArrowUp / ArrowDown / Enter / typing
    // flow straight to TabSwitcherModal so the regex search input and filtered list own them.
    const rawCombo = buildComboFromEvent(input);
    const eventCombo = rawCombo ? rawCombo.toLowerCase() : null;

    if (!eventCombo) {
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

    // While Tab Switcher or a transient bar (Command Bar / Find Bar) is open:
    // - Cmd+W / Cmd+Opt+W closes the overlay (never the tab behind it)
    // - Command Bar / Edit URL / Find chords switch directly to those overlays
    // - Standard text-editing chords (Cmd+A/C/V/X/Z, Opt typing) pass to the input
    // - All other tab/navigation shortcuts (Cmd+1..9, Cmd+R, etc.) are ignored behind it
    if (tabSwitcherOpen || actions.isTransientBarOpen?.()) {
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
    // 1. Alternate / Sidebar Chords (active in Normal Mode & when Sidebar has focus)
    // -----------------------------------------------------------------------
    if (input.isAutoRepeat) {
      // Only allow zoom shortcuts to auto-repeat on key hold
      if (hit(s.zoomIn)) {
        event.preventDefault();
        actions.zoomIn();
      } else if (hit(s.zoomOut)) {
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

    // Cmd+Option+1..9 -> Favorites (Normal Mode / Sidebar focus)
    if (cmd && alt && !ctrl && !shift) {
      const digitMatch = input.code.match(/^Digit([1-9])$/);
      if (digitMatch) {
        event.preventDefault();
        actions.openFavoriteIndex(Number(digitMatch[1]) - 1);
        return;
      }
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

    // Standard macOS window/app shortcuts in Normal Mode & Sidebar focus only
    // (kept out of NSMenu accelerators so IDE Mode passes Cmd+H / Cmd+M / Ctrl+Cmd+F to the page)
    if (cmd && !alt && !ctrl && !shift && key === 'h' && actions.hideApp) {
      event.preventDefault();
      actions.hideApp();
      return;
    }
    if (cmd && !alt && !ctrl && !shift && key === 'm' && actions.minimizeWindow) {
      event.preventDefault();
      actions.minimizeWindow();
      return;
    }
    if (cmd && ctrl && !alt && !shift && key === 'f' && actions.toggleFullScreen) {
      event.preventDefault();
      actions.toggleFullScreen();
      return;
    }
  });
}
