// Copyright (c) 2026 Velvy Browser. All rights reserved.

#include "velvy/host/velvy_config_store.h"

#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <map>
#include <utility>

#include "base/containers/span.h"
#include "base/files/file_util.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/logging.h"
#include "base/rand_util.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/strings/stringprintf.h"
#include "base/time/time.h"
#include "chrome/browser/browser_process.h"
#include "chrome/common/pref_names.h"
#include "components/prefs/pref_service.h"

namespace velvy {

namespace {

constexpr size_t kMaxHistoryEntries = 5000;
constexpr size_t kMaxRecentUrls = 60;

base::DictValue MakeDefaultSpace(const std::string& id,
                                 const std::string& name,
                                 const std::string& icon,
                                 const std::string& accent,
                                 const std::string& partition) {
  base::DictValue s;
  s.Set("id", id);
  s.Set("name", name);
  s.Set("icon", icon);
  s.Set("accentColor", accent);
  s.Set("partition", partition);
  s.Set("isolatedSession", true);
  s.Set("favorites", base::ListValue());
  s.Set("favoritesCollapsed", false);
  s.Set("pinned", base::ListValue());
  s.Set("pinnedCollapsed", false);
  s.Set("bookmarks", base::ListValue());
  return s;
}

std::string ResolvePresetDohTemplate(const std::string& provider) {
  if (provider == "cloudflare") {
    return "https://chrome.cloudflare-dns.com/dns-query";
  }
  if (provider == "google") {
    return "https://dns.google/dns-query{?dns}";
  }
  if (provider == "quad9") {
    return "https://dns.quad9.net/dns-query";
  }
  if (provider == "opendns") {
    return "https://doh.opendns.com/dns-query";
  }
  if (provider == "nextdns") {
    return "https://dns.nextdns.io/dns-query";
  }
  if (provider == "adguard") {
    return "https://dns.adguard-dns.com/dns-query";
  }
  if (provider == "cleanbrowsing") {
    return "https://doh.cleanbrowsing.org/doh/family-filter/{?dns}";
  }
  return "";
}

}  // namespace

// static
VelvyConfigStore* VelvyConfigStore::GetInstance() {
  static base::NoDestructor<VelvyConfigStore> instance;
  return instance.get();
}

VelvyConfigStore::VelvyConfigStore() {
  const char* home = std::getenv("HOME");
  base::FilePath home_dir = home ? base::FilePath(home) : base::FilePath("/tmp");
  config_dir_ = home_dir.Append(".config").Append("velvy");
  config_path_ = config_dir_.Append("config.json");
  history_path_ = config_dir_.Append("history.json");
  extensions_dir_ = config_dir_.Append("extensions");

  base::CreateDirectory(config_dir_);
  chmod(config_dir_.value().c_str(), 0700);
  base::CreateDirectory(extensions_dir_);

  LoadConfig();
  LoadHistory();
}

VelvyConfigStore::~VelvyConfigStore() = default;

// static
std::string VelvyConfigStore::GenerateId(const std::string& prefix) {
  uint64_t r = base::RandUint64();
  return prefix + "-" + base::HexEncode(base::byte_span_from_ref(r));
}

// static
std::string VelvyConfigStore::CurrentIsoTimestamp() {
  base::Time::Exploded ex;
  base::Time::Now().UTCExplode(&ex);
  return base::StringPrintf("%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", ex.year,
                            ex.month, ex.day_of_month, ex.hour, ex.minute,
                            ex.second, ex.millisecond);
}

// static
base::DictValue VelvyConfigStore::BuildDefaultConfig() {
  base::DictValue cfg;
  cfg.Set("schemaVersion", 1);
  cfg.Set("activeSpaceId", "space-work");
  cfg.Set("appIcon", "warm-sunset");
  cfg.Set("theme", "dark");
  cfg.Set("windowBezel", true);
  cfg.Set("windowBezelWidth", 6);
  cfg.Set("showScrollbars", true);
  cfg.Set("sidebarWidth", 248);
  cfg.Set("sidebarCollapsed", false);
  cfg.Set("hoverPeekEnabled", true);
  cfg.Set("autoSleepMinutes", 10);
  cfg.Set("autoSleepFavorites", false);
  cfg.Set("autoSleepPinned", false);
  cfg.Set("searchEngine", "google");
  cfg.Set("customSearchUrl", "");
  cfg.Set("searchSuggestionsEnabled", true);
  cfg.Set("downloadDir", "");
  cfg.Set("askWhereToSave", false);
  cfg.Set("autoCheckUpdates", true);

  base::ListValue app_patterns;
  app_patterns.Append("code-server");
  app_patterns.Append("vscode");
  app_patterns.Append(":8080");
  app_patterns.Append(":8443/code");
  cfg.Set("defaultAppModePatterns", std::move(app_patterns));

  cfg.Set("shortcuts", base::DictValue());

  base::ListValue spaces;
  spaces.Append(MakeDefaultSpace("space-work", "Work", "\xF0\x9F\x92\xBB",
                                 "#6366f1", "persist:space-work"));
  spaces.Append(MakeDefaultSpace("space-personal", "Personal",
                                 "\xF0\x9F\x8C\x90", "#10b981",
                                 "persist:space-personal"));
  cfg.Set("spaces", std::move(spaces));

  cfg.Set("spaceRoutingRules", base::ListValue());
  cfg.Set("trustedCerts", base::ListValue());
  cfg.Set("sitePermissions", base::ListValue());
  cfg.Set("ignoredPasswordHosts", base::ListValue());
  cfg.Set("blockNewTabsGlobal", false);
  cfg.Set("blockNewTabsHosts", base::ListValue());
  cfg.Set("blockNewTabsAllowedHosts", base::ListValue());

  base::DictValue ad_blocker;
  ad_blocker.Set("enabled", true);
  ad_blocker.Set("mode", "ads-and-trackers");
  ad_blocker.Set("cosmeticFiltering", true);
  ad_blocker.Set("disabledHosts", base::ListValue());
  cfg.Set("adBlocker", std::move(ad_blocker));

  base::DictValue secure_dns;
  secure_dns.Set("mode", "automatic");
  secure_dns.Set("provider", "cloudflare");
  secure_dns.Set("customTemplates", "");
  cfg.Set("secureDns", std::move(secure_dns));

  cfg.Set("pageModifications", base::ListValue());
  cfg.Set("unpackedExtensions", base::ListValue());
  cfg.Set("disabledExtensionIds", base::ListValue());
  cfg.Set("unpinnedExtensionIds", base::ListValue());
  cfg.Set("recentUrls", base::ListValue());
  return cfg;
}

// static
void VelvyConfigStore::EnsureConfigDefaults(base::DictValue& cfg) {
  base::DictValue defaults = BuildDefaultConfig();
  for (auto [key, val] : defaults) {
    if (!cfg.Find(key)) {
      cfg.Set(key, val.Clone());
    }
  }
  // Ensure nested dictionaries contain all default sub-keys even after partial
  // updates or schema upgrades.
  for (const char* nested_key : {"secureDns", "adBlocker"}) {
    const base::DictValue* def_sub = defaults.FindDict(nested_key);
    if (!def_sub) continue;
    base::DictValue* cur_sub = cfg.FindDict(nested_key);
    if (!cur_sub) {
      cfg.Set(nested_key, def_sub->Clone());
    } else {
      for (auto [sub_k, sub_v] : *def_sub) {
        if (!cur_sub->Find(sub_k)) {
          cur_sub->Set(sub_k, sub_v.Clone());
        }
      }
    }
  }
  auto* spaces = cfg.FindList("spaces");
  if (!spaces || spaces->empty()) {
    cfg.Set("spaces", defaults.FindList("spaces")->Clone());
    spaces = cfg.FindList("spaces");
  }
  for (auto& item : *spaces) {
    if (!item.is_dict()) {
      continue;
    }
    base::DictValue& s = item.GetDict();
    if (const std::string* sid = s.FindString("id"); sid && !sid->empty()) {
      s.Set("isolatedSession", true);
      s.Set("partition", "persist:" + *sid);
    }
    if (!s.FindList("favorites")) s.Set("favorites", base::ListValue());
    if (!s.FindBool("favoritesCollapsed")) s.Set("favoritesCollapsed", false);
    if (!s.FindList("pinned")) s.Set("pinned", base::ListValue());
    if (!s.FindList("bookmarks")) s.Set("bookmarks", base::ListValue());
    if (!s.FindBool("pinnedCollapsed")) s.Set("pinnedCollapsed", false);
  }
  // Ensure activeSpaceId points to an existing space.
  const std::string* active_id = cfg.FindString("activeSpaceId");
  bool found = false;
  if (active_id) {
    for (const auto& item : *spaces) {
      if (item.is_dict()) {
        const std::string* id = item.GetDict().FindString("id");
        if (id && *id == *active_id) {
          found = true;
          break;
        }
      }
    }
  }
  if (!found && !spaces->empty() && (*spaces)[0].is_dict()) {
    if (const std::string* first_id = (*spaces)[0].GetDict().FindString("id")) {
      cfg.Set("activeSpaceId", *first_id);
    }
  }
  // Clamp bezel width 2..10
  int bw = cfg.FindInt("windowBezelWidth").value_or(6);
  cfg.Set("windowBezelWidth", std::clamp(bw, 2, 10));

  // Normalize & migrate sitePermissions (expand legacy "media" -> "camera" +
  // "microphone", strip invalid "openExternal":"allow", deduplicate).
  if (auto* perms = cfg.FindList("sitePermissions")) {
    static const char* const kCanonicalPerms[] = {
        "geolocation",      "camera",            "microphone",
        "notifications",    "display-capture",   "clipboard-read",
        "midi",             "sensors",           "window-management",
        "idle-detection",   "speaker-selection", "local-network",
        "openExternal"};
    auto is_canonical = [](const std::string& p) {
      for (const char* c : kCanonicalPerms) {
        if (p == c) return true;
      }
      return false;
    };
    std::map<std::string, base::DictValue> dedup;
    // Pass 1: expand legacy "media" first so explicit camera/mic win.
    for (const auto& item : *perms) {
      if (!item.is_dict()) continue;
      const auto& d = item.GetDict();
      const std::string* h = d.FindString("host");
      const std::string* p = d.FindString("permission");
      const std::string* dec = d.FindString("decision");
      if (!h || !p || !dec || *p != "media") continue;
      if (*dec != "allow" && *dec != "deny") continue;
      std::string host = base::ToLowerASCII(*h);
      base::TrimWhitespaceASCII(host, base::TRIM_ALL, &host);
      if (host.empty()) continue;
      const std::string* ts = d.FindString("updatedAt");
      std::string updated = ts ? *ts : CurrentIsoTimestamp();
      for (const char* expanded : {"camera", "microphone"}) {
        std::string key = host + "::" + expanded;
        if (!dedup.count(key)) {
          base::DictValue rule;
          rule.Set("host", host);
          rule.Set("permission", expanded);
          rule.Set("decision", *dec);
          rule.Set("updatedAt", updated);
          dedup[key] = std::move(rule);
        }
      }
    }
    // Pass 2: apply explicit canonical rules.
    for (const auto& item : *perms) {
      if (!item.is_dict()) continue;
      const auto& d = item.GetDict();
      const std::string* h = d.FindString("host");
      const std::string* p = d.FindString("permission");
      const std::string* dec = d.FindString("decision");
      if (!h || !p || !dec || !is_canonical(*p)) continue;
      if (*dec != "allow" && *dec != "deny") continue;
      if (*p == "openExternal" && *dec == "allow") continue;
      std::string host = base::ToLowerASCII(*h);
      base::TrimWhitespaceASCII(host, base::TRIM_ALL, &host);
      if (host.empty()) continue;
      const std::string* ts = d.FindString("updatedAt");
      base::DictValue rule;
      rule.Set("host", host);
      rule.Set("permission", *p);
      rule.Set("decision", *dec);
      rule.Set("updatedAt", ts ? *ts : CurrentIsoTimestamp());
      dedup[host + "::" + *p] = std::move(rule);
    }
    base::ListValue normalized;
    for (auto& [k, v] : dedup) {
      normalized.Append(std::move(v));
    }
    cfg.Set("sitePermissions", std::move(normalized));
  }
}

void VelvyConfigStore::LoadConfig() {
  std::string raw;
  if (base::PathExists(config_path_) &&
      base::ReadFileToString(config_path_, &raw)) {
    auto parsed =
        base::JSONReader::ReadDict(raw, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
    if (parsed.has_value()) {
      config_ = std::move(*parsed);
      EnsureConfigDefaults(config_);
      return;
    }
    LOG(WARNING) << "[velvy] Failed to parse config.json, loading defaults";
  }
  config_ = BuildDefaultConfig();
  Save();
}

void VelvyConfigStore::LoadHistory() {
  history_.clear();
  std::string raw;
  if (!base::PathExists(history_path_) ||
      !base::ReadFileToString(history_path_, &raw)) {
    return;
  }
  auto parsed =
      base::JSONReader::Read(raw, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
  if (parsed.has_value() && parsed->is_list()) {
    history_ = std::move(parsed->GetList());
  }
}

// static
bool VelvyConfigStore::AtomicWritePrivateJson(const base::FilePath& target,
                                              const base::ValueView& value) {
  std::string serialized;
  if (!base::JSONWriter::WriteWithOptions(
          value, base::JSONWriter::OPTIONS_PRETTY_PRINT, &serialized)) {
    return false;
  }
  serialized.push_back('\n');

  base::FilePath dir = target.DirName();
  if (!base::DirectoryExists(dir)) {
    base::CreateDirectory(dir);
    chmod(dir.value().c_str(), 0700);
  }

  // Create randomized private temp file with O_EXCL and mode 0600 from birth
  // so no world-readable window or symlink clobber is possible.
  base::FilePath tmp = target.AddExtension(GenerateId("tmp"));
  int fd = open(tmp.value().c_str(), O_WRONLY | O_CREAT | O_EXCL, 0600);
  if (fd < 0) {
    return false;
  }
  const bool wrote = base::WriteFileDescriptor(fd, serialized);
  if (wrote) {
    fsync(fd);
  }
  close(fd);
  if (!wrote) {
    unlink(tmp.value().c_str());
    return false;
  }
  chmod(tmp.value().c_str(), 0600);
  if (rename(tmp.value().c_str(), target.value().c_str()) != 0) {
    unlink(tmp.value().c_str());
    return false;
  }
  chmod(target.value().c_str(), 0600);
  return true;
}

bool VelvyConfigStore::Save() {
  return AtomicWritePrivateJson(config_path_, config_);
}

bool VelvyConfigStore::SaveHistory() {
  return AtomicWritePrivateJson(history_path_, history_);
}

std::string VelvyConfigStore::ApplySecureDnsToLocalState() {
  if (!g_browser_process || !g_browser_process->local_state()) {
    return "";
  }
  PrefService* prefs = g_browser_process->local_state();
  const base::DictValue* dns = config_.FindDict("secureDns");
  std::string mode = "automatic";
  std::string provider = "cloudflare";
  std::string custom_templates;
  if (dns) {
    if (const std::string* m = dns->FindString("mode")) mode = *m;
    if (const std::string* p = dns->FindString("provider")) provider = *p;
    if (const std::string* c = dns->FindString("customTemplates")) {
      custom_templates = *c;
    }
  }

  if (mode == "off") {
    prefs->SetString(prefs::kDnsOverHttpsMode, "off");
    prefs->SetString(prefs::kDnsOverHttpsTemplates, "");
    return "";
  }

  std::string templates;
  if (mode == "secure") {
    if (provider == "custom") {
      // Collapse newlines into space-separated DoH URIs.
      std::vector<std::string> parts = base::SplitString(
          custom_templates, " \t\r\n", base::TRIM_WHITESPACE,
          base::SPLIT_WANT_NONEMPTY);
      std::vector<std::string> valid;
      for (const auto& part : parts) {
        if (base::StartsWith(part, "https://",
                             base::CompareCase::INSENSITIVE_ASCII)) {
          valid.push_back(part);
        }
      }
      templates = base::JoinString(valid, " ");
      if (templates.empty()) {
        // Safe automatic fallback when custom templates are empty/invalid.
        prefs->SetString(prefs::kDnsOverHttpsMode, "automatic");
        prefs->SetString(prefs::kDnsOverHttpsTemplates, "");
        return "Custom DoH template URL must start with https:// (fell back to Automatic)";
      }
    } else {
      templates = ResolvePresetDohTemplate(provider);
    }
    prefs->SetString(prefs::kDnsOverHttpsMode, "secure");
    prefs->SetString(prefs::kDnsOverHttpsTemplates, templates);
    return "";
  }

  prefs->SetString(prefs::kDnsOverHttpsMode, "automatic");
  prefs->SetString(prefs::kDnsOverHttpsTemplates, "");
  return "";
}

void VelvyConfigStore::RecordHistoryVisit(const std::string& url,
                                          const std::string& title,
                                          const std::string& favicon,
                                          const std::string& space_id) {
  if (!base::StartsWith(url, "http://", base::CompareCase::INSENSITIVE_ASCII) &&
      !base::StartsWith(url, "https://",
                        base::CompareCase::INSENSITIVE_ASCII)) {
    return;
  }
  const std::string now = CurrentIsoTimestamp();

  // Deduplicate immediate revisit of the top entry for the same URL.
  if (!history_.empty() && history_[0].is_dict()) {
    const std::string* prev_url = history_[0].GetDict().FindString("url");
    if (prev_url && *prev_url == url) {
      history_[0].GetDict().Set("title", title.empty() ? url : title);
      if (!favicon.empty()) {
        history_[0].GetDict().Set("favicon", favicon);
      }
      history_[0].GetDict().Set("visitedAt", now);
      SaveHistory();
      return;
    }
  }

  base::DictValue entry;
  entry.Set("id", GenerateId("hist"));
  entry.Set("url", url);
  entry.Set("title", title.empty() ? url : title);
  if (!favicon.empty()) {
    entry.Set("favicon", favicon);
  }
  entry.Set("spaceId", space_id);
  entry.Set("visitedAt", now);

  history_.Insert(history_.begin(), base::Value(std::move(entry)));
  while (history_.size() > kMaxHistoryEntries) {
    history_.erase(history_.end() - 1);
  }
  SaveHistory();
}

base::DictValue VelvyConfigStore::QueryHistory(const std::string& query,
                                               int limit) const {
  std::string q = base::ToLowerASCII(base::TrimWhitespaceASCII(query, base::TRIM_ALL));
  base::ListValue matches;
  int cap = std::clamp(limit > 0 ? limit : 300, 1, 1000);
  int total = 0;

  for (const auto& item : history_) {
    if (!item.is_dict()) continue;
    const base::DictValue& d = item.GetDict();
    const std::string* u = d.FindString("url");
    const std::string* t = d.FindString("title");
    if (!q.empty()) {
      bool hit = (u && base::ToLowerASCII(*u).find(q) != std::string::npos) ||
                 (t && base::ToLowerASCII(*t).find(q) != std::string::npos);
      if (!hit) continue;
    }
    total++;
    if (static_cast<int>(matches.size()) < cap) {
      matches.Append(d.Clone());
    }
  }

  base::DictValue out;
  out.Set("entries", std::move(matches));
  out.Set("totalCount", total);
  return out;
}

void VelvyConfigStore::DeleteHistoryEntry(const std::string& id) {
  history_.EraseIf([&id](const base::Value& v) {
    if (!v.is_dict()) return false;
    const std::string* entry_id = v.GetDict().FindString("id");
    return entry_id && *entry_id == id;
  });
  SaveHistory();
}

int VelvyConfigStore::ClearHistory(const std::string& range) {
  const size_t before = history_.size();
  if (range == "all") {
    history_.clear();
    SaveHistory();
    return static_cast<int>(before);
  }
  base::Time cutoff = base::Time::Now();
  if (range == "hour") {
    cutoff -= base::Hours(1);
  } else if (range == "today") {
    cutoff -= base::Hours(24);
  } else if (range == "week") {
    cutoff -= base::Days(7);
  } else {
    return 0;
  }
  history_.EraseIf([cutoff](const base::Value& v) {
    if (!v.is_dict()) return false;
    const std::string* ts = v.GetDict().FindString("visitedAt");
    if (!ts) return false;
    base::Time parsed;
    if (!base::Time::FromString(ts->c_str(), &parsed)) {
      return false;
    }
    return parsed >= cutoff;
  });
  SaveHistory();
  return static_cast<int>(before - history_.size());
}

void VelvyConfigStore::RecordRecentUrl(const std::string& url,
                                       const std::string& title) {
  if (!base::StartsWith(url, "http://", base::CompareCase::INSENSITIVE_ASCII) &&
      !base::StartsWith(url, "https://",
                        base::CompareCase::INSENSITIVE_ASCII)) {
    return;
  }
  base::ListValue* recent = config_.FindList("recentUrls");
  if (!recent) {
    config_.Set("recentUrls", base::ListValue());
    recent = config_.FindList("recentUrls");
  }
  recent->EraseIf([&url](const base::Value& v) {
    if (!v.is_dict()) return false;
    const std::string* u = v.GetDict().FindString("url");
    return u && *u == url;
  });
  base::DictValue entry;
  entry.Set("url", url);
  entry.Set("title", title.empty() ? url : title);
  entry.Set("visitedAt", CurrentIsoTimestamp());
  recent->Insert(recent->begin(), base::Value(std::move(entry)));
  while (recent->size() > kMaxRecentUrls) {
    recent->erase(recent->end() - 1);
  }
  Save();
}

}  // namespace velvy
