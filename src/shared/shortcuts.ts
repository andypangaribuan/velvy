export type ShortcutActionId =
  // Alternate / Sidebar chords (active in Normal Mode & when Sidebar has focus; passed to page in IDE Mode)
  | 'ideToggleSidebar'
  | 'switchPageNext'
  | 'switchPagePrev'
  | 'ideCommandBar'
  | 'ideEditUrl'
  | 'ideCloseTab'
  | 'ideReloadTab'
  | 'ideFindInPage'
  | 'ideToggleSplitView'
  | 'toggleAppMode'
  | 'openExtensions'
  | 'toggleDevTools'
  | 'prevSpace'
  | 'nextSpace'
  // Primary Normal Mode shortcuts (all passed through to IDE page except Cmd+Q)
  | 'toggleSidebar'
  | 'newWindow'
  | 'newPrivateWindow'
  | 'openHistory'
  | 'commandBar'
  | 'editUrl'
  | 'closeTab'
  | 'reopenClosedTab'
  | 'toggleMuteTab'
  | 'printPage'
  | 'autofillPassword'
  | 'reloadTab'
  | 'hardReloadTab'
  | 'findInPage'
  | 'toggleSplitView'
  | 'copyCurrentUrl'
  | 'goBack'
  | 'goForward'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'openSettings'
  | 'openShortcutsHelp';

export type ShortcutMap = Record<ShortcutActionId, string>;
export type ShortcutOverrides = Partial<Record<ShortcutActionId, string>>;

export interface ShortcutDefinition {
  id: ShortcutActionId;
  label: string;
  group: 'universal' | 'normal';
  defaultCombo: string;
}

