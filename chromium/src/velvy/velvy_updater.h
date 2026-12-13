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

  // Live tech-stack update check (Chromium stable arm64 + React/Tailwind/Vite).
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

  void OnManifestFetched(
      scoped_refptr<network::SharedURLLoaderFactory> loader_factory,
      bool allow_api_fallback,
      base::OnceCallback<void(base::DictValue)> callback,
      std::optional<std::string> body);
  void FetchGithubApiFallback(
      scoped_refptr<network::SharedURLLoaderFactory> loader_factory,
      bool manifest_failed,
      base::OnceCallback<void(base::DictValue)> callback);
  void OnGithubApiFetched(
      scoped_refptr<network::SharedURLLoaderFactory> loader_factory,
      bool manifest_failed,
      base::OnceCallback<void(base::DictValue)> callback,
      std::optional<std::string> body);
  void OnDownloadProgress(uint64_t current);
  void OnDownloadComplete(base::OnceCallback<void(base::DictValue)> callback,
                          base::FilePath path);
  void CleanupStagedDir();
  void NotifyChanged();

  static int CompareSemVer(const std::string& a, const std::string& b);

  base::RepeatingClosure on_change_;
  std::string status_ = "idle";
  std::string checked_at_;
  std::optional<AvailableRelease> available_;
  int progress_ = 0;
  int64_t downloaded_bytes_ = 0;
  int64_t total_bytes_ = 0;
  std::string error_;
  base::FilePath downloaded_zip_path_;
  base::FilePath staged_dir_;
  base::FilePath staged_app_path_;
  bool installing_update_ = false;
  uint64_t local_stage_nonce_ = 0;

  std::unique_ptr<network::SimpleURLLoader> manifest_loader_;
  std::unique_ptr<network::SimpleURLLoader> download_loader_;

  // Live tech stack state
  std::string tech_stack_checked_at_;
  std::string latest_chromium_version_;
  std::string tech_chromium_status_ = "idle";
  std::unique_ptr<network::SimpleURLLoader> tech_loader_;
};

}  // namespace velvy

#endif  // VELVY_HOST_VELVY_UPDATER_H_
