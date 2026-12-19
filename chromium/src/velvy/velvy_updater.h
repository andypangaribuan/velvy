// Copyright (c) 2026 Velvy Browser. All rights reserved.

#ifndef VELVY_HOST_VELVY_UPDATER_H_
#define VELVY_HOST_VELVY_UPDATER_H_

#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/memory/scoped_refptr.h"
#include "base/no_destructor.h"
#include "base/values.h"

namespace network {
class SharedURLLoaderFactory;
class SimpleURLLoader;
}  // namespace network

namespace velvy {

// Native Chromium GitHub Releases Self-Updater (`andypangaribuan/velvy`)
// and live Tech Stack version checker.
class VelvyUpdater {
 public:
  static VelvyUpdater* GetInstance();

  VelvyUpdater(const VelvyUpdater&) = delete;
  VelvyUpdater& operator=(const VelvyUpdater&) = delete;

  void SetChangeObserver(base::RepeatingClosure on_change);

  base::DictValue BuildStateDict() const;
  std::string GetReleasePageUrl(bool prefer_dmg) const;

  void CheckForUpdates(scoped_refptr<network::SharedURLLoaderFactory> loader_factory,
                       base::OnceCallback<void(base::DictValue)> callback);
  void PrepareLocalUpdate(const base::FilePath& source_path,
                          base::OnceCallback<void(base::DictValue)> callback);
  void DownloadUpdate(scoped_refptr<network::SharedURLLoaderFactory> loader_factory,
                      base::OnceCallback<void(base::DictValue)> callback);
  base::DictValue CancelDownload();
  base::DictValue InstallDownloadedUpdate();

  // Live tech-stack update check (Chromium/V8/Blink/Velvy + all package.json
  // libraries & build-host Node.js loaded from tech-stack.json).
  base::ListValue BuildTechStackItems() const;
  const std::string& tech_stack_checked_at() const {
    return tech_stack_checked_at_;
  }
  void CheckTechStackUpdates(
      scoped_refptr<network::SharedURLLoaderFactory> loader_factory,
      base::OnceCallback<void(base::DictValue)> callback);

 private:
  friend class base::NoDestructor<VelvyUpdater>;

  VelvyUpdater();
  ~VelvyUpdater();

  struct AvailableRelease {
    std::string version;
    std::string published_at;
    std::string notes;
    std::string release_url;
    std::string zip_url;
    std::string dmg_url;
    std::string sha256;
    int64_t size = 0;
    bool can_auto_install = false;
  };

  struct TechLibraryEntry {
    std::string id;
    std::string name;
    std::string package_name;
    std::string category;
    std::string description;
    std::string current_version;
    std::string check_type;  // "npm" or "nodejs"
    std::string latest_version;
    std::string status = "idle";
    std::string error;
  };

  void OnManifestFetched(
      scoped_refptr<network::SharedURLLoaderFactory> loader_factory,
      bool allow_api_fallback,
      std::optional<std::string> body);
  void FetchGithubApiFallback(
      scoped_refptr<network::SharedURLLoaderFactory> loader_factory,
      bool manifest_failed);
  void OnGithubApiFetched(
      scoped_refptr<network::SharedURLLoaderFactory> loader_factory,
      bool manifest_failed,
      std::optional<std::string> body);
  void OnDownloadProgress(uint64_t current);
  void OnDownloadComplete(uint64_t expected_nonce, base::FilePath path);
  void ResolvePendingCheckCallback();
  void ResolvePendingDownloadCallback();
  void CleanupDownloadedZip();
  void CleanupStagedDir();
  void NotifyChanged();
  void LoadTechLibrariesFromDisk();
  void OnOneTechCheckDone(uint64_t generation);

  static int CompareSemVer(const std::string& a, const std::string& b);

  base::RepeatingClosure on_change_;
  std::string status_ = "idle";
  std::string checked_at_;
  std::optional<AvailableRelease> available_;
  int progress_ = 0;
  int64_t downloaded_bytes_ = 0;
  int64_t total_bytes_ = 0;
  std::string error_;
  base::FilePath downloaded_zip_dir_;
  base::FilePath downloaded_zip_path_;
  base::FilePath staged_dir_;
  base::FilePath staged_app_path_;
  bool installing_update_ = false;
  uint64_t local_stage_nonce_ = 0;

  std::unique_ptr<network::SimpleURLLoader> manifest_loader_;
  std::unique_ptr<network::SimpleURLLoader> download_loader_;
  base::OnceCallback<void(base::DictValue)> pending_check_callback_;
  base::OnceCallback<void(base::DictValue)> pending_download_callback_;

  // Live tech stack state
  std::string tech_stack_checked_at_;
  std::string latest_chromium_version_;
  std::string tech_chromium_status_ = "idle";
  std::string tech_chromium_error_;
  std::string latest_v8_version_;
  std::string tech_v8_status_ = "idle";
  std::string tech_v8_error_;
  std::string latest_velvy_version_;
  std::string tech_velvy_status_ = "idle";
  std::string tech_velvy_error_;
  std::vector<TechLibraryEntry> tech_libraries_;
  std::vector<std::unique_ptr<network::SimpleURLLoader>> tech_loaders_;
  uint64_t tech_check_generation_ = 0;
  int pending_tech_checks_ = 0;
  base::OnceCallback<void(base::DictValue)> tech_check_callback_;
};

}  // namespace velvy

#endif  // VELVY_HOST_VELVY_UPDATER_H_
