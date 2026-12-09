import type { Input, WebContents } from 'electron';
import {
  getPrimaryModifierForCombo,
  matchesCombo,
  type ShortcutMap
} from '@shared/shortcuts';

export interface ShortcutActions {
  getShortcuts: () => ShortcutMap;
  isRecordingShortcut: () => boolean;
  onModifierState?: (meta: boolean, shift: boolean) => void;
  isAppModeActive: (wc: WebContents) => boolean;
  isOverlayOpen: () => boolean;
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

/**
 * Intercepts keyboard shortcuts via `before-input-event` using live user-configured
 * shortcuts from `~/.config/velvy/config.json`.
 *
 * - Universal / IDE-Safe shortcuts work in both Normal Mode and `code-server` IDE Mode.
 * - Normal Mode shortcuts pass straight through to the web app when `appMode` is enabled.
 * - Bypassed completely while the user is recording a new keybinding in Settings.
 */
export function attachShortcutHandler(
  wc: WebContents,
  actions: ShortcutActions,
  isShellOrOverlay = false
): void {
  wc.on('before-input-event', (event, input: Input) => {
    // Allow every keystroke straight into the Settings shortcut recorder while recording
    if (actions.isRecordingShortcut()) return;

    const key = input.key.toLowerCase();
    const cmd = input.meta;
    const alt = input.alt;
    const shift = input.shift;
    const ctrl = input.control;
    const shortcuts = actions.getShortcuts();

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

    // Escape closes active Resize Drag, Tab Switcher (including Ctrl+Esc), or Overlay/Glance
    if (key === 'escape' && !cmd && !alt) {
      if (!ctrl && actions.isDraggingResize?.()) {
        event.preventDefault();
        actions.endResizeDrag?.();
        return;
      }
      if (actions.isTabSwitcherOpen() || (!ctrl && actions.isOverlayOpen())) {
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

    // Space Page Switcher (works in both Normal & IDE Mode; repeatable while holding)
    if (matchesCombo(input, shortcuts.switchPagePrev)) {
      event.preventDefault();
      actions.stepTabSwitcher(-1);
      return;
    }
    if (matchesCombo(input, shortcuts.switchPageNext)) {
      event.preventDefault();
      actions.stepTabSwitcher(1);
      return;
    }

    // While Tab Switcher HUD is open, consume only switcher navigation/commit keys
    if (actions.isTabSwitcherOpen()) {
      if (!cmd && !alt) {
        if (key === 'arrowdown' || key === 'arrowright') {
          event.preventDefault();
          actions.stepTabSwitcher(1);
          return;
        }
        if (key === 'arrowup' || key === 'arrowleft') {
          event.preventDefault();
          actions.stepTabSwitcher(-1);
          return;
        }
        if (key === 'enter') {
          event.preventDefault();
          actions.commitTabSwitcher(shift);
          return;
        }
      }
      return;
    }

    // While transient bar (Command Bar or Find Bar) is open:
    // - Cmd+W / Cmd+Opt+W closes the bar (never the tab behind it)
    // - Re-pressing Command Bar / Edit URL / Find re-focuses or switches the bar
    // - All other tab/navigation shortcuts (Cmd+1..9, Cmd+R, etc.) are blocked behind the bar
    if (actions.isTransientBarOpen?.()) {
      if (input.isAutoRepeat) return;
      if (matchesCombo(input, shortcuts.closeTab) || matchesCombo(input, shortcuts.ideCloseTab)) {
        event.preventDefault();
        actions.hideOverlay();
        return;
      }
      if (matchesCombo(input, shortcuts.commandBar) || matchesCombo(input, shortcuts.ideCommandBar)) {
        event.preventDefault();
        actions.openCommandBar('new-tab');
        return;
      }
      if (matchesCombo(input, shortcuts.editUrl) || matchesCombo(input, shortcuts.ideEditUrl)) {
        event.preventDefault();
        actions.openCommandBar('current-tab');
        return;
      }
      if (matchesCombo(input, shortcuts.findInPage) || matchesCombo(input, shortcuts.ideFindInPage)) {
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
      if (
        !(!isShellOrOverlay && actions.isAppModeActive(wc)) &&
        matchesCombo(input, shortcuts.zoomIn)
      ) {
        event.preventDefault();
        actions.zoomIn();
      } else if (
        !(!isShellOrOverlay && actions.isAppModeActive(wc)) &&
        matchesCombo(input, shortcuts.zoomOut)
      ) {
        event.preventDefault();
        actions.zoomOut();
      }
      return;
    }

    if (matchesCombo(input, shortcuts.ideToggleSidebar)) {
      event.preventDefault();
      actions.toggleSidebar();
      return;
    }
    if (matchesCombo(input, shortcuts.toggleDevTools)) {
      event.preventDefault();
      actions.toggleDevTools();
      return;
    }
    if (matchesCombo(input, shortcuts.ideCommandBar)) {
      event.preventDefault();
      actions.openCommandBar('new-tab');
      return;
    }
    if (matchesCombo(input, shortcuts.ideEditUrl)) {
      event.preventDefault();
      actions.openCommandBar('current-tab');
      return;
    }
    if (matchesCombo(input, shortcuts.ideCloseTab)) {
      event.preventDefault();
      actions.closeActiveTab();
      return;
    }
    if (matchesCombo(input, shortcuts.ideReloadTab)) {
      event.preventDefault();
      actions.reloadActiveTab(false);
      return;
    }
    if (matchesCombo(input, shortcuts.ideFindInPage)) {
      event.preventDefault();
      actions.openFindBar();
      return;
    }
    if (matchesCombo(input, shortcuts.ideToggleSplitView)) {
      event.preventDefault();
      actions.toggleSplitView();
      return;
    }
    if (matchesCombo(input, shortcuts.toggleAppMode)) {
      event.preventDefault();
      actions.toggleAppMode();
      return;
    }
    if (matchesCombo(input, shortcuts.openExtensions)) {
      event.preventDefault();
      actions.openExtensions();
      return;
    }
    if (matchesCombo(input, shortcuts.prevSpace)) {
      event.preventDefault();
      actions.cycleSpace(-1);
      return;
    }
    if (matchesCombo(input, shortcuts.nextSpace)) {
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
    if (matchesCombo(input, shortcuts.toggleSidebar)) {
      event.preventDefault();
      actions.toggleSidebar();
      return;
    }
    if (matchesCombo(input, shortcuts.newPrivateWindow)) {
      event.preventDefault();
      actions.newPrivateWindow();
      return;
    }
    if (matchesCombo(input, shortcuts.newWindow)) {
      event.preventDefault();
      actions.newWindow();
      return;
    }
    if (matchesCombo(input, shortcuts.openHistory)) {
      event.preventDefault();
      actions.openHistory();
      return;
    }
    if (matchesCombo(input, shortcuts.commandBar)) {
      event.preventDefault();
      actions.openCommandBar('new-tab');
      return;
    }
    if (matchesCombo(input, shortcuts.editUrl)) {
      event.preventDefault();
      actions.openCommandBar('current-tab');
      return;
    }
    if (matchesCombo(input, shortcuts.closeTab)) {
      event.preventDefault();
      actions.closeActiveTab();
      return;
    }
    if (matchesCombo(input, shortcuts.reopenClosedTab)) {
      event.preventDefault();
      actions.reopenClosedTab();
      return;
    }
    if (matchesCombo(input, shortcuts.toggleMuteTab)) {
      event.preventDefault();
      actions.toggleMuteTab();
      return;
    }
    if (matchesCombo(input, shortcuts.printPage)) {
      event.preventDefault();
      actions.printPage();
      return;
    }
    if (matchesCombo(input, shortcuts.autofillPassword)) {
      event.preventDefault();
      actions.autofillPassword();
      return;
    }
    if (matchesCombo(input, shortcuts.hardReloadTab)) {
      event.preventDefault();
      actions.reloadActiveTab(true);
      return;
    }
    if (matchesCombo(input, shortcuts.reloadTab)) {
      event.preventDefault();
      actions.reloadActiveTab(false);
      return;
    }
    if (matchesCombo(input, shortcuts.findInPage)) {
      event.preventDefault();
      actions.openFindBar();
      return;
    }
    if (matchesCombo(input, shortcuts.toggleSplitView)) {
      event.preventDefault();
      actions.toggleSplitView();
      return;
    }
    if (matchesCombo(input, shortcuts.copyCurrentUrl)) {
      event.preventDefault();
      actions.copyCurrentUrl();
      return;
    }
    if (matchesCombo(input, shortcuts.goBack)) {
      event.preventDefault();
      actions.goBack();
      return;
    }
    if (matchesCombo(input, shortcuts.goForward)) {
      event.preventDefault();
      actions.goForward();
      return;
    }
    if (matchesCombo(input, shortcuts.zoomIn)) {
      event.preventDefault();
      actions.zoomIn();
      return;
    }
    if (matchesCombo(input, shortcuts.zoomOut)) {
      event.preventDefault();
      actions.zoomOut();
      return;
    }
    if (matchesCombo(input, shortcuts.zoomReset)) {
      event.preventDefault();
      actions.zoomReset();
      return;
    }
    if (matchesCombo(input, shortcuts.openSettings)) {
      event.preventDefault();
      actions.openSettings();
      return;
    }
    if (matchesCombo(input, shortcuts.openShortcutsHelp)) {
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
