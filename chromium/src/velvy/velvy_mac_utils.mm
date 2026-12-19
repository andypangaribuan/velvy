// Copyright (c) 2026 Velvy Browser. All rights reserved.

#include "velvy/host/velvy_mac_utils.h"

#import <AppKit/AppKit.h>
#include <Carbon/Carbon.h>
#import <CoreServices/CoreServices.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#include <libproc.h>
#include <sys/resource.h>
#include <unistd.h>

#include <array>
#include <cstring>
#include <map>
#include <memory>
#include <utility>

#include "base/apple/foundation_util.h"
#include "base/apple/scoped_cftyperef.h"
#include "base/command_line.h"
#include "base/files/file.h"
#include "base/files/file_enumerator.h"
#include "base/files/file_util.h"
#include "base/no_destructor.h"
#include "base/rand_util.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/sys_string_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "crypto/apple/keychain_v2.h"
#include "crypto/hash.h"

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
  const std::string& app_path = app.value();
  if (app_path.find("/AppTranslocation/") != std::string::npos) {
    if (reason_out) {
      *reason_out = "Move Velvy.app into /Applications to enable 1-click updates.";
    }
    return false;
  }
  if (base::StartsWith(app_path, "/Volumes/", base::CompareCase::SENSITIVE)) {
    if (reason_out) {
      *reason_out =
          "Velvy is running from a disk image — copy it to /Applications first.";
    }
    return false;
  }
  base::FilePath parent = app.DirName();
  if (access(parent.value().c_str(), W_OK) != 0 ||
      access(app_path.c_str(), W_OK) != 0) {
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
           "for i in $(seq 1 120); do kill -0 \"$PID\" 2>/dev/null || break; sleep 0.25; done\n"
           "if kill -0 \"$PID\" 2>/dev/null; then rm -rf \"$STAGE\"; exit 1; fi\n"
           "ditto -x -k \"$ZIP\" \"$STAGE\" || { rm -rf \"$STAGE\"; exit 1; }\n"
           "NEW_APP=$(find \"$STAGE\" -maxdepth 2 -name '*.app' -print -quit)\n"
           "[ -d \"$NEW_APP\" ] || { rm -rf \"$STAGE\"; exit 1; }\n"
           "BID=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' \"$NEW_APP/Contents/Info.plist\" 2>/dev/null || true)\n"
           "[ \"$BID\" = 'studio.supervise.velvy' ] || { rm -rf \"$STAGE\" \"$ZIP\"; exit 1; }\n"
           "BACKUP=\"${TARGET}.bak.$$\"\n"
           "mv \"$TARGET\" \"$BACKUP\" || { rm -rf \"$STAGE\" \"$ZIP\"; exit 1; }\n"
           "if ! mv \"$NEW_APP\" \"$TARGET\"; then mv \"$BACKUP\" \"$TARGET\" 2>/dev/null || true; rm -rf \"$STAGE\" \"$ZIP\"; exit 1; fi\n"
           "/usr/bin/xattr -dr com.apple.quarantine \"$TARGET\" 2>/dev/null || true\n"
           "/usr/bin/open -n \"$TARGET\"\n"
           "sleep 1; rm -rf \"$BACKUP\" \"$STAGE\" \"$ZIP\"\n",
          pid,
          base::SysUTF8ToNSString(shell_quote(zip_path.value())),
          base::SysUTF8ToNSString(shell_quote(target_app_path.value()))];

  NSTask* task = [[NSTask alloc] init];
  task.executableURL = [NSURL fileURLWithPath:@"/bin/bash"];
  task.arguments = @[ @"-c", script ];
  NSFileHandle* dev_null = [NSFileHandle fileHandleWithNullDevice];
  task.standardInput = dev_null;
  task.standardOutput = dev_null;
  task.standardError = dev_null;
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

