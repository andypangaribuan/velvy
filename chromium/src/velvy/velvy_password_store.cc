// Copyright (c) 2026 Velvy Browser. All rights reserved.

#include "velvy/host/velvy_password_store.h"

#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <cstring>
#include <utility>

#include "base/base64.h"
#include "base/containers/span.h"
#include "base/files/file_util.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/rand_util.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/string_view_util.h"
#include "crypto/aead.h"
#include "crypto/secure_util.h"
#include "url/gurl.h"
#include "velvy/host/velvy_config_store.h"
#include "velvy/host/velvy_mac_utils.h"

namespace velvy {

namespace {

constexpr char kVaultAad[] = "velvy-chromium-vault-v1";
constexpr size_t kGcmNonceBytes = 12;

void SecureZeroString(std::string& s) {
  if (!s.empty()) {
    crypto::SecureZeroBuffer(base::as_writable_byte_span(s));
  }
  s.clear();
}

void SecureZeroBytes(std::vector<uint8_t>& v) {
  if (!v.empty()) {
    crypto::SecureZeroBuffer(base::as_writable_byte_span(v));
  }
  v.clear();
}

void SecureZeroEntries(std::vector<StoredPasswordEntry>& list) {
  for (auto& e : list) {
    SecureZeroString(e.password);
  }
  list.clear();
}

bool AtomicWritePrivateFile(const base::FilePath& target,
                            const std::string& content) {
  base::FilePath dir = target.DirName();
  if (!base::DirectoryExists(dir)) {
    base::CreateDirectory(dir);
    chmod(dir.value().c_str(), 0700);
  }
  base::FilePath tmp =
      target.AddExtension(VelvyConfigStore::GenerateId("tmp"));
  int fd = open(tmp.value().c_str(), O_WRONLY | O_CREAT | O_EXCL, 0600);
  if (fd < 0) {
    return false;
  }
  bool ok = base::WriteFileDescriptor(fd, content);
  if (ok) {
    fsync(fd);
  }
  close(fd);
  if (!ok) {
    unlink(tmp.value().c_str());
    return false;
  }
  chmod(tmp.value().c_str(), 0600);
  if (rename(tmp.value().c_str(), target.value().c_str()) != 0) {
    unlink(tmp.value().c_str());
    return false;
  }
  return true;
}

std::string EscapeCsvField(const std::string& value) {
  bool needs_quote = false;
  for (char c : value) {
    if (c == ',' || c == '"' || c == '\n' || c == '\r') {
      needs_quote = true;
      break;
    }
  }
  if (!needs_quote) {
    return value;
  }
  std::string out = "\"";
  for (char c : value) {
    if (c == '"') {
      out += "\"\"";
    } else {
      out.push_back(c);
    }
  }
  out.push_back('"');
  return out;
}

std::vector<std::vector<std::string>> ParseCsv(const std::string& input) {
  std::vector<std::vector<std::string>> rows;
  std::vector<std::string> row;
  std::string field;
  bool in_quotes = false;
  for (size_t i = 0; i < input.size(); ++i) {
    char c = input[i];
    if (in_quotes) {
      if (c == '"') {
        if (i + 1 < input.size() && input[i + 1] == '"') {
          field.push_back('"');
          ++i;
        } else {
          in_quotes = false;
        }
      } else {
        field.push_back(c);
      }
    } else {
      if (c == '"' && field.empty()) {
        in_quotes = true;
      } else if (c == ',') {
        row.push_back(std::move(field));
        field.clear();
      } else if (c == '\r') {
        continue;
      } else if (c == '\n') {
        row.push_back(std::move(field));
        field.clear();
        if (!row.empty()) {
          rows.push_back(std::move(row));
          row.clear();
        }
      } else {
        field.push_back(c);
      }
    }
  }
  if (!field.empty() || !row.empty()) {
    row.push_back(std::move(field));
    rows.push_back(std::move(row));
  }
  return rows;
}

}  // namespace

// static
VelvyPasswordStore* VelvyPasswordStore::GetInstance() {
  static base::NoDestructor<VelvyPasswordStore> instance;
  return instance.get();
}

VelvyPasswordStore::VelvyPasswordStore() {
  vault_path_ = VelvyConfigStore::GetInstance()->config_dir().Append(
      "passwords-chromium.enc.json");
}

VelvyPasswordStore::~VelvyPasswordStore() {
  WipeKeyMemory();
}

// static
std::optional<CredentialTarget> VelvyPasswordStore::NormalizeCredentialTarget(
    const std::string& raw) {
  std::string input(base::TrimWhitespaceASCII(raw, base::TRIM_ALL));
  if (input.empty()) {
    return std::nullopt;
  }

  std::string with_scheme;
  if (input.find("://") != std::string::npos) {
    with_scheme = input;
  } else {
    bool is_local =
        base::StartsWith(input, "localhost",
                         base::CompareCase::INSENSITIVE_ASCII) ||
        base::StartsWith(input, "127.") ||
        base::StartsWith(input, "192.168.") ||
        base::StartsWith(input, "10.") || input.front() == '[';
    size_t colon = input.rfind(':');
    bool has_443 = false;
    bool has_port = false;
    if (colon != std::string::npos && colon + 1 < input.size()) {
      size_t end = input.find_first_of("/?#", colon + 1);
      std::string port_str =
          input.substr(colon + 1, end == std::string::npos ? std::string::npos
                                                           : end - colon - 1);
      int port = 0;
      if (base::StringToInt(port_str, &port) && port > 0 && port <= 65535) {
        has_port = true;
        has_443 = (port == 443);
      }
    }
    if (is_local || (has_port && !has_443)) {
      with_scheme = (has_443 ? "https://" : "http://") + input;
    } else {
      with_scheme = "https://" + input;
    }
  }

  GURL parsed(with_scheme);
  if (!parsed.is_valid() ||
      (!parsed.SchemeIs("http") && !parsed.SchemeIs("https"))) {
    return std::nullopt;
  }
  std::string host = base::ToLowerASCII(parsed.host());
  if (host.empty()) {
    return std::nullopt;
  }
  if (parsed.has_port()) {
    host.push_back(':');
    host.append(parsed.port());
  }
  std::string origin = base::ToLowerASCII(parsed.DeprecatedGetOriginAsURL().spec());
  while (!origin.empty() && origin.back() == '/') {
    origin.pop_back();
  }
  return CredentialTarget{std::move(host), std::move(origin)};
}

// static
bool VelvyPasswordStore::IsCredentialCompatibleWithPage(
    const StoredPasswordEntry& entry,
    const std::string& page_url) {
  auto page = NormalizeCredentialTarget(page_url);
  if (!page.has_value()) {
    return false;
  }
  if (base::ToLowerASCII(entry.host) != page->host) {
    return false;
  }
  // Prevent HTTPS -> HTTP credential downgrade.
  if (base::StartsWith(entry.origin, "https://",
                       base::CompareCase::INSENSITIVE_ASCII) &&
      base::StartsWith(page->origin, "http://",
                       base::CompareCase::INSENSITIVE_ASCII)) {
    return false;
  }
  return true;
}

bool VelvyPasswordStore::HasVaultFile() const {
  return base::PathExists(vault_path_);
}

bool VelvyPasswordStore::IsLocked() const {
  if (unlocked_) {
    return false;
  }
  return explicitly_locked_ || HasVaultFile();
}

void VelvyPasswordStore::WipeKeyMemory() {
  SecureZeroBytes(master_key_);
  SecureZeroEntries(entries_);
}

void VelvyPasswordStore::Lock() {
  ++lock_generation_;
  WipeKeyMemory();
  unlocked_ = false;
  explicitly_locked_ = true;
}

bool VelvyPasswordStore::EnsureKeyLoaded(std::string* error_out) {
  if (master_key_.size() == 32) {
    return true;
  }
  std::vector<uint8_t> key;
  if (!LoadOrCreateVaultMasterKey(&key, error_out)) {
    available_ = false;
    return false;
  }
  available_ = true;
  master_key_ = std::move(key);
  return true;
}

bool VelvyPasswordStore::UnlockWithKeychain(std::string* error_out) {
  if (unlocked_) {
    return true;
  }
  if (!EnsureKeyLoaded(error_out)) {
    return false;
  }

  entries_.clear();
  if (!HasVaultFile()) {
    unlocked_ = true;
    explicitly_locked_ = false;
    return true;
  }

  std::string raw_json;
  if (!base::ReadFileToString(vault_path_, &raw_json)) {
    WipeKeyMemory();
    if (error_out) {
      *error_out = "Unable to read encrypted password vault file.";
    }
    return false;
  }

  auto parsed = base::JSONReader::ReadDict(
      raw_json, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
  if (!parsed.has_value()) {
    WipeKeyMemory();
    if (error_out) {
      *error_out = "Password vault file is malformed JSON.";
    }
    return false;
  }

  const std::string* nonce_b64 = parsed->FindString("nonce");
  const std::string* cipher_b64 = parsed->FindString("ciphertext");
  if (!nonce_b64 || !cipher_b64) {
    WipeKeyMemory();
    if (error_out) {
      *error_out = "Password vault file is missing encryption fields.";
    }
    return false;
  }

  auto nonce = base::Base64Decode(*nonce_b64);
  auto cipher = base::Base64Decode(*cipher_b64);
  if (!nonce.has_value() || !cipher.has_value() ||
      nonce->size() != kGcmNonceBytes) {
    WipeKeyMemory();
    if (error_out) {
      *error_out = "Password vault payload is corrupted.";
    }
    return false;
  }

  auto plaintext = crypto::aead::Open(
      crypto::aead::AES_256_GCM, master_key_, *cipher, *nonce,
      base::as_byte_span(std::string_view(kVaultAad)));
  if (!plaintext.has_value()) {
    WipeKeyMemory();
    if (error_out) {
      *error_out =
          "Failed to decrypt password vault (Keychain key mismatch or tampered file).";
    }
    return false;
  }

  std::string plain_str(base::as_string_view(*plaintext));
  auto list_val = base::JSONReader::ReadList(
      plain_str, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
  SecureZeroString(plain_str);
  SecureZeroBytes(*plaintext);
  if (!list_val.has_value()) {
    WipeKeyMemory();
    if (error_out) {
      *error_out = "Decrypted vault payload is malformed.";
    }
    return false;
  }

  for (const auto& item : *list_val) {
    if (!item.is_dict()) continue;
    const auto& d = item.GetDict();
    StoredPasswordEntry e;
    if (const auto* s = d.FindString("id")) e.id = *s;
    if (const auto* s = d.FindString("host")) e.host = *s;
    if (const auto* s = d.FindString("origin")) e.origin = *s;
    if (const auto* s = d.FindString("username")) e.username = *s;
    if (const auto* s = d.FindString("password")) e.password = *s;
    if (const auto* s = d.FindString("note")) e.note = *s;
    if (const auto* s = d.FindString("createdAt")) e.created_at = *s;
    if (const auto* s = d.FindString("updatedAt")) e.updated_at = *s;
    if (!e.id.empty() && !e.host.empty()) {
      entries_.push_back(std::move(e));
    }
  }

  unlocked_ = true;
  explicitly_locked_ = false;
  return true;
}

bool VelvyPasswordStore::PersistEncrypted(std::string* error_out) {
  if (!EnsureKeyLoaded(error_out)) {
    return false;
  }

  base::ListValue list;
  for (const auto& e : entries_) {
    base::DictValue d;
    d.Set("id", e.id);
    d.Set("host", e.host);
    d.Set("origin", e.origin);
    d.Set("username", e.username);
    d.Set("password", e.password);
    if (!e.note.empty()) d.Set("note", e.note);
    d.Set("createdAt", e.created_at);
    d.Set("updatedAt", e.updated_at);
    list.Append(std::move(d));
  }

  std::string plain_json;
  if (!base::JSONWriter::Write(list, &plain_json)) {
    if (error_out) *error_out = "Failed to serialize password vault.";
    return false;
  }

  std::vector<uint8_t> nonce = base::RandBytesAsVector(kGcmNonceBytes);
  std::vector<uint8_t> cipher = crypto::aead::Seal(
      crypto::aead::AES_256_GCM, master_key_, base::as_byte_span(plain_json),
      nonce, base::as_byte_span(std::string_view(kVaultAad)));
  SecureZeroString(plain_json);
  if (cipher.empty()) {
    if (error_out) *error_out = "Failed to encrypt password vault.";
    return false;
  }

  base::DictValue file_obj;
  file_obj.Set("schemaVersion", 1);
  file_obj.Set("cipher", "aes-256-gcm");
  file_obj.Set("nonce", base::Base64Encode(nonce));
  file_obj.Set("ciphertext", base::Base64Encode(cipher));

  std::string serialized;
  if (!base::JSONWriter::WriteWithOptions(
          file_obj, base::JSONWriter::OPTIONS_PRETTY_PRINT, &serialized)) {
    if (error_out) *error_out = "Failed to serialize encrypted vault envelope.";
    return false;
  }
  serialized.push_back('\n');

  if (!AtomicWritePrivateFile(vault_path_, serialized)) {
    if (error_out) *error_out = "Failed to write password vault file to disk.";
    return false;
  }
  return true;
}

base::ListValue VelvyPasswordStore::GetSummaries() const {
  base::ListValue out;
  if (IsLocked()) {
    return out;
  }
  for (const auto& e : entries_) {
    base::DictValue d;
    d.Set("id", e.id);
    d.Set("host", e.host);
    d.Set("origin", e.origin);
    d.Set("username", e.username);
    if (!e.note.empty()) d.Set("note", e.note);
    d.Set("updatedAt", e.updated_at);
    out.Append(std::move(d));
  }
  return out;
}

std::vector<StoredPasswordEntry> VelvyPasswordStore::FindForPageUrl(
    const std::string& page_url) const {
  std::vector<StoredPasswordEntry> matches;
  if (IsLocked()) {
    return matches;
  }
  for (const auto& e : entries_) {
    if (IsCredentialCompatibleWithPage(e, page_url)) {
      matches.push_back(e);
    }
  }
  return matches;
}

std::optional<StoredPasswordEntry> VelvyPasswordStore::GetEntry(
    const std::string& id) const {
  if (IsLocked()) {
    return std::nullopt;
  }
  for (const auto& e : entries_) {
    if (e.id == id) {
      return e;
    }
  }
  return std::nullopt;
}

bool VelvyPasswordStore::Upsert(const base::DictValue& input,
                                std::string* error_out) {
  if (IsLocked()) {
    if (error_out) *error_out = "Password vault is locked. Unlock it first.";
    return false;
  }
  const std::string* raw_target = input.FindString("urlOrHost");
  const std::string* password = input.FindString("password");
  if (!raw_target || raw_target->empty()) {
    if (error_out) *error_out = "Website URL or host is required.";
    return false;
  }
  if (!password || password->empty()) {
    if (error_out) *error_out = "Password is required.";
    return false;
  }

  auto target = NormalizeCredentialTarget(*raw_target);
  if (!target.has_value()) {
    if (error_out) *error_out = "Enter a valid http:// or https:// website URL.";
    return false;
  }

  const std::string username =
      input.FindString("username")
          ? std::string(base::TrimWhitespaceASCII(*input.FindString("username"),
                                                  base::TRIM_ALL))
          : "";
  const std::string note =
      input.FindString("note")
          ? std::string(base::TrimWhitespaceASCII(*input.FindString("note"),
                                                  base::TRIM_ALL))
          : "";
  const std::string req_id =
      input.FindString("id") ? *input.FindString("id") : "";
  const std::string now = VelvyConfigStore::CurrentIsoTimestamp();

  // Snapshot prior in-memory state so a failed PersistEncrypted() rolls back
  // cleanly without leaving phantom unsaved entries or unlocked state.
  std::vector<StoredPasswordEntry> backup_entries = entries_;
  const bool prev_unlocked = unlocked_;
  const bool prev_explicitly_locked = explicitly_locked_;

  unlocked_ = true;
  explicitly_locked_ = false;

  StoredPasswordEntry* existing = nullptr;
  if (!req_id.empty()) {
    for (auto& e : entries_) {
      if (e.id == req_id) {
        existing = &e;
        break;
      }
    }
  }
  if (!existing) {
    for (auto& e : entries_) {
      if (e.host == target->host &&
          base::ToLowerASCII(e.username) == base::ToLowerASCII(username)) {
        existing = &e;
        break;
      }
    }
  }

  if (existing) {
    existing->host = target->host;
    existing->origin = target->origin;
    existing->username = username;
    existing->password = *password;
    existing->note = note;
    existing->updated_at = now;
  } else {
    StoredPasswordEntry fresh;
    fresh.id = VelvyConfigStore::GenerateId("pw");
    fresh.host = target->host;
    fresh.origin = target->origin;
    fresh.username = username;
    fresh.password = *password;
    fresh.note = note;
    fresh.created_at = now;
    fresh.updated_at = now;
    entries_.insert(entries_.begin(), std::move(fresh));
  }

  if (!PersistEncrypted(error_out)) {
    SecureZeroEntries(entries_);
    entries_ = std::move(backup_entries);
    unlocked_ = prev_unlocked;
    explicitly_locked_ = prev_explicitly_locked;
    return false;
  }
  SecureZeroEntries(backup_entries);
  return true;
}

bool VelvyPasswordStore::Delete(const std::string& id, std::string* error_out) {
  if (IsLocked()) {
    if (error_out) *error_out = "Password vault is locked.";
    return false;
  }
  std::vector<StoredPasswordEntry> backup_entries = entries_;
  auto prev_size = entries_.size();
  entries_.erase(std::remove_if(entries_.begin(), entries_.end(),
                                [&id](const StoredPasswordEntry& e) {
                                  return e.id == id;
                                }),
                 entries_.end());
  if (entries_.size() == prev_size) {
    SecureZeroEntries(backup_entries);
    return false;
  }
  if (!PersistEncrypted(error_out)) {
    SecureZeroEntries(entries_);
    entries_ = std::move(backup_entries);
    return false;
  }
  SecureZeroEntries(backup_entries);
  return true;
}

bool VelvyPasswordStore::ExportCsv(const base::FilePath& path,
                                   int* count_out,
                                   std::string* error_out) const {
  if (IsLocked()) {
    if (error_out) *error_out = "Unlock the password vault before exporting.";
    return false;
  }
  std::string csv = "name,url,username,password,note\n";
  for (const auto& e : entries_) {
    csv += EscapeCsvField(e.host) + "," + EscapeCsvField(e.origin) + "," +
           EscapeCsvField(e.username) + "," + EscapeCsvField(e.password) + "," +
           EscapeCsvField(e.note) + "\n";
  }
  if (!AtomicWritePrivateFile(path, csv)) {
    if (error_out) *error_out = "Failed to write CSV export file.";
    return false;
  }
  if (count_out) *count_out = static_cast<int>(entries_.size());
  return true;
}

bool VelvyPasswordStore::ImportCsv(const base::FilePath& path,
                                   int* count_out,
                                   int* skipped_out,
                                   std::string* error_out) {
  if (IsLocked()) {
    if (error_out) *error_out = "Unlock the password vault before importing.";
    return false;
  }
  std::string content;
  if (!base::ReadFileToString(path, &content)) {
    if (error_out) *error_out = "Unable to read CSV file.";
    return false;
  }
  // Strip UTF-8 BOM if exported by Excel/1Password/Chrome.
  if (content.size() >= 3 &&
      static_cast<unsigned char>(content[0]) == 0xEF &&
      static_cast<unsigned char>(content[1]) == 0xBB &&
      static_cast<unsigned char>(content[2]) == 0xBF) {
    content.erase(0, 3);
  }
  auto rows = ParseCsv(content);
  SecureZeroString(content);
  if (rows.size() < 2) {
    if (error_out) *error_out = "CSV file contains no password rows.";
    return false;
  }

  int url_col = -1, user_col = -1, pass_col = -1, note_col = -1;
  for (size_t i = 0; i < rows[0].size(); ++i) {
    std::string h = base::ToLowerASCII(
        base::TrimWhitespaceASCII(rows[0][i], base::TRIM_ALL));
    if (h == "url" || h == "origin" || h == "host" || h == "website") url_col = i;
    else if (h == "username" || h == "login" || h == "user") user_col = i;
    else if (h == "password" || h == "pass") pass_col = i;
    else if (h == "note" || h == "notes") note_col = i;
  }
  if (url_col < 0 || pass_col < 0) {
    if (error_out) *error_out = "CSV header must include url and password columns.";
    return false;
  }

  std::vector<StoredPasswordEntry> backup_entries = entries_;
  const bool prev_unlocked = unlocked_;
  const bool prev_explicitly_locked = explicitly_locked_;

  int imported = 0;
  int skipped = 0;
  unlocked_ = true;
  explicitly_locked_ = false;
  const std::string now = VelvyConfigStore::CurrentIsoTimestamp();

  for (size_t r = 1; r < rows.size(); ++r) {
    const auto& cols = rows[r];
    if (static_cast<int>(cols.size()) <= std::max(url_col, pass_col)) {
      ++skipped;
      continue;
    }
    auto target = NormalizeCredentialTarget(cols[url_col]);
    const std::string& pw = cols[pass_col];
    if (!target.has_value() || pw.empty()) {
      ++skipped;
      continue;
    }
    const std::string user =
        (user_col >= 0 && static_cast<int>(cols.size()) > user_col)
            ? std::string(base::TrimWhitespaceASCII(cols[user_col], base::TRIM_ALL))
            : "";
    const std::string note =
        (note_col >= 0 && static_cast<int>(cols.size()) > note_col)
            ? std::string(base::TrimWhitespaceASCII(cols[note_col], base::TRIM_ALL))
            : "";

    StoredPasswordEntry* existing = nullptr;
    for (auto& e : entries_) {
      if (e.host == target->host &&
          base::ToLowerASCII(e.username) == base::ToLowerASCII(user)) {
        existing = &e;
        break;
      }
    }
    if (existing) {
      existing->origin = target->origin;
      existing->password = pw;
      if (!note.empty()) existing->note = note;
      existing->updated_at = now;
    } else {
      StoredPasswordEntry fresh;
      fresh.id = VelvyConfigStore::GenerateId("pw");
      fresh.host = target->host;
      fresh.origin = target->origin;
      fresh.username = user;
      fresh.password = pw;
      fresh.note = note;
      fresh.created_at = now;
      fresh.updated_at = now;
      entries_.push_back(std::move(fresh));
    }
    ++imported;
  }

  if (imported > 0 && !PersistEncrypted(error_out)) {
    SecureZeroEntries(entries_);
    entries_ = std::move(backup_entries);
    unlocked_ = prev_unlocked;
    explicitly_locked_ = prev_explicitly_locked;
    return false;
  }
  SecureZeroEntries(backup_entries);
  if (count_out) *count_out = imported;
  if (skipped_out) *skipped_out = skipped;
  return true;
}

}  // namespace velvy
