// Copyright (c) 2026 Velvy Browser. All rights reserved.

#include "velvy/host/velvy_updater.h"

#include <algorithm>
#include <array>
#include <cstdlib>
#include <unordered_map>
#include <utility>

#include "base/files/file.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/path_service.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/task/thread_pool.h"
#include "components/version_info/version_info.h"
#include "crypto/hash.h"
#include "net/base/load_flags.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "url/gurl.h"
#include "v8/include/v8-version-string.h"
#include "velvy/host/velvy_config_store.h"
#include "velvy/host/velvy_mac_utils.h"

namespace velvy {

namespace {

constexpr char kGitHubReleasesPage[] =
    "https://github.com/andypangaribuan/velvy/releases";
constexpr char kLatestManifestUrl[] =
    "https://github.com/andypangaribuan/velvy/releases/latest/download/latest.json";
constexpr char kGitHubApiLatestUrl[] =
    "https://api.github.com/repos/andypangaribuan/velvy/releases/latest";
constexpr char kChromiumVersionApiUrl[] =
    "https://versionhistory.googleapis.com/v1/chrome/platforms/mac_arm64/channels/stable/versions?pageSize=1";
constexpr char kChromiumDashVersionApiPrefix[] =
    "https://chromiumdash.appspot.com/fetch_version?version=";
constexpr char kNpmRegistryPrefix[] = "https://registry.npmjs.org/";
constexpr char kNodeJsLatestShasumsUrl[] =
    "https://nodejs.org/dist/latest/SHASUMS256.txt";

std::string CleanVersionString(std::string raw) {
  base::TrimWhitespaceASCII(raw, base::TRIM_ALL, &raw);
  if (!raw.empty() && (raw[0] == 'v' || raw[0] == 'V')) {
    raw.erase(0, 1);
  }
  size_t sp = raw.find(' ');
  if (sp != std::string::npos) raw = raw.substr(0, sp);
  return raw;
}

bool IsSafeNpmPackageName(const std::string& pkg) {
  if (pkg.empty() || pkg.size() > 160 || pkg.find("..") != std::string::npos) {
    return false;
  }
  for (char c : pkg) {
    const bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                    (c >= '0' && c <= '9') || c == '@' || c == '/' ||
                    c == '-' || c == '_' || c == '.';
    if (!ok) return false;
  }
  return true;
}

std::string ParseNodeVersionFromShasums(const std::string& body) {
  const std::string needle = "node-v";
  size_t pos = body.find(needle);
  while (pos != std::string::npos) {
    size_t start = pos + needle.size();
    size_t end = start;
    while (end < body.size() &&
           ((body[end] >= '0' && body[end] <= '9') || body[end] == '.')) {
      ++end;
    }
    if (end > start && end < body.size() && body[end] == '-') {
      std::string ver = body.substr(start, end - start);
      if (ver.find('.') != std::string::npos) {
        return ver;
      }
    }
    pos = body.find(needle, start);
  }
  return "";
}

base::FilePath ResolveTechStackManifestPath() {
  if (const char* env_dir = std::getenv("VELVY_UI_DIR");
      env_dir && env_dir[0] != '\0') {
    base::FilePath candidate =
        base::FilePath(env_dir).Append("tech-stack.json");
    if (base::PathExists(candidate)) {
      return candidate;
    }
  }
  base::FilePath resources_dir = GetBundleResourcesDir();
  if (!resources_dir.empty()) {
    base::FilePath bundled =
        resources_dir.Append("velvy-ui").Append("tech-stack.json");
    if (base::PathExists(bundled)) {
      return bundled;
    }
  }
  base::FilePath exe_dir;
  if (base::PathService::Get(base::DIR_EXE, &exe_dir)) {
    base::FilePath cur = exe_dir;
    for (int i = 0; i < 8; ++i) {
      base::FilePath candidate =
          cur.Append("velvy").Append("ui").Append("tech-stack.json");
      if (base::PathExists(candidate)) {
        return candidate;
      }
      base::FilePath parent = cur.DirName();
      if (parent == cur) break;
      cur = parent;
    }
  }
  return base::FilePath();
}

bool IsValidSha256Hex(const std::string& raw) {
  if (raw.size() != 64) return false;
  for (char c : raw) {
    const bool hex = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') ||
                     (c >= 'A' && c <= 'F');
    if (!hex) return false;
  }
  return true;
}

bool IsSafeVersionString(const std::string& raw) {
  if (raw.empty() || raw.size() > 64 || raw.find("..") != std::string::npos) {
    return false;
  }
  for (char c : raw) {
    const bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') ||
                    (c >= 'A' && c <= 'Z') || c == '.' || c == '-' ||
                    c == '+' || c == '_';
    if (!ok) return false;
  }
  return true;
}

bool IsTrustedReleaseDownloadUrl(const std::string& raw) {
  GURL u(raw);
  if (!u.is_valid() || !u.SchemeIs("https")) return false;
  const std::string h = base::ToLowerASCII(u.host());
  if (h == "github.com") {
    return base::StartsWith(u.path(), "/andypangaribuan/velvy/releases/",
                            base::CompareCase::INSENSITIVE_ASCII);
  }
  return h == "objects.githubusercontent.com" ||
         h == "release-assets.githubusercontent.com";
}

std::string ComputeStreamingSha256Hex(const base::FilePath& file_path) {
  base::File f(file_path, base::File::FLAG_OPEN | base::File::FLAG_READ);
  if (!f.IsValid()) {
    return "";
  }
  std::array<uint8_t, crypto::hash::kSha256Size> digest{};
  if (!crypto::hash::HashFile(crypto::hash::kSha256, &f, digest)) {
    return "";
  }
  return base::ToLowerASCII(base::HexEncode(digest));
}

}  // namespace

// static
VelvyUpdater* VelvyUpdater::GetInstance() {
  static base::NoDestructor<VelvyUpdater> instance;
  return instance.get();
}

VelvyUpdater::VelvyUpdater() {
  LoadTechLibrariesFromDisk();
}
VelvyUpdater::~VelvyUpdater() {
  if (!installing_update_) {
    CleanupDownloadedZip();
    CleanupStagedDir();
  }
}

void VelvyUpdater::ResolvePendingCheckCallback() {
  if (pending_check_callback_) {
    auto cb = std::move(pending_check_callback_);
    std::move(cb).Run(BuildStateDict());
  }
}

void VelvyUpdater::ResolvePendingDownloadCallback() {
  if (pending_download_callback_) {
    auto cb = std::move(pending_download_callback_);
    std::move(cb).Run(BuildStateDict());
  }
}

void VelvyUpdater::CleanupDownloadedZip() {
  if (!downloaded_zip_path_.empty()) {
    base::DeleteFile(downloaded_zip_path_);
    downloaded_zip_path_.clear();
  }
  if (!downloaded_zip_dir_.empty()) {
    base::DeletePathRecursively(downloaded_zip_dir_);
    downloaded_zip_dir_.clear();
  }
}

void VelvyUpdater::CleanupStagedDir() {
  if (!staged_dir_.empty()) {
    base::DeletePathRecursively(staged_dir_);
    staged_dir_.clear();
  }
  staged_app_path_.clear();
}

void VelvyUpdater::SetChangeObserver(base::RepeatingClosure on_change) {
  on_change_ = std::move(on_change);
}

void VelvyUpdater::NotifyChanged() {
  if (on_change_) on_change_.Run();
}

// static
int VelvyUpdater::CompareSemVer(const std::string& raw_a,
                                const std::string& raw_b) {
  auto parse = [](std::string s) {
    base::TrimWhitespaceASCII(s, base::TRIM_ALL, &s);
    if (!s.empty() && (s[0] == 'v' || s[0] == 'V')) s.erase(0, 1);
    size_t cut = s.find_first_of("-+ ");
    if (cut != std::string::npos) s = s.substr(0, cut);
    auto parts = base::SplitString(s, ".", base::TRIM_WHITESPACE,
                                   base::SPLIT_WANT_NONEMPTY);
    std::vector<int> nums;
    nums.reserve(std::max<size_t>(parts.size(), 3));
    for (const auto& part : parts) {
      int v = 0;
      base::StringToInt(part, &v);
      nums.push_back(v);
    }
    return nums;
  };
  auto a = parse(raw_a);
  auto b = parse(raw_b);
  const size_t n = std::max(a.size(), b.size());
  for (size_t i = 0; i < n; ++i) {
    const int ai = i < a.size() ? a[i] : 0;
    const int bi = i < b.size() ? b[i] : 0;
    if (ai != bi) return ai > bi ? 1 : -1;
  }
  return 0;
}

std::string VelvyUpdater::GetReleasePageUrl(bool prefer_dmg) const {
  if (available_.has_value()) {
    if (prefer_dmg && !available_->dmg_url.empty()) {
      return available_->dmg_url;
    }
    if (!available_->release_url.empty()) {
      return available_->release_url;
    }
  }
  return kGitHubReleasesPage;
}

base::DictValue VelvyUpdater::BuildStateDict() const {
  base::DictValue u;
  u.Set("status", status_);
  u.Set("currentVersion", GetAppBundleVersion());
  if (!checked_at_.empty()) u.Set("checkedAt", checked_at_);
  else u.Set("checkedAt", base::Value());

  if (available_.has_value()) {
    base::DictValue a;
    a.Set("version", available_->version);
    if (!available_->published_at.empty()) a.Set("publishedAt", available_->published_at);
    else a.Set("publishedAt", base::Value());
    a.Set("notes", available_->notes);
    a.Set("releaseUrl", available_->release_url);
    if (!available_->zip_url.empty()) a.Set("zipUrl", available_->zip_url);
    else a.Set("zipUrl", base::Value());
    if (!available_->dmg_url.empty()) a.Set("dmgUrl", available_->dmg_url);
    else a.Set("dmgUrl", base::Value());
    if (!available_->sha256.empty()) a.Set("sha256", available_->sha256);
    else a.Set("sha256", base::Value());
    if (available_->size > 0) a.Set("size", static_cast<double>(available_->size));
    else a.Set("size", base::Value());
    a.Set("canAutoInstall", available_->can_auto_install);
    u.Set("available", std::move(a));
  } else {
    u.Set("available", base::Value());
  }

  u.Set("progress", progress_);
  u.Set("downloadedBytes", static_cast<double>(downloaded_bytes_));
  u.Set("totalBytes", static_cast<double>(total_bytes_));
  if (!error_.empty()) u.Set("error", error_);
  else u.Set("error", base::Value());

  std::string reason;
  const bool can_replace = CanSelfReplaceAppBundle(&reason);
  u.Set("canSelfReplace", can_replace);
  base::FilePath bundle = GetAppBundlePath();
  if (!bundle.empty()) u.Set("installTargetPath", bundle.value());
  else u.Set("installTargetPath", base::Value());
  if (!reason.empty()) u.Set("fallbackReason", reason);
  else u.Set("fallbackReason", base::Value());
  return u;
}

void VelvyUpdater::CheckForUpdates(
    scoped_refptr<network::SharedURLLoaderFactory> loader_factory,
    base::OnceCallback<void(base::DictValue)> callback) {
  if (!loader_factory) {
    status_ = "error";
    error_ = "Network loader unavailable.";
    if (callback) std::move(callback).Run(BuildStateDict());
    return;
  }
  if (status_ == "downloading" || status_ == "verifying" ||
      status_ == "ready" || status_ == "installing") {
    if (callback) std::move(callback).Run(BuildStateDict());
    return;
  }
  manifest_loader_.reset();
  ResolvePendingCheckCallback();
  pending_check_callback_ = std::move(callback);

  status_ = "checking";
  error_.clear();
  NotifyChanged();

  auto req = std::make_unique<network::ResourceRequest>();
  req->url = GURL(kLatestManifestUrl);
  req->method = "GET";
  req->credentials_mode = network::mojom::CredentialsMode::kOmit;
  req->load_flags = net::LOAD_BYPASS_CACHE | net::LOAD_DISABLE_CACHE;
  req->headers.SetHeader("Accept", "application/json");
  req->headers.SetHeader("Cache-Control", "no-cache, no-store, max-age=0");
  req->headers.SetHeader("Pragma", "no-cache");
  req->headers.SetHeader("User-Agent", "Velvy/" + GetAppBundleVersion());

  manifest_loader_ = network::SimpleURLLoader::Create(
      std::move(req), MISSING_TRAFFIC_ANNOTATION);
  manifest_loader_->SetTimeoutDuration(base::Seconds(12));
  auto* raw_factory = loader_factory.get();
  manifest_loader_->DownloadToString(
      raw_factory,
      base::BindOnce(&VelvyUpdater::OnManifestFetched, base::Unretained(this),
                     std::move(loader_factory), /*allow_api_fallback=*/true),
      512 * 1024);
}

void VelvyUpdater::OnManifestFetched(
    scoped_refptr<network::SharedURLLoaderFactory> loader_factory,
    bool allow_api_fallback,
    std::optional<std::string> body) {
  manifest_loader_.reset();
  checked_at_ = VelvyConfigStore::CurrentIsoTimestamp();

  if (!body.has_value() || body->empty()) {
    if (allow_api_fallback && loader_factory) {
      FetchGithubApiFallback(std::move(loader_factory),
                             /*manifest_failed=*/true);
      return;
    }
    status_ = "error";
    available_.reset();
    error_ = "Could not reach GitHub Releases. Please check your connection.";
    NotifyChanged();
    ResolvePendingCheckCallback();
    return;
  }

  auto parsed = base::JSONReader::ReadDict(
      *body, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
  if (!parsed.has_value()) {
    if (allow_api_fallback && loader_factory) {
      FetchGithubApiFallback(std::move(loader_factory),
                             /*manifest_failed=*/true);
      return;
    }
    status_ = "error";
    error_ = "Invalid update manifest returned from GitHub Releases.";
    NotifyChanged();
    ResolvePendingCheckCallback();
    return;
  }

  const std::string* ver = parsed->FindString("version");
  if (!ver || ver->empty() || !IsSafeVersionString(*ver)) {
    if (allow_api_fallback && loader_factory) {
      FetchGithubApiFallback(std::move(loader_factory),
                             /*manifest_failed=*/true);
      return;
    }
    status_ = "up-to-date";
    available_.reset();
    error_.clear();
    NotifyChanged();
    ResolvePendingCheckCallback();
    return;
  }

  const std::string cur = GetAppBundleVersion();
  if (CompareSemVer(*ver, cur) > 0) {
    // Support both nested `arm64: { zipUrl, dmgUrl, sha256, size }` (canonical
    // latest.json generated by scripts/generate-release-manifest.mjs) and flat
    // top-level fields.
    const base::DictValue* arch = parsed->FindDict("arm64");
    auto find_str = [&](const char* key) -> const std::string* {
      if (arch) {
        if (const auto* s = arch->FindString(key)) return s;
      }
      return parsed->FindString(key);
    };
    auto find_double = [&](const char* key) -> std::optional<double> {
      if (arch) {
        if (auto v = arch->FindDouble(key); v.has_value()) return v;
      }
      return parsed->FindDouble(key);
    };

    AvailableRelease rel;
    rel.version = *ver;
    if (const auto* s = parsed->FindString("publishedAt")) rel.published_at = *s;
    if (const auto* s = parsed->FindString("notes")) rel.notes = *s;
    if (const auto* s = parsed->FindString("releaseUrl");
        s && !s->empty() &&
        base::StartsWith(*s, kGitHubReleasesPage,
                         base::CompareCase::SENSITIVE)) {
      rel.release_url = *s;
    } else {
      rel.release_url = kGitHubReleasesPage;
    }
    if (const auto* s = find_str("zipUrl");
        s && IsTrustedReleaseDownloadUrl(*s)) {
      rel.zip_url = *s;
    }
    if (const auto* s = find_str("dmgUrl");
        s && IsTrustedReleaseDownloadUrl(*s)) {
      rel.dmg_url = *s;
    }
    if (const auto* s = find_str("sha256"); s && IsValidSha256Hex(*s)) {
      rel.sha256 = base::ToLowerASCII(*s);
    }
    if (auto sz = find_double("size"); sz.has_value() && *sz > 0) {
      rel.size = static_cast<int64_t>(*sz);
    }
    const bool can_replace = CanSelfReplaceAppBundle(nullptr);
    rel.can_auto_install =
        can_replace && !rel.zip_url.empty() && IsValidSha256Hex(rel.sha256);
    available_ = std::move(rel);
    status_ = "available";
    error_.clear();
    NotifyChanged();
    ResolvePendingCheckCallback();
    return;
  }

  // If latest.json reports <= currentVersion, cross-check the live GitHub
  // Releases API once so fresh releases aren't hidden by GitHub's /latest
  // redirect edge cache.
  if (allow_api_fallback && loader_factory) {
    FetchGithubApiFallback(std::move(loader_factory), /*manifest_failed=*/false);
    return;
  }

  available_.reset();
  status_ = "up-to-date";
  error_.clear();
  NotifyChanged();
  ResolvePendingCheckCallback();
}

void VelvyUpdater::FetchGithubApiFallback(
    scoped_refptr<network::SharedURLLoaderFactory> loader_factory,
    bool manifest_failed) {
  auto req = std::make_unique<network::ResourceRequest>();
  req->url = GURL(kGitHubApiLatestUrl);
  req->method = "GET";
  req->credentials_mode = network::mojom::CredentialsMode::kOmit;
  req->load_flags = net::LOAD_BYPASS_CACHE | net::LOAD_DISABLE_CACHE;
  req->headers.SetHeader("Accept", "application/vnd.github+json");
  req->headers.SetHeader("Cache-Control", "no-cache, no-store, max-age=0");
  req->headers.SetHeader("User-Agent", "Velvy/" + GetAppBundleVersion());

  manifest_loader_ = network::SimpleURLLoader::Create(
      std::move(req), MISSING_TRAFFIC_ANNOTATION);
  manifest_loader_->SetTimeoutDuration(base::Seconds(12));
  manifest_loader_->SetAllowHttpErrorResults(true);
  auto* raw_factory = loader_factory.get();
  manifest_loader_->DownloadToString(
      raw_factory,
      base::BindOnce(&VelvyUpdater::OnGithubApiFetched, base::Unretained(this),
                     std::move(loader_factory), manifest_failed),
      512 * 1024);
}

void VelvyUpdater::OnGithubApiFetched(
    scoped_refptr<network::SharedURLLoaderFactory> loader_factory,
    bool manifest_failed,
    std::optional<std::string> body) {
  int http_code = 0;
  if (manifest_loader_ && manifest_loader_->ResponseInfo() &&
      manifest_loader_->ResponseInfo()->headers) {
    http_code = manifest_loader_->ResponseInfo()->headers->response_code();
  }
  manifest_loader_.reset();
  checked_at_ = VelvyConfigStore::CurrentIsoTimestamp();

  if (http_code == 404) {
    available_.reset();
    status_ = "up-to-date";
    error_.clear();
    NotifyChanged();
    ResolvePendingCheckCallback();
    return;
  }

  if (!body.has_value() || body->empty() || http_code < 200 ||
      http_code >= 300) {
    if (manifest_failed) {
      status_ = "error";
      available_.reset();
      error_ = http_code > 0
                   ? "GitHub Releases returned HTTP " +
                         base::NumberToString(http_code) + "."
                   : "Could not reach GitHub Releases. Please check your connection.";
    } else {
      status_ = "up-to-date";
      available_.reset();
      error_.clear();
    }
    NotifyChanged();
    ResolvePendingCheckCallback();
    return;
  }

  auto parsed = base::JSONReader::ReadDict(
      *body, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
  if (!parsed.has_value()) {
    status_ = manifest_failed ? "error" : "up-to-date";
    available_.reset();
    if (manifest_failed) {
      error_ = "Invalid response from GitHub Releases API.";
    } else {
      error_.clear();
    }
    NotifyChanged();
    ResolvePendingCheckCallback();
    return;
  }

  const std::string* tag = parsed->FindString("tag_name");
  if (!tag || tag->empty()) {
    available_.reset();
    status_ = "up-to-date";
    error_.clear();
    NotifyChanged();
    ResolvePendingCheckCallback();
    return;
  }

  std::string ver = *tag;
  if (!ver.empty() && (ver[0] == 'v' || ver[0] == 'V')) ver.erase(0, 1);

  const std::string cur = GetAppBundleVersion();
  if (!IsSafeVersionString(ver) || CompareSemVer(ver, cur) <= 0) {
    available_.reset();
    status_ = "up-to-date";
    error_.clear();
    NotifyChanged();
    ResolvePendingCheckCallback();
    return;
  }

  // If the newer GitHub Release includes a `latest.json` asset, fetch THAT
  // exact tag's manifest directly (bypasses /releases/latest redirect lag AND
  // gives us the exact SHA-256 digest for 1-click auto-install!).
  std::string tag_manifest_url;
  std::string zip_url;
  std::string dmg_url;
  int64_t zip_size = 0;
  if (const auto* assets = parsed->FindList("assets")) {
    for (const auto& item : *assets) {
      if (!item.is_dict()) continue;
      const auto& d = item.GetDict();
      const auto* name = d.FindString("name");
      const auto* url = d.FindString("browser_download_url");
      if (!name || !url || !IsTrustedReleaseDownloadUrl(*url)) continue;
      const std::string lower = base::ToLowerASCII(*name);
      if (lower == "latest.json") {
        tag_manifest_url = *url;
      } else if (base::EndsWith(lower, "arm64.zip")) {
        zip_url = *url;
        if (auto sz = d.FindDouble("size"); sz.has_value() && *sz > 0) {
          zip_size = static_cast<int64_t>(*sz);
        }
      } else if (base::EndsWith(lower, "arm64.dmg")) {
        dmg_url = *url;
      }
    }
  }

  if (!tag_manifest_url.empty() && loader_factory) {
    auto req = std::make_unique<network::ResourceRequest>();
    req->url = GURL(tag_manifest_url);
    req->method = "GET";
    req->credentials_mode = network::mojom::CredentialsMode::kOmit;
    req->load_flags = net::LOAD_BYPASS_CACHE | net::LOAD_DISABLE_CACHE;
    req->headers.SetHeader("Accept", "application/json");
    req->headers.SetHeader("Cache-Control", "no-cache, no-store, max-age=0");
    req->headers.SetHeader("User-Agent", "Velvy/" + GetAppBundleVersion());

    manifest_loader_ = network::SimpleURLLoader::Create(
        std::move(req), MISSING_TRAFFIC_ANNOTATION);
    manifest_loader_->SetTimeoutDuration(base::Seconds(12));
    auto* raw_factory = loader_factory.get();
    manifest_loader_->DownloadToString(
        raw_factory,
        base::BindOnce(&VelvyUpdater::OnManifestFetched, base::Unretained(this),
                       std::move(loader_factory), /*allow_api_fallback=*/false),
        512 * 1024);
    return;
  }

  AvailableRelease rel;
  rel.version = ver;
  if (const auto* s = parsed->FindString("published_at")) rel.published_at = *s;
  if (const auto* s = parsed->FindString("body")) rel.notes = *s;
  if (const auto* s = parsed->FindString("html_url");
      s && base::StartsWith(*s, kGitHubReleasesPage,
                            base::CompareCase::SENSITIVE)) {
    rel.release_url = *s;
  } else {
    rel.release_url = kGitHubReleasesPage;
  }
  rel.zip_url = zip_url;
  rel.dmg_url = dmg_url;
  rel.size = zip_size;
  rel.can_auto_install = false;  // No verified SHA-256 without latest.json
  available_ = std::move(rel);
  status_ = "available";
  error_.clear();
  NotifyChanged();
  ResolvePendingCheckCallback();
}

void VelvyUpdater::DownloadUpdate(
    scoped_refptr<network::SharedURLLoaderFactory> loader_factory,
    base::OnceCallback<void(base::DictValue)> callback) {
  if (!loader_factory || !available_.has_value() ||
      !available_->can_auto_install ||
      !IsValidSha256Hex(available_->sha256) ||
      !IsTrustedReleaseDownloadUrl(available_->zip_url)) {
    status_ = "error";
    error_ =
        "Verified release archive with SHA-256 checksum is unavailable for auto-install.";
    NotifyChanged();
    if (callback) std::move(callback).Run(BuildStateDict());
    return;
  }

  ++local_stage_nonce_;
  download_loader_.reset();
  ResolvePendingDownloadCallback();
  CleanupDownloadedZip();
  CleanupStagedDir();

  base::FilePath dl_dir;
  if (!base::CreateNewTempDirectory("velvy-dl-", &dl_dir)) {
    status_ = "error";
    error_ = "Failed to create secure temporary download directory.";
    NotifyChanged();
    if (callback) std::move(callback).Run(BuildStateDict());
    return;
  }
  downloaded_zip_dir_ = dl_dir;
  const base::FilePath dest = dl_dir.Append("update.zip");
  const uint64_t nonce = local_stage_nonce_;
  pending_download_callback_ = std::move(callback);

  status_ = "downloading";
  progress_ = 0;
  downloaded_bytes_ = 0;
  total_bytes_ = available_->size;
  error_.clear();
  NotifyChanged();

  auto req = std::make_unique<network::ResourceRequest>();
  req->url = GURL(available_->zip_url);
  req->method = "GET";
  req->credentials_mode = network::mojom::CredentialsMode::kOmit;
  req->load_flags = net::LOAD_BYPASS_CACHE | net::LOAD_DISABLE_CACHE;
  req->headers.SetHeader("User-Agent", "Velvy/" + GetAppBundleVersion());

  constexpr int64_t kMaxUpdateZipBytes = 512LL * 1024LL * 1024LL;
  download_loader_ = network::SimpleURLLoader::Create(
      std::move(req), MISSING_TRAFFIC_ANNOTATION);
  download_loader_->SetOnDownloadProgressCallback(
      base::BindRepeating(&VelvyUpdater::OnDownloadProgress,
                          base::Unretained(this)));
  download_loader_->DownloadToFile(
      loader_factory.get(),
      base::BindOnce(&VelvyUpdater::OnDownloadComplete, base::Unretained(this),
                     nonce),
      dest, kMaxUpdateZipBytes);
}

void VelvyUpdater::OnDownloadProgress(uint64_t current) {
  downloaded_bytes_ = static_cast<int64_t>(current);
  if (total_bytes_ > 0) {
    progress_ = std::clamp(
        static_cast<int>((downloaded_bytes_ * 100) / total_bytes_), 0, 99);
  }
  NotifyChanged();
}

void VelvyUpdater::OnDownloadComplete(uint64_t expected_nonce,
                                      base::FilePath path) {
  const GURL final_url =
      download_loader_ ? download_loader_->GetFinalURL() : GURL();
  download_loader_.reset();
  if (expected_nonce != local_stage_nonce_) {
    if (!path.empty()) base::DeleteFile(path);
    ResolvePendingDownloadCallback();
    return;
  }
  if (!final_url.is_valid() || !IsTrustedReleaseDownloadUrl(final_url.spec())) {
    if (!path.empty()) base::DeleteFile(path);
    CleanupDownloadedZip();
    status_ = "error";
    error_ = "Blocked untrusted or unverified redirect host during update download.";
    NotifyChanged();
    ResolvePendingDownloadCallback();
    return;
  }
  if (path.empty() || !base::PathExists(path)) {
    CleanupDownloadedZip();
    status_ = "error";
    error_ = "Update download failed.";
    NotifyChanged();
    ResolvePendingDownloadCallback();
    return;
  }
  if (!available_.has_value() || !IsValidSha256Hex(available_->sha256)) {
    CleanupDownloadedZip();
    status_ = "error";
    error_ = "Missing verified SHA-256 digest — download rejected for security.";
    NotifyChanged();
    ResolvePendingDownloadCallback();
    return;
  }

  status_ = "verifying";
  progress_ = 100;
  NotifyChanged();

  const std::string expected_sha = available_->sha256;
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
      base::BindOnce(&ComputeStreamingSha256Hex, path),
      base::BindOnce(
          [](VelvyUpdater* self, uint64_t nonce, base::FilePath zip_path,
             std::string expected_hex, std::string actual_hex) {
            if (nonce != self->local_stage_nonce_) {
              base::DeleteFile(zip_path);
              self->ResolvePendingDownloadCallback();
              return;
            }
            if (actual_hex.empty()) {
              self->CleanupDownloadedZip();
              self->status_ = "error";
              self->error_ =
                  "Unable to read downloaded archive for SHA-256 verification.";
              self->NotifyChanged();
              self->ResolvePendingDownloadCallback();
              return;
            }
            if (actual_hex != expected_hex) {
              self->CleanupDownloadedZip();
              self->status_ = "error";
              self->error_ =
                  "SHA-256 checksum mismatch — download rejected for security.";
              self->NotifyChanged();
              self->ResolvePendingDownloadCallback();
              return;
            }
            self->downloaded_zip_path_ = zip_path;
            self->status_ = "ready";
            self->error_.clear();
            self->NotifyChanged();
            self->ResolvePendingDownloadCallback();
          },
          base::Unretained(this), expected_nonce, path, expected_sha));
}

void VelvyUpdater::PrepareLocalUpdate(
    const base::FilePath& source_path,
    base::OnceCallback<void(base::DictValue)> callback) {
  if (status_ == "downloading" || status_ == "verifying" ||
      status_ == "installing") {
    if (callback) std::move(callback).Run(BuildStateDict());
    return;
  }

  std::string reason;
  if (!CanSelfReplaceAppBundle(&reason)) {
    status_ = "error";
    error_ = reason;
    NotifyChanged();
    if (callback) std::move(callback).Run(BuildStateDict());
    return;
  }

  if (source_path.empty() || !base::PathExists(source_path)) {
    status_ = "error";
    error_ = "Selected local update file does not exist.";
    NotifyChanged();
    if (callback) std::move(callback).Run(BuildStateDict());
    return;
  }

  const std::string ext = base::ToLowerASCII(source_path.Extension());
  if (ext != ".zip" && ext != ".app" && ext != ".dmg") {
    status_ = "error";
    error_ =
        "Unsupported file type — choose a Velvy .zip, .dmg, or Velvy.app bundle.";
    NotifyChanged();
    if (callback) std::move(callback).Run(BuildStateDict());
    return;
  }

  if (ext == ".app") {
    base::FilePath abs_src = base::MakeAbsoluteFilePath(source_path);
    base::FilePath abs_cur = base::MakeAbsoluteFilePath(GetAppBundlePath());
    if (!abs_src.empty() && !abs_cur.empty() && abs_src == abs_cur) {
      status_ = "error";
      error_ = "Selected Velvy.app is the currently running app bundle.";
      NotifyChanged();
      if (callback) std::move(callback).Run(BuildStateDict());
      return;
    }
  }

  download_loader_.reset();
  ResolvePendingDownloadCallback();
  CleanupDownloadedZip();
  CleanupStagedDir();

  base::FilePath staging_dir;
  if (!base::CreateNewTempDirectory("velvy-update-", &staging_dir)) {
    status_ = "error";
    error_ = "Failed to create temporary staging directory.";
    NotifyChanged();
    if (callback) std::move(callback).Run(BuildStateDict());
    return;
  }

  const uint64_t nonce = ++local_stage_nonce_;
  status_ = "verifying";
  progress_ = 100;
  downloaded_bytes_ = 0;
  total_bytes_ = 0;
  error_.clear();
  NotifyChanged();

  struct LocalStageResult {
    bool ok = false;
    base::FilePath staging_dir;
    base::FilePath staged_app;
    std::string version;
    std::string sha256;
    int64_t size = 0;
    std::string error;
    std::string basename;
  };

  const std::string basename = source_path.BaseName().value();
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
      base::BindOnce(
          [](base::FilePath src, base::FilePath stage,
             std::string name) -> LocalStageResult {
            LocalStageResult r;
            r.staging_dir = stage;
            r.basename = std::move(name);
            r.ok = StageLocalUpdatePackage(src, stage, &r.staged_app,
                                           &r.version, &r.sha256, &r.size,
                                           &r.error);
            if (!r.ok) {
              base::DeletePathRecursively(stage);
            }
            return r;
          },
          source_path, staging_dir, basename),
      base::BindOnce(
          [](VelvyUpdater* self, uint64_t expected_nonce,
             base::OnceCallback<void(base::DictValue)> cb,
             LocalStageResult res) {
            if (self->local_stage_nonce_ != expected_nonce) {
              if (!res.staging_dir.empty()) {
                base::DeletePathRecursively(res.staging_dir);
              }
              if (cb) std::move(cb).Run(self->BuildStateDict());
              return;
            }
            if (!res.ok) {
              self->status_ = "error";
              self->progress_ = 0;
              self->error_ =
                  res.error.empty() ? "Failed to prepare local Velvy update."
                                    : res.error;
              self->NotifyChanged();
              if (cb) std::move(cb).Run(self->BuildStateDict());
              return;
            }
            self->staged_dir_ = res.staging_dir;
            self->staged_app_path_ = res.staged_app;
            AvailableRelease rel;
            rel.version = res.version;
            rel.notes = "Local package: " + res.basename;
            rel.release_url.clear();
            rel.sha256 = res.sha256;
            rel.size = res.size;
            rel.can_auto_install = true;
            self->available_ = std::move(rel);
            self->checked_at_ = VelvyConfigStore::CurrentIsoTimestamp();
            self->status_ = "ready";
            self->progress_ = 100;
            self->downloaded_bytes_ = res.size;
            self->total_bytes_ = res.size;
            self->error_.clear();
            self->NotifyChanged();
            if (cb) std::move(cb).Run(self->BuildStateDict());
          },
          base::Unretained(this), nonce, std::move(callback)));
}

base::DictValue VelvyUpdater::CancelDownload() {
  ++local_stage_nonce_;
  download_loader_.reset();
  CleanupDownloadedZip();
  CleanupStagedDir();
  const bool was_local =
      available_.has_value() && available_->release_url.empty();
  if (was_local) {
    available_.reset();
  }
  status_ = available_.has_value() ? "available" : "idle";
  progress_ = 0;
  downloaded_bytes_ = 0;
  total_bytes_ = 0;
  error_.clear();
  NotifyChanged();
  ResolvePendingDownloadCallback();
  return BuildStateDict();
}

base::DictValue VelvyUpdater::InstallDownloadedUpdate() {
  base::DictValue res;
  if (installing_update_ || status_ != "ready") {
    res.Set("ok", false);
    res.Set("error", installing_update_
                         ? "Update installation is already in progress."
                         : "No verified update package is ready to install.");
    return res;
  }
  std::string reason;
  if (!CanSelfReplaceAppBundle(&reason)) {
    status_ = "error";
    error_ = reason;
    NotifyChanged();
    res.Set("ok", false);
    res.Set("error", reason);
    return res;
  }

  const bool has_staged_app =
      !staged_app_path_.empty() && base::DirectoryExists(staged_app_path_);
  const bool has_verified_zip =
      !downloaded_zip_path_.empty() && base::PathExists(downloaded_zip_path_) &&
      available_.has_value() && available_->can_auto_install &&
      IsValidSha256Hex(available_->sha256);
  if (!has_staged_app && !has_verified_zip) {
    status_ = "error";
    error_ = "No verified update package ready to install.";
    NotifyChanged();
    res.Set("ok", false);
    res.Set("error", error_);
    return res;
  }

  installing_update_ = true;
  status_ = "installing";
  NotifyChanged();

  std::string err;
  const bool spawned =
      has_staged_app
          ? SpawnSelfUpdateHelperFromStagedApp(staged_app_path_, staged_dir_,
                                               GetAppBundlePath(), &err)
          : SpawnSelfUpdateHelper(downloaded_zip_path_, GetAppBundlePath(),
                                  &err);
  if (!spawned) {
    installing_update_ = false;
    status_ = "error";
    error_ = err;
    NotifyChanged();
    res.Set("ok", false);
    res.Set("error", err);
    return res;
  }
  res.Set("ok", true);
  return res;
}

void VelvyUpdater::LoadTechLibrariesFromDisk() {
  std::unordered_map<std::string, TechLibraryEntry> prev_by_id;
  for (const auto& item : tech_libraries_) {
    prev_by_id[item.id] = item;
  }

  std::vector<TechLibraryEntry> loaded;
  base::FilePath manifest_path = ResolveTechStackManifestPath();
  if (!manifest_path.empty()) {
    std::string raw;
    if (base::ReadFileToStringWithMaxSize(manifest_path, &raw, 256 * 1024)) {
      if (auto parsed = base::JSONReader::ReadDict(
              raw, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
          parsed.has_value()) {
        if (const auto* items = parsed->FindList("items")) {
          for (const auto& val : *items) {
            if (!val.is_dict()) continue;
            const auto& d = val.GetDict();
            const std::string* id = d.FindString("id");
            const std::string* name = d.FindString("name");
            const std::string* cat = d.FindString("category");
            const std::string* cur = d.FindString("currentVersion");
            if (!id || !name || !cat || !cur || id->empty() || cur->empty()) {
              continue;
            }
            TechLibraryEntry entry;
            entry.id = *id;
            entry.name = *name;
            if (const std::string* pkg = d.FindString("packageName")) {
              entry.package_name = *pkg;
            }
            entry.category = *cat;
            if (const std::string* desc = d.FindString("description")) {
              entry.description = *desc;
            }
            entry.current_version = CleanVersionString(*cur);
            if (const std::string* ct = d.FindString("checkType")) {
              entry.check_type = *ct;
            } else {
              entry.check_type = entry.package_name.empty() ? "" : "npm";
            }
            if (auto it = prev_by_id.find(entry.id); it != prev_by_id.end()) {
              entry.latest_version = it->second.latest_version;
              entry.status = it->second.status;
              entry.error = it->second.error;
            }
            loaded.push_back(std::move(entry));
          }
        }
      }
    }
  }

  if (loaded.empty()) {
    // Fallback list if tech-stack.json is unavailable.
    auto fallback = [&](const char* id, const char* name, const char* pkg,
                        const char* cat, const char* desc, const char* ver,
                        const char* check_type) {
      TechLibraryEntry entry;
      entry.id = id;
      entry.name = name;
      entry.package_name = pkg;
      entry.category = cat;
      entry.description = desc;
      entry.current_version = ver;
      entry.check_type = check_type;
      if (auto it = prev_by_id.find(entry.id); it != prev_by_id.end()) {
        entry.latest_version = it->second.latest_version;
        entry.status = it->second.status;
        entry.error = it->second.error;
      }
      loaded.push_back(std::move(entry));
    };
    fallback("react", "React", "react", "ui",
             "Shared Velvy Shell, Overlay & Inspect API UI", "19.3.1", "npm");
    fallback("react-dom", "React DOM", "react-dom", "ui",
             "WebUI DOM renderer", "19.3.1", "npm");
    fallback("tailwindcss", "Tailwind CSS", "tailwindcss", "ui",
             "Design tokens & Dark/Light macOS theme", "4.3.5", "npm");
    fallback("tailwindcss-vite", "@tailwindcss/vite", "@tailwindcss/vite", "ui",
             "Native Vite Tailwind v4 integration", "4.3.5", "npm");
    fallback("lucide-react", "Lucide React", "lucide-react", "ui",
             "Vector icons for Sidebar, Modals & Controls", "1.94.0", "npm");
    fallback("typescript", "TypeScript", "typescript", "toolchain",
             "Strict static typing (TS 7 native compiler)", "7.1.2", "npm");
    fallback("vite", "Vite", "vite", "toolchain",
             "Shared WebUI bundler (Rolldown + Lightning CSS)", "8.4.4", "npm");
    fallback("vite-plugin-react", "@vitejs/plugin-react",
             "@vitejs/plugin-react", "toolchain",
             "React JSX & Fast Refresh transform", "6.3.1", "npm");
    fallback("types-react", "@types/react", "@types/react", "toolchain",
             "TypeScript type definitions for React", "19.3.4", "npm");
    fallback("types-react-dom", "@types/react-dom", "@types/react-dom",
             "toolchain", "TypeScript type definitions for React DOM", "19.3.0",
             "npm");
    fallback("types-node", "@types/node", "@types/node", "toolchain",
             "TypeScript type definitions for build & test scripts", "26.6.12",
             "npm");
  }

  tech_libraries_ = std::move(loaded);
}

base::ListValue VelvyUpdater::BuildTechStackItems() const {
  base::ListValue items;
  const std::string chrome_ver(version_info::GetVersionNumber());
  const std::string v8_ver = CleanVersionString(V8_VERSION_STRING);
  const std::string velvy_ver = GetAppBundleVersion();

  auto add = [&](const std::string& id, const std::string& name,
                 const std::string& pkg_name, const std::string& cat,
                 const std::string& desc, const std::string& cur,
                 const std::string& latest, const std::string& st,
                 const std::string& err) {
    base::DictValue d;
    d.Set("id", id);
    d.Set("name", name);
    if (!pkg_name.empty()) d.Set("packageName", pkg_name);
    d.Set("category", cat);
    d.Set("description", desc);
    d.Set("currentVersion", cur);
    if (!latest.empty()) d.Set("latestVersion", latest);
    d.Set("status", st);
    if (!err.empty()) d.Set("error", err);
    items.Append(std::move(d));
  };

  // Runtime Engines (4 cards in a 2x2 grid — all bundled inside Velvy.app)
  add("chromium", "Chromium Engine", "", "runtime",
      "Native Apple Silicon arm64 Chromium browser host", chrome_ver,
      latest_chromium_version_, tech_chromium_status_, tech_chromium_error_);
  add("v8", "V8 JavaScript Engine", "", "runtime",
      "High-performance JS & WebAssembly engine bundled in Chromium", v8_ver,
      latest_v8_version_, tech_v8_status_, tech_v8_error_);
  add("blink", "Blink Rendering Engine", "", "runtime",
      "HTML/CSS layout & compositor engine bundled in Chromium", chrome_ver,
      latest_chromium_version_, tech_chromium_status_, tech_chromium_error_);

  std::string velvy_latest = latest_velvy_version_;
  std::string velvy_status = tech_velvy_status_;
  if (velvy_status == "idle" && available_.has_value() &&
      CompareSemVer(available_->version, velvy_ver) > 0) {
    velvy_latest = available_->version;
    velvy_status = "update-available";
  }
  add("velvy", "Velvy Browser", "", "runtime",
      "Native Chromium macOS Apple Silicon Browser", velvy_ver, velvy_latest,
      velvy_status, tech_velvy_error_);

  // All Technologies, Frameworks & Build Toolchain libraries from tech-stack.json
  for (const auto& lib : tech_libraries_) {
    add(lib.id, lib.name, lib.package_name, lib.category, lib.description,
        lib.current_version, lib.latest_version, lib.status, lib.error);
  }
  return items;
}

void VelvyUpdater::OnOneTechCheckDone(uint64_t generation) {
  if (generation != tech_check_generation_) return;
  if (pending_tech_checks_ > 0) {
    --pending_tech_checks_;
  }
  if (pending_tech_checks_ > 0) return;

  auto finished_loaders = std::move(tech_loaders_);
  tech_loaders_.clear();

  tech_stack_checked_at_ = VelvyConfigStore::CurrentIsoTimestamp();
  auto items = BuildTechStackItems();
  int updates = 0;
  int errors = 0;
  for (const auto& it : items) {
    if (!it.is_dict()) continue;
    const std::string* st = it.GetDict().FindString("status");
    if (!st) continue;
    if (*st == "update-available") ++updates;
    else if (*st == "error") ++errors;
  }

  base::DictValue res;
  res.Set("checkedAt", tech_stack_checked_at_);
  res.Set("items", std::move(items));
  res.Set("updatesCount", updates);
  res.Set("errorsCount", errors);

  NotifyChanged();
  if (tech_check_callback_) {
    std::move(tech_check_callback_).Run(std::move(res));
  }
}

void VelvyUpdater::CheckTechStackUpdates(
    scoped_refptr<network::SharedURLLoaderFactory> loader_factory,
    base::OnceCallback<void(base::DictValue)> callback) {
  ++tech_check_generation_;
  const uint64_t gen = tech_check_generation_;
  tech_loaders_.clear();
  pending_tech_checks_ = 0;
  if (tech_check_callback_) {
    base::DictValue prev_res;
    prev_res.Set("checkedAt", tech_stack_checked_at_);
    prev_res.Set("items", BuildTechStackItems());
    prev_res.Set("updatesCount", 0);
    prev_res.Set("errorsCount", 0);
    std::move(tech_check_callback_).Run(std::move(prev_res));
  }
  tech_check_callback_ = std::move(callback);

  LoadTechLibrariesFromDisk();

  if (!loader_factory) {
    tech_chromium_status_ = "error";
    tech_chromium_error_ = "Network unavailable";
    tech_v8_status_ = "error";
    tech_v8_error_ = "Network unavailable";
    tech_velvy_status_ = "error";
    tech_velvy_error_ = "Network unavailable";
    for (auto& lib : tech_libraries_) {
      lib.status = "error";
      lib.error = "Network unavailable";
    }
    pending_tech_checks_ = 1;
    OnOneTechCheckDone(gen);
    return;
  }

  auto start_get = [&](const GURL& url, size_t max_bytes,
                       const std::string& user_agent,
                       base::OnceCallback<void(std::optional<std::string>)> cb) {
    auto req = std::make_unique<network::ResourceRequest>();
    req->url = url;
    req->method = "GET";
    req->load_flags = net::LOAD_BYPASS_CACHE;
    req->credentials_mode = network::mojom::CredentialsMode::kOmit;
    if (!user_agent.empty()) {
      req->headers.SetHeader("User-Agent", user_agent);
      req->headers.SetHeader("Accept", "application/vnd.github+json");
    }
    auto loader = network::SimpleURLLoader::Create(std::move(req),
                                                   MISSING_TRAFFIC_ANNOTATION);
    loader->SetTimeoutDuration(base::Seconds(8));
    network::SimpleURLLoader* raw_loader = loader.get();
    tech_loaders_.push_back(std::move(loader));
    raw_loader->DownloadToString(loader_factory.get(), std::move(cb),
                                 max_bytes);
  };

  // Hold a guard count so synchronous callbacks cannot finalize before all
  // requests are enqueued.
  pending_tech_checks_ = 1;

  // 1. Chromium Engine (+ Blink + chained V8 lookup via ChromiumDash)
  ++pending_tech_checks_;
  start_get(
      GURL(kChromiumVersionApiUrl), 128 * 1024, "",
      base::BindOnce(
          [](VelvyUpdater* self, uint64_t gen,
             scoped_refptr<network::SharedURLLoaderFactory> lf,
             std::optional<std::string> body) {
            if (gen != self->tech_check_generation_) return;
            std::string found_chrome_ver;
            if (body.has_value()) {
              if (auto parsed = base::JSONReader::ReadDict(
                      *body, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
                  parsed.has_value()) {
                if (const auto* vers = parsed->FindList("versions");
                    vers && !vers->empty() && (*vers)[0].is_dict()) {
                  if (const auto* v =
                          (*vers)[0].GetDict().FindString("version")) {
                    found_chrome_ver = CleanVersionString(*v);
                  }
                }
              }
            }
            if (found_chrome_ver.empty()) {
              self->tech_chromium_status_ = "error";
              self->tech_chromium_error_ = "Chromium version API unreachable";
              self->tech_v8_status_ = "error";
              self->tech_v8_error_ = "Chromium version API unreachable";
              self->OnOneTechCheckDone(gen);
              return;
            }

            const std::string cur_chrome(version_info::GetVersionNumber());
            self->latest_chromium_version_ = found_chrome_ver;
            self->tech_chromium_status_ =
                CompareSemVer(found_chrome_ver, cur_chrome) > 0
                    ? "update-available"
                    : "latest";
            self->tech_chromium_error_.clear();

            // Chain exact V8 version lookup for the latest mac_arm64 Chromium
            ++self->pending_tech_checks_;
            auto v8_req = std::make_unique<network::ResourceRequest>();
            v8_req->url =
                GURL(std::string(kChromiumDashVersionApiPrefix) + found_chrome_ver);
            v8_req->method = "GET";
            v8_req->load_flags = net::LOAD_BYPASS_CACHE;
            v8_req->credentials_mode = network::mojom::CredentialsMode::kOmit;
            auto v8_loader = network::SimpleURLLoader::Create(
                std::move(v8_req), MISSING_TRAFFIC_ANNOTATION);
            v8_loader->SetTimeoutDuration(base::Seconds(8));
            network::SimpleURLLoader* raw_v8 = v8_loader.get();
            self->tech_loaders_.push_back(std::move(v8_loader));
            raw_v8->DownloadToString(
                lf.get(),
                base::BindOnce(
                    [](VelvyUpdater* self, uint64_t gen,
                       std::optional<std::string> v8_body) {
                      if (gen != self->tech_check_generation_) return;
                      std::string found_v8;
                      if (v8_body.has_value()) {
                        if (auto parsed = base::JSONReader::ReadDict(
                                *v8_body,
                                base::JSON_PARSE_CHROMIUM_EXTENSIONS);
                            parsed.has_value()) {
                          if (const auto* v = parsed->FindString("v8_version")) {
                            found_v8 = CleanVersionString(*v);
                          }
                        }
                      }
                      const std::string cur_v8 =
                          CleanVersionString(V8_VERSION_STRING);
                      if (!found_v8.empty()) {
                        self->latest_v8_version_ = found_v8;
                        self->tech_v8_status_ =
                            CompareSemVer(found_v8, cur_v8) > 0
                                ? "update-available"
                                : "latest";
                        self->tech_v8_error_.clear();
                      } else {
                        // Graceful fallback if ChromiumDash hasn't indexed the
                        // newest release yet: reflect Chromium status cleanly.
                        self->latest_v8_version_ =
                            self->tech_chromium_status_ == "update-available"
                                ? ("via Chromium " +
                                   self->latest_chromium_version_)
                                : cur_v8;
                        self->tech_v8_status_ = self->tech_chromium_status_;
                        self->tech_v8_error_.clear();
                      }
                      self->OnOneTechCheckDone(gen);
                    },
                    base::Unretained(self), gen),
                128 * 1024);

            self->OnOneTechCheckDone(gen);
          },
          base::Unretained(this), gen, loader_factory));

  // 2. Velvy Browser (GitHub Releases latest.json -> GitHub API fallback)
  ++pending_tech_checks_;
  start_get(
      GURL(kLatestManifestUrl), 256 * 1024, "",
      base::BindOnce(
          [](VelvyUpdater* self, uint64_t gen,
             scoped_refptr<network::SharedURLLoaderFactory> lf,
             std::optional<std::string> body) {
            if (gen != self->tech_check_generation_) return;
            const std::string cur_velvy = GetAppBundleVersion();
            std::string found_ver;
            if (body.has_value()) {
              if (auto parsed = base::JSONReader::ReadDict(
                      *body, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
                  parsed.has_value()) {
                if (const auto* v = parsed->FindString("version")) {
                  found_ver = CleanVersionString(*v);
                } else if (const auto* t = parsed->FindString("tag")) {
                  found_ver = CleanVersionString(*t);
                }
              }
            }
            if (!found_ver.empty()) {
              self->latest_velvy_version_ = found_ver;
              self->tech_velvy_status_ =
                  CompareSemVer(found_ver, cur_velvy) > 0 ? "update-available"
                                                          : "latest";
              self->tech_velvy_error_.clear();
              self->OnOneTechCheckDone(gen);
              return;
            }

            // Fallback to GitHub Releases API
            ++self->pending_tech_checks_;
            auto api_req = std::make_unique<network::ResourceRequest>();
            api_req->url = GURL(kGitHubApiLatestUrl);
            api_req->method = "GET";
            api_req->load_flags = net::LOAD_BYPASS_CACHE;
            api_req->credentials_mode = network::mojom::CredentialsMode::kOmit;
            api_req->headers.SetHeader("User-Agent",
                                       "VelvyBrowser/" + cur_velvy);
            api_req->headers.SetHeader("Accept",
                                       "application/vnd.github+json");
            auto api_loader = network::SimpleURLLoader::Create(
                std::move(api_req), MISSING_TRAFFIC_ANNOTATION);
            api_loader->SetTimeoutDuration(base::Seconds(8));
            network::SimpleURLLoader* raw_api = api_loader.get();
            self->tech_loaders_.push_back(std::move(api_loader));
            raw_api->DownloadToString(
                lf.get(),
                base::BindOnce(
                    [](VelvyUpdater* self, uint64_t gen,
                       std::optional<std::string> api_body) {
                      if (gen != self->tech_check_generation_) return;
                      const std::string cur = GetAppBundleVersion();
                      std::string ver;
                      if (api_body.has_value()) {
                        if (auto parsed = base::JSONReader::ReadDict(
                                *api_body,
                                base::JSON_PARSE_CHROMIUM_EXTENSIONS);
                            parsed.has_value()) {
                          if (const auto* tag = parsed->FindString("tag_name")) {
                            ver = CleanVersionString(*tag);
                          }
                        }
                      }
                      if (!ver.empty()) {
                        self->latest_velvy_version_ = ver;
                        self->tech_velvy_status_ =
                            CompareSemVer(ver, cur) > 0 ? "update-available"
                                                        : "latest";
                        self->tech_velvy_error_.clear();
                      } else if (self->available_.has_value() &&
                                 CompareSemVer(self->available_->version, cur) >
                                     0) {
                        self->latest_velvy_version_ = self->available_->version;
                        self->tech_velvy_status_ = "update-available";
                        self->tech_velvy_error_.clear();
                      } else if (self->status_ == "up-to-date") {
                        self->latest_velvy_version_ = cur;
                        self->tech_velvy_status_ = "latest";
                        self->tech_velvy_error_.clear();
                      } else {
                        self->tech_velvy_status_ = "error";
                        self->tech_velvy_error_ =
                            "GitHub Releases unreachable";
                      }
                      self->OnOneTechCheckDone(gen);
                    },
                    base::Unretained(self), gen),
                256 * 1024);

            self->OnOneTechCheckDone(gen);
          },
          base::Unretained(this), gen, loader_factory));

  // 3. Every npm library & build-host Node.js from tech-stack.json in parallel
  for (size_t idx = 0; idx < tech_libraries_.size(); ++idx) {
    const auto& lib = tech_libraries_[idx];
    if (lib.check_type == "npm" && IsSafeNpmPackageName(lib.package_name)) {
      ++pending_tech_checks_;
      const GURL npm_url(std::string(kNpmRegistryPrefix) + lib.package_name +
                         "/latest");
      start_get(
          npm_url, 256 * 1024, "",
          base::BindOnce(
              [](VelvyUpdater* self, uint64_t gen, size_t i,
                 std::optional<std::string> body) {
                if (gen != self->tech_check_generation_) return;
                if (i < self->tech_libraries_.size()) {
                  auto& entry = self->tech_libraries_[i];
                  std::string found_ver;
                  if (body.has_value()) {
                    if (auto parsed = base::JSONReader::ReadDict(
                            *body, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
                        parsed.has_value()) {
                      if (const auto* v = parsed->FindString("version")) {
                        found_ver = CleanVersionString(*v);
                      }
                    }
                  }
                  if (!found_ver.empty()) {
                    entry.latest_version = found_ver;
                    entry.status =
                        CompareSemVer(found_ver, entry.current_version) > 0
                            ? "update-available"
                            : "latest";
                    entry.error.clear();
                  } else {
                    entry.status = "error";
                    entry.error = "npm registry unreachable";
                  }
                }
                self->OnOneTechCheckDone(gen);
              },
              base::Unretained(this), gen, idx));
    } else if (lib.check_type == "nodejs") {
      ++pending_tech_checks_;
      start_get(
          GURL(kNodeJsLatestShasumsUrl), 64 * 1024, "",
          base::BindOnce(
              [](VelvyUpdater* self, uint64_t gen, size_t i,
                 std::optional<std::string> body) {
                if (gen != self->tech_check_generation_) return;
                if (i < self->tech_libraries_.size()) {
                  auto& entry = self->tech_libraries_[i];
                  std::string found_ver =
                      body.has_value() ? ParseNodeVersionFromShasums(*body)
                                       : "";
                  if (!found_ver.empty()) {
                    entry.latest_version = found_ver;
                    entry.status =
                        CompareSemVer(found_ver, entry.current_version) > 0
                            ? "update-available"
                            : "latest";
                    entry.error.clear();
                  } else {
                    entry.status = "error";
                    entry.error = "nodejs.org unreachable";
                  }
                }
                self->OnOneTechCheckDone(gen);
              },
              base::Unretained(this), gen, idx));
    }
  }

  // Release guard count
  OnOneTechCheckDone(gen);
}

}  // namespace velvy