export const SHORTCUT_DEFINITIONS: ShortcutDefinition[] = [
  // Universal / IDE-Safe
  { id: 'ideToggleSidebar', label: 'Collapse / Expand Sidebar (IDE Mode)', group: 'universal', defaultCombo: 'Cmd+Opt+.' },
  { id: 'switchPageNext', label: 'Switch Space Page (Next)', group: 'universal', defaultCombo: 'Ctrl+Tab' },
  { id: 'switchPagePrev', label: 'Switch Space Page (Previous)', group: 'universal', defaultCombo: 'Ctrl+Shift+Tab' },
  { id: 'ideCommandBar', label: 'Command Bar (IDE Mode)', group: 'universal', defaultCombo: 'Cmd+Opt+T' },
  { id: 'ideEditUrl', label: 'Edit URL (IDE Mode)', group: 'universal', defaultCombo: 'Cmd+Opt+L' },
  { id: 'ideCloseTab', label: 'Close Tab (IDE Mode)', group: 'universal', defaultCombo: 'Cmd+Opt+W' },
  { id: 'ideReloadTab', label: 'Reload Tab (IDE Mode)', group: 'universal', defaultCombo: 'Cmd+Opt+R' },
  { id: 'ideFindInPage', label: 'Find in Page (IDE Mode)', group: 'universal', defaultCombo: 'Cmd+Opt+F' },
  { id: 'ideToggleSplitView', label: 'Toggle Split View (IDE Mode)', group: 'universal', defaultCombo: 'Cmd+Opt+D' },
  { id: 'toggleAppMode', label: 'Toggle IDE Shortcut Passthrough', group: 'universal', defaultCombo: 'Cmd+Opt+A' },
  { id: 'openExtensions', label: 'Chrome Extensions Manager', group: 'universal', defaultCombo: 'Cmd+Opt+E' },
  { id: 'toggleDevTools', label: 'Toggle Chrome DevTools', group: 'universal', defaultCombo: 'Cmd+Opt+I' },
  { id: 'prevSpace', label: 'Switch to Previous Space', group: 'universal', defaultCombo: 'Cmd+Opt+ArrowLeft' },
  { id: 'nextSpace', label: 'Switch to Next Space', group: 'universal', defaultCombo: 'Cmd+Opt+ArrowRight' },

  // Normal Mode
  { id: 'toggleSidebar', label: 'Collapse / Expand Sidebar', group: 'normal', defaultCombo: 'Cmd+.' },
  { id: 'newWindow', label: 'New Browser Window', group: 'normal', defaultCombo: 'Cmd+N' },
  { id: 'newPrivateWindow', label: 'New Private Window', group: 'normal', defaultCombo: 'Cmd+Shift+N' },
  { id: 'openHistory', label: 'Browsing History', group: 'normal', defaultCombo: 'Cmd+Y' },
  { id: 'commandBar', label: 'Command Bar (New Tab)', group: 'normal', defaultCombo: 'Cmd+T' },
  { id: 'editUrl', label: 'Command Bar (Edit URL)', group: 'normal', defaultCombo: 'Cmd+L' },
  { id: 'closeTab', label: 'Close Active Tab', group: 'normal', defaultCombo: 'Cmd+W' },
  { id: 'reopenClosedTab', label: 'Reopen Closed Tab', group: 'normal', defaultCombo: 'Cmd+Shift+T' },
  { id: 'toggleMuteTab', label: 'Mute / Unmute Tab', group: 'normal', defaultCombo: 'Cmd+Shift+M' },
  { id: 'printPage', label: 'Print Page', group: 'normal', defaultCombo: 'Cmd+P' },
  { id: 'autofillPassword', label: 'Autofill Saved Password', group: 'normal', defaultCombo: 'Cmd+Shift+\\' },
  { id: 'reloadTab', label: 'Reload Tab', group: 'normal', defaultCombo: 'Cmd+R' },
  { id: 'hardReloadTab', label: 'Hard Reload Tab', group: 'normal', defaultCombo: 'Cmd+Shift+R' },
  { id: 'findInPage', label: 'Find in Page', group: 'normal', defaultCombo: 'Cmd+F' },
  { id: 'toggleSplitView', label: 'Toggle Split View', group: 'normal', defaultCombo: 'Cmd+Shift+D' },
  { id: 'copyCurrentUrl', label: 'Copy Current URL', group: 'normal', defaultCombo: 'Cmd+Shift+C' },
  { id: 'goBack', label: 'Navigate Back', group: 'normal', defaultCombo: 'Cmd+[' },
  { id: 'goForward', label: 'Navigate Forward', group: 'normal', defaultCombo: 'Cmd+]' },
  { id: 'zoomIn', label: 'Zoom In', group: 'normal', defaultCombo: 'Cmd+=' },
  { id: 'zoomOut', label: 'Zoom Out', group: 'normal', defaultCombo: 'Cmd+-' },
  { id: 'zoomReset', label: 'Reset Zoom', group: 'normal', defaultCombo: 'Cmd+0' },
  { id: 'openSettings', label: 'Open Settings', group: 'normal', defaultCombo: 'Cmd+,' },
  { id: 'openShortcutsHelp', label: 'Keyboard Shortcuts Help', group: 'normal', defaultCombo: 'Cmd+Shift+/' }
];

export const DEFAULT_SHORTCUTS: ShortcutMap = SHORTCUT_DEFINITIONS.reduce((acc, def) => {
  acc[def.id] = def.defaultCombo;
  return acc;
}, {} as ShortcutMap);

export function resolveShortcuts(overrides?: ShortcutOverrides): ShortcutMap {
  const result = { ...DEFAULT_SHORTCUTS };
  if (!overrides) return result;
  for (const def of SHORTCUT_DEFINITIONS) {
    const val = overrides[def.id];
    if (typeof val === 'string') {
      result[def.id] = val.trim();
    }
  }
  return result;
}

const CODE_TO_KEY: Record<string, string> = {
  Period: '.',
  Comma: ',',
  Slash: '/',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Tab: 'Tab',
  Space: 'Space',
  Enter: 'Enter',
  Backspace: 'Backspace',
  Delete: 'Delete',
  ArrowLeft: 'ArrowLeft',
  ArrowRight: 'ArrowRight',
  ArrowUp: 'ArrowUp',
  ArrowDown: 'ArrowDown'
};

const MODIFIER_ONLY_KEYS = new Set(['meta', 'control', 'alt', 'shift', 'os', 'super']);

/**
 * Extracts a canonical macOS-safe key token using `code` first so Option-remapped
 * characters (like Option+. -> '≥' or Option+I -> 'Dead') resolve reliably.
 */
