// Copyright (c) 2026 Velvy Browser. All rights reserved.

#ifndef VELVY_HOST_VELVY_PASSWORD_STORE_H_
#define VELVY_HOST_VELVY_PASSWORD_STORE_H_

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

#include "base/files/file_path.h"
#include "base/no_destructor.h"
#include "base/values.h"

namespace velvy {

struct StoredPasswordEntry {
  std::string id;
  std::string host;
  std::string origin;
  std::string username;
  std::string password;
  std::string note;
  std::string created_at;
  std::string updated_at;
};

struct CredentialTarget {
  std::string host;
  std::string origin;
};

// Local AES-256-GCM encrypted password vault backed by macOS Keychain.
// Stored atomically at `~/.config/velvy/passwords-chromium.enc.json` (0o600).
// Never accesses macOS Keychain during browser startup — unlocks on demand.
class VelvyPasswordStore {
 public:
  static VelvyPasswordStore* GetInstance();

  VelvyPasswordStore(const VelvyPasswordStore&) = delete;
  VelvyPasswordStore& operator=(const VelvyPasswordStore&) = delete;

  static std::optional<CredentialTarget> NormalizeCredentialTarget(
      const std::string& raw);
  static bool IsCredentialCompatibleWithPage(const StoredPasswordEntry& entry,
                                             const std::string& page_url);

  bool IsAvailable() const { return available_; }
  bool HasVaultFile() const;
  bool IsLocked() const;
  uint64_t lock_generation() const { return lock_generation_; }

  // Unlocks using the macOS Keychain master key (call AFTER Touch ID auth when
  // Touch ID is available, or directly when creating the first entry).
  bool UnlockWithKeychain(std::string* error_out);

  // Immediately wipes plaintext entries + master key from memory and relocks.
  void Lock();

  // Returns SavedPasswordSummary list (empty while locked).
  base::ListValue GetSummaries() const;

  // Returns full entries matching `page_url` (enforcing HTTPS->HTTP no-downgrade).
  std::vector<StoredPasswordEntry> FindForPageUrl(
      const std::string& page_url) const;

  // Reveals a single entry by ID (returns nullopt if locked or not found).
  std::optional<StoredPasswordEntry> GetEntry(const std::string& id) const;

  // Upserts an entry and persists encrypted vault atomically (0o600).
  bool Upsert(const base::DictValue& input, std::string* error_out);

  // Deletes an entry by ID and persists.
  bool Delete(const std::string& id, std::string* error_out);

  // CSV import / export (matching Chrome/Velvy CSV format: name,url,username,password,note).
  bool ExportCsv(const base::FilePath& path,
                 int* count_out,
                 std::string* error_out) const;
  bool ImportCsv(const base::FilePath& path,
                 int* count_out,
                 int* skipped_out,
                 std::string* error_out);

  const base::FilePath& vault_path() const { return vault_path_; }

 private:
  friend class base::NoDestructor<VelvyPasswordStore>;

  VelvyPasswordStore();
  ~VelvyPasswordStore();

  bool EnsureKeyLoaded(std::string* error_out);
  bool PersistEncrypted(std::string* error_out);
  void WipeKeyMemory();

  base::FilePath vault_path_;
  bool available_ = true;
  bool unlocked_ = false;
  bool explicitly_locked_ = false;
  uint64_t lock_generation_ = 0;

  std::vector<uint8_t> master_key_;
  std::vector<StoredPasswordEntry> entries_;
};

}  // namespace velvy

#endif  // VELVY_HOST_VELVY_PASSWORD_STORE_H_
