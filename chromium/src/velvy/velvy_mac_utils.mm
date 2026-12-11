// Copyright (c) 2026 Velvy Browser. All rights reserved.

#include "velvy/host/velvy_mac_utils.h"

#import <AppKit/AppKit.h>
#import <CoreServices/CoreServices.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#include <libproc.h>
#include <sys/resource.h>
#include <unistd.h>

#include <array>
#include <cstring>
#include <utility>

#include "base/apple/foundation_util.h"
#include "base/apple/scoped_cftyperef.h"
#include "base/command_line.h"
#include "base/files/file_util.h"
#include "base/rand_util.h"
#include "base/strings/sys_string_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "crypto/apple/keychain_v2.h"

@interface VelvyMenuActionTarget : NSObject
@property(nonatomic, assign) NSInteger selectedTag;
- (void)onMenuItemSelected:(id)sender;
@end

@implementation VelvyMenuActionTarget
@synthesize selectedTag = _selectedTag;
- (instancetype)init {
  if ((self = [super init])) {
    _selectedTag = 0;
  }
  return self;
}
- (void)onMenuItemSelected:(id)sender {
  if ([sender isKindOfClass:[NSMenuItem class]]) {
    _selectedTag = [(NSMenuItem*)sender tag];
  }
}
@end

namespace velvy {

NativeMenuItem::NativeMenuItem() = default;
NativeMenuItem::NativeMenuItem(const NativeMenuItem&) = default;
NativeMenuItem& NativeMenuItem::operator=(const NativeMenuItem&) = default;
NativeMenuItem::NativeMenuItem(NativeMenuItem&&) noexcept = default;
NativeMenuItem& NativeMenuItem::operator=(NativeMenuItem&&) noexcept = default;
NativeMenuItem::~NativeMenuItem() = default;

// static
NativeMenuItem NativeMenuItem::Separator() {
  NativeMenuItem item;
  item.is_separator = true;
  return item;
}

// static
NativeMenuItem NativeMenuItem::Action(int id,
                                      std::string label,
                                      bool enabled,
                                      bool checked) {
  NativeMenuItem item;
  item.id = id;
  item.label = std::move(label);
  item.enabled = enabled;
  item.checked = checked;
  return item;
}

// static
NativeMenuItem NativeMenuItem::Header(std::string label) {
  NativeMenuItem item;
  item.id = 0;
  item.label = std::move(label);
  item.enabled = false;
  return item;
}

// static
NativeMenuItem NativeMenuItem::Submenu(std::string label,
                                       std::vector<NativeMenuItem> children) {
  NativeMenuItem item;
  item.id = 0;
  item.label = std::move(label);
  item.enabled = !children.empty();
  item.submenu = std::move(children);
  return item;
}

namespace {

constexpr char kVaultKeychainService[] = "Velvy Vault Master Key";
constexpr char kVaultKeychainAccount[] = "Velvy";
constexpr size_t kVaultMasterKeyBytes = 32;

id g_control_release_monitor = nil;
NSMenu* __weak g_active_context_menu = nil;

NSWindow* ToNSWindow(gfx::NativeWindow window) {
  return window.GetNativeNSWindow();
}

NSMenu* BuildNSMenu(const std::vector<NativeMenuItem>& items,
                    VelvyMenuActionTarget* target) {
  NSMenu* menu = [[NSMenu alloc] initWithTitle:@""];
  menu.autoenablesItems = NO;
  for (const auto& entry : items) {
    if (entry.is_separator) {
      [menu addItem:[NSMenuItem separatorItem]];
      continue;
    }
    NSString* title = base::SysUTF8ToNSString(entry.label);
    NSMenuItem* mi = [[NSMenuItem alloc] initWithTitle:title
                                                action:nil
                                         keyEquivalent:@""];
    mi.enabled = entry.enabled ? YES : NO;
    mi.state = entry.checked ? NSControlStateValueOn : NSControlStateValueOff;
    if (!entry.submenu.empty()) {
      mi.submenu = BuildNSMenu(entry.submenu, target);
    } else if (entry.id > 0 && entry.enabled) {
      mi.tag = entry.id;
      mi.target = target;
      mi.action = @selector(onMenuItemSelected:);
    }
    [menu addItem:mi];
  }
  return menu;
}

}  // namespace

void ApplyVelvyWindowAppearance(gfx::NativeWindow window, bool dark_theme) {
  NSWindow* ns_window = ToNSWindow(window);
  if (!ns_window) {
    return;
  }
  ns_window.titlebarAppearsTransparent = YES;
  ns_window.titleVisibility = NSWindowTitleHidden;
  ns_window.styleMask |= NSWindowStyleMaskFullSizeContentView;
  NSAppearanceName name =
      dark_theme ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua;
  ns_window.appearance = [NSAppearance appearanceNamed:name];
}

void SetTrafficLightsVisible(gfx::NativeWindow window, bool visible) {
  NSWindow* ns_window = ToNSWindow(window);
  if (!ns_window) {
    return;
  }
  NSWindowButton buttons[] = {NSWindowCloseButton, NSWindowMiniaturizeButton,
                              NSWindowZoomButton};
  for (NSWindowButton btn : buttons) {
    NSButton* view = [ns_window standardWindowButton:btn];
    if (view) {
      [view setHidden:!visible];
    }
  }
}

int GetWindowOuterCornerRadius() {
  NSOperatingSystemVersion ver =
      [[NSProcessInfo processInfo] operatingSystemVersion];
  // macOS 26+ (Tahoe / 27+) uses 16pt window corners; macOS <=15 uses 12pt.
  return ver.majorVersion >= 26 ? 16 : 12;
}

bool ApplyAppIcon(const std::string& icon_id,
                  const base::FilePath& resources_dir) {
  std::string filename = "warm-sunset.png";
  if (icon_id == "velvet-ribbon") {
    filename = "velvet-ribbon.png";
  } else if (icon_id == "luminous-glass") {
    filename = "luminous-glass.png";
  }

  base::FilePath icon_path =
      resources_dir.Append("icons").Append(filename);
  if (!base::PathExists(icon_path)) {
    return false;
  }

  NSString* ns_path = base::SysUTF8ToNSString(icon_path.value());
  NSImage* img = [[NSImage alloc] initWithContentsOfFile:ns_path];
  if (!img) {
    return false;
  }
  [NSApp setApplicationIconImage:img];
  return true;
}

base::FilePath GetBundleResourcesDir() {
  NSString* res_path = [[NSBundle mainBundle] resourcePath];
  if (!res_path) {
    return base::FilePath();
  }
  return base::FilePath(base::SysNSStringToUTF8(res_path));
}

base::FilePath GetAppBundlePath() {
  NSString* bundle_path = [[NSBundle mainBundle] bundlePath];
  if (!bundle_path) {
    return base::FilePath();
  }
  return base::FilePath(base::SysNSStringToUTF8(bundle_path));
}

std::string GetAppBundleVersion() {
  id ver = [[[NSBundle mainBundle] infoDictionary]
      objectForKey:@"CFBundleShortVersionString"];
  if ([ver isKindOfClass:[NSString class]] && [(NSString*)ver length] > 0) {
    return base::SysNSStringToUTF8((NSString*)ver);
  }
  return "0.1.4";
}

bool CanSelfReplaceAppBundle(std::string* reason_out) {
  base::FilePath app = GetAppBundlePath();
  if (app.empty() || app.Extension() != ".app") {
    if (reason_out) *reason_out = "Running outside a packaged .app bundle.";
    return false;
  }
  base::FilePath parent = app.DirName();
  if (access(parent.value().c_str(), W_OK) != 0) {
    if (reason_out) {
      *reason_out = "App directory is not writable (" + parent.value() + ").";
    }
    return false;
  }
  return true;
}

bool SpawnSelfUpdateHelper(const base::FilePath& zip_path,
                           const base::FilePath& target_app_path,
                           std::string* error_out) {
  if (zip_path.empty() || target_app_path.empty()) {
    if (error_out) *error_out = "Invalid update archive or target bundle path.";
    return false;
  }
  auto shell_quote = [](const std::string& raw) {
    std::string out = "'";
    for (char c : raw) {
      if (c == '\'') {
        out += "'\\''";
      } else {
        out.push_back(c);
      }
    }
    out.push_back('\'');
    return out;
  };
  pid_t pid = getpid();
  NSString* script = [NSString
      stringWithFormat:
          @"PID=%d\n"
           "ZIP=%@\n"
           "TARGET=%@\n"
           "STAGE=$(mktemp -d /tmp/velvy-stage-XXXXXX)\n"
           "for i in $(seq 1 60); do kill -0 \"$PID\" 2>/dev/null || break; sleep 0.25; done\n"
           "ditto -x -k \"$ZIP\" \"$STAGE\" || exit 1\n"
           "NEW_APP=$(find \"$STAGE\" -maxdepth 2 -name '*.app' -print -quit)\n"
           "[ -d \"$NEW_APP\" ] || exit 1\n"
           "BACKUP=\"${TARGET}.bak.$$\"\n"
           "mv \"$TARGET\" \"$BACKUP\" && mv \"$NEW_APP\" \"$TARGET\" && rm -rf \"$BACKUP\" \"$STAGE\" \"$ZIP\"\n"
           "xattr -dr com.apple.quarantine \"$TARGET\" 2>/dev/null || true\n"
           "open \"$TARGET\"\n",
          pid,
          base::SysUTF8ToNSString(shell_quote(zip_path.value())),
          base::SysUTF8ToNSString(shell_quote(target_app_path.value()))];

  NSTask* task = [[NSTask alloc] init];
  task.executableURL = [NSURL fileURLWithPath:@"/bin/bash"];
  task.arguments = @[ @"-c", script ];
  NSError* err = nil;
  if (![task launchAndReturnError:&err]) {
    if (error_out) {
      *error_out = err && err.localizedDescription
                       ? base::SysNSStringToUTF8(err.localizedDescription)
                       : "Failed to launch update helper.";
    }
    return false;
  }
  return true;
}

bool IsSystemDarkMode() {
  NSAppearance* appearance = [NSApp effectiveAppearance];
  NSAppearanceName match = [appearance
      bestMatchFromAppearancesWithNames:@[
        NSAppearanceNameAqua, NSAppearanceNameDarkAqua
      ]];
  return [match isEqualToString:NSAppearanceNameDarkAqua];
}

int64_t GetProcessPhysicalFootprintKb(base::ProcessId pid) {
  if (pid <= 0) {
    return 0;
  }
  struct rusage_info_v4 info {};
  if (proc_pid_rusage(pid, RUSAGE_INFO_V4,
                      reinterpret_cast<rusage_info_t*>(&info)) != 0) {
    return 0;
  }
  return static_cast<int64_t>(info.ri_phys_footprint / 1024);
}

void CopyTextToClipboard(const std::string& text, bool concealed) {
  NSPasteboard* pb = [NSPasteboard generalPasteboard];
  [pb clearContents];
  NSString* str = base::SysUTF8ToNSString(text);
  if (!concealed) {
    [pb setString:str forType:NSPasteboardTypeString];
    return;
  }
  NSPasteboardItem* item = [[NSPasteboardItem alloc] init];
  [item setString:str forType:NSPasteboardTypeString];
  [item setData:[NSData data] forType:@"org.nspasteboard.ConcealedType"];
  [item setData:[NSData data] forType:@"org.nspasteboard.TransientType"];
  [pb writeObjects:@[ item ]];
}

void ClearClipboardIfMatches(const std::string& expected) {
  if (expected.empty()) {
    return;
  }
  NSPasteboard* pb = [NSPasteboard generalPasteboard];
  NSString* current = [pb stringForType:NSPasteboardTypeString];
  if (current && base::SysNSStringToUTF8(current) == expected) {
    [pb clearContents];
  }
}

void OpenExternalUrl(const std::string& url) {
  NSURL* ns_url = [NSURL URLWithString:base::SysUTF8ToNSString(url)];
  if (!ns_url) {
    return;
  }
  [[NSWorkspace sharedWorkspace] openURL:ns_url];
}

void OpenPathInSystem(const base::FilePath& path) {
  NSURL* ns_url =
      [NSURL fileURLWithPath:base::SysUTF8ToNSString(path.value())];
  if (ns_url) {
    [[NSWorkspace sharedWorkspace] openURL:ns_url];
  }
}

void RevealPathInFinder(const base::FilePath& path) {
  NSURL* ns_url =
      [NSURL fileURLWithPath:base::SysUTF8ToNSString(path.value())];
  if (ns_url) {
    [[NSWorkspace sharedWorkspace] activateFileViewerSelectingURLs:@[ ns_url ]];
  }
}

base::FilePath GetDefaultDownloadsDir() {
  NSArray<NSString*>* dirs = NSSearchPathForDirectoriesInDomains(
      NSDownloadsDirectory, NSUserDomainMask, YES);
  if ([dirs count] > 0) {
    return base::FilePath(base::SysNSStringToUTF8(dirs[0]));
  }
  return base::FilePath();
}

bool IsDefaultBrowser(bool force_refresh) {
  static base::TimeTicks last_checked;
  static bool cached_value = false;
  const base::TimeTicks now = base::TimeTicks::Now();
  if (!force_refresh && !last_checked.is_null() &&
      (now - last_checked) < base::Seconds(15)) {
    return cached_value;
  }
  last_checked = now;
  NSString* bundle_id = [[NSBundle mainBundle] bundleIdentifier];
  if (!bundle_id) {
    cached_value = false;
    return false;
  }
  NSURL* https_url = [NSURL URLWithString:@"https://example.com"];
  NSURL* app_url =
      [[NSWorkspace sharedWorkspace] URLForApplicationToOpenURL:https_url];
  if (!app_url) {
    cached_value = false;
    return false;
  }
  NSBundle* handler_bundle = [NSBundle bundleWithURL:app_url];
  NSString* handler_id = [handler_bundle bundleIdentifier];
  cached_value =
      handler_id &&
      [handler_id caseInsensitiveCompare:bundle_id] == NSOrderedSame;
  return cached_value;
}

bool SetAsDefaultBrowser() {
  NSString* bundle_id = [[NSBundle mainBundle] bundleIdentifier];
  if (!bundle_id) {
    return false;
  }
  CFStringRef cf_bundle = (__bridge CFStringRef)bundle_id;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
  OSStatus s1 = LSSetDefaultHandlerForURLScheme(CFSTR("http"), cf_bundle);
  OSStatus s2 = LSSetDefaultHandlerForURLScheme(CFSTR("https"), cf_bundle);
#pragma clang diagnostic pop
  IsDefaultBrowser(/*force_refresh=*/true);
  return s1 == noErr && s2 == noErr;
}

bool IsTouchIdAvailable(bool force_refresh) {
  static base::TimeTicks last_checked;
  static bool cached_value = false;
  const base::TimeTicks now = base::TimeTicks::Now();
  if (!force_refresh && !last_checked.is_null() &&
      (now - last_checked) < base::Seconds(15)) {
    return cached_value;
  }
  last_checked = now;
  LAContext* ctx = [[LAContext alloc] init];
  NSError* err = nil;
  cached_value =
      [ctx canEvaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics
                       error:&err] == YES;
  return cached_value;
}

void PromptTouchId(
    const std::string& reason,
    base::OnceCallback<void(bool ok, bool cancelled, std::string error)>
        callback) {
  auto task_runner = base::SequencedTaskRunner::GetCurrentDefault();
  LAContext* ctx = [[LAContext alloc] init];
  NSError* err = nil;

  // Prefer LAPolicyDeviceOwnerAuthentication so Macs with Touch ID present the
  // native Touch ID sheet first AND allow seamless macOS password fallback.
  LAPolicy policy = LAPolicyDeviceOwnerAuthentication;
  if (![ctx canEvaluatePolicy:policy error:&err]) {
    std::string msg = err && err.localizedDescription
                          ? base::SysNSStringToUTF8(err.localizedDescription)
                          : "macOS authentication is unavailable.";
    task_runner->PostTask(
        FROM_HERE,
        base::BindOnce(std::move(callback), false, false, std::move(msg)));
    return;
  }

  __block base::OnceCallback<void(bool, bool, std::string)> cb =
      std::move(callback);
  NSString* ns_reason = base::SysUTF8ToNSString(reason);
  [ctx evaluatePolicy:policy
      localizedReason:ns_reason
                reply:^(BOOL success, NSError* eval_error) {
                  bool ok = (success == YES);
                  bool cancelled = false;
                  std::string error_msg;
                  if (!ok && eval_error) {
                    NSInteger code = eval_error.code;
                    if (code == LAErrorUserCancel ||
                        code == LAErrorSystemCancel ||
                        code == LAErrorAppCancel) {
                      cancelled = true;
                      error_msg = "Touch ID authentication was cancelled.";
                    } else if (eval_error.localizedDescription) {
                      error_msg = base::SysNSStringToUTF8(
                          eval_error.localizedDescription);
                    } else {
                      error_msg = "Touch ID authentication failed.";
                    }
                  }
                  task_runner->PostTask(
                      FROM_HERE, base::BindOnce(std::move(cb), ok, cancelled,
                                                std::move(error_msg)));
                }];
}

bool LoadOrCreateVaultMasterKey(std::vector<uint8_t>* key_out,
                                std::string* error_out) {
  if (!key_out) {
    return false;
  }

  // Respect Chromium's standard `--use-mock-keychain` switch for isolated
  // automated tests without ever weakening normal user launches.
  if (base::CommandLine::ForCurrentProcess()->HasSwitch("use-mock-keychain")) {
    static constexpr std::array<uint8_t, kVaultMasterKeyBytes> kMockKey = {
        0x56, 0x65, 0x6c, 0x76, 0x79, 0x4d, 0x6f, 0x63, 0x6b, 0x56, 0x61,
        0x75, 0x6c, 0x74, 0x4b, 0x65, 0x79, 0x32, 0x30, 0x32, 0x36, 0x21,
        0x10, 0x21, 0x32, 0x43, 0x54, 0x65, 0x76, 0x87, 0x98, 0xa9};
    key_out->assign(kMockKey.begin(), kMockKey.end());
    return true;
  }

  auto& keychain = crypto::apple::KeychainV2::GetInstance();
  auto existing =
      keychain.FindGenericPassword(kVaultKeychainService, kVaultKeychainAccount);
  if (existing.has_value()) {
    if (existing->size() == kVaultMasterKeyBytes) {
      *key_out = std::move(*existing);
      return true;
    }
    if (error_out) {
      *error_out = "Keychain vault master key has unexpected size.";
    }
    return false;
  }

  if (existing.error() == errSecItemNotFound) {
    std::vector<uint8_t> fresh = base::RandBytesAsVector(kVaultMasterKeyBytes);
    OSStatus status = keychain.AddGenericPassword(
        kVaultKeychainService, kVaultKeychainAccount, fresh);
    if (status == noErr) {
      *key_out = std::move(fresh);
      return true;
    }
    if (error_out) {
      *error_out =
          "Unable to store vault encryption key in macOS Keychain (OSStatus " +
          std::to_string(static_cast<int>(status)) + ").";
    }
    return false;
  }

  if (error_out) {
    if (existing.error() == errSecUserCanceled ||
        existing.error() == errSecAuthFailed) {
      *error_out = "macOS Keychain access was denied or cancelled.";
    } else {
      *error_out = "macOS Keychain lookup failed (OSStatus " +
                   std::to_string(static_cast<int>(existing.error())) + ").";
    }
  }
  return false;
}

std::string PickDirectoryDialog(const std::string& title,
                                const std::string& default_path) {
  NSOpenPanel* panel = [NSOpenPanel openPanel];
  panel.canChooseFiles = NO;
  panel.canChooseDirectories = YES;
  panel.allowsMultipleSelection = NO;
  panel.canCreateDirectories = YES;
  if (!title.empty()) {
    panel.message = base::SysUTF8ToNSString(title);
  }
  if (!default_path.empty()) {
    panel.directoryURL =
        [NSURL fileURLWithPath:base::SysUTF8ToNSString(default_path)];
  }
  if ([panel runModal] == NSModalResponseOK && panel.URL) {
    return base::SysNSStringToUTF8(panel.URL.path);
  }
  return "";
}

std::string PickOpenFileDialog(const std::string& title,
                               const std::vector<std::string>& extensions) {
  NSOpenPanel* panel = [NSOpenPanel openPanel];
  panel.canChooseFiles = YES;
  panel.canChooseDirectories = NO;
  panel.allowsMultipleSelection = NO;
  if (!title.empty()) {
    panel.message = base::SysUTF8ToNSString(title);
  }
  if (!extensions.empty()) {
    NSMutableArray<UTType*>* types = [NSMutableArray array];
    for (const auto& ext : extensions) {
      UTType* ut =
          [UTType typeWithFilenameExtension:base::SysUTF8ToNSString(ext)];
      if (ut) {
        [types addObject:ut];
      }
    }
    if ([types count] > 0) {
      panel.allowedContentTypes = types;
    }
  }
  if ([panel runModal] == NSModalResponseOK && panel.URL) {
    return base::SysNSStringToUTF8(panel.URL.path);
  }
  return "";
}

std::string PickSaveFileDialog(const std::string& title,
                               const std::string& default_filename,
                               const std::string& extension) {
  NSSavePanel* panel = [NSSavePanel savePanel];
  if (!title.empty()) {
    panel.message = base::SysUTF8ToNSString(title);
  }
  if (!default_filename.empty()) {
    panel.nameFieldStringValue = base::SysUTF8ToNSString(default_filename);
  }
  if (!extension.empty()) {
    UTType* ut =
        [UTType typeWithFilenameExtension:base::SysUTF8ToNSString(extension)];
    if (ut) {
      panel.allowedContentTypes = @[ ut ];
    }
  }
  if ([panel runModal] == NSModalResponseOK && panel.URL) {
    return base::SysNSStringToUTF8(panel.URL.path);
  }
  return "";
}

void ShowNativeContextMenu(const std::vector<NativeMenuItem>& items,
                           base::OnceCallback<void(int)> on_select) {
  if (items.empty()) {
    return;
  }
  // Dispatch onto the next UI runloop turn so AppKit's modal menu tracking loop
  // never runs re-entrantly inside Chromium's WebUI/Mojo IPC stack.
  auto items_copy = items;
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE,
      base::BindOnce(
          [](std::vector<NativeMenuItem> menu_items,
             base::OnceCallback<void(int)> cb) {
            if (g_active_context_menu) {
              [g_active_context_menu cancelTrackingWithoutAnimation];
            }
            VelvyMenuActionTarget* target =
                [[VelvyMenuActionTarget alloc] init];
            NSMenu* menu = BuildNSMenu(menu_items, target);
            g_active_context_menu = menu;
            NSPoint loc = [NSEvent mouseLocation];
            [menu popUpMenuPositioningItem:nil atLocation:loc inView:nil];
            if (g_active_context_menu == menu) {
              g_active_context_menu = nil;
            }
            const int chosen_id = static_cast<int>(target.selectedTag);
            if (chosen_id > 0 && cb) {
              base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
                  FROM_HERE, base::BindOnce(std::move(cb), chosen_id));
            }
          },
          std::move(items_copy), std::move(on_select)));
}

