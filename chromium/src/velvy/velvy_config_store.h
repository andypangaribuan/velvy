// Copyright (c) 2026 Velvy Browser. All rights reserved.

#ifndef VELVY_HOST_VELVY_CONFIG_STORE_H_
#define VELVY_HOST_VELVY_CONFIG_STORE_H_

#include <string>

#include "base/files/file_path.h"
#include "base/no_destructor.h"
#include "base/values.h"

namespace velvy {

// Singleton store managing `~/.config/velvy/config.json` and
// `~/.config/velvy/history.json` with atomic 0o600 writes, 100% schema-compatible
// with Velvy Electron (`electron/main/config-store.ts`).
class VelvyConfigStore {
 public:
  static VelvyConfigStore* GetInstance();

  VelvyConfigStore(const VelvyConfigStore&) = delete;
  VelvyConfigStore& operator=(const VelvyConfigStore&) = delete;

  const base::FilePath& config_dir() const { return config_dir_; }
  const base::FilePath& config_path() const { return config_path_; }
  const base::FilePath& extensions_dir() const { return extensions_dir_; }

  // Returns the current live VelvyConfig dictionary.
  const base::DictValue& config() const { return config_; }
  base::DictValue& mutable_config() { return config_; }

  // Persists current `config_` atomically (0o600) to `~/.config/velvy/config.json`.
  bool Save();

  // Applies `config_.secureDns` live to Chromium's local_state DNS-over-HTTPS
  // prefs (`prefs::kDnsOverHttpsMode` + `prefs::kDnsOverHttpsTemplates`).
  // Returns empty string on success or an error description.
  std::string ApplySecureDnsToLocalState();

  // Browsing history (`~/.config/velvy/history.json`, 0o600).
  void RecordHistoryVisit(const std::string& url,
                          const std::string& title,
                          const std::string& favicon,
                          const std::string& space_id);
  base::DictValue QueryHistory(const std::string& query, int limit) const;
  void DeleteHistoryEntry(const std::string& id);
  void ClearHistory(const std::string& range);

  // Recent URLs helper (also stored inside config.json).
  void RecordRecentUrl(const std::string& url, const std::string& title);

  // Generates a unique short ID suitable for Spaces/Favorites/Pinned/History.
  static std::string GenerateId(const std::string& prefix);
  static std::string CurrentIsoTimestamp();

 private:
  friend class base::NoDestructor<VelvyConfigStore>;

  VelvyConfigStore();
  ~VelvyConfigStore();

  void LoadConfig();
  void LoadHistory();
  bool SaveHistory();
  static base::DictValue BuildDefaultConfig();
  static void EnsureConfigDefaults(base::DictValue& cfg);
  static bool AtomicWritePrivateJson(const base::FilePath& target,
                                     const base::ValueView& value);

  base::FilePath config_dir_;
  base::FilePath config_path_;
  base::FilePath history_path_;
  base::FilePath extensions_dir_;

  base::DictValue config_;
  base::ListValue history_;
};

}  // namespace velvy

#endif  // VELVY_HOST_VELVY_CONFIG_STORE_H_