bool SpawnSelfUpdateHelperFromStagedApp(const base::FilePath& staged_app_path,
                                        const base::FilePath& staging_dir,
                                        const base::FilePath& target_app_path,
                                        std::string* error_out) {
  if (staged_app_path.empty() || staging_dir.empty() ||
      target_app_path.empty()) {
    if (error_out) {
      *error_out = "Invalid staged app or target bundle path.";
    }
    return false;
  }

  // Pass all paths strictly as positional parameters ($1..$4), never
  // interpolated into shell source.
  NSString* script =
      @"set -u\n"
       "OLD_PID=\"$1\"\n"
       "TARGET=\"$2\"\n"
       "STAGED_APP=\"$3\"\n"
       "STAGING_DIR=\"$4\"\n"
       "BACKUP=\"${TARGET}.velvy-backup-${OLD_PID}\"\n"
       "for i in $(seq 1 150); do kill -0 \"$OLD_PID\" 2>/dev/null || break; sleep 0.2; done\n"
       "if kill -0 \"$OLD_PID\" 2>/dev/null; then exit 1; fi\n"
       "sleep 0.25\n"
       "[ -d \"$STAGED_APP\" ] || exit 1\n"
       "BID=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' \"$STAGED_APP/Contents/Info.plist\" 2>/dev/null || true)\n"
       "[ \"$BID\" = 'studio.supervise.velvy' ] || { rm -rf \"$STAGING_DIR\"; exit 1; }\n"
       "if [ -e \"$BACKUP\" ]; then rm -rf \"$BACKUP\" 2>/dev/null || true; fi\n"
       "mv \"$TARGET\" \"$BACKUP\" || { rm -rf \"$STAGING_DIR\"; exit 1; }\n"
       "if ! mv \"$STAGED_APP\" \"$TARGET\"; then mv \"$BACKUP\" \"$TARGET\" 2>/dev/null || true; rm -rf \"$STAGING_DIR\"; exit 1; fi\n"
       "/usr/bin/xattr -dr com.apple.quarantine \"$TARGET\" 2>/dev/null || true\n"
       "/usr/bin/open -n \"$TARGET\" 2>/dev/null || true\n"
       "sleep 1\n"
       "rm -rf \"$BACKUP\" \"$STAGING_DIR\" 2>/dev/null || true\n";

  NSTask* task = [[NSTask alloc] init];
  task.executableURL = [NSURL fileURLWithPath:@"/bin/sh"];
  task.arguments = @[
    @"-c", script, @"--", [NSString stringWithFormat:@"%d", getpid()],
    base::SysUTF8ToNSString(target_app_path.value()),
    base::SysUTF8ToNSString(staged_app_path.value()),
    base::SysUTF8ToNSString(staging_dir.value())
  ];
  NSFileHandle* dev_null = [NSFileHandle fileHandleWithNullDevice];
  task.standardInput = dev_null;
  task.standardOutput = dev_null;
  task.standardError = dev_null;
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

std::string PickLocalUpdatePackageDialog() {
  NSOpenPanel* panel = [NSOpenPanel openPanel];
  panel.canChooseFiles = YES;
  panel.canChooseDirectories = NO;
  panel.allowsMultipleSelection = NO;
  panel.treatsFilePackagesAsDirectories = NO;
  panel.message =
      @"Choose a local Velvy .zip archive, .dmg image, or Velvy.app bundle.";
  panel.prompt = @"Select Update";

  NSMutableArray<UTType*>* types = [NSMutableArray array];
  if (UTTypeZIP) {
    [types addObject:UTTypeZIP];
  }
  if (UTTypeApplicationBundle) {
    [types addObject:UTTypeApplicationBundle];
  }
  if (UTType* dmg_ut = [UTType typeWithFilenameExtension:@"dmg"]) {
    [types addObject:dmg_ut];
  }
  if ([types count] > 0) {
    panel.allowedContentTypes = types;
  }

  if ([panel runModal] == NSModalResponseOK && panel.URL) {
    return base::SysNSStringToUTF8(panel.URL.path);
  }
  return "";
}

bool ReadAppBundleMetadata(const base::FilePath& app_path,
                           std::string* bundle_id_out,
                           std::string* version_out,
                           std::string* executable_out) {
  @autoreleasepool {
    base::FilePath plist_path =
        app_path.Append("Contents").Append("Info.plist");
    NSDictionary* dict = [NSDictionary
        dictionaryWithContentsOfFile:base::SysUTF8ToNSString(
                                         plist_path.value())];
    if (![dict isKindOfClass:[NSDictionary class]]) {
      return false;
    }
    id bid = [dict objectForKey:@"CFBundleIdentifier"];
    id ver = [dict objectForKey:@"CFBundleShortVersionString"];
    id exec = [dict objectForKey:@"CFBundleExecutable"];
    if (bundle_id_out) {
      *bundle_id_out = [bid isKindOfClass:[NSString class]]
                           ? base::SysNSStringToUTF8((NSString*)bid)
                           : "";
    }
    if (version_out) {
      *version_out = [ver isKindOfClass:[NSString class]]
                         ? base::SysNSStringToUTF8((NSString*)ver)
                         : "";
    }
    if (executable_out) {
      *executable_out = [exec isKindOfClass:[NSString class]]
                            ? base::SysNSStringToUTF8((NSString*)exec)
                            : "";
    }
    return true;
  }
}

namespace {

bool RunMacSubprocess(NSString* executable,
                      NSArray<NSString*>* args,
                      std::string* error_out) {
  @autoreleasepool {
    NSTask* task = [[NSTask alloc] init];
    task.executableURL = [NSURL fileURLWithPath:executable];
    task.arguments = args;
    NSFileHandle* dev_null = [NSFileHandle fileHandleWithNullDevice];
    NSPipe* err_pipe = [NSPipe pipe];
    task.standardInput = dev_null;
    task.standardOutput = dev_null;
    task.standardError = err_pipe;

    NSError* launch_err = nil;
    if (![task launchAndReturnError:&launch_err]) {
      if (error_out) {
        *error_out =
            launch_err && launch_err.localizedDescription
                ? base::SysNSStringToUTF8(launch_err.localizedDescription)
                : "Failed to launch macOS helper process.";
      }
      return false;
    }
    [task waitUntilExit];
    if (task.terminationStatus != 0) {
      NSData* err_data = [[err_pipe fileHandleForReading] readDataToEndOfFile];
      NSString* err_str =
          err_data ? [[NSString alloc] initWithData:err_data
                                           encoding:NSUTF8StringEncoding]
                   : nil;
      if (error_out) {
        std::string msg = err_str ? base::SysNSStringToUTF8(err_str) : "";
        base::TrimWhitespaceASCII(msg, base::TRIM_ALL, &msg);
        *error_out = msg.empty() ? "Archive extraction or copy failed." : msg;
      }
      return false;
    }
    return true;
  }
}

base::FilePath FindExtractedAppBundleInDir(const base::FilePath& dir) {
  const base::FilePath abs_cur = base::MakeAbsoluteFilePath(GetAppBundlePath());
  auto is_valid_candidate = [&](const base::FilePath& p) -> bool {
    if (p.empty() || base::IsLink(p) || !base::DirectoryExists(p)) {
      return false;
    }
    if (!abs_cur.empty()) {
      base::FilePath abs_p = base::MakeAbsoluteFilePath(p);
      if (!abs_p.empty() && abs_p == abs_cur) {
        return false;
      }
    }
    return true;
  };

  base::FilePath direct = dir.Append("Velvy.app");
  if (is_valid_candidate(direct)) {
    return direct;
  }
  base::FileEnumerator e1(dir, false, base::FileEnumerator::DIRECTORIES);
  for (base::FilePath entry = e1.Next(); !entry.empty(); entry = e1.Next()) {
    // Skip symlinks (e.g. DMG `Applications -> /Applications` alias) so we
    // never traverse outside the extracted/mounted volume or match the running app!
    if (base::IsLink(entry)) {
      continue;
    }
    if (base::ToLowerASCII(entry.Extension()) == ".app") {
      if (is_valid_candidate(entry)) {
        return entry;
      }
      continue;
    }
    base::FilePath nested = entry.Append("Velvy.app");
    if (is_valid_candidate(nested)) {
      return nested;
    }
  }
  return base::FilePath();
}

bool ValidateVelvyBundle(const base::FilePath& app_path,
                         std::string* version_out,
                         std::string* error_out) {
  std::string bid, ver, exec;
  if (!ReadAppBundleMetadata(app_path, &bid, &ver, &exec)) {
    if (error_out) {
      *error_out = "Selected Velvy.app is missing Contents/Info.plist.";
    }
    return false;
  }
  if (bid != "studio.supervise.velvy") {
    if (error_out) {
      *error_out = "Unexpected bundle identifier (" +
                   (bid.empty() ? std::string("missing") : bid) +
                   ") — expected studio.supervise.velvy.";
    }
    return false;
  }
  if (exec.empty() || exec.find('/') != std::string::npos ||
      exec.find("..") != std::string::npos) {
    if (error_out) {
      *error_out = "Invalid CFBundleExecutable in Velvy.app.";
    }
    return false;
  }
  base::FilePath exe_path =
      app_path.Append("Contents").Append("MacOS").Append(exec);
  if (!base::PathExists(exe_path) || base::DirectoryExists(exe_path)) {
    if (error_out) {
      *error_out = "Velvy.app bundle is incomplete (missing Contents/MacOS/" +
                   exec + ").";
    }
    return false;
  }
  base::TrimWhitespaceASCII(ver, base::TRIM_ALL, &ver);
  if (ver.empty()) {
    if (error_out) {
      *error_out = "Velvy.app is missing CFBundleShortVersionString.";
    }
    return false;
  }
  if (version_out) {
    *version_out = ver;
  }
  return true;
}

bool ComputeFileSha256Hex(const base::FilePath& file_path,
                          std::string* sha256_out,
                          int64_t* size_out) {
  base::File f(file_path, base::File::FLAG_OPEN | base::File::FLAG_READ);
  if (!f.IsValid()) {
    return false;
  }
  const int64_t len = f.GetLength();
  if (len < 0) {
    return false;
  }
  std::array<uint8_t, crypto::hash::kSha256Size> digest{};
  if (!crypto::hash::HashFile(crypto::hash::kSha256, &f, digest)) {
    return false;
  }
  if (sha256_out) {
    *sha256_out = base::ToLowerASCII(base::HexEncode(digest));
  }
  if (size_out) {
    *size_out = len;
  }
  return true;
}

}  // namespace

bool StageLocalUpdatePackage(const base::FilePath& source_path,
                             const base::FilePath& staging_dir,
                             base::FilePath* staged_app_out,
                             std::string* version_out,
                             std::string* sha256_out,
                             int64_t* size_out,
                             std::string* error_out) {
  constexpr int64_t kMaxArchiveBytes = 512LL * 1024LL * 1024LL;
  if (source_path.empty() || !base::PathExists(source_path)) {
    if (error_out) *error_out = "Selected local update file was not found.";
    return false;
  }
  const std::string ext = base::ToLowerASCII(source_path.Extension());
  const bool is_zip = (ext == ".zip");
  const bool is_app = (ext == ".app");
  const bool is_dmg = (ext == ".dmg");
  if (!is_zip && !is_app && !is_dmg) {
    if (error_out) {
      *error_out =
          "Unsupported file type — choose a Velvy .zip, .dmg, or Velvy.app bundle.";
    }
    return false;
  }

  base::FilePath extract_dir = staging_dir.Append("extracted");
  if (!base::CreateDirectory(extract_dir)) {
    if (error_out) *error_out = "Failed to create temporary staging directory.";
    return false;
  }

  base::FilePath staged_app;
  std::string sha256_hex;
  int64_t file_size = 0;

  if (is_zip) {
    std::optional<int64_t> sz = base::GetFileSize(source_path);
    if (!sz.has_value() || *sz <= 0 || *sz > kMaxArchiveBytes) {
      if (error_out) {
        *error_out = "Selected .zip archive is invalid or exceeds 512 MB.";
      }
      return false;
    }
    if (!ComputeFileSha256Hex(source_path, &sha256_hex, &file_size)) {
      if (error_out) *error_out = "Failed to read selected .zip archive.";
      return false;
    }
    if (!RunMacSubprocess(
            @"/usr/bin/ditto",
            @[
              @"-x", @"-k", base::SysUTF8ToNSString(source_path.value()),
              base::SysUTF8ToNSString(extract_dir.value())
            ],
            error_out)) {
      return false;
    }
    staged_app = FindExtractedAppBundleInDir(extract_dir);
  } else if (is_app) {
    if (!base::DirectoryExists(source_path)) {
      if (error_out) {
        *error_out = "Selected .app path is not an application bundle.";
      }
      return false;
    }
    // Fail fast before copying if the selected bundle is not Velvy.
    std::string pre_ver;
    if (!ValidateVelvyBundle(source_path, &pre_ver, error_out)) {
      return false;
    }
    base::FilePath dest_app = extract_dir.Append("Velvy.app");
    if (!RunMacSubprocess(
            @"/usr/bin/ditto",
            @[
              base::SysUTF8ToNSString(source_path.value()),
              base::SysUTF8ToNSString(dest_app.value())
            ],
            error_out)) {
      return false;
    }
    staged_app = dest_app;
  } else if (is_dmg) {
    std::optional<int64_t> sz = base::GetFileSize(source_path);
    if (!sz.has_value() || *sz <= 0 || *sz > kMaxArchiveBytes) {
      if (error_out) {
        *error_out = "Selected .dmg image is invalid or exceeds 512 MB.";
      }
      return false;
    }
    if (!ComputeFileSha256Hex(source_path, &sha256_hex, &file_size)) {
      if (error_out) *error_out = "Failed to read selected .dmg image.";
      return false;
    }
    base::FilePath mount_dir = staging_dir.Append("dmg-mount");
    if (!base::CreateDirectory(mount_dir)) {
      if (error_out) *error_out = "Failed to create DMG mount directory.";
      return false;
    }
    if (!RunMacSubprocess(
            @"/usr/bin/hdiutil",
            @[
              @"attach", @"-nobrowse", @"-readonly", @"-mountpoint",
              base::SysUTF8ToNSString(mount_dir.value()),
              base::SysUTF8ToNSString(source_path.value())
            ],
            error_out)) {
      return false;
    }
    bool copy_ok = false;
    base::FilePath dmg_app = FindExtractedAppBundleInDir(mount_dir);
    if (dmg_app.empty()) {
      if (error_out) *error_out = "Disk image did not contain Velvy.app.";
    } else {
      std::string pre_ver;
      if (ValidateVelvyBundle(dmg_app, &pre_ver, error_out)) {
        base::FilePath dest_app = extract_dir.Append("Velvy.app");
        copy_ok = RunMacSubprocess(
            @"/usr/bin/ditto",
            @[
              base::SysUTF8ToNSString(dmg_app.value()),
              base::SysUTF8ToNSString(dest_app.value())
            ],
            error_out);
        if (copy_ok) {
          staged_app = dest_app;
        }
      }
    }
    std::string detach_err;
    RunMacSubprocess(
        @"/usr/bin/hdiutil",
        @[ @"detach", @"-force", base::SysUTF8ToNSString(mount_dir.value()) ],
        &detach_err);
    if (!copy_ok) {
      return false;
    }
  }

  if (staged_app.empty()) {
    if (error_out) {
      *error_out = "Selected local package did not contain Velvy.app.";
    }
    return false;
  }
  std::string verified_ver;
  if (!ValidateVelvyBundle(staged_app, &verified_ver, error_out)) {
    return false;
  }

  if (staged_app_out) *staged_app_out = staged_app;
  if (version_out) *version_out = verified_ver;
  if (sha256_out) *sha256_out = sha256_hex;
  if (size_out) *size_out = file_size;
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

namespace {

// Maps macOS Carbon hardware keyCode directly to canonical shortcut key tokens
// matching `src/shared/shortcuts.ts` so Option-modified chords (e.g. Opt+. ->
// '≥', Opt+T -> '†', Opt+W -> '∑') always resolve accurately.
std::string CanonicalKeyTokenForMacKeyCode(uint16_t key_code, NSEvent* event) {
  switch (key_code) {
    case kVK_ANSI_A: return "A";
    case kVK_ANSI_B: return "B";
    case kVK_ANSI_C: return "C";
    case kVK_ANSI_D: return "D";
    case kVK_ANSI_E: return "E";
    case kVK_ANSI_F: return "F";
    case kVK_ANSI_G: return "G";
    case kVK_ANSI_H: return "H";
    case kVK_ANSI_I: return "I";
    case kVK_ANSI_J: return "J";
    case kVK_ANSI_K: return "K";
    case kVK_ANSI_L: return "L";
    case kVK_ANSI_M: return "M";
    case kVK_ANSI_N: return "N";
    case kVK_ANSI_O: return "O";
    case kVK_ANSI_P: return "P";
    case kVK_ANSI_Q: return "Q";
    case kVK_ANSI_R: return "R";
    case kVK_ANSI_S: return "S";
    case kVK_ANSI_T: return "T";
    case kVK_ANSI_U: return "U";
    case kVK_ANSI_V: return "V";
    case kVK_ANSI_W: return "W";
    case kVK_ANSI_X: return "X";
    case kVK_ANSI_Y: return "Y";
    case kVK_ANSI_Z: return "Z";
    case kVK_ANSI_0:
    case kVK_ANSI_Keypad0: return "0";
    case kVK_ANSI_1:
    case kVK_ANSI_Keypad1: return "1";
    case kVK_ANSI_2:
    case kVK_ANSI_Keypad2: return "2";
    case kVK_ANSI_3:
    case kVK_ANSI_Keypad3: return "3";
    case kVK_ANSI_4:
    case kVK_ANSI_Keypad4: return "4";
    case kVK_ANSI_5:
    case kVK_ANSI_Keypad5: return "5";
    case kVK_ANSI_6:
    case kVK_ANSI_Keypad6: return "6";
    case kVK_ANSI_7:
    case kVK_ANSI_Keypad7: return "7";
    case kVK_ANSI_8:
    case kVK_ANSI_Keypad8: return "8";
    case kVK_ANSI_9:
    case kVK_ANSI_Keypad9: return "9";
    case kVK_ANSI_Period:
    case kVK_ANSI_KeypadDecimal: return ".";
    case kVK_ANSI_Comma: return ",";
    case kVK_ANSI_Slash:
    case kVK_ANSI_KeypadDivide: return "/";
    case kVK_ANSI_Backslash: return "\\";
    case kVK_ANSI_LeftBracket: return "[";
    case kVK_ANSI_RightBracket: return "]";
    case kVK_ANSI_Minus:
    case kVK_ANSI_KeypadMinus: return "-";
    case kVK_ANSI_Equal:
    case kVK_ANSI_KeypadPlus:
    case kVK_ANSI_KeypadEquals: return "=";
    case kVK_ANSI_Semicolon: return ";";
    case kVK_ANSI_Quote: return "'";
    case kVK_ANSI_Grave: return "`";
    case kVK_Tab: return "Tab";
    case kVK_Space: return "Space";
    case kVK_Return:
    case kVK_ANSI_KeypadEnter: return "Enter";
    case kVK_Delete: return "Backspace";
    case kVK_ForwardDelete: return "Delete";
    case kVK_Escape: return "Escape";
    case kVK_LeftArrow: return "ArrowLeft";
    case kVK_RightArrow: return "ArrowRight";
    case kVK_UpArrow: return "ArrowUp";
    case kVK_DownArrow: return "ArrowDown";
    case kVK_F1: return "F1";
    case kVK_F2: return "F2";
    case kVK_F3: return "F3";
    case kVK_F4: return "F4";
    case kVK_F5: return "F5";
    case kVK_F6: return "F6";
    case kVK_F7: return "F7";
    case kVK_F8: return "F8";
    case kVK_F9: return "F9";
    case kVK_F10: return "F10";
    case kVK_F11: return "F11";
    case kVK_F12: return "F12";
    default:
      break;
  }

  // Fallback for ISO/JIS keys not covered above.
  NSString* chars = [event charactersIgnoringModifiers];
  if (chars && [chars length] == 1) {
    unichar ch = [chars characterAtIndex:0];
    if (ch >= 'a' && ch <= 'z') {
      return std::string(1, static_cast<char>(ch - 'a' + 'A'));
    }
    if (ch >= 0x21 && ch <= 0x7E) {
      return std::string(1, static_cast<char>(ch));
    }
  }
  return "";
}

struct WindowKeyMonitorState {
  id __strong monitor = nil;
  base::RepeatingCallback<bool(const NativeKeyEventInfo&)> handler;
  bool alive = true;
};

std::map<uint64_t, std::shared_ptr<WindowKeyMonitorState>>&
GetWindowKeyMonitors() {
  static base::NoDestructor<
      std::map<uint64_t, std::shared_ptr<WindowKeyMonitorState>>>
      monitors;
  return *monitors;
}

uint64_t g_next_key_monitor_id = 1;

}  // namespace

uint64_t InstallWindowKeyMonitor(
    gfx::NativeWindow window,
    base::RepeatingCallback<bool(const NativeKeyEventInfo&)> handler) {
  NSWindow* ns_window = ToNSWindow(window);
  if (!ns_window || !handler) {
    return 0;
  }

  auto state = std::make_shared<WindowKeyMonitorState>();
  state->handler = std::move(handler);
  __weak NSWindow* weak_win = ns_window;

  state->monitor = [NSEvent
      addLocalMonitorForEventsMatchingMask:(NSEventMaskKeyDown |
                                            NSEventMaskFlagsChanged)
                                   handler:^NSEvent*(NSEvent* event) {
                                     if (!state->alive) {
                                       return event;
                                     }
                                     NSWindow* target_win = weak_win;
                                     if (!target_win) {
                                       return event;
                                     }
                                     // Never hijack native macOS file pickers,
                                     // sheets, or active NSMenu context menus.
                                     if ([NSApp modalWindow] != nil ||
                                         g_active_context_menu != nil) {
                                       return event;
                                     }

                                     const NSEventType type = [event type];
                                     if (type == NSEventTypeKeyDown) {
                                       NSWindow* ev_win = [event window];
                                       if (ev_win != nil) {
                                         if (ev_win != target_win) {
                                           return event;
                                         }
                                       } else if ([NSApp keyWindow] !=
                                                  target_win) {
                                         return event;
                                       }
                                     } else if (type ==
                                                NSEventTypeFlagsChanged) {
                                       if ([NSApp keyWindow] != target_win) {
                                         return event;
                                       }
                                     } else {
                                       return event;
                                     }

                                     const NSEventModifierFlags mods =
                                         [event modifierFlags];
                                     NativeKeyEventInfo info;
                                     info.is_flags_changed =
                                         (type == NSEventTypeFlagsChanged);
                                     info.is_repeat =
                                         !info.is_flags_changed &&
                                         ([event isARepeat] == YES);
                                     info.cmd =
                                         (mods & NSEventModifierFlagCommand) !=
                                         0;
                                     info.ctrl =
                                         (mods & NSEventModifierFlagControl) !=
                                         0;
                                     info.opt =
                                         (mods & NSEventModifierFlagOption) !=
                                         0;
                                     info.shift =
                                         (mods & NSEventModifierFlagShift) != 0;
                                     info.key_code = [event keyCode];
                                     if (!info.is_flags_changed) {
                                       info.key_token =
                                           CanonicalKeyTokenForMacKeyCode(
                                               info.key_code, event);
                                     }

                                     auto cb = state->handler;
                                     if (cb && cb.Run(info)) {
                                       return nil;
                                     }
                                     return event;
                                   }];

  const uint64_t id = g_next_key_monitor_id++;
  GetWindowKeyMonitors()[id] = std::move(state);
  return id;
}

void RemoveWindowKeyMonitor(uint64_t monitor_id) {
  if (monitor_id == 0) {
    return;
  }
  auto& map = GetWindowKeyMonitors();
  auto it = map.find(monitor_id);
  if (it == map.end()) {
    return;
  }
  auto state = std::move(it->second);
  map.erase(it);
  if (state) {
    state->alive = false;
    if (state->monitor != nil) {
      [NSEvent removeMonitor:state->monitor];
      state->monitor = nil;
    }
    state->handler.Reset();
  }
}

WindowCursorState GetWindowCursorState(gfx::NativeWindow window) {
  WindowCursorState out;
  NSWindow* ns_window = ToNSWindow(window);
  if (!ns_window) {
    return out;
  }
  out.valid = true;
  out.visible = ([ns_window isVisible] == YES);
  out.miniaturized = ([ns_window isMiniaturized] == YES);
  out.is_key = ([ns_window isKeyWindow] == YES);
  out.context_menu_open = (g_active_context_menu != nil);

  NSView* content_view = [ns_window contentView];
  NSRect content_bounds =
      content_view ? [content_view bounds]
                   : [ns_window contentRectForFrameRect:[ns_window frame]];
  out.width = static_cast<double>(content_bounds.size.width);
  out.height = static_cast<double>(content_bounds.size.height);

  NSPoint screen_pt = [NSEvent mouseLocation];
  NSPoint win_pt = [ns_window convertPointFromScreen:screen_pt];
  NSPoint view_pt =
      content_view ? [content_view convertPoint:win_pt fromView:nil] : win_pt;
  out.cursor_x = static_cast<double>(view_pt.x);
  // Convert AppKit bottom-left origin to Chromium DIP top-left origin.
  out.cursor_y =
      content_view && [content_view isFlipped]
          ? static_cast<double>(view_pt.y)
          : static_cast<double>(content_bounds.size.height - view_pt.y);
  return out;
}

bool IsNativeContextMenuOpen() {
  return g_active_context_menu != nil;
}

}  // namespace velvy