void CancelActiveNativeContextMenu() {
  if (g_active_context_menu) {
    [g_active_context_menu cancelTrackingWithoutAnimation];
    g_active_context_menu = nil;
  }
}

void StartControlReleaseMonitor(base::OnceClosure on_release) {
  StopControlReleaseMonitor();
  // Only install the Control-release monitor when Control is physically held
  // (e.g. real Ctrl+Tab). Menu/programmatic triggers stay open until Enter/Esc.
  if (([NSEvent modifierFlags] & NSEventModifierFlagControl) == 0) {
    return;
  }

  auto task_runner = base::SequencedTaskRunner::GetCurrentDefault();
  __block base::OnceClosure cb = std::move(on_release);
  g_control_release_monitor = [NSEvent
      addLocalMonitorForEventsMatchingMask:NSEventMaskFlagsChanged
                                   handler:^NSEvent*(NSEvent* event) {
                                     if ((event.modifierFlags &
                                          NSEventModifierFlagControl) == 0) {
                                       StopControlReleaseMonitor();
                                       if (cb) {
                                         task_runner->PostTask(FROM_HERE,
                                                               std::move(cb));
                                       }
                                     }
                                     return event;
                                   }];
}

void StopControlReleaseMonitor() {
  if (g_control_release_monitor != nil) {
    [NSEvent removeMonitor:g_control_release_monitor];
    g_control_release_monitor = nil;
  }
}

}  // namespace velvy
