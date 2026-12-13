// Copyright (c) 2026 Velvy Browser. All rights reserved.

#ifndef VELVY_HOST_VELVY_MAC_UTILS_H_
#define VELVY_HOST_VELVY_MAC_UTILS_H_

#include <cstdint>
#include <string>
#include <vector>

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/process/process_handle.h"
#include "ui/gfx/native_ui_types.h"

namespace velvy {

// Describes one item in a native macOS popup context menu (`NSMenu`).
struct NativeMenuItem {
  NativeMenuItem();
  NativeMenuItem(const NativeMenuItem&);
  NativeMenuItem& operator=(const NativeMenuItem&);
  NativeMenuItem(NativeMenuItem&&) noexcept;
  NativeMenuItem& operator=(NativeMenuItem&&) noexcept;
  ~NativeMenuItem();

  int id = 0;  // <= 0 for non-interactive labels, separators, or submenu roots
  std::string label;
  bool enabled = true;
  bool checked = false;
  bool is_separator = false;
  std::vector<NativeMenuItem> submenu;

  static NativeMenuItem Separator();
  static NativeMenuItem Action(int id,
                               std::string label,
                               bool enabled = true,
                               bool checked = false);
  static NativeMenuItem Header(std::string label);
  static NativeMenuItem Submenu(std::string label,
                                std::vector<NativeMenuItem> children);
};

// Configures macOS NSWindow appearance (dark/light NSAppearance, transparent
// titlebar, hidden title, vibrancy backing) for Velvy Browser.
void ApplyVelvyWindowAppearance(gfx::NativeWindow window, bool dark_theme);

// Shows or hides the macOS red/yellow/green traffic lights (hidden when the
// Arc sidebar collapses, matching Velvy Electron behavior).
void SetTrafficLightsVisible(gfx::NativeWindow window, bool visible);

// Returns Apple's window outer corner radius (16pt on macOS 26+, 12pt on <=15)
// so concentric bezel inner corners match `src/shared/layout.ts`.
int GetWindowOuterCornerRadius();

// Dynamically switches the running macOS Dock icon using Resources/icons/<id>.png.
bool ApplyAppIcon(const std::string& icon_id,
                  const base::FilePath& resources_dir);

// Returns the app bundle's Resources directory (Velvy.app/Contents/Resources)
// or an empty path when running unpacked.
base::FilePath GetBundleResourcesDir();

// Returns the .app bundle path (e.g. /Applications/Velvy.app) and version
// from Info.plist CFBundleShortVersionString (fallback "0.1.4").
base::FilePath GetAppBundlePath();
std::string GetAppBundleVersion();
bool CanSelfReplaceAppBundle(std::string* reason_out);
bool SpawnSelfUpdateHelper(const base::FilePath& zip_path,
                           const base::FilePath& target_app_path,
                           std::string* error_out);
bool SpawnSelfUpdateHelperFromStagedApp(const base::FilePath& staged_app_path,
                                        const base::FilePath& staging_dir,
                                        const base::FilePath& target_app_path,
                                        std::string* error_out);

// Opens a native macOS file dialog allowing selection of a local Velvy update
// package (.zip archive, .dmg disk image, or Velvy.app bundle).
std::string PickLocalUpdatePackageDialog();

// Reads CFBundleIdentifier, CFBundleShortVersionString, and CFBundleExecutable
// from `<app_path>/Contents/Info.plist`.
bool ReadAppBundleMetadata(const base::FilePath& app_path,
                           std::string* bundle_id_out,
                           std::string* version_out,
                           std::string* executable_out);

// Validates and stages a local .zip, .dmg, or .app Velvy update into a private
// temporary directory without modifying or deleting `source_path`. Safe to run
// on a worker thread (MayBlock).
bool StageLocalUpdatePackage(const base::FilePath& source_path,
                             const base::FilePath& staging_dir,
                             base::FilePath* staged_app_out,
                             std::string* version_out,
                             std::string* sha256_out,
                             int64_t* size_out,
                             std::string* error_out);

// Returns true if macOS is currently in Dark Mode.
bool IsSystemDarkMode();

// Returns physical memory footprint in KiB for the given PID via proc_pid_rusage
// (matches Activity Monitor / Electron getProcessMemoryInfo).
int64_t GetProcessPhysicalFootprintKb(base::ProcessId pid);

// Copies text to the macOS pasteboard. When `concealed` is true, attaches
// org.nspasteboard.ConcealedType and org.nspasteboard.TransientType so
// clipboard managers skip secrets.
void CopyTextToClipboard(const std::string& text, bool concealed);

// Clears the macOS pasteboard only if its current plain-text value still
// matches `expected` (used for 30s concealed password clipboard auto-clear).
void ClearClipboardIfMatches(const std::string& expected);

// Opens an external URL (https:, mailto:, etc.) with macOS LaunchServices.
void OpenExternalUrl(const std::string& url);

// Opens a file/folder or reveals it in Finder.
void OpenPathInSystem(const base::FilePath& path);
void RevealPathInFinder(const base::FilePath& path);

// Returns ~/Downloads.
base::FilePath GetDefaultDownloadsDir();

// Default macOS browser status & setter (cached briefly for hot snapshots).
bool IsDefaultBrowser(bool force_refresh = false);
bool SetAsDefaultBrowser();

// Checks whether macOS Touch ID biometric authentication is available
// (cached for 15s so hot snapshot broadcasts never pay LAContext ObjC overhead).
bool IsTouchIdAvailable(bool force_refresh = false);

// Prompts native macOS Touch ID (with device password fallback) asynchronously.
// Callback receives `(ok, cancelled, error_message)` on the calling sequence.
void PromptTouchId(
    const std::string& reason,
    base::OnceCallback<void(bool ok, bool cancelled, std::string error)>
        callback);

// Loads or creates the 32-byte AES-256-GCM master key for Velvy's local
// password vault in macOS Keychain (never called at startup; on-demand only).
bool LoadOrCreateVaultMasterKey(std::vector<uint8_t>* key_out,
                                std::string* error_out);

// Shows a native macOS folder picker panel synchronously on the UI thread.
std::string PickDirectoryDialog(const std::string& title,
                                const std::string& default_path);

// Shows a native macOS file open/save panel for HTML/CSV import & export.
std::string PickOpenFileDialog(const std::string& title,
                               const std::vector<std::string>& extensions);
std::string PickSaveFileDialog(const std::string& title,
                               const std::string& default_filename,
                               const std::string& extension);

// Pops a native macOS `NSMenu` asynchronously on the next UI runloop tick
// (avoiding Mojo/WebUI IPC re-entrancy) at the current cursor location.
void ShowNativeContextMenu(const std::vector<NativeMenuItem>& items,
                           base::OnceCallback<void(int)> on_select);
void CancelActiveNativeContextMenu();

// Normalized macOS AppKit keyboard / modifier event captured by the per-window
// local NSEvent monitor before Chrome's NSMenu or CommandDispatcher runs.
struct NativeKeyEventInfo {
  bool is_flags_changed = false;
  bool is_repeat = false;
  bool cmd = false;
  bool ctrl = false;
  bool opt = false;
  bool shift = false;
  uint16_t key_code = 0;
  // Canonical key token matching `src/shared/shortcuts.ts` (e.g. "T", "L",
  // "W", ".", ",", "/", "\\", "[", "]", "-", "=", "0".."9", "Tab", "Escape",
  // "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "F1".."F12").
  std::string key_token;
};

// Installs a window-scoped macOS `NSEvent` local monitor (KeyDown + FlagsChanged)
// for `window`. If `handler` returns true, the event is consumed (returns nil)
// so Chrome's NSMenu / CommandDispatcher never runs stock accelerators.
// Returns a non-zero monitor ID that MUST be released via `RemoveWindowKeyMonitor`.
uint64_t InstallWindowKeyMonitor(
    gfx::NativeWindow window,
    base::RepeatingCallback<bool(const NativeKeyEventInfo&)> handler);
void RemoveWindowKeyMonitor(uint64_t monitor_id);

// Snapshot of the current mouse pointer position relative to `window`'s content
// view (top-left origin in logical pt) for Hover-to-Peek Sidebar detection.
struct WindowCursorState {
  bool valid = false;
  bool visible = false;
  bool miniaturized = false;
  bool is_key = false;
  bool context_menu_open = false;
  double cursor_x = -1.0;
  double cursor_y = -1.0;
  double width = 0.0;
  double height = 0.0;
};

WindowCursorState GetWindowCursorState(gfx::NativeWindow window);
bool IsNativeContextMenuOpen();

}  // namespace velvy

#endif  // VELVY_HOST_VELVY_MAC_UTILS_H_