export function extractCanonicalKey(code: string, key: string): string | null {
  if (MODIFIER_ONLY_KEYS.has(key.toLowerCase())) return null;

  if (code) {
    const letter = code.match(/^Key([A-Z])$/);
    if (letter) return letter[1];
    const digit = code.match(/^Digit([0-9])$/);
    if (digit) return digit[1];
    const fn = code.match(/^F([1-9]|1[0-2])$/);
    if (fn) return `F${fn[1]}`;
    if (CODE_TO_KEY[code]) return CODE_TO_KEY[code];
  }

  if (!key || key === 'Dead' || key === 'Unidentified') return null;
  if (key.length === 1) return key.toUpperCase();
  if (key === ' ') return 'Space';
  return key;
}

export interface KeyEventLike {
  meta: boolean;
  control: boolean;
  alt: boolean;
  shift: boolean;
  code: string;
  key: string;
}

/**
 * Builds canonical combo string like `Cmd+.`, `Cmd+Opt+.`, or `Ctrl+Shift+Tab`.
 * Returns null if only modifiers were pressed or no modifier is held (except F1-F12).
 */
export function buildComboFromEvent(e: KeyEventLike): string | null {
  const token = extractCanonicalKey(e.code, e.key);
  if (!token) return null;

  const isFnKey = /^F([1-9]|1[0-2])$/.test(token);
  const hasPrimaryMod = e.meta || e.control || e.alt;
  if (!hasPrimaryMod && !isFnKey) return null;

  const parts: string[] = [];
  if (e.meta) parts.push('Cmd');
  if (e.control) parts.push('Ctrl');
  if (e.alt) parts.push('Opt');
  if (e.shift) parts.push('Shift');
  parts.push(token);
  return parts.join('+');
}

export function normalizeComboString(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const tokens = trimmed
    .split('+')
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return '';

  let meta = false;
  let control = false;
  let alt = false;
  let shift = false;
  let mainKey = '';

  for (const tok of tokens) {
    const lower = tok.toLowerCase();
    if (lower === 'cmd' || lower === 'command' || lower === 'meta' || lower === '⌘') {
      meta = true;
    } else if (lower === 'ctrl' || lower === 'control' || lower === '⌃') {
      control = true;
    } else if (lower === 'opt' || lower === 'option' || lower === 'alt' || lower === '⌥') {
      alt = true;
    } else if (lower === 'shift' || lower === '⇧') {
      shift = true;
    } else {
      mainKey = tok.length === 1 ? tok.toUpperCase() : tok;
    }
  }

  if (!mainKey) return '';
  const parts: string[] = [];
  if (meta) parts.push('Cmd');
  if (control) parts.push('Ctrl');
  if (alt) parts.push('Opt');
  if (shift) parts.push('Shift');
  parts.push(mainKey);
  return parts.join('+');
}

export function matchesCombo(e: KeyEventLike, combo: string): boolean {
  if (!combo) return false;
  const eventCombo = buildComboFromEvent(e);
  if (!eventCombo) return false;
  return eventCombo.toLowerCase() === normalizeComboString(combo).toLowerCase();
}

export function getPrimaryModifierForCombo(combo: string): 'control' | 'alt' | 'meta' | null {
  const norm = normalizeComboString(combo);
  if (!norm) return null;
  const parts = norm.split('+');
  if (parts.includes('Ctrl')) return 'control';
  if (parts.includes('Opt')) return 'alt';
  if (parts.includes('Cmd')) return 'meta';
  return null;
}

const DISPLAY_KEY_MAP: Record<string, string> = {
  Cmd: '⌘',
  Ctrl: '⌃',
  Opt: '⌥',
  Shift: '⇧',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Tab: 'Tab',
  Space: 'Space',
  Enter: '↵',
  Backspace: '⌫'
};

export function formatShortcutDisplay(combo: string): string {
  const norm = normalizeComboString(combo);
  if (!norm) return 'Unbound';
  return norm
    .split('+')
    .map((part) => DISPLAY_KEY_MAP[part] ?? part)
    .join(' ');
}
