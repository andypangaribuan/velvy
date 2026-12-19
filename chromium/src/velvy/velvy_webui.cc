// Copyright (c) 2026 Velvy Browser. All rights reserved.

#include "velvy/host/velvy_webui.h"

#include <cstdlib>
#include <memory>
#include <string>
#include <utility>

#include "base/base_paths.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/memory/ref_counted_memory.h"
#include "base/path_service.h"
#include "base/strings/string_util.h"
#include "base/task/thread_pool.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/favicon_source.h"
#include "chrome/common/webui_url_constants.h"
#include "components/favicon_base/favicon_url_parser.h"
#include "content/public/browser/url_data_source.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/web_ui_data_source.h"
#include "content/public/common/url_constants.h"
#include "services/network/public/mojom/content_security_policy.mojom.h"
#include "velvy/host/velvy_mac_utils.h"
#include "velvy/host/velvy_webui_handler.h"

namespace velvy {

namespace {

base::FilePath ResolveUiRootDir() {
  if (const char* env_dir = std::getenv("VELVY_UI_DIR");
      env_dir && env_dir[0] != '\0') {
    base::FilePath candidate(env_dir);
    if (base::DirectoryExists(candidate)) {
      return base::MakeAbsoluteFilePath(candidate);
    }
  }

  // Production macOS bundle: Velvy.app/Contents/Resources/velvy-ui
  base::FilePath resources_dir = GetBundleResourcesDir();
  if (!resources_dir.empty()) {
    base::FilePath bundled = resources_dir.Append("velvy-ui");
    if (base::DirectoryExists(bundled)) {
      return base::MakeAbsoluteFilePath(bundled);
    }
  }

  // Dev fallback when running Chromium.app directly out of out/Release_arm64
  base::FilePath exe_dir;
  if (base::PathService::Get(base::DIR_EXE, &exe_dir)) {
    // exe_dir is typically .../out/Release_arm64/Chromium.app/Contents/MacOS
    base::FilePath cur = exe_dir;
    for (int i = 0; i < 8; ++i) {
      base::FilePath candidate = cur.Append("velvy").Append("ui");
      if (base::DirectoryExists(candidate)) {
        return base::MakeAbsoluteFilePath(candidate);
      }
      base::FilePath parent = cur.DirName();
      if (parent == cur) {
        break;
      }
      cur = parent;
    }
  }
  return base::FilePath();
}

std::string NormalizeRequestPath(const std::string& raw_path) {
  std::string clean = raw_path;
  const size_t q = clean.find_first_of("?#");
  if (q != std::string::npos) {
    clean = clean.substr(0, q);
  }
  while (!clean.empty() && clean.front() == '/') {
    clean.erase(clean.begin());
  }
  if (clean.empty() || clean == "shell" || clean == "shell/") {
    return "shell/index.html";
  }
  if (clean == "overlay" || clean == "overlay/") {
    return "overlay/index.html";
  }
  if (clean == "api-inspector" || clean == "api-inspector/") {
    return "api-inspector/index.html";
  }
  return clean;
}

bool IsSafeRelativePath(const std::string& rel) {
  if (rel.empty() || rel.find("..") != std::string::npos ||
      rel.find('\\') != std::string::npos ||
      rel.find('\0') != std::string::npos) {
    return false;
  }
  return true;
}

scoped_refptr<base::RefCountedMemory> ReadUiFileOnPool(
    const base::FilePath& ui_root,
    const std::string& rel_path) {
  if (ui_root.empty() || !IsSafeRelativePath(rel_path)) {
    return nullptr;
  }
  base::FilePath full = ui_root.AppendASCII(rel_path);
  base::FilePath canonical = base::MakeAbsoluteFilePath(full);
  if (canonical.empty() || !ui_root.IsParent(canonical)) {
    return nullptr;
  }
  std::string bytes;
  if (!base::ReadFileToString(canonical, &bytes)) {
    return nullptr;
  }
  return base::MakeRefCounted<base::RefCountedString>(std::move(bytes));
}

bool ShouldHandleVelvyUiRequest(const std::string& path) {
  return true;
}

void HandleVelvyUiRequest(
    const base::FilePath& ui_root,
    const std::string& raw_path,
    content::WebUIDataSource::GotDataCallback callback) {
  const std::string rel = NormalizeRequestPath(raw_path);
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
      base::BindOnce(&ReadUiFileOnPool, ui_root, rel), std::move(callback));
}

}  // namespace

VelvyWebUIConfig::VelvyWebUIConfig()
    : DefaultWebUIConfig(content::kChromeUIScheme, chrome::kChromeUIVelvyHost) {}

VelvyWebUI::VelvyWebUI(content::WebUI* web_ui)
    : content::WebUIController(web_ui) {
  content::WebUIDataSource* source = content::WebUIDataSource::CreateAndAdd(
      web_ui->GetWebContents()->GetBrowserContext(), chrome::kChromeUIVelvyHost);

  source->DisableTrustedTypesCSP();
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::DefaultSrc, "default-src 'self';");
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::ScriptSrc, "script-src 'self';");
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::StyleSrc,
      "style-src 'self' 'unsafe-inline';");
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::ImgSrc,
      "img-src 'self' data: chrome://favicon2;");
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::FontSrc, "font-src 'self' data:;");
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::ConnectSrc, "connect-src 'none';");
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::ObjectSrc, "object-src 'none';");

  const base::FilePath ui_root = ResolveUiRootDir();
  if (ui_root.empty()) {
    LOG(ERROR) << "[velvy-chromium] Could not locate velvy-ui bundle directory";
  }

  source->SetRequestFilter(
      base::BindRepeating(&ShouldHandleVelvyUiRequest),
      base::BindRepeating(&HandleVelvyUiRequest, ui_root));

  if (Profile* profile = Profile::FromWebUI(web_ui)) {
    content::URLDataSource::Add(
        profile, std::make_unique<FaviconSource>(
                     profile, chrome::FaviconUrlFormat::kFavicon2));
  }

  web_ui->AddMessageHandler(std::make_unique<VelvyWebUIHandler>());
}

VelvyWebUI::~VelvyWebUI() = default;

}  // namespace velvy
