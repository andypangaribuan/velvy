// Copyright (c) 2026 Velvy Browser. All rights reserved.

#include "velvy/host/velvy_browser_host.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <map>
#include <set>
#include <utility>

#include "base/base64.h"
#include "base/command_line.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/strings/escape.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/app/chrome_command_ids.h"
#include "chrome/browser/content_settings/host_content_settings_map_factory.h"
#include "chrome/browser/devtools/devtools_window.h"
#include "chrome/browser/extensions/extension_action_runner.h"
#include "chrome/browser/extensions/extension_view_host.h"
#include "chrome/browser/extensions/extension_view_host_factory.h"
#include "chrome/browser/extensions/updater/extension_updater.h"
#include "chrome/browser/lifetime/application_lifetime.h"
#include "chrome/browser/media/webrtc/media_capture_devices_dispatcher.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_commands.h"
#include "chrome/browser/ui/browser_tabstrip.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/extensions/extension_popup_types.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/tabs/tab_enums.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/views/bookmarks/bookmark_bar_view.h"
#include "chrome/browser/ui/views/extensions/extension_popup.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/contents_web_view.h"
#include "chrome/browser/ui/views/frame/multi_contents_view.h"
#include "chrome/browser/ui/views/frame/tab_strip_region_view.h"
#include "chrome/browser/ui/views/frame/top_container_view.h"
#include "chrome/browser/ui/views/infobars/infobar_container_view.h"
#include "chrome/browser/ui/views/toolbar/toolbar_view.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "chrome/common/webui_url_constants.h"
#include "components/content_settings/core/browser/host_content_settings_map.h"
#include "components/content_settings/core/common/content_settings.h"
#include "components/content_settings/core/common/content_settings_types.h"
#include "components/content_settings/core/common/content_settings_utils.h"
#include "components/download/public/common/download_item.h"
#include "components/favicon/content/content_favicon_driver.h"
#include "components/find_in_page/find_tab_helper.h"
#include "components/find_in_page/find_types.h"
#include "components/input/native_web_keyboard_event.h"
#include "components/permissions/permission_request.h"
#include "components/permissions/request_type.h"
#include "components/prefs/pref_service.h"
#include "components/sessions/content/session_tab_helper.h"
#include "components/version_info/version_info.h"
#include "components/zoom/zoom_controller.h"
#include "content/public/browser/browsing_data_filter_builder.h"
#include "content/public/browser/browsing_data_remover.h"
#include "content/public/browser/context_menu_params.h"
#include "content/public/browser/download_manager.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_process_host.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/security_principal.h"
#include "content/public/browser/site_instance.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/storage_partition_config.h"
#include "content/public/browser/visibility.h"
#include "content/public/browser/web_contents.h"
#include "extensions/browser/disable_reason.h"
#include "extensions/browser/extension_action.h"
#include "extensions/browser/extension_action_manager.h"
#include "extensions/browser/extension_host.h"
#include "extensions/browser/extension_registrar.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/browser/uninstall_reason.h"
#include "extensions/browser/unpacked_installer.h"
#include "extensions/common/extension.h"
#include "extensions/common/icons/extension_icon_set.h"
#include "extensions/common/manifest_handlers/icons_handler.h"
#include "extensions/common/manifest_handlers/options_page_info.h"
#include "net/base/net_errors.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"
#include "net/cert/x509_certificate.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "third_party/blink/public/common/input/web_input_event.h"
#include "third_party/blink/public/common/page/page_zoom.h"
#include "third_party/blink/public/mojom/favicon/favicon_url.mojom.h"
#include "third_party/blink/public/mojom/mediastream/media_stream.mojom.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/base/hit_test.h"
#include "ui/base/page_transition_types.h"
#include "ui/base/window_open_disposition.h"
#include "ui/compositor/layer.h"
#include "ui/events/keycodes/keyboard_codes.h"
#include "ui/gfx/codec/png_codec.h"
#include "ui/gfx/geometry/rounded_corners_f.h"
#include "ui/gfx/image/image.h"
#include "ui/native_theme/native_theme.h"
#include "ui/views/bubble/bubble_anchor.h"
#include "ui/views/bubble/bubble_border.h"
#include "ui/views/controls/native/native_view_host.h"
#include "ui/views/controls/webview/webview.h"
#include "ui/views/widget/widget.h"
#include "ui/views/widget/widget_delegate.h"
#include "url/gurl.h"
#include "velvy/host/velvy_ad_blocker.h"
#include "velvy/host/velvy_api_inspector.h"
#include "velvy/host/velvy_config_store.h"
#include "velvy/host/velvy_hooks.h"
#include "velvy/host/velvy_mac_utils.h"
#include "velvy/host/velvy_password_store.h"
#include "velvy/host/velvy_updater.h"
#include "velvy/host/velvy_webui_handler.h"

namespace velvy {

namespace {

constexpr int kGlanceHeaderHeight = 40;
constexpr int kGlanceInset = 4;
constexpr int kSplitGap = 4;
constexpr int kMinWindowBezelWidth = 2;
constexpr int kMaxWindowBezelWidth = 10;
constexpr int kMinInnerCornerRadius = 4;
constexpr int32_t kVelvyIsolatedWorldId = ISOLATED_WORLD_ID_CHROME_INTERNAL;

bool IsInternalBrowserScheme(const GURL& url) {
  const GURL effective =
      url.SchemeIs("view-source") ? GURL(url.GetContent()) : url;
  return effective.SchemeIs("chrome") ||
         effective.SchemeIs("chrome-extension") ||
         effective.SchemeIs("devtools") ||
         effective.SchemeIs("chrome-untrusted") ||
         effective.SchemeIs("view-source");
}

// Lightweight LoginDelegate owned by Chromium while Velvy's Layer 3
// `auth-prompt` modal is displayed.
class VelvyLoginDelegate : public content::LoginDelegate {
 public:
  explicit VelvyLoginDelegate(base::OnceClosure on_destroyed)
      : on_destroyed_(std::move(on_destroyed)) {}
  ~VelvyLoginDelegate() override {
    if (on_destroyed_) std::move(on_destroyed_).Run();
  }

 private:
  base::OnceClosure on_destroyed_;
};

std::string FormatSha256Fingerprint(const net::SHA256HashValue& hash) {
  std::string hex = base::ToUpperASCII(base::HexEncode(hash));
  std::string formatted;
  formatted.reserve(hex.size() + hex.size() / 2);
  for (size_t i = 0; i < hex.size(); i += 2) {
    if (i > 0) formatted.push_back(':');
    formatted.append(hex.substr(i, 2));
  }
  return formatted;
}

std::map<content::WebContents*, VelvyBrowserHost*>& GetUiWebContentsRegistry() {
  static base::NoDestructor<std::map<content::WebContents*, VelvyBrowserHost*>>
      registry;
  return *registry;
}

std::set<VelvyBrowserHost*>& GetAllHosts() {
  static base::NoDestructor<std::set<VelvyBrowserHost*>> hosts;
  return *hosts;
}

std::string NormalizeHost(const std::string& url_or_host) {
  std::string trimmed =
      base::ToLowerASCII(base::TrimWhitespaceASCII(url_or_host, base::TRIM_ALL));
  if (trimmed.empty()) return "";
  GURL parsed(trimmed);
  if (!parsed.is_valid()) {
    parsed = GURL("https://" + trimmed);
  }
  if (!parsed.is_valid()) return "";
  return base::ToLowerASCII(parsed.host());
}

std::string NormalizeSiteHostWithPort(const std::string& url_or_host) {
  std::string trimmed =
      base::ToLowerASCII(base::TrimWhitespaceASCII(url_or_host, base::TRIM_ALL));
  if (trimmed.empty()) return "";
  GURL parsed(trimmed);
  if (!parsed.is_valid() || !parsed.has_host()) {
    parsed = GURL("https://" + trimmed);
  }
  if (!parsed.is_valid() || !parsed.has_host()) return "";
  std::string host = base::ToLowerASCII(parsed.host());
  if (parsed.has_port()) {
    const int port = parsed.IntPort();
    const bool is_default =
        (parsed.SchemeIs("http") && port == 80) ||
        (parsed.SchemeIs("https") && port == 443);
    if (port > 0 && !is_default) {
      host += ":" + base::NumberToString(port);
    }
  }
  return host;
}

bool MatchesGlobOrSubstring(const std::string& pattern_raw,
                            const std::string& url_raw) {
  std::string pat =
      base::ToLowerASCII(base::TrimWhitespaceASCII(pattern_raw, base::TRIM_ALL));
  if (pat.empty()) return false;
  std::string url = base::ToLowerASCII(url_raw);
  std::string host = NormalizeHost(url_raw);
  if (pat.find('*') == std::string::npos) {
    return url.find(pat) != std::string::npos ||
           host.find(pat) != std::string::npos;
  }
  auto match_star = [](std::string_view p, std::string_view s) {
    size_t pi = 0, si = 0, star = std::string_view::npos, match_s = 0;
    while (si < s.size()) {
      if (pi < p.size() && p[pi] == s[si]) {
        ++pi;
        ++si;
      } else if (pi < p.size() && p[pi] == '*') {
        star = pi++;
        match_s = si;
      } else if (star != std::string_view::npos) {
        pi = star + 1;
        si = ++match_s;
      } else {
        return false;
      }
    }
    while (pi < p.size() && p[pi] == '*') ++pi;
    return pi == p.size();
  };
  return match_star(pat, host) || match_star(pat, url);
}

bool IsInternalOrLocalHost(const std::string& host) {
  if (host.empty()) return false;
  return host == "localhost" || host == "127.0.0.1" || host == "::1" ||
         base::StartsWith(host, "127.") || base::StartsWith(host, "10.") ||
         base::StartsWith(host, "192.168.") ||
         base::EndsWith(host, ".local") || base::EndsWith(host, ".internal") ||
         base::EndsWith(host, ".lan") || base::EndsWith(host, ".home.arpa");
}

bool IsPlaceholderNewTabUrl(const std::string& url) {
  return url.empty() || url == "about:blank" ||
         base::StartsWith(url, "chrome://newtab",
                          base::CompareCase::INSENSITIVE_ASCII) ||
         base::StartsWith(url, "chrome://new-tab-page",
                          base::CompareCase::INSENSITIVE_ASCII);
}

void HideStockView(views::View* view) {
  if (!view) return;
  if (view->GetVisible()) {
    view->SetVisible(false);
  }
  if (!view->bounds().IsEmpty()) {
    view->SetBoundsRect(gfx::Rect());
  }
}

void SetVisibleIfChanged(views::View* view, bool visible) {
  if (view && view->GetVisible() != visible) {
    view->SetVisible(visible);
  }
}

void SetBoundsIfChanged(views::View* view, const gfx::Rect& bounds) {
  if (view && view->bounds() != bounds) {
    view->SetBoundsRect(bounds);
  }
}

void EnsureChildIndex(views::View* parent, views::View* child, size_t index) {
  if (!parent || !child) return;
  auto current = parent->GetIndexOf(child);
  if (!current.has_value() || *current != index) {
    parent->ReorderChildView(child, index);
  }
}

base::DictValue* FindSpaceDict(base::DictValue& cfg,
                               const std::string& space_id) {
  auto* spaces = cfg.FindList("spaces");
  if (!spaces) return nullptr;
  for (auto& item : *spaces) {
    if (!item.is_dict()) continue;
    const std::string* id = item.GetDict().FindString("id");
    if (id && *id == space_id) {
      return &item.GetDict();
    }
  }
  return nullptr;
}

const base::DictValue* FindSpaceDictConst(const base::DictValue& cfg,
                                          const std::string& space_id) {
  const auto* spaces = cfg.FindList("spaces");
  if (!spaces) return nullptr;
  for (const auto& item : *spaces) {
    if (!item.is_dict()) continue;
    const std::string* id = item.GetDict().FindString("id");
    if (id && *id == space_id) {
      return &item.GetDict();
    }
  }
  return nullptr;
}

const base::DictValue* FindPinnedTabDictConst(const base::DictValue& space,
                                              const std::string& pinned_id,
                                              std::string* folder_title_out) {
  const auto* pinned = space.FindList("pinned");
  if (!pinned) return nullptr;
  for (const auto& item : *pinned) {
    if (!item.is_dict()) continue;
    const auto& d = item.GetDict();
    const std::string* type = d.FindString("type");
    if (type && *type == "folder") {
      const std::string* ftitle = d.FindString("title");
      if (const auto* kids = d.FindList("children")) {
        for (const auto& kid : *kids) {
          if (!kid.is_dict()) continue;
          const std::string* id = kid.GetDict().FindString("id");
          if (id && *id == pinned_id) {
            if (folder_title_out && ftitle) *folder_title_out = *ftitle;
            return &kid.GetDict();
          }
        }
      }
    } else {
      const std::string* id = d.FindString("id");
      if (id && *id == pinned_id) {
        return &d;
      }
    }
  }
  return nullptr;
}

base::DictValue* FindPinnedTabDictMutable(base::DictValue& space,
                                          const std::string& pinned_id) {
  auto* pinned = space.FindList("pinned");
  if (!pinned) return nullptr;
  for (auto& item : *pinned) {
    if (!item.is_dict()) continue;
    auto& d = item.GetDict();
    const std::string* type = d.FindString("type");
    if (type && *type == "folder") {
      if (auto* kids = d.FindList("children")) {
        for (auto& kid : *kids) {
          if (!kid.is_dict()) continue;
          const std::string* id = kid.GetDict().FindString("id");
          if (id && *id == pinned_id) {
            return &kid.GetDict();
          }
        }
      }
    } else {
      const std::string* id = d.FindString("id");
      if (id && *id == pinned_id) {
        return &d;
      }
    }
  }
  return nullptr;
}

bool ReorderDictListById(base::ListValue* list,
                         const std::string& from_id,
                         const std::string& to_id) {
  if (!list || from_id == to_id) return false;
  int from_idx = -1;
  int to_idx = -1;
  for (size_t i = 0; i < list->size(); ++i) {
    if (!(*list)[i].is_dict()) continue;
    const std::string* id = (*list)[i].GetDict().FindString("id");
    if (!id) continue;
    if (*id == from_id) from_idx = static_cast<int>(i);
    if (*id == to_id) to_idx = static_cast<int>(i);
  }
  if (from_idx < 0 || to_idx < 0 || from_idx == to_idx) return false;
  base::Value moved = std::move((*list)[from_idx]);
  list->erase(list->begin() + from_idx);
  list->Insert(list->begin() + to_idx, std::move(moved));
  return true;
}

base::DictValue MakePrivateSpaceConfig() {
  base::DictValue s;
  s.Set("id", "space-private");
  s.Set("name", "Private");
  s.Set("icon", "\xF0\x9F\x95\xB6\xEF\xB8\x8F");
  s.Set("accentColor", "#a855f7");
  s.Set("partition", "velvy-private");
  s.Set("isolatedSession", true);
  s.Set("favorites", base::ListValue());
  s.Set("favoritesCollapsed", false);
  s.Set("pinned", base::ListValue());
  s.Set("pinnedCollapsed", false);
  s.Set("bookmarks", base::ListValue());
  return s;
}

gfx::Rect ComputeGlanceCardRect(const gfx::Rect& content_bounds) {
  int avail_w = std::max(360, content_bounds.width());
  int avail_h = std::max(300, content_bounds.height());
  int margin_x = std::max(24, static_cast<int>(std::round(avail_w * 0.06)));
  int margin_y = std::max(24, static_cast<int>(std::round(avail_h * 0.06)));
  int width = std::max(340, std::min(1240, avail_w - margin_x * 2));
  int height = std::max(280, std::min(880, avail_h - margin_y * 2));
  int x = std::max(8, (content_bounds.width() - width) / 2);
  int y = std::max(8, (content_bounds.height() - height) / 2);
  return gfx::Rect(x, y, width, height);
}

void ComputeDockedApiInspectorLayout(const gfx::Rect& content,
                                     const std::string& dock_side,
                                     double size_ratio,
                                     gfx::Rect* page_rect_out,
                                     gfx::Rect* inspector_rect_out) {
  const double clamped =
      std::clamp(std::isfinite(size_ratio) ? size_ratio : 0.42, 0.2, 0.78);
  if (dock_side == "bottom") {
    const int avail_h = std::max(240, content.height() - kSplitGap);
    const int min_insp = std::min(180, avail_h / 2);
    const int min_page = std::min(160, avail_h / 2);
    const int insp_h = std::clamp(
        static_cast<int>(std::round(avail_h * clamped)), min_insp,
        avail_h - min_page);
    const int page_h = std::max(100, content.height() - kSplitGap - insp_h);
    *page_rect_out =
        gfx::Rect(content.x(), content.y(), content.width(), page_h);
    *inspector_rect_out = gfx::Rect(content.x(), content.y() + page_h + kSplitGap,
                                    content.width(), insp_h);
    return;
  }

  const int avail_w = std::max(280, content.width() - kSplitGap);
  const int min_insp = std::min(280, avail_w / 2);
  const int min_page = std::min(220, avail_w / 2);
  const int insp_w = std::clamp(
      static_cast<int>(std::round(avail_w * clamped)), min_insp,
      avail_w - min_page);
  const int page_w = std::max(120, content.width() - kSplitGap - insp_w);
  if (dock_side == "left") {
    *inspector_rect_out =
        gfx::Rect(content.x(), content.y(), insp_w, content.height());
    *page_rect_out = gfx::Rect(content.x() + insp_w + kSplitGap, content.y(),
                               page_w, content.height());
    return;
  }
  *page_rect_out = gfx::Rect(content.x(), content.y(), page_w, content.height());
  *inspector_rect_out = gfx::Rect(content.x() + page_w + kSplitGap, content.y(),
                                  insp_w, content.height());
}

bool ListContainsString(const base::ListValue* list, const std::string& val) {
  if (!list) return false;
  for (const auto& item : *list) {
    if (item.is_string() && item.GetString() == val) return true;
  }
  return false;
}

void ListAddUniqueString(base::ListValue& list, const std::string& val) {
  if (!ListContainsString(&list, val)) {
    list.Append(val);
  }
}

void ListRemoveString(base::ListValue& list, const std::string& val) {
  list.EraseIf([&val](const base::Value& item) {
    return item.is_string() && item.GetString() == val;
  });
}

// Chromium's WebUIURLLoaderFactory terminates the renderer process with
// "Incorrect scheme" if a `chrome://` WebUI requests an `http:` or `https:`
// <img src>. Keep `data:` and `chrome://` icons intact and map http(s) URLs
// cleanly onto Chromium's built-in `chrome://favicon2/` data source.
std::string SanitizeWebUiImageUrl(const std::string& raw_icon_url,
                                  const std::string& page_url) {
  if (base::StartsWith(raw_icon_url, "chrome://favicon2/",
                       base::CompareCase::INSENSITIVE_ASCII)) {
    return raw_icon_url;
  }
  constexpr size_t kMaxInlineIconBytes = 512 * 1024;
  if (raw_icon_url.size() <= kMaxInlineIconBytes &&
      (base::StartsWith(raw_icon_url, "data:image/png;base64,",
                        base::CompareCase::INSENSITIVE_ASCII) ||
       base::StartsWith(raw_icon_url, "data:image/jpeg;base64,",
                        base::CompareCase::INSENSITIVE_ASCII) ||
       base::StartsWith(raw_icon_url, "data:image/jpg;base64,",
                        base::CompareCase::INSENSITIVE_ASCII) ||
       base::StartsWith(raw_icon_url, "data:image/webp;base64,",
                        base::CompareCase::INSENSITIVE_ASCII) ||
       base::StartsWith(raw_icon_url, "data:image/gif;base64,",
                        base::CompareCase::INSENSITIVE_ASCII) ||
       base::StartsWith(raw_icon_url, "data:image/x-icon;base64,",
                        base::CompareCase::INSENSITIVE_ASCII) ||
       base::StartsWith(raw_icon_url, "data:image/vnd.microsoft.icon;base64,",
                        base::CompareCase::INSENSITIVE_ASCII))) {
    return raw_icon_url;
  }
  if (base::StartsWith(page_url, "http://",
                       base::CompareCase::INSENSITIVE_ASCII) ||
      base::StartsWith(page_url, "https://",
                       base::CompareCase::INSENSITIVE_ASCII)) {
    return "chrome://favicon2/?size=32&scaleFactor=2x&showFallbackMonogram=&pageUrl=" +
           base::EscapeQueryParamValue(page_url, true);
  }
  return "";
}

void SanitizeIconField(base::DictValue& dict,
                       const char* icon_key,
                       const char* url_key) {
  const std::string* icon = dict.FindString(icon_key);
  const std::string* page_url = dict.FindString(url_key);
  std::string sanitized =
      SanitizeWebUiImageUrl(icon ? *icon : "", page_url ? *page_url : "");
  if (sanitized.empty()) {
    dict.Remove(icon_key);
  } else {
    dict.Set(icon_key, std::move(sanitized));
  }
}

constexpr int kMaxBookmarkFolderDepth = 12;

bool IsBookmarkFolderDict(const base::DictValue& d) {
  const std::string* t = d.FindString("type");
  return t && *t == "folder" && d.FindList("children") != nullptr;
}

bool IsBookmarkLeafDict(const base::DictValue& d) {
  return !IsBookmarkFolderDict(d) && d.FindString("url") != nullptr;
}

void SanitizeBookmarkListIcons(base::ListValue* list, int depth = 0) {
  if (!list || depth > kMaxBookmarkFolderDepth + 2) return;
  for (auto& item : *list) {
    if (!item.is_dict()) continue;
    auto& d = item.GetDict();
    if (IsBookmarkFolderDict(d)) {
      SanitizeBookmarkListIcons(d.FindList("children"), depth + 1);
    } else {
      SanitizeIconField(d, "iconUrl", "url");
    }
  }
}

void SanitizeConfigIconsForWebUi(base::DictValue& cfg) {
  auto* spaces = cfg.FindList("spaces");
  if (!spaces) return;
  for (auto& sp_val : *spaces) {
    if (!sp_val.is_dict()) continue;
    auto& sp = sp_val.GetDict();
    if (auto* favs = sp.FindList("favorites")) {
      for (auto& f : *favs) {
        if (f.is_dict()) SanitizeIconField(f.GetDict(), "iconUrl", "url");
      }
    }
    if (auto* pinned = sp.FindList("pinned")) {
      for (auto& p : *pinned) {
        if (!p.is_dict()) continue;
        auto& pd = p.GetDict();
        if (auto* kids = pd.FindList("children")) {
          for (auto& k : *kids) {
            if (k.is_dict()) SanitizeIconField(k.GetDict(), "iconUrl", "url");
          }
        } else {
          SanitizeIconField(pd, "iconUrl", "url");
        }
      }
    }
    if (auto* bms = sp.FindList("bookmarks")) {
      SanitizeBookmarkListIcons(bms);
    }
  }
  if (auto* session = cfg.FindDict("sessionRestore")) {
    if (auto* stabs = session->FindList("tabs")) {
      for (auto& st : *stabs) {
        if (st.is_dict()) SanitizeIconField(st.GetDict(), "favicon", "url");
      }
    }
  }
}

std::string EscapeHtml(const std::string& input) {
  std::string out;
  out.reserve(input.size());
  for (char c : input) {
    switch (c) {
      case '&': out += "&amp;"; break;
      case '<': out += "&lt;"; break;
      case '>': out += "&gt;"; break;
      case '"': out += "&quot;"; break;
      default: out.push_back(c); break;
    }
  }
  return out;
}

std::string JsonStringLiteral(const std::string& s) {
  std::string out;
  base::JSONWriter::Write(base::Value(s), &out);
  return out;
}

base::DictValue* FindBookmarkNodeById(base::ListValue* list,
                                      const std::string& id,
                                      std::string* parent_id_out = nullptr,
                                      base::ListValue** owner_list_out = nullptr,
                                      size_t* index_out = nullptr,
                                      int* depth_out = nullptr,
                                      const std::string& cur_parent = "",
                                      int depth = 0) {
  if (!list || id.empty() || depth > kMaxBookmarkFolderDepth + 2) return nullptr;
  for (size_t i = 0; i < list->size(); ++i) {
    auto& item = (*list)[i];
    if (!item.is_dict()) continue;
    auto& d = item.GetDict();
    if (const std::string* nid = d.FindString("id"); nid && *nid == id) {
      if (parent_id_out) *parent_id_out = cur_parent;
      if (owner_list_out) *owner_list_out = list;
      if (index_out) *index_out = i;
      if (depth_out) *depth_out = depth;
      return &d;
    }
    if (IsBookmarkFolderDict(d)) {
      const std::string* fid = d.FindString("id");
      if (auto* found = FindBookmarkNodeById(
              d.FindList("children"), id, parent_id_out, owner_list_out,
              index_out, depth_out, fid ? *fid : cur_parent, depth + 1)) {
        return found;
      }
    }
  }
  return nullptr;
}

const base::DictValue* FindBookmarkNodeByIdConst(
    const base::ListValue* list,
    const std::string& id,
    std::string* parent_id_out = nullptr,
    int* depth_out = nullptr,
    const std::string& cur_parent = "",
    int depth = 0) {
  if (!list || id.empty() || depth > kMaxBookmarkFolderDepth + 2) return nullptr;
  for (const auto& item : *list) {
    if (!item.is_dict()) continue;
    const auto& d = item.GetDict();
    if (const std::string* nid = d.FindString("id"); nid && *nid == id) {
      if (parent_id_out) *parent_id_out = cur_parent;
      if (depth_out) *depth_out = depth;
      return &d;
    }
    if (IsBookmarkFolderDict(d)) {
      const std::string* fid = d.FindString("id");
      if (const auto* found = FindBookmarkNodeByIdConst(
              d.FindList("children"), id, parent_id_out, depth_out,
              fid ? *fid : cur_parent, depth + 1)) {
        return found;
      }
    }
  }
  return nullptr;
}

std::string FindBookmarkIdByUrlRecursive(const base::ListValue* list,
                                         const std::string& url,
                                         int depth = 0) {
  if (!list || url.empty() || depth > kMaxBookmarkFolderDepth + 2) return "";
  for (const auto& item : *list) {
    if (!item.is_dict()) continue;
    const auto& d = item.GetDict();
    if (IsBookmarkFolderDict(d)) {
      std::string found =
          FindBookmarkIdByUrlRecursive(d.FindList("children"), url, depth + 1);
      if (!found.empty()) return found;
    } else if (IsBookmarkLeafDict(d)) {
      if (const std::string* u = d.FindString("url"); u && *u == url) {
        if (const std::string* id = d.FindString("id")) return *id;
      }
    }
  }
  return "";
}

base::DictValue* FindBookmarkDictByUrlRecursive(base::ListValue* list,
                                                const std::string& url,
                                                int depth = 0) {
  if (!list || url.empty() || depth > kMaxBookmarkFolderDepth + 2) return nullptr;
  for (auto& item : *list) {
    if (!item.is_dict()) continue;
    auto& d = item.GetDict();
    if (IsBookmarkFolderDict(d)) {
      if (auto* found = FindBookmarkDictByUrlRecursive(d.FindList("children"),
                                                       url, depth + 1)) {
        return found;
      }
    } else if (IsBookmarkLeafDict(d)) {
      if (const std::string* u = d.FindString("url"); u && *u == url) {
        return &d;
      }
    }
  }
  return nullptr;
}

bool RemoveBookmarkNodeByIdRecursive(base::ListValue* list,
                                     const std::string& id,
                                     int depth = 0) {
  if (!list || id.empty() || depth > kMaxBookmarkFolderDepth + 2) return false;
  for (auto it = list->begin(); it != list->end(); ++it) {
    if (!it->is_dict()) continue;
    auto& d = it->GetDict();
    if (const std::string* nid = d.FindString("id"); nid && *nid == id) {
      list->erase(it);
      return true;
    }
    if (IsBookmarkFolderDict(d)) {
      if (RemoveBookmarkNodeByIdRecursive(d.FindList("children"), id,
                                          depth + 1)) {
        return true;
      }
    }
  }
  return false;
}

bool SetAllBookmarkFoldersCollapsedRecursive(base::ListValue* list,
                                             bool collapsed,
                                             int depth = 0) {
  if (!list || depth > kMaxBookmarkFolderDepth + 2) return false;
  bool changed = false;
  for (auto& item : *list) {
    if (!item.is_dict()) continue;
    auto& d = item.GetDict();
    if (!IsBookmarkFolderDict(d)) continue;
    if (d.FindBool("collapsed").value_or(false) != collapsed) {
      d.Set("collapsed", collapsed);
      changed = true;
    }
    if (SetAllBookmarkFoldersCollapsedRecursive(d.FindList("children"),
                                                collapsed, depth + 1)) {
      changed = true;
    }
  }
  return changed;
}

int CountBookmarkNodesRecursive(const base::ListValue* list, int depth = 0) {
  if (!list || depth > kMaxBookmarkFolderDepth + 2) return 0;
  int total = 0;
  for (const auto& item : *list) {
    if (!item.is_dict()) continue;
    ++total;
    if (IsBookmarkFolderDict(item.GetDict())) {
      total += CountBookmarkNodesRecursive(item.GetDict().FindList("children"),
                                           depth + 1);
    }
  }
  return total;
}

struct BookmarkLeafOpenInfo {
  std::string url;
  std::string custom_title;
};

void CollectBookmarkLeavesRecursive(const base::ListValue* list,
                                    std::vector<BookmarkLeafOpenInfo>* out,
                                    int depth = 0) {
  if (!list || !out || depth > kMaxBookmarkFolderDepth + 2) return;
  for (const auto& item : *list) {
    if (!item.is_dict()) continue;
    const auto& d = item.GetDict();
    if (IsBookmarkFolderDict(d)) {
      CollectBookmarkLeavesRecursive(d.FindList("children"), out, depth + 1);
    } else if (IsBookmarkLeafDict(d)) {
      if (const std::string* u = d.FindString("url"); u && !u->empty()) {
        const std::string ct =
            d.FindString("customTitle") ? *d.FindString("customTitle") : "";
        out->push_back({*u, ct});
      }
    }
  }
}

void CollectBookmarkUrlsSetRecursive(const base::ListValue* list,
                                     std::set<std::string>* out,
                                     int depth = 0) {
  if (!list || !out || depth > kMaxBookmarkFolderDepth + 2) return;
  for (const auto& item : *list) {
    if (!item.is_dict()) continue;
    const auto& d = item.GetDict();
    if (IsBookmarkFolderDict(d)) {
      CollectBookmarkUrlsSetRecursive(d.FindList("children"), out, depth + 1);
    } else if (IsBookmarkLeafDict(d)) {
      if (const std::string* u = d.FindString("url"); u && !u->empty()) {
        out->insert(base::ToLowerASCII(
            base::TrimWhitespaceASCII(*u, base::TRIM_ALL)));
      }
    }
  }
}

struct BookmarkFolderOption {
  std::string id;
  std::string title;
  std::string path;
  int depth = 0;
};

void CollectBookmarkFoldersRecursive(const base::ListValue* list,
                                     const std::string& exclude_subtree_id,
                                     const std::string& prefix,
                                     int depth,
                                     std::vector<BookmarkFolderOption>* out) {
  if (!list || !out || depth >= kMaxBookmarkFolderDepth) return;
  for (const auto& item : *list) {
    if (!item.is_dict()) continue;
    const auto& d = item.GetDict();
    if (!IsBookmarkFolderDict(d)) continue;
    const std::string* id = d.FindString("id");
    if (!id || id->empty()) continue;
    if (!exclude_subtree_id.empty() && *id == exclude_subtree_id) continue;
    const std::string title =
        d.FindString("title") ? *d.FindString("title") : "Folder";
    const std::string path = prefix.empty() ? title : (prefix + " / " + title);
    out->push_back(BookmarkFolderOption{*id, title, path, depth});
    CollectBookmarkFoldersRecursive(d.FindList("children"), exclude_subtree_id,
                                    path, depth + 1, out);
  }
}

int GetBookmarkSubtreeMaxDepth(const base::DictValue& d, int depth = 0) {
  if (!IsBookmarkFolderDict(d) || depth > kMaxBookmarkFolderDepth + 2) return 0;
  int max_child = 0;
  if (const auto* kids = d.FindList("children")) {
    for (const auto& kid : *kids) {
      if (kid.is_dict() && IsBookmarkFolderDict(kid.GetDict())) {
        max_child = std::max(
            max_child, 1 + GetBookmarkSubtreeMaxDepth(kid.GetDict(), depth + 1));
      }
    }
  }
  return max_child;
}

bool MoveBookmarkNodeRecursive(base::ListValue* root,
                               const std::string& item_id,
                               const std::string& target_parent_id,
                               const std::string& before_id) {
  if (!root || item_id.empty()) return false;
  if (!before_id.empty() && before_id == item_id) return false;

  std::string src_parent;
  base::ListValue* src_list = nullptr;
  size_t src_idx = 0;
  base::DictValue* src_node = FindBookmarkNodeById(
      root, item_id, &src_parent, &src_list, &src_idx, nullptr);
  if (!src_node || !src_list) return false;

  const bool src_is_folder = IsBookmarkFolderDict(*src_node);
  const int src_subtree_height =
      src_is_folder ? (1 + GetBookmarkSubtreeMaxDepth(*src_node)) : 0;

  base::ListValue* target_list = root;
  base::DictValue* target_folder = nullptr;
  int target_depth = 0;

  if (!target_parent_id.empty()) {
    if (target_parent_id == item_id) return false;
    if (src_is_folder &&
        FindBookmarkNodeByIdConst(src_node->FindList("children"),
                                  target_parent_id) != nullptr) {
      return false;  // Cycle guard
    }
    int parent_depth = 0;
    base::DictValue* parent_node = FindBookmarkNodeById(
        root, target_parent_id, nullptr, nullptr, nullptr, &parent_depth);
    if (!parent_node || !IsBookmarkFolderDict(*parent_node)) return false;
    target_folder = parent_node;
    target_list = parent_node->FindList("children");
    target_depth = parent_depth + 1;
  }

  if (src_is_folder) {
    if (target_depth + src_subtree_height > kMaxBookmarkFolderDepth) {
      return false;
    }
  } else if (target_depth > kMaxBookmarkFolderDepth) {
    return false;
  }

  if (!before_id.empty()) {
    bool found_before = false;
    for (const auto& item : *target_list) {
      if (item.is_dict() && item.GetDict().FindString("id") &&
          *item.GetDict().FindString("id") == before_id) {
        found_before = true;
        break;
      }
    }
    if (!found_before) return false;
  }

  base::Value moved = std::move((*src_list)[src_idx]);
  src_list->erase(src_list->begin() + static_cast<ptrdiff_t>(src_idx));

  target_list = root;
  target_folder = nullptr;
  if (!target_parent_id.empty()) {
    target_folder = FindBookmarkNodeById(root, target_parent_id);
    if (!target_folder || !IsBookmarkFolderDict(*target_folder)) {
      root->Append(std::move(moved));
      return true;
    }
    target_list = target_folder->FindList("children");
  }

  if (!before_id.empty()) {
    bool inserted = false;
    for (auto it = target_list->begin(); it != target_list->end(); ++it) {
      if (it->is_dict() && it->GetDict().FindString("id") &&
          *it->GetDict().FindString("id") == before_id) {
        target_list->Insert(it, std::move(moved));
        inserted = true;
        break;
      }
    }
    if (!inserted) target_list->Append(std::move(moved));
  } else {
    target_list->Append(std::move(moved));
  }

  if (target_folder && src_parent != target_parent_id &&
      target_folder->FindBool("collapsed").value_or(false)) {
    target_folder->Set("collapsed", false);
  }
  return true;
}

bool ReorderBookmarkNodeBeforeRecursive(base::ListValue* root,
                                        const std::string& from_id,
                                        const std::string& to_id) {
  if (!root || from_id.empty() || to_id.empty() || from_id == to_id) {
    return false;
  }
  std::string target_parent;
  if (!FindBookmarkNodeByIdConst(root, to_id, &target_parent)) return false;
  return MoveBookmarkNodeRecursive(root, from_id, target_parent, to_id);
}

void EmitBookmarkHtmlRecursive(const base::ListValue* list,
                               int indent_level,
                               std::string* html_out,
                               int* count_out,
                               int depth = 0) {
  if (!list || !html_out || !count_out || depth > kMaxBookmarkFolderDepth + 2) {
    return;
  }
  const std::string pad(static_cast<size_t>(indent_level * 4), ' ');
  for (const auto& item : *list) {
    if (!item.is_dict()) continue;
    const auto& d = item.GetDict();
    if (IsBookmarkFolderDict(d)) {
      const std::string title =
          d.FindString("title") ? *d.FindString("title") : "Folder";
      *html_out += pad + "<DT><H3>" + EscapeHtml(title) + "</H3>\n";
      *html_out += pad + "<DL><p>\n";
      EmitBookmarkHtmlRecursive(d.FindList("children"), indent_level + 1,
                                html_out, count_out, depth + 1);
      *html_out += pad + "</DL><p>\n";
    } else if (IsBookmarkLeafDict(d)) {
      const std::string* u = d.FindString("url");
      const std::string* t = d.FindString("title");
      if (!u || u->empty()) continue;
      if (!base::StartsWith(*u, "http://", base::CompareCase::INSENSITIVE_ASCII) &&
          !base::StartsWith(*u, "https://", base::CompareCase::INSENSITIVE_ASCII)) {
        continue;
      }
      *html_out += pad + "<DT><A HREF=\"" + EscapeHtml(*u) + "\">" +
                   EscapeHtml(t && !t->empty() ? *t : *u) + "</A>\n";
      ++(*count_out);
    }
  }
}

void PruneEmptyImportedFolders(base::ListValue* list, int depth = 0) {
  if (!list || depth > kMaxBookmarkFolderDepth + 2) return;
  for (auto it = list->begin(); it != list->end();) {
    if (it->is_dict() && IsBookmarkFolderDict(it->GetDict())) {
      auto* kids = it->GetDict().FindList("children");
      PruneEmptyImportedFolders(kids, depth + 1);
      if (!kids || kids->empty()) {
        it = list->erase(it);
        continue;
      }
    }
    ++it;
  }
}

std::string UnescapeHtmlEntities(const std::string& s) {
  std::string out = s;
  base::ReplaceSubstringsAfterOffset(&out, 0, "&quot;", "\"");
  base::ReplaceSubstringsAfterOffset(&out, 0, "&#34;", "\"");
  base::ReplaceSubstringsAfterOffset(&out, 0, "&#39;", "'");
  base::ReplaceSubstringsAfterOffset(&out, 0, "&#x27;", "'");
  base::ReplaceSubstringsAfterOffset(&out, 0, "&#X27;", "'");
  base::ReplaceSubstringsAfterOffset(&out, 0, "&apos;", "'");
  base::ReplaceSubstringsAfterOffset(&out, 0, "&lt;", "<");
  base::ReplaceSubstringsAfterOffset(&out, 0, "&gt;", ">");
  // Unescape &amp; last so double-escaped entities like &amp;lt; stay &lt;.
  base::ReplaceSubstringsAfterOffset(&out, 0, "&amp;", "&");
  return out;
}

void ImportNetscapeBookmarksHtmlTree(const std::string& content,
                                     base::ListValue* target_bms,
                                     int* count_out,
                                     int* skipped_out) {
  if (!target_bms || !count_out || !skipped_out) return;
  std::set<std::string> seen_urls;
  CollectBookmarkUrlsSetRecursive(target_bms, &seen_urls);

  const std::string lower = base::ToLowerASCII(content);
  const size_t len = content.size();
  const std::string now_iso = VelvyConfigStore::CurrentIsoTimestamp();

  base::ListValue imported_root;
  struct StackFrame {
    raw_ptr<base::ListValue> list;
    int folder_depth;
  };
  std::vector<StackFrame> stack;
  stack.push_back({&imported_root, 0});
  std::optional<std::string> pending_folder;

  auto is_boundary = [&](size_t idx) {
    if (idx >= len) return true;
    char c = lower[idx];
    return c == '>' || c == ' ' || c == '\t' || c == '\n' || c == '\r' ||
           c == '\f' || c == '/';
  };
  auto find_tag_end = [&](size_t from) -> size_t {
    char quote = 0;
    for (size_t i = from; i < len; ++i) {
      char c = content[i];
      if (quote) {
        if (c == quote) quote = 0;
      } else if (c == '"' || c == '\'') {
        quote = c;
      } else if (c == '>') {
        return i;
      }
    }
    return std::string::npos;
  };

  size_t pos = 0;
  constexpr int kMaxImport = 10000;
  while (pos < len) {
    size_t lt = lower.find('<', pos);
    if (lt == std::string::npos) break;

    if (lt + 2 < len && lower[lt + 1] == 'd' && lower[lt + 2] == 'l' &&
        is_boundary(lt + 3)) {
      size_t tag_end = find_tag_end(lt + 3);
      if (tag_end == std::string::npos) break;
      pos = tag_end + 1;
      StackFrame top = stack.back();
      if (pending_folder.has_value()) {
        if (top.folder_depth < kMaxBookmarkFolderDepth) {
          base::DictValue fld;
          fld.Set("id", VelvyConfigStore::GenerateId("bm-fld"));
          fld.Set("type", "folder");
          fld.Set("title", *pending_folder);
          fld.Set("collapsed", false);
          fld.Set("children", base::ListValue());
          fld.Set("createdAt", now_iso);
          top.list->Append(std::move(fld));
          base::ListValue* child_list =
              top.list->back().GetDict().FindList("children");
          stack.push_back({child_list, top.folder_depth + 1});
        } else {
          stack.push_back({top.list, top.folder_depth});
        }
        pending_folder.reset();
      } else {
        stack.push_back({top.list, top.folder_depth});
      }
      continue;
    }

    if (lt + 3 < len && lower[lt + 1] == '/' && lower[lt + 2] == 'd' &&
        lower[lt + 3] == 'l' && is_boundary(lt + 4)) {
      size_t tag_end = find_tag_end(lt + 4);
      pos = (tag_end != std::string::npos) ? (tag_end + 1) : (lt + 4);
      pending_folder.reset();
      if (stack.size() > 1) stack.pop_back();
      continue;
    }

    if (lt + 2 < len && lower[lt + 1] == 'h' && lower[lt + 2] == '3' &&
        is_boundary(lt + 3)) {
      size_t tag_end = find_tag_end(lt + 3);
      if (tag_end == std::string::npos) break;
      size_t close_idx = lower.find("</h3", tag_end + 1);
      if (close_idx == std::string::npos) {
        pos = tag_end + 1;
        continue;
      }
      size_t close_end = lower.find('>', close_idx + 4);
      pos = (close_end != std::string::npos) ? (close_end + 1) : (close_idx + 4);
      std::string title = UnescapeHtmlEntities(std::string(
          base::TrimWhitespaceASCII(
              content.substr(tag_end + 1, close_idx - (tag_end + 1)),
              base::TRIM_ALL)));
      if (title.size() > 512) title.resize(512);
      pending_folder = title.empty() ? "Folder" : title;
      continue;
    }

    if (lt + 1 < len && lower[lt + 1] == 'a' && is_boundary(lt + 2)) {
      size_t tag_end = find_tag_end(lt + 2);
      if (tag_end == std::string::npos) break;
      size_t close_idx = lower.find("</a", tag_end + 1);
      if (close_idx == std::string::npos) break;
      size_t close_end = lower.find('>', close_idx + 3);
      pos = (close_end != std::string::npos) ? (close_end + 1) : (close_idx + 3);

      std::string attrs_low = lower.substr(lt + 2, tag_end - (lt + 2));
      std::string attrs_raw = content.substr(lt + 2, tag_end - (lt + 2));
      size_t href_pos = attrs_low.find("href=");
      if (href_pos == std::string::npos) {
        ++(*skipped_out);
        continue;
      }
      size_t val_start = href_pos + 5;
      while (val_start < attrs_raw.size() && attrs_raw[val_start] == ' ') {
        ++val_start;
      }
      std::string url;
      if (val_start < attrs_raw.size() &&
          (attrs_raw[val_start] == '"' || attrs_raw[val_start] == '\'')) {
        char q = attrs_raw[val_start];
        size_t val_end = attrs_raw.find(q, val_start + 1);
        if (val_end != std::string::npos) {
          url = attrs_raw.substr(val_start + 1, val_end - (val_start + 1));
        }
      }
      url = UnescapeHtmlEntities(
          std::string(base::TrimWhitespaceASCII(url, base::TRIM_ALL)));
      if ((!base::StartsWith(url, "http://", base::CompareCase::INSENSITIVE_ASCII) &&
           !base::StartsWith(url, "https://", base::CompareCase::INSENSITIVE_ASCII)) ||
          url.size() > 4096) {
        ++(*skipped_out);
        continue;
      }
      std::string dedupe = base::ToLowerASCII(url);
      if (seen_urls.count(dedupe) || *count_out >= kMaxImport) {
        ++(*skipped_out);
        continue;
      }
      seen_urls.insert(dedupe);

      std::string title = UnescapeHtmlEntities(std::string(
          base::TrimWhitespaceASCII(
              content.substr(tag_end + 1, close_idx - (tag_end + 1)),
              base::TRIM_ALL)));
      if (title.size() > 512) title.resize(512);

      base::DictValue b;
      b.Set("id", VelvyConfigStore::GenerateId("bm"));
      b.Set("title", title.empty() ? url : title);
      b.Set("url", url);
      b.Set("createdAt", now_iso);
      stack.back().list->Append(std::move(b));
      ++(*count_out);
      continue;
    }

    pos = lt + 1;
  }

  PruneEmptyImportedFolders(&imported_root);
  if (imported_root.size() == 1 && imported_root[0].is_dict() &&
      IsBookmarkFolderDict(imported_root[0].GetDict())) {
    if (const std::string* t = imported_root[0].GetDict().FindString("title");
        t && base::StartsWith(*t, "Velvy \xE2\x80\x94 ")) {
      if (auto* kids = imported_root[0].GetDict().FindList("children")) {
        for (auto& kid : *kids) {
          target_bms->Append(std::move(kid));
        }
        return;
      }
    }
  }
  for (auto& node : imported_root) {
    target_bms->Append(std::move(node));
  }
}

// Helper for declarative native macOS context menus with UAF-safe callbacks.
class MenuBuilder {
 public:
  int AddAction(std::string label,
                base::OnceClosure cb,
                bool enabled = true,
                bool checked = false) {
    int id = next_id_++;
    items_.push_back(
        NativeMenuItem::Action(id, std::move(label), enabled, checked));
    if (cb) {
      callbacks_[id] = std::move(cb);
    }
    return id;
  }

  void AddHeader(std::string label) {
    items_.push_back(NativeMenuItem::Header(std::move(label)));
  }

  void AddSeparator() {
    if (items_.empty() || items_.back().is_separator) return;
    items_.push_back(NativeMenuItem::Separator());
  }

  void AddSubmenu(
      std::string label,
      std::vector<std::pair<std::string, base::OnceClosure>> entries) {
    std::vector<NativeMenuItem> children;
    for (auto& [child_label, cb] : entries) {
      int id = next_id_++;
      children.push_back(NativeMenuItem::Action(id, std::move(child_label)));
      if (cb) {
        callbacks_[id] = std::move(cb);
      }
    }
    if (!children.empty()) {
      items_.push_back(
          NativeMenuItem::Submenu(std::move(label), std::move(children)));
    }
  }

  struct SubmenuEntry {
    std::string label;
    base::OnceClosure cb;
    bool enabled = true;
    bool checked = false;
    bool is_separator = false;
  };

  void AddRichSubmenu(std::string label, std::vector<SubmenuEntry> entries) {
    std::vector<NativeMenuItem> children;
    for (auto& entry : entries) {
      if (entry.is_separator) {
        if (!children.empty() && !children.back().is_separator) {
          children.push_back(NativeMenuItem::Separator());
        }
        continue;
      }
      int id = next_id_++;
      children.push_back(NativeMenuItem::Action(
          id, std::move(entry.label), entry.enabled, entry.checked));
      if (entry.cb) {
        callbacks_[id] = std::move(entry.cb);
      }
    }
    if (!children.empty()) {
      items_.push_back(
          NativeMenuItem::Submenu(std::move(label), std::move(children)));
    }
  }

  void Show() {
    while (!items_.empty() && items_.back().is_separator) {
      items_.pop_back();
    }
    if (items_.empty()) return;
    auto cbs = std::make_shared<std::map<int, base::OnceClosure>>(
        std::move(callbacks_));
    ShowNativeContextMenu(
        items_, base::BindOnce(
                    [](std::shared_ptr<std::map<int, base::OnceClosure>> map,
                       int chosen_id) {
                      auto it = map->find(chosen_id);
                      if (it != map->end() && it->second) {
                        std::move(it->second).Run();
                      }
                    },
                    std::move(cbs)));
  }

 private:
  int next_id_ = 1;
  std::vector<NativeMenuItem> items_;
  std::map<int, base::OnceClosure> callbacks_;
};

}  // namespace

// ---------------------------------------------------------------------------
// Internal Observers & Delegates
// ---------------------------------------------------------------------------

class VelvyBrowserHost::TabObserver : public content::WebContentsObserver {
 public:
  TabObserver(VelvyBrowserHost* host, content::WebContents* wc)
      : content::WebContentsObserver(wc), host_(host) {}

  void DidStartLoading() override { host_->OnTabContentsUpdated(web_contents()); }
  void DidStopLoading() override {
    host_->OnTabContentsUpdated(web_contents());
    if (auto* tab = host_->FindTabByWebContents(web_contents());
        tab && !tab->url.empty()) {
      host_->ApplyScrollbarsToWebContents(web_contents());
      VelvyAdBlocker::GetInstance()->ApplyCosmetics(web_contents(),
                                                    GURL(tab->url));
      host_->ApplyPageModificationsToWebContents(web_contents(), tab->url);
      host_->InjectInlinePasswordHelper(web_contents(), tab->url);
    }
  }
  void TitleWasSet(content::NavigationEntry* entry) override {
    host_->OnTabContentsUpdated(web_contents());
  }
  void DidUpdateFaviconURL(
      content::RenderFrameHost* rfh,
      const std::vector<blink::mojom::FaviconURLPtr>& candidates,
      blink::mojom::FaviconUpdateReason reason) override {
    if (!rfh->IsInPrimaryMainFrame()) return;
    host_->OnTabContentsUpdated(web_contents());
  }
  void OnAudioStateChanged(bool audible) override {
    host_->OnTabContentsUpdated(web_contents());
  }
  void OnWebContentsFocused(
      content::RenderWidgetHost* render_widget_host) override {
    auto* tab = host_->FindTabByWebContents(web_contents());
    if (!tab || tab->space_id != host_->active_space_id_) return;
    const std::string& sp = tab->space_id;
    std::string next_pane;
    if (host_->space_split_right_tab_id_[sp] == tab->id) {
      next_pane = "right";
    } else if (host_->space_active_tab_id_[sp] == tab->id) {
      next_pane = "left";
    }
    if (!next_pane.empty() && host_->space_focused_pane_[sp] != next_pane) {
      host_->space_focused_pane_[sp] = next_pane;
      host_->ScheduleSnapshotBroadcast();
    }
    if (host_->browser_view_ && host_->shell_web_view_) {
      if (auto* fm = host_->browser_view_->GetFocusManager();
          fm && fm->GetFocusedView() == host_->shell_web_view_) {
        fm->ClearFocus();
      }
    }
  }
  void DidStartNavigation(content::NavigationHandle* handle) override {
    host_->OnTabDidStartNavigation(web_contents(), handle);
  }
  void DidFinishNavigation(content::NavigationHandle* handle) override {
    if (!handle->IsInPrimaryMainFrame() || !handle->HasCommitted()) return;
    host_->OnTabDidFinishNavigation(web_contents(), handle->GetURL().spec());
  }
  void DidFinishLoad(content::RenderFrameHost* rfh,
                     const GURL& validated_url) override {
    if (!rfh || rfh->IsInPrimaryMainFrame()) return;
    if (auto* tab = host_->FindTabByWebContents(web_contents())) {
      host_->ApplyPageModificationsToFrame(web_contents(), rfh, tab->url);
    }
  }

 private:
  raw_ptr<VelvyBrowserHost> host_;
};

class VelvyBrowserHost::UiWebContentsDelegate
    : public content::WebContentsDelegate {
 public:
  explicit UiWebContentsDelegate(VelvyBrowserHost* host,
                                 bool capture_drag,
                                 bool is_detached_window = false)
      : host_(host),
        capture_drag_(capture_drag),
        is_detached_window_(is_detached_window) {}

  void DraggableRegionsChanged(
      const std::vector<blink::mojom::DraggableRegionPtr>& regions,
      content::WebContents* contents) override {
    if (capture_drag_) {
      host_->UpdateDraggableRegions(regions);
    }
  }

  content::KeyboardEventProcessingResult PreHandleKeyboardEvent(
      content::WebContents* source,
      const input::NativeWebKeyboardEvent& event) override {
    if (is_detached_window_) {
      if (event.GetType() == blink::WebInputEvent::Type::kRawKeyDown ||
          event.GetType() == blink::WebInputEvent::Type::kKeyDown) {
        const int mods = event.GetModifiers();
        const bool meta = (mods & blink::WebInputEvent::kMetaKey) != 0;
        const bool ctrl = (mods & blink::WebInputEvent::kControlKey) != 0;
        const bool alt = (mods & blink::WebInputEvent::kAltKey) != 0;
        const bool shift = (mods & blink::WebInputEvent::kShiftKey) != 0;
        if (meta && !ctrl && !alt && !shift &&
            event.windows_key_code == ui::VKEY_W) {
          base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
              FROM_HERE,
              base::BindOnce(&VelvyBrowserHost::CloseApiInspector,
                             host_->weak_factory_.GetWeakPtr()));
          return content::KeyboardEventProcessingResult::HANDLED;
        }
      }
      return content::KeyboardEventProcessingResult::NOT_HANDLED;
    }
    return host_->PreHandleKeyboardEvent(event, /*from_shell_or_overlay=*/true);
  }
  bool HandleKeyboardEvent(
      content::WebContents* source,
      const input::NativeWebKeyboardEvent& event) override {
    if (is_detached_window_) {
      if (source &&
          (event.GetType() == blink::WebInputEvent::Type::kRawKeyDown ||
           event.GetType() == blink::WebInputEvent::Type::kKeyDown)) {
        const int mods = event.GetModifiers();
        const bool meta = (mods & blink::WebInputEvent::kMetaKey) != 0;
        const bool ctrl = (mods & blink::WebInputEvent::kControlKey) != 0;
        const bool alt = (mods & blink::WebInputEvent::kAltKey) != 0;
        const bool shift = (mods & blink::WebInputEvent::kShiftKey) != 0;
        if (meta && !ctrl && !alt) {
          switch (event.windows_key_code) {
            case ui::VKEY_V:
              if (shift) {
                source->PasteAndMatchStyle();
              } else {
                source->Paste();
              }
              return true;
            case ui::VKEY_C:
              if (!shift) {
                source->Copy();
                return true;
              }
              break;
            case ui::VKEY_X:
              if (!shift) {
                source->Cut();
                return true;
              }
              break;
            case ui::VKEY_A:
              if (!shift) {
                source->SelectAll();
                return true;
              }
              break;
            case ui::VKEY_Z:
              if (shift) {
                source->Redo();
              } else {
                source->Undo();
              }
              return true;
            default:
              break;
          }
        }
      }
      return false;
    }
    return host_->HandleUnhandledKeyboardEvent(source, event);
  }
  content::WebContents* OpenURLFromTab(
      content::WebContents* source,
      const content::OpenURLParams& params,
      base::OnceCallback<void(content::NavigationHandle&)>
          navigation_handle_callback) override {
    if (!params.url.is_valid()) return nullptr;
    if (params.url.SchemeIs("http") || params.url.SchemeIs("https")) {
      const bool activate =
          params.disposition != WindowOpenDisposition::kNewBackgroundTab;
      host_->CreateOrNavigateTab(params.url.spec(), "today", "", "", "", false,
                                 false, activate);
      return nullptr;
    }
    // Never navigate a privileged chrome://velvy WebUI surface away from
    // chrome://velvy/*.
    if (source && params.url.SchemeIs(content::kChromeUIScheme) &&
        params.url.host() == chrome::kChromeUIVelvyHost) {
      content::NavigationController::LoadURLParams load_params(params.url);
      load_params.referrer = params.referrer;
      load_params.transition_type = params.transition;
      load_params.extra_headers = params.extra_headers;
      load_params.is_renderer_initiated = params.is_renderer_initiated;
      source->GetController().LoadURLWithParams(load_params);
      return source;
    }
    return nullptr;
  }

  bool HandleContextMenu(content::RenderFrameHost& render_frame_host,
                         const content::ContextMenuParams& params) override {
    // Allow native Cut/Copy/Paste/Select All on editable inputs inside Command
    // Bar, Find Bar, Settings, and Shell inline rename, while suppressing
    // Chromium's default WebUI context menu on non-editable chrome.
    if (params.is_editable) {
      content::WebContents* wc =
          content::WebContents::FromRenderFrameHost(&render_frame_host);
      if (wc) {
        base::WeakPtr<content::WebContents> weak_wc = wc->GetWeakPtr();
        const bool has_selection = !params.selection_text.empty();
        MenuBuilder menu;
        menu.AddAction(
            "Cut",
            base::BindOnce(
                [](base::WeakPtr<content::WebContents> w) {
                  if (w) w->Cut();
                },
                weak_wc),
            has_selection);
        menu.AddAction(
            "Copy",
            base::BindOnce(
                [](base::WeakPtr<content::WebContents> w) {
                  if (w) w->Copy();
                },
                weak_wc),
            has_selection);
        menu.AddAction("Paste",
                       base::BindOnce(
                           [](base::WeakPtr<content::WebContents> w) {
                             if (w) w->Paste();
                           },
                           weak_wc));
        menu.AddSeparator();
        menu.AddAction("Select All",
                       base::BindOnce(
                           [](base::WeakPtr<content::WebContents> w) {
                             if (w) w->SelectAll();
                           },
                           weak_wc));
        menu.Show();
      }
    }
    return true;
  }

 private:
  raw_ptr<VelvyBrowserHost> host_;
  bool capture_drag_;
  bool is_detached_window_;
};

class VelvyBrowserHost::GlanceWebContentsDelegate
    : public content::WebContentsDelegate,
      public content::WebContentsObserver {
 public:
  GlanceWebContentsDelegate(VelvyBrowserHost* host, content::WebContents* wc)
      : content::WebContentsObserver(wc), host_(host) {}

  void DidStartLoading() override {
    host_->glance_loading_ = true;
    host_->ScheduleSnapshotBroadcast();
  }
  void DidStopLoading() override {
    host_->glance_loading_ = false;
    if (!host_->glance_url_.empty()) {
      host_->ApplyScrollbarsToWebContents(web_contents());
      VelvyAdBlocker::GetInstance()->ApplyCosmetics(web_contents(),
                                                    GURL(host_->glance_url_));
      host_->ApplyPageModificationsToWebContents(web_contents(),
                                                 host_->glance_url_);
    }
    host_->ScheduleSnapshotBroadcast();
  }
  void TitleWasSet(content::NavigationEntry* entry) override {
    host_->glance_title_ = base::UTF16ToUTF8(web_contents()->GetTitle());
    host_->ScheduleSnapshotBroadcast();
  }
  void DidFinishNavigation(content::NavigationHandle* handle) override {
    if (!handle->IsInPrimaryMainFrame() || !handle->HasCommitted()) return;
    host_->glance_url_ = handle->GetURL().spec();
    host_->glance_blocked_count_ = 0;
    host_->ApplyScrollbarsToWebContents(web_contents());
    VelvyAdBlocker::GetInstance()->ApplyCosmetics(web_contents(),
                                                  handle->GetURL());
    host_->ApplyPageModificationsToWebContents(web_contents(),
                                               host_->glance_url_);
    host_->ScheduleSnapshotBroadcast();
  }
  void DidFinishLoad(content::RenderFrameHost* rfh,
                     const GURL& validated_url) override {
    if (!rfh || rfh->IsInPrimaryMainFrame()) return;
    if (!host_->glance_url_.empty()) {
      host_->ApplyPageModificationsToFrame(web_contents(), rfh,
                                           host_->glance_url_);
    }
  }
  void UpdateTargetURL(content::WebContents* source,
                       const GURL& url) override {
    host_->OnLinkHoverTargetUrl(source, url);
  }
  void RequestMediaAccessPermission(
      content::WebContents* web_contents,
      const content::MediaStreamRequest& request,
      content::MediaResponseCallback callback) override {
    if (host_->HandleMediaPermissionRequest(web_contents, request, &callback)) {
      return;
    }
    MediaCaptureDevicesDispatcher::GetInstance()->ProcessMediaAccessRequest(
        web_contents, request, std::move(callback), nullptr);
  }
  content::KeyboardEventProcessingResult PreHandleKeyboardEvent(
      content::WebContents* source,
      const input::NativeWebKeyboardEvent& event) override {
    return host_->PreHandleKeyboardEvent(event, /*from_shell_or_overlay=*/true);
  }
  bool HandleKeyboardEvent(
      content::WebContents* source,
      const input::NativeWebKeyboardEvent& event) override {
    return host_->HandleUnhandledKeyboardEvent(source, event);
  }
  bool HandleContextMenu(content::RenderFrameHost& render_frame_host,
                         const content::ContextMenuParams& params) override {
    content::WebContents* wc =
        content::WebContents::FromRenderFrameHost(&render_frame_host);
    if (!wc) return true;
    base::WeakPtr<content::WebContents> weak_wc = wc->GetWeakPtr();
    base::WeakPtr<VelvyBrowserHost> weak_host =
        host_->weak_factory_.GetWeakPtr();
    MenuBuilder menu;

    if (params.link_url.is_valid() &&
        (params.link_url.SchemeIs("http") ||
         params.link_url.SchemeIs("https"))) {
      const std::string link = params.link_url.spec();
      menu.AddAction(
          "Open Link in New Tab",
          base::BindOnce(
              [](base::WeakPtr<VelvyBrowserHost> h, std::string u) {
                if (!h) return;
                h->CreateOrNavigateTab(u, "today", "", "", "", false, false,
                                       /*activate=*/false);
              },
              weak_host, link));
      menu.AddAction(
          "Copy Link Address",
          base::BindOnce([](std::string u) { CopyTextToClipboard(u, false); },
                         link));
      menu.AddSeparator();
    }

    if (params.is_editable) {
      const bool has_sel = !params.selection_text.empty();
      menu.AddAction("Cut",
                     base::BindOnce(
                         [](base::WeakPtr<content::WebContents> w) {
                           if (w) w->Cut();
                         },
                         weak_wc),
                     has_sel);
      menu.AddAction("Copy",
                     base::BindOnce(
                         [](base::WeakPtr<content::WebContents> w) {
                           if (w) w->Copy();
                         },
                         weak_wc),
                     has_sel);
      menu.AddAction("Paste", base::BindOnce(
                                  [](base::WeakPtr<content::WebContents> w) {
                                    if (w) w->Paste();
                                  },
                                  weak_wc));
      menu.AddAction("Select All",
                     base::BindOnce(
                         [](base::WeakPtr<content::WebContents> w) {
                           if (w) w->SelectAll();
                         },
                         weak_wc));
      menu.AddSeparator();
    } else if (!params.selection_text.empty()) {
      menu.AddAction("Copy", base::BindOnce(
                                 [](base::WeakPtr<content::WebContents> w) {
                                   if (w) w->Copy();
                                 },
                                 weak_wc));
      menu.AddSeparator();
    }

    menu.AddAction("Back",
                   base::BindOnce(
                       [](base::WeakPtr<content::WebContents> w) {
                         if (w && w->GetController().CanGoBack()) {
                           w->GetController().GoBack();
                         }
                       },
                       weak_wc),
                   wc->GetController().CanGoBack());
    menu.AddAction("Forward",
                   base::BindOnce(
                       [](base::WeakPtr<content::WebContents> w) {
                         if (w && w->GetController().CanGoForward()) {
                           w->GetController().GoForward();
                         }
                       },
                       weak_wc),
                   wc->GetController().CanGoForward());
    menu.AddAction("Reload", base::BindOnce(
                                 [](base::WeakPtr<content::WebContents> w) {
                                   if (w) w->GetController().Reload(
                                       content::ReloadType::NORMAL, true);
                                 },
                                 weak_wc));
    menu.AddSeparator();
    const std::string page_url = wc->GetVisibleURL().spec();
    if (!page_url.empty()) {
      menu.AddAction(
          "Copy Page URL",
          base::BindOnce([](std::string u) { CopyTextToClipboard(u, false); },
                         page_url));
    }

    const auto velvy_items = host_->GetPageContextMenuItems(wc);
    if (!velvy_items.empty()) {
      menu.AddSeparator();
      for (const auto& item : velvy_items) {
        menu.AddAction(
            base::UTF16ToUTF8(item.label),
            base::BindOnce(
                [](base::WeakPtr<VelvyBrowserHost> h,
                   base::WeakPtr<content::WebContents> w, int cmd_id) {
                  if (h && w) {
                    h->ExecutePageContextMenuCommand(w.get(), cmd_id);
                  }
                },
                weak_host, weak_wc, item.command_id));
      }
    }

    menu.AddSeparator();
    const int inspect_x = params.x;
    const int inspect_y = params.y;
    menu.AddAction("Inspect Element",
                   base::BindOnce(
                       [](base::WeakPtr<content::WebContents> w, int x, int y) {
                         if (w && w->GetPrimaryMainFrame()) {
                           DevToolsWindow::InspectElement(
                               w->GetPrimaryMainFrame(), x, y);
                         }
                       },
                       weak_wc, inspect_x, inspect_y));
    menu.AddAction("Inspect API",
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> h,
                          base::WeakPtr<content::WebContents> w) {
                         if (h && w) {
                           h->OpenApiInspectorForWebContents(w.get());
                         }
                       },
                       weak_host, weak_wc));
    menu.Show();
    return true;
  }
  content::WebContents* OpenURLFromTab(
      content::WebContents* source,
      const content::OpenURLParams& params,
      base::OnceCallback<void(content::NavigationHandle&)>
          navigation_handle_callback) override {
    if (!params.url.is_valid()) return nullptr;
    if (params.url.SchemeIs("http") || params.url.SchemeIs("https")) {
      const bool activate =
          params.disposition != WindowOpenDisposition::kNewBackgroundTab;
      host_->CreateOrNavigateTab(params.url.spec(), "today", "", "", "", false,
                                 false, activate);
      return nullptr;
    }
    // Never navigate a privileged chrome://velvy WebUI surface away from
    // chrome://velvy/*.
    if (source && params.url.SchemeIs(content::kChromeUIScheme) &&
        params.url.host() == chrome::kChromeUIVelvyHost) {
      content::NavigationController::LoadURLParams load_params(params.url);
      load_params.referrer = params.referrer;
      load_params.transition_type = params.transition;
      load_params.extra_headers = params.extra_headers;
      load_params.is_renderer_initiated = params.is_renderer_initiated;
      source->GetController().LoadURLWithParams(load_params);
      return source;
    }
    return nullptr;
  }

 private:
  raw_ptr<VelvyBrowserHost> host_;
};

// ---------------------------------------------------------------------------
// VelvyBrowserHost Lifecycle
// ---------------------------------------------------------------------------

// static
bool VelvyBrowserHost::IsVelvyModeEnabled() {
  return !base::CommandLine::ForCurrentProcess()->HasSwitch(
      "velvy-classic-chrome");
}

// static
VelvyBrowserHost* VelvyBrowserHost::FromUIWebContents(
    content::WebContents* contents) {
  auto& reg = GetUiWebContentsRegistry();
  auto it = reg.find(contents);
  return it != reg.end() ? it->second : nullptr;
}

// static
void VelvyBrowserHost::BroadcastAllHosts() {
  for (VelvyBrowserHost* h : GetAllHosts()) {
    h->ScheduleSnapshotBroadcast();
  }
}

VelvyBrowserHost::VelvyBrowserHost(BrowserView* browser_view)
    : browser_view_(browser_view),
      window_id_(VelvyConfigStore::GenerateId("win")) {
  GetAllHosts().insert(this);
  Profile* profile = browser_view_->GetProfile();
  is_private_window_ = profile && profile->IsOffTheRecord();

  auto* store = VelvyConfigStore::GetInstance();
  if (is_private_window_) {
    active_space_id_ = "space-private";
  } else {
    const std::string* saved_space = store->config().FindString("activeSpaceId");
    active_space_id_ = saved_space ? *saved_space : "space-work";
  }

  // Apply Secure DNS & Dock icon once on window creation.
  secure_dns_error_ = store->ApplySecureDnsToLocalState();
  if (const std::string* icon_id = store->config().FindString("appIcon")) {
    ApplyAppIcon(*icon_id, GetBundleResourcesDir());
  }

  // Disable Chromium's built-in Password Manager so Velvy's Local Password
  // Vault is the exclusive credential manager (never showing duplicate Chrome
  // "Save password?" bubbles or Chrome password autofill dropdowns).
  if (profile && !profile->IsOffTheRecord()) {
    if (PrefService* prefs = profile->GetPrefs()) {
      static constexpr const char* kDisablePasswordPrefs[] = {
          "credentials_enable_service",
          "credentials_enable_autosignin",
          "credentials_enable_passkeys",
          "password_manager.leak_detection",
      };
      for (const char* pref_name : kDisablePasswordPrefs) {
        if (prefs->FindPreference(pref_name)) {
          prefs->SetBoolean(pref_name, false);
        }
      }
    }
  }

  // Layer 1: Shell WebView (`chrome://velvy/shell/index.html`)
  auto shell_view = std::make_unique<views::WebView>(profile);
  shell_view->SetPaintToLayer();
  content::WebContents* shell_wc = shell_view->GetWebContents();
  shell_delegate_ = std::make_unique<UiWebContentsDelegate>(this, true);
  shell_wc->SetDelegate(shell_delegate_.get());
  GetUiWebContentsRegistry()[shell_wc] = this;
  shell_view->LoadInitialURL(GURL("chrome://velvy/shell/index.html"));
  shell_web_view_ = browser_view_->AddChildViewAt(std::move(shell_view), 0);

  // Layer 2 (Right Split Pane): Optional second WebView beside multi_contents_view_
  auto split_view = std::make_unique<views::WebView>(profile);
  split_view->SetPaintToLayer();
  split_view->SetVisible(false);
  split_right_web_view_ = browser_view_->AddChildView(std::move(split_view));

  // Layer 3: Transparent Overlay WebView (`chrome://velvy/overlay/index.html`)
  auto overlay_view = std::make_unique<views::WebView>(profile);
  overlay_view->SetPaintToLayer();
  overlay_view->layer()->SetFillsBoundsOpaquely(false);
  content::WebContents* overlay_wc = overlay_view->GetWebContents();
  overlay_wc->SetPageBaseBackgroundColor(SK_ColorTRANSPARENT);
  overlay_delegate_ = std::make_unique<UiWebContentsDelegate>(this, false);
  overlay_wc->SetDelegate(overlay_delegate_.get());
  GetUiWebContentsRegistry()[overlay_wc] = this;
  overlay_view->LoadInitialURL(GURL("chrome://velvy/overlay/index.html"));
  overlay_view->SetVisible(false);
  overlay_web_view_ = browser_view_->AddChildView(std::move(overlay_view));

  // Layer 4: Floating Glance Preview WebView
  auto glance_view = std::make_unique<views::WebView>(profile);
  glance_view->SetPaintToLayer();
  glance_view->SetVisible(false);
  glance_web_view_ = browser_view_->AddChildView(std::move(glance_view));

  // Invisible non-interactive anchor view used to position native Chromium
  // ExtensionPopup bubbles directly beside clicked sidebar extension icons.
  auto ext_anchor = std::make_unique<views::View>();
  ext_anchor->SetCanProcessEventsWithinSubtree(false);
  ext_anchor->SetVisible(true);
  ext_anchor->SetBounds(160, 120, 24, 24);
  extension_popup_anchor_view_ =
      browser_view_->AddChildView(std::move(ext_anchor));

  // Observe live Chrome Extension installs/toggles and action badge/icon changes
  if (profile && !is_private_window_) {
    if (auto* registry = extensions::ExtensionRegistry::Get(profile)) {
      extension_registry_observation_.Observe(registry);
    }
    if (auto* dispatcher =
            extensions::ExtensionActionDispatcher::Get(profile)) {
      extension_action_observation_.Observe(dispatcher);
    }
  }

  api_inspector_ = std::make_unique<VelvyApiInspector>(base::BindRepeating(
      &VelvyBrowserHost::BroadcastApiInspectorState, base::Unretained(this)));

  // Restore sleeping session tabs on the first normal window.
  if (!is_private_window_ && GetAllHosts().size() == 1) {
    RestoreSessionFromConfig();
  }

  // Observe real Chromium TabStripModel
  TabStripModel* tsm = browser_view_->browser()->GetTabStripModel();
  tsm->AddObserver(this);
  for (int i = 0; i < tsm->count(); ++i) {
    AdoptWebContents(tsm->GetWebContentsAt(i), i == tsm->active_index());
  }

  // Start 60s background idle Auto-Sleep sweep timer.
  auto_sleep_timer_.Start(FROM_HERE, base::Seconds(60),
                          base::BindRepeating(&VelvyBrowserHost::RunAutoSleepSweep,
                                              base::Unretained(this)));

  // Lightweight active-tab login capture watcher (no-op unless active tab has password form).
  password_capture_poll_timer_.Start(
      FROM_HERE, base::Milliseconds(450),
      base::BindRepeating(&VelvyBrowserHost::PollPasswordCaptureOnActiveTab,
                          base::Unretained(this)));

  EnsureGlobalHooksRegistered();
  SyncSavedPermissionsToHostContentSettingsMap();
  ApplyThemeAndWindowAppearance();

  // Install per-window macOS AppKit local NSEvent monitor BEFORE Chromium's
  // NSMenu / CommandDispatcher so Cmd+T, Ctrl+Tab, Cmd+., Cmd+Opt+* (IDE),
  // custom config.shortcuts, and Fullscreen shortcuts work 100% reliably.
  if (browser_view_ && browser_view_->GetWidget()) {
    native_key_monitor_id_ = InstallWindowKeyMonitor(
        browser_view_->GetWidget()->GetNativeWindow(),
        base::BindRepeating(
            [](VelvyBrowserHost* self, const NativeKeyEventInfo& info) {
              return self->HandleNativeKeyEvent(info, false);
            },
            base::Unretained(this)));
  }

  SyncHoverPeekWatcher();

  // If booting onto WelcomeCanvas (no active tab), focus shell_web_view_ so
  // the hidden 0x0 startup placeholder never holds firstResponder.
  if (!GetActiveTabWebContents() && shell_web_view_) {
    shell_web_view_->RequestFocus();
    if (shell_web_view_->web_contents()) {
      shell_web_view_->web_contents()->Focus();
    }
  }
}

VelvyBrowserHost::~VelvyBrowserHost() {
  is_destroying_ = true;
  weak_factory_.InvalidateWeakPtrs();
  RemoveWindowKeyMonitor(native_key_monitor_id_);
  native_key_monitor_id_ = 0;
  hover_peek_timer_.Stop();
  peek_close_timer_.Stop();
  sidebar_peek_closing_ = false;
  SetObservedFindHelper(nullptr);
  CancelActiveNativeContextMenu();
  auto_sleep_timer_.Stop();
  element_picker_poll_timer_.Stop();
  password_capture_poll_timer_.Stop();
  clipboard_clear_timer_.Stop();
  suggestions_loader_.reset();
  pending_suggestions_cancel_.Reset();

  // Safely resolve/cancel any pending security or permission callbacks. Move
  // maps to locals first so any re-entrant erasure (e.g.
  // ~VelvyPermissionPrompt -> OnPermissionPromptDestroyed) cannot mutate the
  // map while iterating.
  auto cert_prompts = std::move(pending_cert_prompts_);
  pending_cert_prompts_.clear();
  for (auto& [id, p] : cert_prompts) {
    if (p.callback) {
      std::move(p.callback).Run(content::CERTIFICATE_REQUEST_RESULT_TYPE_DENY);
    }
  }
  auto auth_prompts = std::move(pending_auth_prompts_);
  pending_auth_prompts_.clear();
  for (auto& [id, p] : auth_prompts) {
    if (p.callback) {
      std::move(p.callback).Run(std::nullopt);
    }
  }
  auto perm_prompts = std::move(pending_permission_prompts_);
  pending_permission_prompts_.clear();
  for (auto& [id, p] : perm_prompts) {
    if (p.permission_delegate) {
      PromptOptions opts =
          p.uses_geo_options
              ? PromptOptions(GeolocationPromptOptions{
                    .selected_accuracy = GeolocationAccuracy::kPrecise})
              : PromptOptions(std::monostate());
      p.permission_delegate->Dismiss(opts);
    }
    if (p.media_callback) {
      std::move(p.media_callback)
          .Run(blink::mojom::StreamDevicesSet(),
               blink::mojom::MediaStreamRequestResult::PERMISSION_DISMISSED,
               nullptr);
    }
  }
  pending_password_saves_.clear();

  std::fill(last_copied_secret_.begin(), last_copied_secret_.end(), '\0');
  last_copied_secret_.clear();

  if (!is_private_window_) {
    PersistSessionNow();
  }

  GetAllHosts().erase(this);
  // Disconnect all live WebUI handlers BEFORE destruction so their destructors
  // during BrowserView::RemoveAllChildViews() never dereference this host.
  for (VelvyWebUIHandler* h : ui_handlers_) {
    h->ClearHost();
  }
  ui_handlers_.clear();

  if (split_right_web_view_) {
    split_right_web_view_->SetWebContents(nullptr);
  }
  if (browser_view_ && browser_view_->browser() &&
      browser_view_->browser()->GetTabStripModel()) {
    browser_view_->browser()->GetTabStripModel()->RemoveObserver(this);
  }
  placeholder_tabs_.clear();
  extension_popup_widget_observation_.Reset();
  extension_action_observation_.Reset();
  extension_registry_observation_.Reset();
  CloseActiveExtensionPopup();
  extension_popup_anchor_view_ = nullptr;
  CloseApiInspector();
  api_inspector_.reset();
  CloseGlance();
  auto& reg = GetUiWebContentsRegistry();
  if (shell_web_view_ && shell_web_view_->web_contents()) {
    shell_web_view_->web_contents()->SetDelegate(nullptr);
    reg.erase(shell_web_view_->web_contents());
  }
  if (overlay_web_view_ && overlay_web_view_->web_contents()) {
    overlay_web_view_->web_contents()->SetDelegate(nullptr);
    reg.erase(overlay_web_view_->web_contents());
  }
  if (api_inspector_web_view_ && api_inspector_web_view_->web_contents()) {
    api_inspector_web_view_->web_contents()->SetDelegate(nullptr);
    reg.erase(api_inspector_web_view_->web_contents());
  }
  tabs_.clear();
}

// ---------------------------------------------------------------------------
// 3+1 Layer Layout & Concentric Window Bezel (+ 2-Pane Split View)
// ---------------------------------------------------------------------------

bool VelvyBrowserHost::IsWindowFullscreen() const {
  return !is_destroying_ && browser_view_ && browser_view_->GetWidget() &&
         !browser_view_->GetWidget()->IsClosed() &&
         browser_view_->IsFullscreen();
}

gfx::Rect VelvyBrowserHost::ComputeContentAreaBounds(
    const gfx::Rect& total_bounds) const {
  const auto& cfg = VelvyConfigStore::GetInstance()->config();
  const bool fullscreen = IsWindowFullscreen();
  const bool window_bezel = cfg.FindBool("windowBezel").value_or(true);
  const int bezel_w = (window_bezel && !fullscreen)
                          ? std::clamp(cfg.FindInt("windowBezelWidth").value_or(6),
                                       kMinWindowBezelWidth, kMaxWindowBezelWidth)
                          : 0;
  const bool collapsed = cfg.FindBool("sidebarCollapsed").value_or(false);
  const int sidebar_w =
      std::clamp(cfg.FindInt("sidebarWidth").value_or(248), 190, 400);
  // Hover-to-Peek floats in Layer 3 above Layer 2, so collapsed content bounds NEVER resize!
  const int sidebar_offset = (fullscreen || collapsed) ? 0 : sidebar_w;

  const int x = sidebar_offset + bezel_w;
  const int y = bezel_w;
  const int w = std::max(120, total_bounds.width() - x - bezel_w);
  const int h = std::max(120, total_bounds.height() - y - bezel_w);
  return gfx::Rect(x, y, w, h);
}

void VelvyBrowserHost::LayoutBrowserView() {
  if (is_destroying_ || !browser_view_ || !browser_view_->GetWidget()) return;
  const gfx::Rect bounds = browser_view_->GetLocalBounds();
  if (bounds.IsEmpty()) return;

  // Hide stock Chromium horizontal chrome completely (`multi_contents_view_` is
  // managed separately below: visible when a tab is active, hidden on Home).
  for (views::View* child : browser_view_->children()) {
    if (child == shell_web_view_ || child == split_right_web_view_ ||
        child == api_inspector_web_view_ || child == overlay_web_view_ ||
        child == glance_web_view_ || child == extension_popup_anchor_view_ ||
        child == browser_view_->multi_contents_view()) {
      continue;
    }
    HideStockView(child);
  }

  const auto& cfg = VelvyConfigStore::GetInstance()->config();
  const bool fullscreen = IsWindowFullscreen();
  const bool collapsed = cfg.FindBool("sidebarCollapsed").value_or(false);
  const bool window_bezel = cfg.FindBool("windowBezel").value_or(true);
  const int bezel_w = (window_bezel && !fullscreen)
                          ? std::clamp(cfg.FindInt("windowBezelWidth").value_or(6),
                                       kMinWindowBezelWidth, kMaxWindowBezelWidth)
                          : 0;
  const int outer_r = GetWindowOuterCornerRadius();
  const float inner_r =
      (window_bezel && !fullscreen)
          ? static_cast<float>(std::max(kMinInnerCornerRadius, outer_r - bezel_w))
          : 0.0f;

  // Toggle macOS traffic lights only when visibility actually changes.
  const bool show_traffic_lights =
      !fullscreen && (!collapsed || sidebar_peeking_);
  if (browser_view_->GetWidget() &&
      (!last_traffic_lights_visible_.has_value() ||
       *last_traffic_lights_visible_ != show_traffic_lights)) {
    last_traffic_lights_visible_ = show_traffic_lights;
    SetTrafficLightsVisible(browser_view_->GetWidget()->GetNativeWindow(),
                            show_traffic_lights);
  }

  // Layer 1: Shell fills the entire window at index 0.
  if (shell_web_view_) {
    EnsureChildIndex(browser_view_, shell_web_view_, 0);
    SetVisibleIfChanged(shell_web_view_, true);
    SetBoundsIfChanged(shell_web_view_, bounds);
  }

  // Layer 2: Chromium native tab container (`multi_contents_view_`) + optional
  // Split View right pane (`split_right_web_view_`) + optional docked Inspect API.
  const gfx::Rect content_bounds = ComputeContentAreaBounds(bounds);
  content::WebContents* active_wc = GetActiveTabWebContents();
  content::WebContents* right_wc = GetSplitRightTabWebContents();
  const bool has_split = (active_wc != nullptr && right_wc != nullptr &&
                          right_wc != active_wc);

  const bool api_docked_open =
      api_inspector_ && api_inspector_->is_open() &&
      api_inspector_->dock_side() != "detached" &&
      api_inspector_web_view_ != nullptr;

  gfx::Rect page_bounds = content_bounds;
  gfx::Rect api_inspector_rect;
  if (api_docked_open) {
    ComputeDockedApiInspectorLayout(content_bounds, api_inspector_->dock_side(),
                                    api_inspector_->size_ratio(), &page_bounds,
                                    &api_inspector_rect);
  }

  gfx::Rect left_rect = page_bounds;
  gfx::Rect right_rect;
  if (has_split) {
    double ratio = 0.5;
    if (auto it = space_split_ratio_.find(active_space_id_);
        it != space_split_ratio_.end()) {
      ratio = std::clamp(it->second, 0.2, 0.8);
    }
    const int avail = std::max(240, page_bounds.width() - kSplitGap);
    const int min_pane = std::min(220, avail / 2);
    const int left_w = std::clamp(
        static_cast<int>(std::round(avail * ratio)), min_pane, avail - min_pane);
    const int right_w = std::max(100, avail - left_w);
    left_rect =
        gfx::Rect(page_bounds.x(), page_bounds.y(), left_w, page_bounds.height());
    right_rect = gfx::Rect(page_bounds.x() + left_w + kSplitGap,
                           page_bounds.y(), right_w, page_bounds.height());
  }

  if (auto* mcv = browser_view_->multi_contents_view()) {
    if (!mcv->layer()) {
      mcv->SetPaintToLayer();
    }
    if (active_wc) {
      const bool mcv_was_hidden = !mcv->GetVisible();
      SetVisibleIfChanged(mcv, true);
      SetBoundsIfChanged(mcv, left_rect);
      // Always lay out multi_contents_view_ when it was just revealed, or when
      // it or its active ContentsContainerView invalidated layout (e.g. docked
      // DevTools opening, resizing its splitter, changing dock side, or closing
      // while mcv's outer bounds stay unchanged).
      auto* active_ccv = mcv->GetActiveContentsContainerView();
      if (mcv_was_hidden || mcv->needs_layout() ||
          (active_ccv && active_ccv->needs_layout())) {
        mcv->DeprecatedLayoutImmediately();
      }
      if (mcv_was_hidden ||
          active_wc->GetVisibility() != content::Visibility::VISIBLE) {
        mcv->DeprecatedLayoutImmediately();
        if (auto* acv = mcv->GetActiveContentsView(); acv && acv->holder()) {
          acv->holder()->DeprecatedLayoutImmediately();
        }
      }
      // Always confirm VISIBLE (fast no-op once `did_first_set_visible_` is
      // true; initializes visibility tracking on freshly created tabs so later
      // `UpdateWebContentsVisibility(HIDDEN)` calls on Space switches succeed).
      active_wc->UpdateWebContentsVisibility(content::Visibility::VISIBLE);
      if (mcv->layer()) {
        if (mcv->layer()->opacity() != 1.0f) {
          mcv->layer()->SetOpacity(1.0f);
        }
        if (last_inner_radius_ != inner_r) {
          last_inner_radius_ = inner_r;
          mcv->layer()->SetRoundedCornerRadius(gfx::RoundedCornersF(inner_r));
          mcv->layer()->SetIsFastRoundedCorner(true);
        }
      }
    } else {
      // No active tab -> reveal Velvy's minimal WelcomeCanvas in Layer 1!
      // Explicitly hide `multi_contents_view_` (not just 0x0 bounds!) because
      // `ContentsContainerView::CalculateProposedLayout` ignores 0x0 sizes
      // (Wayland workaround), which otherwise leaves the previous Space's
      // native macOS RenderWidgetHostViewCocoa NSView visible on top of Home.
      // `SetVisible(false)` synchronously triggers `NativeViewHost::VisibilityChanged`
      // -> `HideWidget()` -> `[ns_view_ setHidden:YES]` for both contents and
      // docked DevTools.
      SetVisibleIfChanged(mcv, false);
      SetBoundsIfChanged(mcv, gfx::Rect());
      if (mcv->layer() && mcv->layer()->opacity() != 0.0f) {
        mcv->layer()->SetOpacity(0.0f);
      }
      if (auto* browser = browser_view_->browser()) {
        if (auto* tsm = browser->GetTabStripModel()) {
          if (auto* tsm_wc = tsm->GetActiveWebContents();
              tsm_wc && !tsm_wc->IsBeingDestroyed() &&
              tsm_wc->GetVisibility() != content::Visibility::HIDDEN) {
            tsm_wc->UpdateWebContentsVisibility(content::Visibility::HIDDEN);
          }
        }
      }
    }
  }

  const size_t child_count = browser_view_->children().size();
  const size_t reserved_top = api_inspector_web_view_ ? 4 : 3;
  if (split_right_web_view_) {
    const size_t split_idx =
        child_count >= reserved_top
            ? child_count - reserved_top
            : (child_count > 0 ? child_count - 1 : 0);
    EnsureChildIndex(browser_view_, split_right_web_view_, split_idx);
    if (has_split) {
      const bool right_wc_changed =
          (split_right_web_view_->web_contents() != right_wc);
      if (right_wc_changed) {
        split_right_web_view_->SetWebContents(right_wc);
      }
      const bool was_hidden = !split_right_web_view_->GetVisible();
      SetVisibleIfChanged(split_right_web_view_, true);
      SetBoundsIfChanged(split_right_web_view_, right_rect);
      if (right_wc_changed || was_hidden ||
          right_wc->GetVisibility() != content::Visibility::VISIBLE) {
        // Detaching a WebContents from multi_contents_view_ (e.g. SwapSplitPanes
        // or opening a background tab into Split View) calls ViewsHostableDetach()
        // which hides its macOS NSView and sets Visibility::HIDDEN. When
        // split_right_web_view_ already has the same bounds & visibility, neither
        // SetVisible nor SetBounds triggers NativeViewHost::Layout() -> ShowWidget().
        // Force holder layout so the pane paints immediately.
        if (split_right_web_view_->holder()) {
          split_right_web_view_->holder()->DeprecatedLayoutImmediately();
        }
      }
      right_wc->UpdateWebContentsVisibility(content::Visibility::VISIBLE);
      if (split_right_web_view_->layer() && last_split_inner_radius_ != inner_r) {
        last_split_inner_radius_ = inner_r;
        split_right_web_view_->layer()->SetRoundedCornerRadius(
            gfx::RoundedCornersF(inner_r));
        split_right_web_view_->layer()->SetIsFastRoundedCorner(true);
      }
    } else {
      if (auto* old_right = split_right_web_view_->web_contents()) {
        split_right_web_view_->SetWebContents(nullptr);
        if (old_right != active_wc && !old_right->IsBeingDestroyed() &&
            old_right->GetVisibility() != content::Visibility::HIDDEN) {
          old_right->UpdateWebContentsVisibility(content::Visibility::HIDDEN);
        }
      }
      SetVisibleIfChanged(split_right_web_view_, false);
      SetBoundsIfChanged(split_right_web_view_, gfx::Rect());
    }
  }

  // Layer 2 (Docked Inspect API): Sits beside web pages, below Overlay & Glance.
  if (api_inspector_web_view_) {
    const size_t insp_idx =
        child_count >= 3 ? child_count - 3 : (child_count > 0 ? child_count - 1 : 0);
    EnsureChildIndex(browser_view_, api_inspector_web_view_, insp_idx);
    if (api_docked_open) {
      SetVisibleIfChanged(api_inspector_web_view_, true);
      SetBoundsIfChanged(api_inspector_web_view_, api_inspector_rect);
      if (auto* insp_wc = api_inspector_web_view_->web_contents();
          insp_wc && insp_wc->GetVisibility() != content::Visibility::VISIBLE) {
        if (api_inspector_web_view_->holder()) {
          api_inspector_web_view_->holder()->DeprecatedLayoutImmediately();
        }
        insp_wc->UpdateWebContentsVisibility(content::Visibility::VISIBLE);
      }
      if (api_inspector_web_view_->layer() &&
          last_api_inspector_inner_radius_ != inner_r) {
        last_api_inspector_inner_radius_ = inner_r;
        api_inspector_web_view_->layer()->SetRoundedCornerRadius(
            gfx::RoundedCornersF(inner_r));
        api_inspector_web_view_->layer()->SetIsFastRoundedCorner(true);
      }
    } else {
      SetVisibleIfChanged(api_inspector_web_view_, false);
      SetBoundsIfChanged(api_inspector_web_view_, gfx::Rect());
    }
  }

  // Layer 3: Transparent Overlay WebView above Layer 2 (also hosts floating Hover-to-Peek Sidebar).
  const bool peeking_only = !fullscreen && collapsed &&
                            (sidebar_peeking_ || sidebar_peek_closing_) &&
                            !overlay_state_.has_value() && !glance_active_ &&
                            dragging_resize_.empty();
  const bool overlay_needed = overlay_state_.has_value() || glance_active_ ||
                              !dragging_resize_.empty() || peeking_only;
  if (overlay_web_view_) {
    const size_t overlay_idx =
        (child_count >= 2 && glance_web_view_) ? child_count - 2
                                               : (child_count > 0 ? child_count - 1 : 0);
    EnsureChildIndex(browser_view_, overlay_web_view_, overlay_idx);
    SetVisibleIfChanged(overlay_web_view_, overlay_needed);
    gfx::Rect overlay_bounds;
    if (overlay_needed) {
      const bool is_compact_find =
          overlay_state_.has_value() && !glance_active_ &&
          dragging_resize_.empty() &&
          overlay_state_->FindString("type") &&
          *overlay_state_->FindString("type") == "find";
      if (is_compact_find) {
        // Scope Find Bar to compact top-right floating bounds (matching
        // src/shared/layout.ts computeFindBarBounds) so trackpad/wheel
        // scrolling and clicks pass directly to the webpage underneath!
        const int fw = std::min(448, std::max(240, content_bounds.width()));
        const int fh = std::min(104, std::max(64, content_bounds.height()));
        overlay_bounds = gfx::Rect(
            content_bounds.x() + std::max(0, content_bounds.width() - fw),
            content_bounds.y(), fw, fh);
      } else if (peeking_only) {
        // Scope floating Hover-to-Peek Sidebar to compact left-edge bounds
        // (matching src/shared/layout.ts computePeekSidebarBounds) so the
        // webpage to the right stays uncovered, clickable, and unresized!
        const int sidebar_w =
            std::clamp(cfg.FindInt("sidebarWidth").value_or(248), 190, 400);
        const int card_left = bezel_w > 0 ? std::min(8, std::max(6, bezel_w)) : 6;
        const int peek_w = std::min(bounds.width(), card_left + sidebar_w + 28);
        overlay_bounds = gfx::Rect(0, 0, peek_w, bounds.height());
      } else {
        overlay_bounds = bounds;
      }
    }
    SetBoundsIfChanged(overlay_web_view_, overlay_bounds);
  }

  // Layer 4: Glance floating preview above Layer 3 when no blocking modal sits above it.
  const bool glance_visible = glance_active_ && !overlay_state_.has_value();
  if (glance_web_view_) {
    EnsureChildIndex(browser_view_, glance_web_view_,
                     child_count > 0 ? child_count - 1 : 0);
    if (glance_visible) {
      gfx::Rect card = ComputeGlanceCardRect(content_bounds);
      gfx::Rect web_rect(content_bounds.x() + card.x() + kGlanceInset,
                         content_bounds.y() + card.y() + kGlanceHeaderHeight,
                         std::max(100, card.width() - kGlanceInset * 2),
                         std::max(100, card.height() - kGlanceHeaderHeight - kGlanceInset));
      SetVisibleIfChanged(glance_web_view_, true);
      SetBoundsIfChanged(glance_web_view_, web_rect);
    } else {
      SetVisibleIfChanged(glance_web_view_, false);
      SetBoundsIfChanged(glance_web_view_, gfx::Rect());
    }
  }
}

void VelvyBrowserHost::UpdateDraggableRegions(
    const std::vector<blink::mojom::DraggableRegionPtr>& regions) {
  drag_regions_.clear();
  for (const auto& r : regions) {
    drag_regions_.push_back({r->bounds, r->draggable});
  }
}

int VelvyBrowserHost::NonClientHitTest(const gfx::Point& point) const {
  if (overlay_state_.has_value() || glance_active_ || !dragging_resize_.empty()) {
    return HTCLIENT;
  }
  bool in_drag = false;
  for (const auto& r : drag_regions_) {
    if (r.bounds.Contains(point)) {
      in_drag = r.draggable;
    }
  }
  return in_drag ? HTCAPTION : HTCLIENT;
}

void VelvyBrowserHost::ApplyThemeAndWindowAppearance() {
  const auto& cfg = VelvyConfigStore::GetInstance()->config();
  const std::string* theme_str = cfg.FindString("theme");
  const std::string theme = theme_str ? *theme_str : "dark";
  bool is_dark = true;
  if (theme == "light") {
    is_dark = false;
    ui::NativeTheme::SetPreferredColorSchemeOverride(
        ui::NativeTheme::PreferredColorScheme::kLight);
  } else if (theme == "dark") {
    is_dark = true;
    ui::NativeTheme::SetPreferredColorSchemeOverride(
        ui::NativeTheme::PreferredColorScheme::kDark);
  } else {
    ui::NativeTheme::SetPreferredColorSchemeOverride(std::nullopt);
    is_dark = IsSystemDarkMode();
  }

  if (browser_view_ && browser_view_->GetWidget()) {
    ApplyVelvyWindowAppearance(browser_view_->GetWidget()->GetNativeWindow(),
                               is_dark);
  }
}

void VelvyBrowserHost::ApplyScrollbarsToWebContents(
    content::WebContents* wc) const {
  if (!wc || !wc->GetPrimaryMainFrame()) return;
  const bool show =
      VelvyConfigStore::GetInstance()->config().FindBool("showScrollbars").value_or(true);
  const std::string js = show
      ? "(() => { const el = document.getElementById('__velvy_hide_scrollbars__'); if (el) el.remove(); })();"
      : "(() => { if (!document.getElementById('__velvy_hide_scrollbars__')) { const s = document.createElement('style'); s.id = '__velvy_hide_scrollbars__'; s.textContent = 'html, body, * { scrollbar-width: none !important; scrollbar-gutter: auto !important; } ::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }'; (document.head || document.documentElement).appendChild(s); } })();";
  wc->GetPrimaryMainFrame()->ExecuteJavaScriptInIsolatedWorld(
      base::UTF8ToUTF16(js), base::NullCallback(), kVelvyIsolatedWorldId);
}

void VelvyBrowserHost::ApplyScrollbarsToAllTabs() {
  for (const auto& tab : tabs_) {
    if (tab->web_contents && !tab->is_sleeping) {
      ApplyScrollbarsToWebContents(tab->web_contents);
    }
  }
  if (glance_contents_) {
    ApplyScrollbarsToWebContents(glance_contents_.get());
  }
}

// ---------------------------------------------------------------------------
// Focus, Hover-to-Peek, Overlay & Inline Rename Helpers
// ---------------------------------------------------------------------------

namespace {

std::string NormalizeShortcutCombo(const std::string& raw) {
  std::string trimmed(base::TrimWhitespaceASCII(raw, base::TRIM_ALL));
  if (trimmed.empty()) return "";

  bool cmd = false;
  bool ctrl = false;
  bool opt = false;
  bool shift = false;
  std::string main_key;

  size_t pos = 0;
  while (pos <= trimmed.size()) {
    size_t plus = trimmed.find('+', pos);
    std::string tok(base::TrimWhitespaceASCII(
        plus == std::string::npos ? trimmed.substr(pos)
                                  : trimmed.substr(pos, plus - pos),
        base::TRIM_ALL));
    if (!tok.empty()) {
      std::string low = base::ToLowerASCII(tok);
      if (low == "cmd" || low == "command" || low == "meta") {
        cmd = true;
      } else if (low == "ctrl" || low == "control") {
        ctrl = true;
      } else if (low == "opt" || low == "option" || low == "alt") {
        opt = true;
      } else if (low == "shift") {
        shift = true;
      } else {
        main_key = low;
      }
    }
    if (plus == std::string::npos) break;
    pos = plus + 1;
  }

  if (main_key.empty()) return "";
  std::string out;
  if (cmd) out += "cmd+";
  if (ctrl) out += "ctrl+";
  if (opt) out += "opt+";
  if (shift) out += "shift+";
  out += main_key;
  return out;
}

const char* DefaultShortcutForAction(const std::string& action_id) {
  if (action_id == "ideToggleSidebar") return "cmd+opt+.";
  if (action_id == "switchPageNext") return "ctrl+tab";
  if (action_id == "switchPagePrev") return "ctrl+shift+tab";
  if (action_id == "ideCommandBar") return "cmd+opt+t";
  if (action_id == "ideEditUrl") return "cmd+opt+l";
  if (action_id == "ideCloseTab") return "cmd+opt+w";
  if (action_id == "ideReloadTab") return "cmd+opt+r";
  if (action_id == "ideFindInPage") return "cmd+opt+f";
  if (action_id == "ideToggleSplitView") return "cmd+opt+d";
  if (action_id == "toggleAppMode") return "cmd+opt+a";
  if (action_id == "openExtensions") return "cmd+opt+e";
  if (action_id == "toggleDevTools") return "cmd+opt+i";
  if (action_id == "prevSpace") return "cmd+opt+arrowleft";
  if (action_id == "nextSpace") return "cmd+opt+arrowright";
  if (action_id == "toggleSidebar") return "cmd+.";
  if (action_id == "newWindow") return "cmd+n";
  if (action_id == "newPrivateWindow") return "cmd+shift+n";
  if (action_id == "openHistory") return "cmd+y";
  if (action_id == "commandBar") return "cmd+t";
  if (action_id == "editUrl") return "cmd+l";
  if (action_id == "closeTab") return "cmd+w";
  if (action_id == "reopenClosedTab") return "cmd+shift+t";
  if (action_id == "toggleMuteTab") return "cmd+shift+m";
  if (action_id == "printPage") return "cmd+p";
  if (action_id == "autofillPassword") return "cmd+shift+\\";
  if (action_id == "reloadTab") return "cmd+r";
  if (action_id == "hardReloadTab") return "cmd+shift+r";
  if (action_id == "findInPage") return "cmd+f";
  if (action_id == "toggleSplitView") return "cmd+shift+d";
  if (action_id == "copyCurrentUrl") return "cmd+shift+c";
  if (action_id == "goBack") return "cmd+[";
  if (action_id == "goForward") return "cmd+]";
  if (action_id == "zoomIn") return "cmd+=";
  if (action_id == "zoomOut") return "cmd+-";
  if (action_id == "zoomReset") return "cmd+0";
  if (action_id == "openSettings") return "cmd+,";
  if (action_id == "openShortcutsHelp") return "cmd+shift+/";
  return "";
}

bool IsFunctionKeyToken(const std::string& token) {
  if (token.size() < 2 || token.size() > 3 || (token[0] != 'F' && token[0] != 'f')) {
    return false;
  }
  int num = 0;
  return base::StringToInt(token.substr(1), &num) && num >= 1 && num <= 12;
}

std::string BuildCanonicalCombo(const NativeKeyEventInfo& ev) {
  if (ev.key_token.empty()) return "";
  const bool is_fn = IsFunctionKeyToken(ev.key_token);
  if (!ev.cmd && !ev.ctrl && !ev.opt && !is_fn) return "";
  std::string out;
  if (ev.cmd) out += "cmd+";
  if (ev.ctrl) out += "ctrl+";
  if (ev.opt) out += "opt+";
  if (ev.shift) out += "shift+";
  out += base::ToLowerASCII(ev.key_token);
  return out;
}

}  // namespace

std::string VelvyBrowserHost::ResolveShortcutCombo(
    const std::string& action_id) const {
  if (const auto* overrides =
          VelvyConfigStore::GetInstance()->config().FindDict("shortcuts")) {
    if (const std::string* custom = overrides->FindString(action_id)) {
      return NormalizeShortcutCombo(*custom);
    }
  }
  return DefaultShortcutForAction(action_id);
}

bool VelvyBrowserHost::IsIdeModeActive() const {
  if (overlay_state_.has_value() || glance_active_) {
    return false;
  }
  const TabRecord* focused = GetFocusedTab();
  return focused && focused->app_mode;
}

bool VelvyBrowserHost::IsIdeFullPassthroughActive() const {
  return IsIdeModeActive() && dragging_resize_.empty();
}

void VelvyBrowserHost::FocusTabWebContents(content::WebContents* wc) {
  if (!wc || !browser_view_) return;
  if (auto* fm = browser_view_->GetFocusManager()) {
    views::View* fv = fm->GetFocusedView();
    if ((shell_web_view_ && fv == shell_web_view_) ||
        (overlay_web_view_ && fv == overlay_web_view_)) {
      fm->ClearFocus();
    }
  }
  if (split_right_web_view_ && split_right_web_view_->GetVisible() &&
      split_right_web_view_->web_contents() == wc) {
    split_right_web_view_->RequestFocus();
  } else if (auto* mcv = browser_view_->multi_contents_view()) {
    if (auto* acv = mcv->GetActiveContentsView()) {
      acv->RequestFocus();
    }
  }
  wc->Focus();
}

bool VelvyBrowserHost::IsTabSwitcherOpen() const {
  if (!overlay_state_.has_value()) return false;
  const std::string* type = overlay_state_->FindString("type");
  return type && *type == "tab-switcher";
}

bool VelvyBrowserHost::IsTransientBarOpen() const {
  if (!overlay_state_.has_value()) return false;
  const std::string* type = overlay_state_->FindString("type");
  return type &&
         (*type == "command-bar" || *type == "find" || *type == "site-info");
}

bool VelvyBrowserHost::IsBlockingModalOpen() const {
  if (!overlay_state_.has_value()) return false;
  const std::string* type = overlay_state_->FindString("type");
  if (!type) return false;
  return *type != "tab-switcher" && *type != "command-bar" && *type != "find" &&
         *type != "site-info";
}

bool VelvyBrowserHost::IsOverlayFocused() const {
  if (!overlay_web_view_ || !overlay_web_view_->GetVisible()) return false;
  if (overlay_web_view_->HasFocus()) return true;
  if (auto* wc = overlay_web_view_->web_contents()) {
    if (auto* rwhv = wc->GetRenderWidgetHostView(); rwhv && rwhv->HasFocus()) {
      return true;
    }
  }
  return false;
}

bool VelvyBrowserHost::IsShellOrOverlayFocused() const {
  if (IsOverlayFocused()) return true;
  if (auto* tab_wc = GetFocusedTabWebContents()) {
    if (auto* tab_rwhv = tab_wc->GetRenderWidgetHostView();
        tab_rwhv && tab_rwhv->HasFocus()) {
      return false;
    }
  }
  if (shell_web_view_) {
    if (auto* wc = shell_web_view_->web_contents()) {
      if (auto* rwhv = wc->GetRenderWidgetHostView(); rwhv && rwhv->HasFocus()) {
        return true;
      }
    }
  }
  return false;
}

void VelvyBrowserHost::OpenCommandBar(const std::string& target) {
  base::DictValue ov;
  ov.Set("type", "command-bar");
  std::string initial;
  if (target == "current-tab") {
    if (const TabRecord* focused = GetFocusedTab()) {
      initial = focused->url;
    }
  }
  ov.Set("initialQuery", initial);
  ov.Set("target", target);
  ov.Set("openNonce", static_cast<int>(++overlay_open_nonce_));
  ShowOverlayState(std::move(ov));
}

void VelvyBrowserHost::OpenFindBar() {
  base::DictValue ov;
  ov.Set("type", "find");
  ov.Set("query", "");
  ov.Set("activeMatchOrdinal", 0);
  ov.Set("matches", 0);
  ov.Set("openNonce", static_cast<int>(++overlay_open_nonce_));
  ShowOverlayState(std::move(ov));
}

void VelvyBrowserHost::ToggleSidebar() {
  auto* store = VelvyConfigStore::GetInstance();
  bool collapsed = store->config().FindBool("sidebarCollapsed").value_or(false);
  bool next_collapsed = !collapsed;
  store->mutable_config().Set("sidebarCollapsed", next_collapsed);
  store->Save();
  sidebar_peeking_ = false;
  sidebar_peek_closing_ = false;
  peek_close_timer_.Stop();
  hover_leave_since_.reset();
  SyncHoverPeekWatcher();
  LayoutBrowserView();
  if (next_collapsed && !overlay_state_.has_value()) {
    if (auto* wc = GetFocusedTabWebContents()) {
      FocusTabWebContents(wc);
    }
  }
  BroadcastSnapshotNow();
}

void VelvyBrowserHost::ToggleSplitView() {
  const std::string& sp = active_space_id_;
  if (!space_split_right_tab_id_[sp].empty()) {
    CloseSplitView("right");
    return;
  }
  if (space_active_tab_id_[sp].empty()) {
    OpenCommandBar("new-tab");
    return;
  }
  OpenCommandBar("split-right");
}

void VelvyBrowserHost::EnsureValidActiveTabForSpace(
    const std::string& space_id) {
  if (space_id.empty()) return;
  auto is_awake_in_space = [&](const std::string& tab_id) -> TabRecord* {
    if (tab_id.empty()) return nullptr;
    TabRecord* t = FindTabById(tab_id);
    if (!t || t->space_id != space_id || t->is_sleeping || !t->web_contents) {
      return nullptr;
    }
    return t;
  };

  // 1. Prefer the Space's last active tab if it is still open and awake.
  if (!is_awake_in_space(space_active_tab_id_[space_id])) {
    // 2. Otherwise promote an awake Split View right pane if present.
    if (TabRecord* right = is_awake_in_space(space_split_right_tab_id_[space_id])) {
      space_active_tab_id_[space_id] = right->id;
      space_split_right_tab_id_[space_id].clear();
      space_focused_pane_[space_id] = "left";
    } else {
      // 3. Otherwise fall back to the most recently active awake tab in this
      //    Space (e.g. a tab moved or opened in background into this Space).
      TabRecord* best = nullptr;
      for (const auto& t : tabs_) {
        if (t->space_id != space_id || t->is_sleeping || !t->web_contents) {
          continue;
        }
        if (!best || t->last_activated_at >= best->last_activated_at) {
          best = t.get();
        }
      }
      if (best) {
        space_active_tab_id_[space_id] = best->id;
      } else {
        // 4. No awake tabs in this Space -> clear so Home page (WelcomeCanvas) shows.
        space_active_tab_id_[space_id].clear();
      }
      space_split_right_tab_id_[space_id].clear();
      space_focused_pane_[space_id] = "left";
    }
  }

  // Validate Split View right pane & focused pane.
  if (!space_split_right_tab_id_[space_id].empty()) {
    TabRecord* right = is_awake_in_space(space_split_right_tab_id_[space_id]);
    if (!right || right->id == space_active_tab_id_[space_id]) {
      space_split_right_tab_id_[space_id].clear();
      space_focused_pane_[space_id] = "left";
    }
  }
  if (space_focused_pane_[space_id] == "right" &&
      space_split_right_tab_id_[space_id].empty()) {
    space_focused_pane_[space_id] = "left";
  }
}

void VelvyBrowserHost::CleanupTransientUiForSpaceChange(
    content::WebContents** out_old_right_wc) {
  CancelActiveElementPicker();
  if (glance_active_) CloseGlance();
  if (overlay_state_.has_value()) {
    if (const std::string* type = overlay_state_->FindString("type");
        type && (*type == "find" || *type == "site-info")) {
      DismissOverlay();
    }
  }
  content::WebContents* old_right_wc = nullptr;
  if (split_right_web_view_) {
    old_right_wc = split_right_web_view_->web_contents();
    if (old_right_wc) {
      split_right_web_view_->SetWebContents(nullptr);
    }
  }
  if (out_old_right_wc) {
    *out_old_right_wc = old_right_wc;
  } else if (old_right_wc && !old_right_wc->IsBeingDestroyed() &&
             old_right_wc != GetActiveTabWebContents() &&
             old_right_wc != GetSplitRightTabWebContents() &&
             old_right_wc->GetVisibility() != content::Visibility::HIDDEN) {
    old_right_wc->UpdateWebContentsVisibility(content::Visibility::HIDDEN);
  }
}

void VelvyBrowserHost::SwitchToSpace(const std::string& space_id,
                                     bool broadcast_all) {
  if (is_private_window_ || space_id.empty()) return;
  auto* store = VelvyConfigStore::GetInstance();
  if (!FindSpaceDictConst(store->config(), space_id)) return;

  content::WebContents* old_right_wc = nullptr;
  CleanupTransientUiForSpaceChange(&old_right_wc);

  active_space_id_ = space_id;
  store->mutable_config().Set("activeSpaceId", active_space_id_);
  store->Save();

  EnsureValidActiveTabForSpace(active_space_id_);

  // Refresh activation timestamps on restored active tab(s) so auto-sleep
  // treats them as freshly visited.
  const base::TimeTicks now = base::TimeTicks::Now();
  if (auto* left = FindTabById(space_active_tab_id_[active_space_id_]);
      left && !left->is_sleeping) {
    left->last_activated_at = now;
  }
  if (auto* right = FindTabById(space_split_right_tab_id_[active_space_id_]);
      right && !right->is_sleeping) {
    right->last_activated_at = now;
  }

  SyncActiveWebContentsToTabStrip();

  if (old_right_wc && !old_right_wc->IsBeingDestroyed() &&
      old_right_wc != GetActiveTabWebContents() &&
      old_right_wc != GetSplitRightTabWebContents() &&
      old_right_wc->GetVisibility() != content::Visibility::HIDDEN) {
    old_right_wc->UpdateWebContentsVisibility(content::Visibility::HIDDEN);
  }

  if (!overlay_state_.has_value()) {
    if (auto* wc = GetFocusedTabWebContents()) {
      FocusTabWebContents(wc);
    } else if (shell_web_view_) {
      shell_web_view_->RequestFocus();
      if (shell_web_view_->web_contents()) {
        shell_web_view_->web_contents()->Focus();
      }
    }
  }

  if (broadcast_all) {
    BroadcastAllHosts();
  } else {
    BroadcastSnapshotNow();
  }
}

void VelvyBrowserHost::CycleSpace(int delta) {
  if (is_private_window_) return;
  auto* store = VelvyConfigStore::GetInstance();
  const auto* spaces = store->config().FindList("spaces");
  if (!spaces || spaces->size() < 2) return;

  int cur_idx = -1;
  for (size_t i = 0; i < spaces->size(); ++i) {
    if ((*spaces)[i].is_dict()) {
      const std::string* id = (*spaces)[i].GetDict().FindString("id");
      if (id && *id == active_space_id_) {
        cur_idx = static_cast<int>(i);
        break;
      }
    }
  }
  if (cur_idx < 0) cur_idx = 0;
  const int n = static_cast<int>(spaces->size());
  const int next_idx = (cur_idx + delta + n) % n;
  if (!(*spaces)[next_idx].is_dict()) return;
  const std::string* next_id = (*spaces)[next_idx].GetDict().FindString("id");
  if (!next_id || *next_id == active_space_id_) return;

  SwitchToSpace(*next_id);
}

void VelvyBrowserHost::CloseFocusedTabOrPane() {
  if (overlay_state_.has_value()) {
    DismissOverlay();
    return;
  }
  if (glance_active_) {
    CloseGlance();
    return;
  }
  const std::string& sp = active_space_id_;
  if (!space_split_right_tab_id_[sp].empty()) {
    CloseSplitView(space_focused_pane_[sp] == "right" ? "right" : "left");
    return;
  }
  if (!space_active_tab_id_[sp].empty()) {
    CloseTabById(space_active_tab_id_[sp]);
  }
}

void VelvyBrowserHost::ReloadFocusedTab(bool bypass_cache) {
  if (glance_active_ && glance_contents_) {
    glance_contents_->GetController().Reload(
        bypass_cache ? content::ReloadType::BYPASSING_CACHE
                     : content::ReloadType::NORMAL,
        true);
    return;
  }
  if (auto* wc = GetFocusedTabWebContents()) {
    wc->GetController().Reload(bypass_cache ? content::ReloadType::BYPASSING_CACHE
                                            : content::ReloadType::NORMAL,
                               true);
  }
}

void VelvyBrowserHost::OpenFavoriteByIndex(size_t index) {
  const auto* sp = FindSpaceDictConst(
      VelvyConfigStore::GetInstance()->config(), active_space_id_);
  if (!sp) return;
  const auto* favs = sp->FindList("favorites");
  if (!favs || index >= favs->size() || !(*favs)[index].is_dict()) return;
  if (const std::string* fid = (*favs)[index].GetDict().FindString("id")) {
    OpenFavoriteItem(active_space_id_, *fid, /*in_split=*/false);
  }
}

void VelvyBrowserHost::BookmarkFocusedPage() {
  if (is_private_window_) return;
  const TabRecord* focused = GetFocusedTab();
  if (!focused || focused->url.empty()) return;
  auto* store = VelvyConfigStore::GetInstance();
  auto* sp = FindSpaceDict(store->mutable_config(), active_space_id_);
  if (!sp) return;
  auto* bms = sp->FindList("bookmarks");
  if (!bms) return;
  if (!FindBookmarkIdByUrlRecursive(bms, focused->url).empty()) {
    return;
  }
  base::DictValue b;
  b.Set("id", VelvyConfigStore::GenerateId("bm"));
  b.Set("title", !focused->custom_title.empty()
                     ? focused->custom_title
                     : (!focused->title.empty() ? focused->title : focused->url));
  if (!focused->custom_title.empty()) {
    b.Set("customTitle", focused->custom_title);
  }
  b.Set("url", focused->url);
  if (!focused->favicon.empty()) b.Set("iconUrl", focused->favicon);
  b.Set("createdAt", VelvyConfigStore::CurrentIsoTimestamp());
  bms->Insert(bms->begin(), base::Value(std::move(b)));
  store->Save();
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::AdjustFocusedTabZoom(int direction) {
  auto* wc = GetFocusedTabWebContents();
  if (!wc) return;
  if (auto* zc = zoom::ZoomController::FromWebContents(wc)) {
    double cur = blink::ZoomLevelToZoomFactor(zc->GetZoomLevel());
    double next = 1.0;
    if (direction > 0) next = std::min(3.0, cur + 0.1);
    else if (direction < 0) next = std::max(0.5, cur - 0.1);
    zc->SetZoomLevel(blink::ZoomFactorToZoomLevel(next));
    ScheduleSnapshotBroadcast();
  }
}

void VelvyBrowserHost::SetSidebarPeek(bool peeking) {
  const auto& cfg = VelvyConfigStore::GetInstance()->config();
  const bool collapsed = cfg.FindBool("sidebarCollapsed").value_or(false);
  if (peeking && (!collapsed || !cfg.FindBool("hoverPeekEnabled").value_or(true))) {
    return;
  }
  if (sidebar_peeking_ == peeking) {
    return;
  }
  sidebar_peeking_ = peeking;
  hover_leave_since_.reset();
  if (peeking) {
    peek_close_timer_.Stop();
    sidebar_peek_closing_ = false;
  } else {
    // Keep overlay_web_view_ visible slightly past the 200ms slide-out + 210ms
    // React unmount so background throttling never defers unmount.
    peek_close_timer_.Stop();
    sidebar_peek_closing_ = true;
    peek_close_timer_.Start(
        FROM_HERE, base::Milliseconds(250),
        base::BindOnce(
            [](base::WeakPtr<VelvyBrowserHost> self) {
              if (!self) return;
              self->sidebar_peek_closing_ = false;
              self->LayoutBrowserView();
            },
            weak_factory_.GetWeakPtr()));
  }
  LayoutBrowserView();
  BroadcastSnapshotNow();
  if (!peeking && !overlay_state_.has_value()) {
    if (auto* wc = GetFocusedTabWebContents()) {
      FocusTabWebContents(wc);
    }
  }
}

void VelvyBrowserHost::SyncHoverPeekWatcher() {
  const auto& cfg = VelvyConfigStore::GetInstance()->config();
  const bool collapsed = cfg.FindBool("sidebarCollapsed").value_or(false);
  const bool peek_enabled = cfg.FindBool("hoverPeekEnabled").value_or(true);
  if (!collapsed || !peek_enabled) {
    hover_peek_timer_.Stop();
    peek_close_timer_.Stop();
    hover_leave_since_.reset();
    if (sidebar_peeking_ || sidebar_peek_closing_) {
      sidebar_peeking_ = false;
      sidebar_peek_closing_ = false;
      LayoutBrowserView();
      BroadcastSnapshotNow();
    }
    return;
  }
  if (!hover_peek_timer_.IsRunning()) {
    hover_peek_timer_.Start(
        FROM_HERE, base::Milliseconds(40),
        base::BindRepeating(&VelvyBrowserHost::CheckHoverPeek,
                            base::Unretained(this)));
  }
}

void VelvyBrowserHost::CheckHoverPeek() {
  if (!browser_view_ || !browser_view_->GetWidget()) return;
  const auto& cfg = VelvyConfigStore::GetInstance()->config();
  const bool collapsed = cfg.FindBool("sidebarCollapsed").value_or(false);
  const bool peek_enabled = cfg.FindBool("hoverPeekEnabled").value_or(true);
  if (!collapsed || !peek_enabled) {
    SyncHoverPeekWatcher();
    return;
  }
  if (IsWindowFullscreen() || overlay_state_.has_value() ||
      glance_active_ || !dragging_resize_.empty()) {
    return;
  }

  WindowCursorState st =
      GetWindowCursorState(browser_view_->GetWidget()->GetNativeWindow());
  if (!st.valid || !st.visible || st.miniaturized || st.context_menu_open) {
    return;
  }
  if (!sidebar_peeking_ && !st.is_key) {
    return;
  }

  const bool in_y = (st.cursor_y >= 0.0 && st.cursor_y <= st.height);
  const bool window_bezel = cfg.FindBool("windowBezel").value_or(true);
  const int bezel_w = window_bezel
                          ? std::clamp(cfg.FindInt("windowBezelWidth").value_or(6),
                                       kMinWindowBezelWidth, kMaxWindowBezelWidth)
                          : 0;
  const int sidebar_w =
      std::clamp(cfg.FindInt("sidebarWidth").value_or(248), 190, 400);

  if (!sidebar_peeking_) {
    hover_leave_since_.reset();
    const double trigger_edge = static_cast<double>(std::max(8, bezel_w + 4));
    if (in_y && st.cursor_x >= -2.0 && st.cursor_x <= trigger_edge) {
      SetSidebarPeek(true);
    }
  } else {
    const int card_left = bezel_w > 0 ? std::min(8, std::max(6, bezel_w)) : 6;
    const bool still_in =
        in_y && st.cursor_x >= -6.0 &&
        st.cursor_x <= static_cast<double>(card_left + sidebar_w + 16);
    if (still_in) {
      hover_leave_since_.reset();
    } else {
      const base::TimeTicks now = base::TimeTicks::Now();
      if (!hover_leave_since_.has_value()) {
        hover_leave_since_ = now;
      } else if ((now - *hover_leave_since_) >= base::Milliseconds(110)) {
        hover_leave_since_.reset();
        SetSidebarPeek(false);
      }
    }
  }
}

void VelvyBrowserHost::ShowOverlayState(base::DictValue ov) {
  if (sidebar_peeking_ || sidebar_peek_closing_) {
    sidebar_peeking_ = false;
    sidebar_peek_closing_ = false;
    peek_close_timer_.Stop();
    hover_leave_since_.reset();
  }
  const std::string* next_type = ov.FindString("type");
  if (overlay_state_.has_value()) {
    const std::string* prev_type = overlay_state_->FindString("type");
    if (prev_type && *prev_type == "find" &&
        (!next_type || *next_type != "find")) {
      if (observed_find_helper_) {
        observed_find_helper_->StopFinding(find_in_page::SelectionAction::kClear);
        SetObservedFindHelper(nullptr);
      }
    }
  }
  overlay_state_ = std::move(ov);
  LayoutBrowserView();
  if (overlay_web_view_) {
    overlay_web_view_->RequestFocus();
    if (overlay_web_view_->web_contents()) {
      overlay_web_view_->web_contents()->Focus();
    }
  }
  BroadcastSnapshotNow();
}

void VelvyBrowserHost::DismissOverlay() {
  if (overlay_state_.has_value()) {
    const std::string* type = overlay_state_->FindString("type");
    const std::string* req_id = overlay_state_->FindString("requestId");
    if (type && *type == "find") {
      if (observed_find_helper_) {
        observed_find_helper_->StopFinding(find_in_page::SelectionAction::kClear);
      } else if (auto* wc = GetFocusedTabWebContents()) {
        if (auto* finder = find_in_page::FindTabHelper::FromWebContents(wc)) {
          finder->StopFinding(find_in_page::SelectionAction::kClear);
        }
      }
      SetObservedFindHelper(nullptr);
    }
    if (type && req_id && !req_id->empty()) {
      if (*type == "cert-prompt") {
        auto it = pending_cert_prompts_.find(*req_id);
        if (it != pending_cert_prompts_.end()) {
          auto p = std::move(it->second);
          pending_cert_prompts_.erase(it);
          if (p.callback) {
            std::move(p.callback)
                .Run(content::CERTIFICATE_REQUEST_RESULT_TYPE_DENY);
          }
        }
      } else if (*type == "auth-prompt") {
        auto it = pending_auth_prompts_.find(*req_id);
        if (it != pending_auth_prompts_.end()) {
          auto p = std::move(it->second);
          pending_auth_prompts_.erase(it);
          if (p.callback) std::move(p.callback).Run(std::nullopt);
        }
      } else if (*type == "permission-prompt") {
        auto it = pending_permission_prompts_.find(*req_id);
        if (it != pending_permission_prompts_.end()) {
          auto p = std::move(it->second);
          pending_permission_prompts_.erase(it);
          // Clear overlay BEFORE calling delegate->Dismiss() so re-entrant
          // ~VelvyPermissionPrompt() sees the request already resolved.
          overlay_state_.reset();
          if (p.permission_delegate) {
            PromptOptions opts =
                p.uses_geo_options
                    ? PromptOptions(GeolocationPromptOptions{
                          .selected_accuracy = GeolocationAccuracy::kPrecise})
                    : PromptOptions(std::monostate());
            p.permission_delegate->Dismiss(opts);
          }
          if (p.media_callback) {
            std::move(p.media_callback)
                .Run(blink::mojom::StreamDevicesSet(),
                     blink::mojom::MediaStreamRequestResult::
                         PERMISSION_DISMISSED,
                     nullptr);
          }
        }
      } else if (*type == "password-save-prompt") {
        pending_password_saves_.erase(*req_id);
      }
    }
    if (type && *type == "password-editor") {
      if (const std::string* return_tab =
              overlay_state_->FindString("returnToSettingsTab");
          return_tab && !return_tab->empty()) {
        base::DictValue settings_ov;
        settings_ov.Set("type", "settings");
        settings_ov.Set("initialTab", *return_tab);
        ShowOverlayState(std::move(settings_ov));
        return;
      }
    }
  }
  overlay_state_.reset();
  LayoutBrowserView();
  if (auto* wc = GetFocusedTabWebContents()) {
    FocusTabWebContents(wc);
  } else if (shell_web_view_ && shell_web_view_->web_contents()) {
    shell_web_view_->RequestFocus();
    shell_web_view_->web_contents()->Focus();
  }
  BroadcastSnapshotNow();
}

void VelvyBrowserHost::EmitInlineRename(const std::string& target_type,
                                        const std::string& id,
                                        const std::string& space_id) {
  if (glance_active_) {
    CloseGlance();
  }
  views::WebView* target_view =
      (sidebar_peeking_ && overlay_web_view_) ? overlay_web_view_ : shell_web_view_;
  if (target_view) {
    target_view->RequestFocus();
    if (target_view->web_contents()) {
      target_view->web_contents()->Focus();
    }
  }
  base::DictValue payload;
  payload.Set("targetType", target_type);
  payload.Set("id", id);
  payload.Set("spaceId", space_id);
  for (VelvyWebUIHandler* h : ui_handlers_) {
    h->EmitStartInlineRename(payload);
  }
}

// ---------------------------------------------------------------------------
// Keyboard Shortcuts (Per-Window AppKit Monitor + Chrome Command Interception)
// ---------------------------------------------------------------------------

bool VelvyBrowserHost::HandleNativeKeyEvent(const NativeKeyEventInfo& ev,
                                            bool force_shell_or_overlay) {
  // Never intercept while user is recording a custom shortcut in Settings.
  if (shortcut_recording_) {
    return false;
  }

  // Modifier-only FlagsChanged events never dismiss or commit the Tab Switcher
  // (Ctrl+Tab opens a sticky searchable modal navigated with Tab / arrows / Enter).
  if (ev.is_flags_changed) {
    return false;
  }

  // Escape closes active Resize Drag, Tab Switcher, Glance, or Overlay.
  if (ev.key_token == "Escape" && !ev.cmd && !ev.opt) {
    if (!ev.ctrl && !dragging_resize_.empty()) {
      dragging_resize_.clear();
      LayoutBrowserView();
      BroadcastSnapshotNow();
      return true;
    }
    if (IsTabSwitcherOpen()) {
      DismissOverlay();
      return true;
    }
    if (!ev.ctrl && overlay_state_.has_value()) {
      // Let focused DOM overlays handle Escape first so nested sub-dialogs
      // and confirmation banners dismiss one layer at a time.
      if (IsOverlayFocused()) {
        return false;
      }
      DismissOverlay();
      return true;
    }
    if (!ev.ctrl && element_picker_active_) {
      CancelActiveElementPicker();
      return true;
    }
    if (!ev.ctrl && glance_active_) {
      CloseGlance();
      return true;
    }
    return false;
  }

  // While a blocking modal is open (Settings, Extensions, Editors, Security),
  // never hijack editing shortcuts — only allow Cmd+W to dismiss the modal.
  if (IsBlockingModalOpen()) {
    if (!ev.is_repeat && ev.cmd && !ev.opt && !ev.ctrl && !ev.shift &&
        ev.key_token == "W") {
      DismissOverlay();
      return true;
    }
    return false;
  }

  const bool switcher_open = IsTabSwitcherOpen();
  const bool transient_bar_open = IsTransientBarOpen();

  // Full IDE Mode passthrough: whenever the active tab is in IDE Mode
  // (e.g. code-server) and no Velvy overlay/switcher/bar/Glance/drag is active,
  // send EVERY shortcut (except Cmd+Q, handled by macOS Quit) straight to the
  // IDE page — including Ctrl+Tab and Cmd+Opt+* chords.
  if (!switcher_open && !transient_bar_open && IsIdeFullPassthroughActive()) {
    const bool is_quit =
        ev.cmd && !ev.ctrl && !ev.opt && !ev.shift && ev.key_token == "Q";
    // If the Sidebar momentarily held OS focus (e.g. user clicked >_ IDE or a
    // sidebar item without clicking back into code-server yet), transfer OS
    // focus to the IDE tab BEFORE AppKit dispatches this shortcut so the IDE
    // page receives it immediately on the very first keypress!
    if (!force_shell_or_overlay && !is_quit && (ev.ctrl || ev.cmd || ev.opt) &&
        IsShellOrOverlayFocused()) {
      const bool is_text_edit =
          ev.cmd && !ev.ctrl && !ev.opt &&
          (ev.key_token == "A" || ev.key_token == "C" || ev.key_token == "V" ||
           ev.key_token == "X" || ev.key_token == "Z");
      if (!is_text_edit) {
        if (auto* ide_wc = GetFocusedTabWebContents()) {
          FocusTabWebContents(ide_wc);
        }
      }
    }
    return false;
  }

  const std::string combo = BuildCanonicalCombo(ev);

  // Fast O(1) bailout on plain typing (no Cmd/Ctrl/Opt modifier, not Fn key).
  // When Tab Switcher is open, Tab / Shift+Tab / ArrowUp / ArrowDown / Enter /
  // typing flow directly to TabSwitcherModal for regex filtering & selection.
  if (combo.empty()) {
    return false;
  }

  auto hit = [&](const std::string& action_id) {
    const std::string expected = ResolveShortcutCombo(action_id);
    return !expected.empty() && combo == expected;
  };

  // Space Page Switcher (Ctrl+Tab / Ctrl+Shift+Tab) — opens modal or steps filtered list.
  if (hit("switchPagePrev")) {
    OpenTabSwitcher(/*reverse=*/true);
    return true;
  }
  if (hit("switchPageNext")) {
    OpenTabSwitcher(/*reverse=*/false);
    return true;
  }

  // While Tab Switcher is open: allow Cmd+W to dismiss, Command/Find shortcuts
  // to switch overlays, and macOS text-editing / Option typing chords to reach
  // the regex search input; block other browser shortcuts behind the modal.
  if (switcher_open) {
    if (ev.is_repeat) return false;
    if (hit("closeTab") || hit("ideCloseTab")) {
      DismissOverlay();
      return true;
    }
    if (hit("commandBar") || hit("ideCommandBar")) {
      OpenCommandBar("new-tab");
      return true;
    }
    if (hit("editUrl") || hit("ideEditUrl")) {
      OpenCommandBar("current-tab");
      return true;
    }
    if (hit("findInPage") || hit("ideFindInPage")) {
      OpenFindBar();
      return true;
    }
    if (ev.cmd && !ev.ctrl && !ev.opt) {
      if (ev.key_token == "A" || ev.key_token == "C" || ev.key_token == "V" ||
          ev.key_token == "X" || ev.key_token == "Z" ||
          ev.key_token == "ArrowLeft" || ev.key_token == "ArrowRight" ||
          ev.key_token == "Backspace" || ev.key_token == "Delete") {
        return false;
      }
    }
    if (ev.opt && !ev.cmd && !ev.ctrl) {
      return false;
    }
    return true;
  }

  // While Command Bar or Find Bar is open: allow Cmd+W to close bar and
  // Cmd+T/L/F to switch/re-focus bars, while leaving Cmd+A/C/V/X/Z untouched.
  if (transient_bar_open) {
    if (ev.is_repeat) return false;
    if (hit("closeTab") || hit("ideCloseTab")) {
      DismissOverlay();
      return true;
    }
    if (hit("commandBar") || hit("ideCommandBar")) {
      OpenCommandBar("new-tab");
      return true;
    }
    if (hit("editUrl") || hit("ideEditUrl")) {
      OpenCommandBar("current-tab");
      return true;
    }
    if (hit("findInPage") || hit("ideFindInPage")) {
      OpenFindBar();
      return true;
    }
    return false;
  }

  // Only allow Zoom shortcuts to auto-repeat on key hold; swallow repeated
  // triggers of Velvy shortcuts so they never leak to stock Chrome NSMenu!
  if (ev.is_repeat) {
    if (hit("zoomIn") ||
        (ev.cmd && ev.shift && !ev.ctrl && !ev.opt && ev.key_token == "=")) {
      AdjustFocusedTabZoom(+1);
      return true;
    }
    if (hit("zoomOut")) {
      AdjustFocusedTabZoom(-1);
      return true;
    }
    if (hit("commandBar") || hit("ideCommandBar") || hit("newWindow") ||
        hit("newPrivateWindow") || hit("closeTab") || hit("ideCloseTab")) {
      return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // 1. Alternate / Sidebar Chords (Normal Mode & when Sidebar/Shell has focus)
  // -------------------------------------------------------------------------
  if (hit("ideToggleSidebar")) {
    ToggleSidebar();
    return true;
  }
  if (hit("toggleDevTools")) {
    DevToolsWindow::ToggleDevToolsWindow(browser_view_->browser(),
                                         DevToolsToggleAction::Toggle());
    return true;
  }
  if (hit("ideCommandBar")) {
    OpenCommandBar("new-tab");
    return true;
  }
  if (hit("ideEditUrl")) {
    OpenCommandBar("current-tab");
    return true;
  }
  if (hit("ideCloseTab")) {
    CloseFocusedTabOrPane();
    return true;
  }
  if (hit("ideReloadTab")) {
    ReloadFocusedTab(/*bypass_cache=*/false);
    return true;
  }
  if (hit("ideFindInPage")) {
    OpenFindBar();
    return true;
  }
  if (hit("ideToggleSplitView")) {
    ToggleSplitView();
    return true;
  }
  if (hit("toggleAppMode")) {
    if (TabRecord* t = GetFocusedTab()) {
      t->app_mode = !t->app_mode;
      SchedulePersistSession();
      ScheduleSnapshotBroadcast();
    }
    return true;
  }
  if (hit("openExtensions")) {
    base::DictValue ov;
    ov.Set("type", "extensions");
    ShowOverlayState(std::move(ov));
    return true;
  }
  if (hit("prevSpace")) {
    CycleSpace(-1);
    return true;
  }
  if (hit("nextSpace")) {
    CycleSpace(+1);
    return true;
  }
  // Cmd+Opt+1..9 -> Favorites (Normal Mode / Sidebar focus)
  if (ev.cmd && ev.opt && !ev.ctrl && !ev.shift && ev.key_token.size() == 1 &&
      ev.key_token[0] >= '1' && ev.key_token[0] <= '9') {
    OpenFavoriteByIndex(static_cast<size_t>(ev.key_token[0] - '1'));
    return true;
  }

  // -------------------------------------------------------------------------
  // 2. Normal Mode Shortcuts
  // -------------------------------------------------------------------------
  if (hit("toggleSidebar")) {
    ToggleSidebar();
    return true;
  }
  if (hit("newPrivateWindow")) {
    chrome::NewIncognitoWindow(browser_view_->GetProfile());
    return true;
  }
  if (hit("newWindow")) {
    chrome::NewWindow(browser_view_->browser());
    return true;
  }
  if (hit("openHistory")) {
    base::DictValue ov;
    ov.Set("type", "history");
    ShowOverlayState(std::move(ov));
    return true;
  }
  if (hit("commandBar")) {
    OpenCommandBar("new-tab");
    return true;
  }
  if (hit("editUrl")) {
    OpenCommandBar("current-tab");
    return true;
  }
  if (hit("closeTab")) {
    CloseFocusedTabOrPane();
    return true;
  }
  if (hit("reopenClosedTab")) {
    ReopenClosedTab(active_space_id_);
    return true;
  }
  if (hit("toggleMuteTab")) {
    if (auto* wc = GetFocusedTabWebContents()) {
      wc->SetAudioMuted(!wc->IsAudioMuted());
      ScheduleSnapshotBroadcast();
    }
    return true;
  }
  if (hit("printPage")) {
    chrome::Print(browser_view_->browser());
    return true;
  }
  if (hit("autofillPassword")) {
    ShowPasswordMenu();
    return true;
  }
  if (hit("hardReloadTab")) {
    ReloadFocusedTab(/*bypass_cache=*/true);
    return true;
  }
  if (hit("reloadTab")) {
    ReloadFocusedTab(/*bypass_cache=*/false);
    return true;
  }
  if (hit("findInPage")) {
    OpenFindBar();
    return true;
  }
  if (hit("toggleSplitView")) {
    ToggleSplitView();
    return true;
  }
  if (hit("copyCurrentUrl")) {
    if (auto* wc = GetFocusedTabWebContents()) {
      CopyTextToClipboard(wc->GetVisibleURL().spec(), false);
    }
    return true;
  }
  if (hit("goBack")) {
    if (auto* wc = GetFocusedTabWebContents();
        wc && wc->GetController().CanGoBack()) {
      wc->GetController().GoBack();
    }
    return true;
  }
  if (hit("goForward")) {
    if (auto* wc = GetFocusedTabWebContents();
        wc && wc->GetController().CanGoForward()) {
      wc->GetController().GoForward();
    }
    return true;
  }
  if (hit("zoomIn") ||
      (ev.cmd && ev.shift && !ev.ctrl && !ev.opt && ev.key_token == "=")) {
    AdjustFocusedTabZoom(+1);
    return true;
  }
  if (hit("zoomOut")) {
    AdjustFocusedTabZoom(-1);
    return true;
  }
  if (hit("zoomReset")) {
    AdjustFocusedTabZoom(0);
    return true;
  }
  if (hit("openSettings")) {
    base::DictValue ov;
    ov.Set("type", "settings");
    ShowOverlayState(std::move(ov));
    return true;
  }
  if (hit("openShortcutsHelp")) {
    base::DictValue ov;
    ov.Set("type", "shortcuts");
    ShowOverlayState(std::move(ov));
    return true;
  }
  // Cmd+D -> Bookmark current page to active Space
  if (ev.cmd && !ev.opt && !ev.ctrl && !ev.shift && ev.key_token == "D") {
    BookmarkFocusedPage();
    return true;
  }
  // Cmd+1..9 -> Space Favorites
  if (ev.cmd && !ev.opt && !ev.ctrl && !ev.shift && ev.key_token.size() == 1 &&
      ev.key_token[0] >= '1' && ev.key_token[0] <= '9') {
    OpenFavoriteByIndex(static_cast<size_t>(ev.key_token[0] - '1'));
    return true;
  }

  return false;
}

std::optional<bool> VelvyBrowserHost::OverrideReservedCommand(
    int command_id) const {
  if (shortcut_recording_) {
    return false;
  }
  // Full IDE Mode passthrough: ONLY Cmd+Q (IDC_EXIT) stays browser-reserved;
  // every other Chrome/macOS command (Ctrl+Tab, Cmd+W/T/N/H/M/,, Cmd+Opt+*,
  // Cmd+1..9, etc.) goes straight to the IDE page!
  if (IsIdeFullPassthroughActive()) {
    if (command_id == IDC_EXIT) {
      return true;
    }
    return false;
  }
  if (command_id == IDC_CYCLE_TO_NEXT_TAB ||
      command_id == IDC_CYCLE_TO_PREV_TAB ||
      command_id == IDC_SELECT_NEXT_TAB ||
      command_id == IDC_SELECT_PREVIOUS_TAB) {
    return true;
  }
  // Ensure macOS Fullscreen never disables Velvy's core browser shortcuts
  // (Chrome disables reserved commands when toolbar is hidden in fullscreen).
  if (IsWindowFullscreen() &&
      CanHandleChromeCommand(command_id)) {
    return true;
  }
  return std::nullopt;
}

bool VelvyBrowserHost::CanHandleChromeCommand(int command_id) const {
  switch (command_id) {
    case IDC_CYCLE_TO_NEXT_TAB:
    case IDC_CYCLE_TO_PREV_TAB:
    case IDC_SELECT_NEXT_TAB:
    case IDC_SELECT_PREVIOUS_TAB:
    case IDC_NEW_TAB:
    case IDC_NEW_TAB_TO_RIGHT:
    case IDC_FOCUS_LOCATION:
    case IDC_CLOSE_TAB:
    case IDC_RESTORE_TAB:
    case IDC_FIND:
    case IDC_FOCUS_SEARCH:
    case IDC_OPTIONS:
    case IDC_WEB_APP_SETTINGS:
    case IDC_SHOW_HISTORY:
    case IDC_STOP:
    case IDC_RELOAD:
    case IDC_RELOAD_BYPASSING_CACHE:
    case IDC_BOOKMARK_THIS_TAB:
    case IDC_BOOKMARK_ALL_TABS:
    case IDC_PRINT:
    case IDC_ZOOM_PLUS:
    case IDC_ZOOM_MINUS:
    case IDC_ZOOM_NORMAL:
    case IDC_DEV_TOOLS:
    case IDC_DEV_TOOLS_TOGGLE:
    case IDC_DEV_TOOLS_CONSOLE:
    case IDC_DEV_TOOLS_INSPECT:
    case IDC_SELECT_TAB_0:
    case IDC_SELECT_TAB_1:
    case IDC_SELECT_TAB_2:
    case IDC_SELECT_TAB_3:
    case IDC_SELECT_TAB_4:
    case IDC_SELECT_TAB_5:
    case IDC_SELECT_TAB_6:
    case IDC_SELECT_TAB_7:
    case IDC_SELECT_LAST_TAB:
    case IDC_BACK:
    case IDC_FORWARD:
    case IDC_WINDOW_MUTE_SITE:
    case IDC_HELP_PAGE_VIA_MENU:
      return true;
    default:
      return false;
  }
}

bool VelvyBrowserHost::HandleChromeCommand(int command_id) {
  if (shortcut_recording_) {
    return true;
  }

  const bool ide_mode = IsIdeFullPassthroughActive();

  switch (command_id) {
    case IDC_CYCLE_TO_NEXT_TAB:
    case IDC_SELECT_NEXT_TAB:
      if (ide_mode) return true;
      OpenTabSwitcher(/*reverse=*/false);
      return true;
    case IDC_CYCLE_TO_PREV_TAB:
    case IDC_SELECT_PREVIOUS_TAB:
      if (ide_mode) return true;
      OpenTabSwitcher(/*reverse=*/true);
      return true;

    case IDC_NEW_TAB:
    case IDC_NEW_TAB_TO_RIGHT:
      if (ide_mode) return true;
      OpenCommandBar("new-tab");
      return true;

    case IDC_FOCUS_LOCATION:
      if (ide_mode) return true;
      OpenCommandBar("current-tab");
      return true;

    case IDC_CLOSE_TAB:
      if (IsTabSwitcherOpen() || IsTransientBarOpen() || IsBlockingModalOpen()) {
        DismissOverlay();
        return true;
      }
      if (ide_mode) return true;
      CloseFocusedTabOrPane();
      return true;

    case IDC_RESTORE_TAB:
      if (ide_mode) return true;
      ReopenClosedTab(active_space_id_);
      return true;

    case IDC_FIND:
    case IDC_FOCUS_SEARCH:
      if (ide_mode) return true;
      OpenFindBar();
      return true;

    case IDC_OPTIONS:
    case IDC_WEB_APP_SETTINGS: {
      if (ide_mode) return true;
      base::DictValue ov;
      ov.Set("type", "settings");
      ShowOverlayState(std::move(ov));
      return true;
    }

    case IDC_SHOW_HISTORY: {
      if (ide_mode) return true;
      base::DictValue ov;
      ov.Set("type", "history");
      ShowOverlayState(std::move(ov));
      return true;
    }

    case IDC_HELP_PAGE_VIA_MENU: {
      if (ide_mode) return true;
      base::DictValue ov;
      ov.Set("type", "shortcuts");
      ShowOverlayState(std::move(ov));
      return true;
    }

    case IDC_STOP:
      if (ide_mode) return true;
      ToggleSidebar();
      return true;

    case IDC_RELOAD:
    case IDC_RELOAD_BYPASSING_CACHE:
      if (ide_mode) return true;
      ReloadFocusedTab(command_id == IDC_RELOAD_BYPASSING_CACHE);
      return true;

    case IDC_BOOKMARK_THIS_TAB:
      if (ide_mode) return true;
      BookmarkFocusedPage();
      return true;

    case IDC_BOOKMARK_ALL_TABS:
      if (ide_mode) return true;
      ToggleSplitView();
      return true;

    case IDC_BACK:
      if (ide_mode) return true;
      if (auto* wc = GetFocusedTabWebContents();
          wc && wc->GetController().CanGoBack()) {
        wc->GetController().GoBack();
      }
      return true;

    case IDC_FORWARD:
      if (ide_mode) return true;
      if (auto* wc = GetFocusedTabWebContents();
          wc && wc->GetController().CanGoForward()) {
        wc->GetController().GoForward();
      }
      return true;

    case IDC_WINDOW_MUTE_SITE:
      if (ide_mode) return true;
      if (auto* wc = GetFocusedTabWebContents()) {
        wc->SetAudioMuted(!wc->IsAudioMuted());
        ScheduleSnapshotBroadcast();
      }
      return true;

    case IDC_PRINT:
      if (ide_mode) return true;
      return false;

    case IDC_ZOOM_PLUS:
      if (ide_mode) return true;
      AdjustFocusedTabZoom(+1);
      return true;
    case IDC_ZOOM_MINUS:
      if (ide_mode) return true;
      AdjustFocusedTabZoom(-1);
      return true;
    case IDC_ZOOM_NORMAL:
      if (ide_mode) return true;
      AdjustFocusedTabZoom(0);
      return true;

    case IDC_DEV_TOOLS:
    case IDC_DEV_TOOLS_TOGGLE:
    case IDC_DEV_TOOLS_CONSOLE:
    case IDC_DEV_TOOLS_INSPECT:
      if (ide_mode) return true;
      DevToolsWindow::ToggleDevToolsWindow(browser_view_->browser(),
                                           DevToolsToggleAction::Toggle());
      return true;

    case IDC_SELECT_TAB_0:
    case IDC_SELECT_TAB_1:
    case IDC_SELECT_TAB_2:
    case IDC_SELECT_TAB_3:
    case IDC_SELECT_TAB_4:
    case IDC_SELECT_TAB_5:
    case IDC_SELECT_TAB_6:
    case IDC_SELECT_TAB_7:
    case IDC_SELECT_LAST_TAB: {
      if (ide_mode) return true;
      const auto* sp =
          FindSpaceDictConst(VelvyConfigStore::GetInstance()->config(),
                             active_space_id_);
      if (sp) {
        if (const auto* favs = sp->FindList("favorites");
            favs && !favs->empty()) {
          size_t idx = (command_id == IDC_SELECT_LAST_TAB)
                           ? favs->size() - 1
                           : static_cast<size_t>(command_id - IDC_SELECT_TAB_0);
          OpenFavoriteByIndex(idx);
        }
      }
      return true;
    }

    default:
      return false;
  }
}

bool VelvyBrowserHost::ShouldAbsorbUnhandledKeyboardEvent(
    const input::NativeWebKeyboardEvent& event) const {
  // Full IDE Mode passthrough: if an IDE tab did not consume a shortcut, allow
  // ONLY Cmd+Q (Quit Velvy) and native macOS Edit chords (Cmd+C/V/X/A/Z,
  // Cmd+Shift+V/Z) to fall through to AppKit / Chrome menus. Every other
  // shortcut (Ctrl+Tab, Cmd+W/T/N/H/M/,, Ctrl+Cmd+F, Cmd+Opt+*, etc.) is
  // absorbed so neither Velvy nor Chrome/macOS hijacks it!
  if (!IsIdeFullPassthroughActive()) {
    return false;
  }
  const int mods = event.GetModifiers();
  const bool meta = (mods & blink::WebInputEvent::kMetaKey) != 0;
  const bool ctrl = (mods & blink::WebInputEvent::kControlKey) != 0;
  const bool alt = (mods & blink::WebInputEvent::kAltKey) != 0;
  const bool shift = (mods & blink::WebInputEvent::kShiftKey) != 0;
  const bool is_quit =
      meta && !ctrl && !alt && !shift && event.windows_key_code == ui::VKEY_Q;
  const bool is_mac_edit =
      meta && !ctrl && !alt &&
      ((!shift && (event.windows_key_code == ui::VKEY_C ||
                   event.windows_key_code == ui::VKEY_V ||
                   event.windows_key_code == ui::VKEY_X ||
                   event.windows_key_code == ui::VKEY_A ||
                   event.windows_key_code == ui::VKEY_Z)) ||
       (shift && (event.windows_key_code == ui::VKEY_Z ||
                  event.windows_key_code == ui::VKEY_V)));
  return !is_quit && !is_mac_edit;
}

bool VelvyBrowserHost::HandleUnhandledKeyboardEvent(
    content::WebContents* source,
    const input::NativeWebKeyboardEvent& event) {
  if (source && source == GetFocusedTabWebContents() &&
      ShouldAbsorbUnhandledKeyboardEvent(event)) {
    return true;
  }
  if (browser_view_ && browser_view_->HandleKeyboardEvent(event)) {
    return true;
  }
  // Fallback for synthetic (non-NSEvent) key events such as CDP automation:
  // execute standard macOS Cmd editing commands directly on the WebContents.
  if (source && !event.os_event &&
      (event.GetType() == blink::WebInputEvent::Type::kRawKeyDown ||
       event.GetType() == blink::WebInputEvent::Type::kKeyDown)) {
    const int mods = event.GetModifiers();
    const bool meta = (mods & blink::WebInputEvent::kMetaKey) != 0;
    const bool ctrl = (mods & blink::WebInputEvent::kControlKey) != 0;
    const bool alt = (mods & blink::WebInputEvent::kAltKey) != 0;
    const bool shift = (mods & blink::WebInputEvent::kShiftKey) != 0;
    if (meta && !ctrl && !alt) {
      switch (event.windows_key_code) {
        case ui::VKEY_V:
          if (shift) {
            source->PasteAndMatchStyle();
          } else {
            source->Paste();
          }
          return true;
        case ui::VKEY_C:
          if (!shift) {
            source->Copy();
            return true;
          }
          break;
        case ui::VKEY_X:
          if (!shift) {
            source->Cut();
            return true;
          }
          break;
        case ui::VKEY_A:
          if (!shift) {
            source->SelectAll();
            return true;
          }
          break;
        case ui::VKEY_Z:
          if (shift) {
            source->Redo();
          } else {
            source->Undo();
          }
          return true;
        default:
          break;
      }
    }
  }
  return false;
}

content::KeyboardEventProcessingResult VelvyBrowserHost::PreHandleKeyboardEvent(
    const input::NativeWebKeyboardEvent& event,
    bool from_shell_or_overlay) {
  if (shortcut_recording_) {
    return content::KeyboardEventProcessingResult::NOT_HANDLED;
  }
  if (active_extension_popup_widget_ &&
      active_extension_popup_widget_->IsActive()) {
    return content::KeyboardEventProcessingResult::NOT_HANDLED;
  }

  const bool is_key_down =
      event.GetType() == blink::WebInputEvent::Type::kRawKeyDown ||
      event.GetType() == blink::WebInputEvent::Type::kKeyDown;

  if (!is_key_down) {
    return content::KeyboardEventProcessingResult::NOT_HANDLED;
  }

  const int mods = event.GetModifiers();
  const bool meta = (mods & blink::WebInputEvent::kMetaKey) != 0;
  const bool alt = (mods & blink::WebInputEvent::kAltKey) != 0;
  const bool ctrl = (mods & blink::WebInputEvent::kControlKey) != 0;
  const bool shift = (mods & blink::WebInputEvent::kShiftKey) != 0;
  const int key = event.windows_key_code;

  // Convert NativeWebKeyboardEvent into NativeKeyEventInfo so synthetic CDP /
  // non-AppKit keyboard events share the exact same shortcut engine!
  NativeKeyEventInfo info;
  info.is_repeat = (mods & blink::WebInputEvent::kIsAutoRepeat) != 0;
  info.cmd = meta;
  info.ctrl = ctrl;
  info.opt = alt;
  info.shift = shift;
  if (key >= ui::VKEY_A && key <= ui::VKEY_Z) {
    info.key_token = std::string(1, static_cast<char>('A' + (key - ui::VKEY_A)));
  } else if (key >= ui::VKEY_0 && key <= ui::VKEY_9) {
    info.key_token = std::string(1, static_cast<char>('0' + (key - ui::VKEY_0)));
  } else {
    switch (key) {
      case ui::VKEY_TAB: info.key_token = "Tab"; break;
      case ui::VKEY_RETURN: info.key_token = "Enter"; break;
      case ui::VKEY_ESCAPE: info.key_token = "Escape"; break;
      case ui::VKEY_LEFT: info.key_token = "ArrowLeft"; break;
      case ui::VKEY_RIGHT: info.key_token = "ArrowRight"; break;
      case ui::VKEY_UP: info.key_token = "ArrowUp"; break;
      case ui::VKEY_DOWN: info.key_token = "ArrowDown"; break;
      case ui::VKEY_OEM_PERIOD: info.key_token = "."; break;
      case ui::VKEY_OEM_COMMA: info.key_token = ","; break;
      case ui::VKEY_OEM_2: info.key_token = "/"; break;
      case ui::VKEY_OEM_5: info.key_token = "\\"; break;
      case ui::VKEY_OEM_4: info.key_token = "["; break;
      case ui::VKEY_OEM_6: info.key_token = "]"; break;
      case ui::VKEY_OEM_MINUS: info.key_token = "-"; break;
      case ui::VKEY_OEM_PLUS: info.key_token = "="; break;
      default: break;
    }
  }

  if (!info.key_token.empty() &&
      HandleNativeKeyEvent(info, from_shell_or_overlay)) {
    return content::KeyboardEventProcessingResult::HANDLED;
  }
  return content::KeyboardEventProcessingResult::NOT_HANDLED;
}

// ---------------------------------------------------------------------------
// Per-Site & Global Prevent Automatic New Tabs
// ---------------------------------------------------------------------------

bool VelvyBrowserHost::IsHostBlockedForNewTabs(const std::string& host) const {
  if (host.empty()) return false;
  const auto& cfg = VelvyConfigStore::GetInstance()->config();
  const bool global = cfg.FindBool("blockNewTabsGlobal").value_or(false);
  if (is_private_window_) {
    if (private_allow_new_tabs_hosts_.count(host)) return false;
    if (private_block_new_tabs_hosts_.count(host)) return true;
  }
  if (ListContainsString(cfg.FindList("blockNewTabsAllowedHosts"), host)) {
    return false;
  }
  if (ListContainsString(cfg.FindList("blockNewTabsHosts"), host)) {
    return true;
  }
  return global;
}

void VelvyBrowserHost::ToggleHostBlockNewTabs(const std::string& raw_host) {
  const std::string host = NormalizeHost(raw_host);
  if (host.empty()) return;
  const bool currently_blocked = IsHostBlockedForNewTabs(host);
  if (is_private_window_) {
    if (currently_blocked) {
      private_block_new_tabs_hosts_.erase(host);
      private_allow_new_tabs_hosts_.insert(host);
    } else {
      private_allow_new_tabs_hosts_.erase(host);
      private_block_new_tabs_hosts_.insert(host);
    }
    ScheduleSnapshotBroadcast();
    return;
  }

  auto* store = VelvyConfigStore::GetInstance();
  auto& cfg = store->mutable_config();
  const bool global = cfg.FindBool("blockNewTabsGlobal").value_or(false);
  auto* blocked = cfg.FindList("blockNewTabsHosts");
  auto* allowed = cfg.FindList("blockNewTabsAllowedHosts");
  if (!blocked || !allowed) return;

  if (currently_blocked) {
    ListRemoveString(*blocked, host);
    if (global) {
      ListAddUniqueString(*allowed, host);
    }
  } else {
    ListRemoveString(*allowed, host);
    if (!global) {
      ListAddUniqueString(*blocked, host);
    }
  }
  store->Save();
  BroadcastAllHosts();
}

bool VelvyBrowserHost::ShouldBlockWebPopup(const std::string& opener_url) {
  const std::string host = NormalizeHost(opener_url);
  if (!IsHostBlockedForNewTabs(host)) {
    return false;
  }
  if (TabRecord* t = GetFocusedTab()) {
    t->blocked_popups_count++;
    ScheduleSnapshotBroadcast();
  }
  return true;
}

// ---------------------------------------------------------------------------
// TabStripModel & WebContents Synchronization
// ---------------------------------------------------------------------------

void VelvyBrowserHost::OnTabStripModelChanged(
    TabStripModel* tab_strip_model,
    const TabStripModelChange& change,
    const TabStripSelectionChange& selection) {
  const bool closing_all = tab_strip_model && tab_strip_model->closing_all();
  if (change.type() == TabStripModelChange::kInserted) {
    for (const auto& contents : change.GetInsert()->contents) {
      AdoptWebContents(contents.contents,
                       contents.index == tab_strip_model->active_index());
    }
  } else if (change.type() == TabStripModelChange::kRemoved) {
    for (const auto& removed : change.GetRemove()->contents) {
      placeholder_tabs_.erase(removed.contents);
      if (split_right_web_view_ &&
          split_right_web_view_->web_contents() == removed.contents) {
        split_right_web_view_->SetWebContents(nullptr);
      }
      for (auto it = tabs_.begin(); it != tabs_.end(); ++it) {
        if ((*it)->web_contents == removed.contents) {
          if (closing_all || (*it)->is_sleeping) {
            // During graceful app quit / window close (`closing_all()`), keep
            // the TabRecord and active Space selection intact so
            // `~VelvyBrowserHost()`'s `PersistSessionNow()` saves all open tabs
            // for Session Restore instead of wiping them empty.
            if (closing_all && api_inspector_ && api_inspector_->is_open() &&
                api_inspector_->inspected_tab_id() == (*it)->id) {
              CloseApiInspector();
            }
            (*it)->web_contents = nullptr;
            (*it)->observer.reset();
            (*it)->is_sleeping = true;
          } else {
            std::string dead_id = (*it)->id;
            std::string sp = (*it)->space_id;
            if (api_inspector_ && api_inspector_->is_open() &&
                api_inspector_->inspected_tab_id() == dead_id) {
              CloseApiInspector();
            }
            if (space_split_right_tab_id_[sp] == dead_id) {
              space_split_right_tab_id_[sp].clear();
              space_focused_pane_[sp] = "left";
            }
            // Compute closest awake neighbor BEFORE erasing `it` so sidebar
            // index & tie-breaking (prefer tab above) work accurately.
            std::string next_active =
                (space_active_tab_id_[sp] == dead_id)
                    ? (!space_split_right_tab_id_[sp].empty()
                           ? space_split_right_tab_id_[sp]
                           : FindClosestAwakeTabId(sp, dead_id))
                    : space_active_tab_id_[sp];
            if (next_active == space_split_right_tab_id_[sp] &&
                !next_active.empty()) {
              if (sp == active_space_id_ && split_right_web_view_) {
                split_right_web_view_->SetWebContents(nullptr);
              }
              space_split_right_tab_id_[sp].clear();
              space_focused_pane_[sp] = "left";
            }
            tabs_.erase(it);
            ClearSavedSplitPairIfContains(sp, dead_id);
            space_active_tab_id_[sp] = next_active;
            SchedulePersistSession();
          }
          break;
        }
      }
    }
  }
  if (closing_all || is_destroying_) {
    return;
  }
  if (selection.active_tab_changed() && selection.old_contents &&
      selection.old_contents != selection.new_contents &&
      !selection.old_contents->IsBeingDestroyed() &&
      selection.old_contents != GetActiveTabWebContents() &&
      selection.old_contents != GetSplitRightTabWebContents() &&
      selection.old_contents->GetVisibility() != content::Visibility::HIDDEN) {
    selection.old_contents->UpdateWebContentsVisibility(
        content::Visibility::HIDDEN);
  }
  if (tab_strip_model &&
      tab_strip_model->GetActiveWebContents() != GetActiveTabWebContents()) {
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE,
        base::BindOnce(&VelvyBrowserHost::SyncActiveWebContentsToTabStrip,
                       weak_factory_.GetWeakPtr()));
  }
  LayoutBrowserView();
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::CleanupPlaceholderTabs() {
  if (!browser_view_ || !browser_view_->browser()) return;
  TabStripModel* tsm = browser_view_->browser()->GetTabStripModel();
  if (!tsm || tsm->count() <= 1) return;

  // Close tracked startup/keep-alive placeholders and any stray `chrome://newtab`
  // once real Velvy tabs exist so they never waste ~80MB RAM or hijack Layer 2!
  for (int i = tsm->count() - 1; i >= 0 && tsm->count() > 1; --i) {
    content::WebContents* wc = tsm->GetWebContentsAt(i);
    if (!wc || FindTabByWebContents(wc)) continue;
    const std::string visible = wc->GetVisibleURL().spec();
    const bool is_ntp =
        base::StartsWith(visible, "chrome://newtab",
                         base::CompareCase::INSENSITIVE_ASCII) ||
        base::StartsWith(visible, "chrome://new-tab-page",
                         base::CompareCase::INSENSITIVE_ASCII);
    if (placeholder_tabs_.count(wc) || is_ntp) {
      placeholder_tabs_.erase(wc);
      tsm->CloseWebContentsAt(i, TabCloseTypes::CLOSE_NONE);
    }
  }
}

void VelvyBrowserHost::SetObservedFindHelper(
    find_in_page::FindTabHelper* helper) {
  if (observed_find_helper_ == helper) return;
  if (observed_find_helper_) {
    observed_find_helper_->RemoveObserver(this);
    observed_find_helper_ = nullptr;
  }
  if (helper) {
    observed_find_helper_ = helper;
    observed_find_helper_->AddObserver(this);
  }
}

void VelvyBrowserHost::OnFindResultAvailable(content::WebContents* wc) {
  if (!overlay_state_.has_value()) return;
  const std::string* type = overlay_state_->FindString("type");
  if (!type || *type != "find") return;
  auto* finder = find_in_page::FindTabHelper::FromWebContents(wc);
  if (!finder) return;
  const auto& res = finder->find_result();
  const int matches = std::max(0, res.number_of_matches());
  const int ordinal = matches > 0 ? std::max(0, res.active_match_ordinal()) : 0;
  overlay_state_->Set("matches", matches);
  overlay_state_->Set("activeMatchOrdinal", ordinal);
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::OnFindEmptyText(content::WebContents* wc) {
  if (!overlay_state_.has_value()) return;
  const std::string* type = overlay_state_->FindString("type");
  if (!type || *type != "find") return;
  overlay_state_->Set("matches", 0);
  overlay_state_->Set("activeMatchOrdinal", 0);
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::OnFindTabHelperDestroyed(
    find_in_page::FindTabHelper* helper) {
  if (observed_find_helper_ == helper) {
    observed_find_helper_ = nullptr;
  }
}

void VelvyBrowserHost::AdoptWebContents(content::WebContents* wc,
                                        bool activate) {
  if (!wc || FindTabByWebContents(wc)) return;

  // Ignore internal keep-alive `about:blank` placeholders created by SleepTab /
  // CloseTabById so closing the last tab reveals WelcomeCanvas.
  if (inserting_placeholder_tab_ || placeholder_tabs_.count(wc)) {
    placeholder_tabs_.insert(wc);
    LayoutBrowserView();
    return;
  }

  std::string url = wc->GetVisibleURL().spec();
  if (url.empty() || url == "about:blank") {
    if (auto* pending = wc->GetController().GetPendingEntry();
        pending && pending->GetURL().is_valid()) {
      const std::string pending_url = pending->GetURL().spec();
      if (!pending_url.empty()) {
        url = pending_url;
      }
    }
  }

  const bool is_ntp =
      base::StartsWith(url, "chrome://newtab",
                       base::CompareCase::INSENSITIVE_ASCII) ||
      base::StartsWith(url, "chrome://new-tab-page",
                       base::CompareCase::INSENSITIVE_ASCII);

  // Skip stock Chrome NTP and the empty initial startup tab (when no opener
  // exists and no tabs exist yet), but ALWAYS adopt web-initiated `target="_blank"`
  // / `window.open()` tabs and explicitly created isolated-Space tabs!
  const bool is_startup_blank = pending_space_tab_id_.empty() &&
                                IsPlaceholderNewTabUrl(url) &&
                                !wc->HasOpener() && tabs_.empty();
  if (is_ntp || is_startup_blank) {
    placeholder_tabs_.insert(wc);
    if (GetActiveTabWebContents() != nullptr) {
      base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE,
          base::BindOnce(
              [](base::WeakPtr<VelvyBrowserHost> self) {
                if (!self) return;
                self->CleanupPlaceholderTabs();
                self->SyncActiveWebContentsToTabStrip();
              },
              weak_factory_.GetWeakPtr()));
    }
    LayoutBrowserView();
    return;
  }

  std::string target_space = active_space_id_;
  if (!pending_space_tab_id_.empty()) {
    target_space = pending_space_tab_id_;
  } else if (!is_private_window_ && wc->GetSiteInstance()) {
    const auto& sp_cfg = wc->GetSiteInstance()
                             ->GetSecurityPrincipal()
                             .GetStoragePartitionConfig();
    if (!sp_cfg.is_default() && sp_cfg.partition_domain() == "velvy-space" &&
        !sp_cfg.partition_name().empty()) {
      target_space = sp_cfg.partition_name();
    } else if (sp_cfg.is_default()) {
      const auto& principal = wc->GetSiteInstance()->GetSecurityPrincipal();
      const GURL parsed_url(url);
      const bool is_internal =
          principal.SchemeIs("chrome") ||
          principal.SchemeIs("chrome-extension") ||
          principal.SchemeIs("devtools") ||
          principal.SchemeIs("chrome-untrusted") ||
          IsInternalBrowserScheme(parsed_url);
      if (!is_internal) {
        // Never attach a default-partition ("space-work") web WebContents into
        // an isolated Space (e.g., if a background Work tab opened a popup or
        // blank tab while another Space was active).
        target_space = "space-work";
      }
    }
  }

  auto rec = std::make_unique<TabRecord>();
  rec->id = VelvyConfigStore::GenerateId("tab");
  rec->space_id = target_space;
  rec->kind = "today";
  rec->url = url;
  rec->title = base::UTF16ToUTF8(wc->GetTitle());
  if (rec->title.empty()) rec->title = url.empty() ? "Loading…" : url;
  rec->app_mode = MatchesAppModePattern(url);
  rec->last_activated_at = base::TimeTicks::Now();
  rec->web_contents = wc;
  rec->observer = std::make_unique<TabObserver>(this, wc);
  std::string new_id = rec->id;
  tabs_.push_back(std::move(rec));

  if (activate) {
    ParkActiveSplitPairIfNeeded(target_space, new_id);
    space_active_tab_id_[target_space] = new_id;
    space_focused_pane_[target_space] = "left";
  }
  if (!VelvyConfigStore::GetInstance()
           ->config()
           .FindBool("showScrollbars")
           .value_or(true)) {
    ApplyScrollbarsToWebContents(wc);
  }
  SchedulePersistSession();
}

void VelvyBrowserHost::OnTabContentsUpdated(content::WebContents* wc) {
  auto* tab = FindTabByWebContents(wc);
  if (!tab) return;
  const std::string visible_url = wc->GetVisibleURL().spec();
  if (!visible_url.empty()) tab->url = visible_url;
  const std::string title = base::UTF16ToUTF8(wc->GetTitle());
  if (!title.empty()) tab->title = title;
  if (api_inspector_ && api_inspector_->is_open() &&
      api_inspector_->inspected_tab_id() == tab->id) {
    api_inspector_->UpdateTabMetadata(
        tab->id,
        !tab->custom_title.empty() ? tab->custom_title : tab->title, tab->url);
  }
  RefreshTabFaviconDataUrl(tab, wc);
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::OnTabDidStartNavigation(
    content::WebContents* wc,
    content::NavigationHandle* handle) {
  if (is_destroying_ || is_private_window_ || !wc || !handle ||
      !handle->IsInPrimaryMainFrame() || handle->IsSameDocument()) {
    return;
  }
  auto* tab = FindTabByWebContents(wc);
  if (!tab || tab->is_sleeping || !wc->GetSiteInstance()) {
    return;
  }
  const GURL& dest = handle->GetURL();
  if (!dest.is_valid() || (!dest.SchemeIs("http") && !dest.SchemeIs("https"))) {
    return;
  }
  const content::StoragePartitionConfig expected_sp =
      GetStoragePartitionConfigForSpace(tab->space_id);
  const content::StoragePartitionConfig actual_sp =
      wc->GetSiteInstance()
          ->GetSecurityPrincipal()
          .GetStoragePartitionConfig();
  if (actual_sp != expected_sp) {
    // Hard invariant guard: never allow an http/https navigation inside a
    // Space tab to remain on a mismatched StoragePartition (e.g., clicking a
    // web link inside a chrome:// page opened in an isolated Space). Defer
    // teardown/re-homing via PostTask because NavigationRequest cannot be
    // synchronously deleted inside DidStartNavigation (`is_safe_to_delete_`).
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE,
        base::BindOnce(&VelvyBrowserHost::RehomeTabToSpacePartition,
                       weak_factory_.GetWeakPtr(), tab->id, dest.spec()));
  }
}

void VelvyBrowserHost::OnTabDidFinishNavigation(content::WebContents* wc,
                                                const std::string& url) {
  auto* tab = FindTabByWebContents(wc);
  if (!tab) return;
  if (!is_destroying_ && !is_private_window_ && wc && wc->GetSiteInstance()) {
    const GURL gurl(url);
    if (gurl.is_valid() && (gurl.SchemeIs("http") || gurl.SchemeIs("https"))) {
      const content::StoragePartitionConfig expected_sp =
          GetStoragePartitionConfigForSpace(tab->space_id);
      const content::StoragePartitionConfig actual_sp =
          wc->GetSiteInstance()
              ->GetSecurityPrincipal()
              .GetStoragePartitionConfig();
      if (actual_sp != expected_sp) {
        base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
            FROM_HERE,
            base::BindOnce(&VelvyBrowserHost::RehomeTabToSpacePartition,
                           weak_factory_.GetWeakPtr(), tab->id, url));
        return;
      }
    }
  }
  tab->url = url;
  if (api_inspector_ && api_inspector_->is_open() &&
      api_inspector_->inspected_tab_id() == tab->id) {
    api_inspector_->OnTabNavigated(tab->id, url);
  }
  tab->blocked_count = 0;
  tab->blocked_popups_count = 0;
  tab->has_password_form = false;
  if (MatchesAppModePattern(url)) {
    tab->app_mode = true;
  }
  ApplyScrollbarsToWebContents(wc);
  VelvyAdBlocker::GetInstance()->ApplyCosmetics(wc, GURL(url));
  ApplyPageModificationsToWebContents(wc, url);
  InjectInlinePasswordHelper(wc, url);
  RefreshTabFaviconDataUrl(tab, wc);

  if (!is_private_window_) {
    auto* store = VelvyConfigStore::GetInstance();
    store->RecordHistoryVisit(url, tab->title, tab->favicon, tab->space_id);
    store->RecordRecentUrl(url, tab->title);
    SchedulePersistSession();
  }
  ScheduleSnapshotBroadcast();
}

std::string VelvyBrowserHost::ResolveUrlOrSearch(
    const std::string& raw_input) const {
  std::string s =
      std::string(base::TrimWhitespaceASCII(raw_input, base::TRIM_ALL));
  if (s.empty()) return "";
  if (base::StartsWith(s, "http://", base::CompareCase::INSENSITIVE_ASCII) ||
      base::StartsWith(s, "https://", base::CompareCase::INSENSITIVE_ASCII) ||
      base::StartsWith(s, "chrome://", base::CompareCase::INSENSITIVE_ASCII) ||
      base::StartsWith(s, "chrome-extension://",
                       base::CompareCase::INSENSITIVE_ASCII) ||
      base::StartsWith(s, "file://", base::CompareCase::INSENSITIVE_ASCII) ||
      base::StartsWith(s, "about:", base::CompareCase::INSENSITIVE_ASCII) ||
      base::StartsWith(s, "view-source:http://",
                       base::CompareCase::INSENSITIVE_ASCII) ||
      base::StartsWith(s, "view-source:https://",
                       base::CompareCase::INSENSITIVE_ASCII)) {
    return s;
  }
  const bool has_space = s.find(' ') != std::string::npos;
  auto is_all_digits = [](std::string_view sv) {
    if (sv.empty() || sv.size() > 5) return false;
    for (char c : sv) {
      if (c < '0' || c > '9') return false;
    }
    return true;
  };
  if (!has_space && s.front() == ':' && s.size() > 1) {
    const size_t sep = s.find_first_of("/?#", 1);
    const std::string_view port_part =
        sep == std::string::npos ? std::string_view(s).substr(1)
                                 : std::string_view(s).substr(1, sep - 1);
    if (is_all_digits(port_part)) {
      return "http://localhost" + s;
    }
  }
  if (!has_space) {
    const size_t auth_end = s.find_first_of("/?#");
    const std::string_view auth =
        auth_end == std::string::npos ? std::string_view(s)
                                      : std::string_view(s).substr(0, auth_end);
    // Match `host:port` (e.g. `myserver:8080/path`, `localhost:3000`) while
    // leaving search operators like `site:github.com` or `std::vector` to search.
    const size_t colon = auth.rfind(':');
    const bool is_ipv6_literal = !auth.empty() && auth.front() == '[' &&
                                 auth.find(']') != std::string_view::npos;
    if (is_ipv6_literal) {
      return "http://" + s;
    }
    if (colon != std::string_view::npos && colon > 0 &&
        auth.find(':') == colon && is_all_digits(auth.substr(colon + 1))) {
      return "http://" + s;
    }
    const bool no_colon_in_auth = (colon == std::string_view::npos);
    const bool is_localhost =
        base::EqualsCaseInsensitiveASCII(auth, "localhost");
    const size_t dot = auth.find('.');
    const bool has_valid_dot =
        dot != std::string_view::npos && dot > 0 && dot + 1 < auth.size();
    if (no_colon_in_auth && (is_localhost || has_valid_dot)) {
      const bool local =
          is_localhost ||
          base::StartsWith(auth, "127.", base::CompareCase::INSENSITIVE_ASCII) ||
          base::StartsWith(auth, "192.168.",
                           base::CompareCase::INSENSITIVE_ASCII) ||
          base::StartsWith(auth, "10.", base::CompareCase::INSENSITIVE_ASCII) ||
          base::EndsWith(auth, ".local",
                         base::CompareCase::INSENSITIVE_ASCII) ||
          base::EndsWith(auth, ".lan", base::CompareCase::INSENSITIVE_ASCII) ||
          base::EndsWith(auth, ".internal",
                         base::CompareCase::INSENSITIVE_ASCII);
      return (local ? "http://" : "https://") + s;
    }
  }

  const auto& cfg = VelvyConfigStore::GetInstance()->config();
  const std::string* engine_ptr = cfg.FindString("searchEngine");
  const std::string engine = engine_ptr ? *engine_ptr : "google";
  const std::string encoded = base::EscapeQueryParamValue(s, true);
  if (engine == "duckduckgo") return "https://duckduckgo.com/?q=" + encoded;
  if (engine == "brave") return "https://search.brave.com/search?q=" + encoded;
  if (engine == "bing") return "https://www.bing.com/search?q=" + encoded;
  if (engine == "kagi") return "https://kagi.com/search?q=" + encoded;
  if (engine == "perplexity") {
    return "https://www.perplexity.ai/search?q=" + encoded;
  }
  if (engine == "custom") {
    if (const std::string* tmpl = cfg.FindString("customSearchUrl")) {
      std::string trimmed(base::TrimWhitespaceASCII(*tmpl, base::TRIM_ALL));
      if (base::StartsWith(trimmed, "http://",
                           base::CompareCase::INSENSITIVE_ASCII) ||
          base::StartsWith(trimmed, "https://",
                           base::CompareCase::INSENSITIVE_ASCII)) {
        if (trimmed.find("%s") != std::string::npos) {
          base::ReplaceSubstringsAfterOffset(&trimmed, 0, "%s", encoded);
          return trimmed;
        }
        return trimmed + encoded;
      }
    }
  }
  return "https://www.google.com/search?q=" + encoded;
}

bool VelvyBrowserHost::MatchesAppModePattern(const std::string& url) const {
  const auto* patterns =
      VelvyConfigStore::GetInstance()->config().FindList("defaultAppModePatterns");
  if (!patterns) return false;
  const std::string lower = base::ToLowerASCII(url);
  for (const auto& p : *patterns) {
    if (p.is_string() && !p.GetString().empty() &&
        lower.find(base::ToLowerASCII(p.GetString())) != std::string::npos) {
      return true;
    }
  }
  return false;
}

VelvyBrowserHost::TabRecord* VelvyBrowserHost::FindTabById(
    const std::string& tab_id) {
  for (auto& t : tabs_) {
    if (t->id == tab_id) return t.get();
  }
  return nullptr;
}

const VelvyBrowserHost::TabRecord* VelvyBrowserHost::FindTabById(
    const std::string& tab_id) const {
  for (const auto& t : tabs_) {
    if (t->id == tab_id) return t.get();
  }
  return nullptr;
}

VelvyBrowserHost::TabRecord* VelvyBrowserHost::FindTabByWebContents(
    content::WebContents* wc) {
  for (auto& t : tabs_) {
    if (t->web_contents == wc) return t.get();
  }
  return nullptr;
}

VelvyBrowserHost::TabRecord* VelvyBrowserHost::GetFocusedTab() {
  auto fp_it = space_focused_pane_.find(active_space_id_);
  if (fp_it != space_focused_pane_.end() && fp_it->second == "right") {
    auto sr_it = space_split_right_tab_id_.find(active_space_id_);
    if (sr_it != space_split_right_tab_id_.end() && !sr_it->second.empty()) {
      if (auto* t = FindTabById(sr_it->second);
          t && t->space_id == active_space_id_ && !t->is_sleeping &&
          t->web_contents) {
        return t;
      }
    }
  }
  auto it = space_active_tab_id_.find(active_space_id_);
  if (it == space_active_tab_id_.end() || it->second.empty()) return nullptr;
  auto* t = FindTabById(it->second);
  if (!t || t->space_id != active_space_id_ || t->is_sleeping ||
      !t->web_contents) {
    return nullptr;
  }
  return t;
}

const VelvyBrowserHost::TabRecord* VelvyBrowserHost::GetFocusedTab() const {
  auto fp_it = space_focused_pane_.find(active_space_id_);
  if (fp_it != space_focused_pane_.end() && fp_it->second == "right") {
    auto sr_it = space_split_right_tab_id_.find(active_space_id_);
    if (sr_it != space_split_right_tab_id_.end() && !sr_it->second.empty()) {
      if (const auto* t = FindTabById(sr_it->second);
          t && t->space_id == active_space_id_ && !t->is_sleeping &&
          t->web_contents) {
        return t;
      }
    }
  }
  auto it = space_active_tab_id_.find(active_space_id_);
  if (it == space_active_tab_id_.end() || it->second.empty()) return nullptr;
  const auto* t = FindTabById(it->second);
  if (!t || t->space_id != active_space_id_ || t->is_sleeping ||
      !t->web_contents) {
    return nullptr;
  }
  return t;
}

content::WebContents* VelvyBrowserHost::GetActiveTabWebContents() const {
  auto it = space_active_tab_id_.find(active_space_id_);
  if (it == space_active_tab_id_.end() || it->second.empty()) return nullptr;
  const auto* tab = FindTabById(it->second);
  if (!tab || tab->space_id != active_space_id_ || tab->is_sleeping) {
    return nullptr;
  }
  return tab->web_contents;
}

content::WebContents* VelvyBrowserHost::GetSplitRightTabWebContents() const {
  auto it = space_split_right_tab_id_.find(active_space_id_);
  if (it == space_split_right_tab_id_.end() || it->second.empty()) {
    return nullptr;
  }
  const auto* tab = FindTabById(it->second);
  if (!tab || tab->space_id != active_space_id_ || tab->is_sleeping) {
    return nullptr;
  }
  return tab->web_contents;
}

content::WebContents* VelvyBrowserHost::GetFocusedTabWebContents() const {
  const auto* t = GetFocusedTab();
  if (!t || t->is_sleeping) return nullptr;
  return t->web_contents;
}

void VelvyBrowserHost::SyncActiveWebContentsToTabStrip() {
  content::WebContents* wc = GetActiveTabWebContents();
  content::WebContents* right_wc = GetSplitRightTabWebContents();
  TabStripModel* tsm = browser_view_->browser()->GetTabStripModel();
  content::WebContents* prev_tsm_wc =
      tsm ? tsm->GetActiveWebContents() : nullptr;
  if (wc && tsm) {
    // Always detach from split_right_web_view_ BEFORE activating in
    // TabStripModel so both WebViews never own the same WebContents!
    if (split_right_web_view_ &&
        split_right_web_view_->web_contents() == wc) {
      split_right_web_view_->SetWebContents(nullptr);
    }
    int idx = tsm->GetIndexOfWebContents(wc);
    if (idx != TabStripModel::kNoTab && idx != tsm->active_index()) {
      tsm->ActivateTabAt(idx);
    }
    if (prev_tsm_wc && prev_tsm_wc != wc && prev_tsm_wc != right_wc &&
        prev_tsm_wc->GetVisibility() != content::Visibility::HIDDEN) {
      prev_tsm_wc->UpdateWebContentsVisibility(content::Visibility::HIDDEN);
    }
  }
  LayoutBrowserView();
}

std::string VelvyBrowserHost::FindClosestAwakeTabId(
    const std::string& space_id,
    const std::string& closing_tab_id) const {
  // Exact sidebar order: Favorites -> Pinned -> Today; closest awake, ties above.
  std::vector<const TabRecord*> ordered;
  std::set<std::string> seen;

  const auto* sp = FindSpaceDictConst(
      VelvyConfigStore::GetInstance()->config(), space_id);
  if (sp) {
    if (const auto* favs = sp->FindList("favorites")) {
      for (const auto& f : *favs) {
        if (!f.is_dict()) continue;
        const std::string* fid = f.GetDict().FindString("id");
        if (!fid) continue;
        for (const auto& t : tabs_) {
          if (t->space_id == space_id && t->favorite_id == *fid &&
              seen.insert(t->id).second) {
            ordered.push_back(t.get());
          }
        }
      }
    }
    if (const auto* pinned = sp->FindList("pinned")) {
      auto push_pinned = [&](const std::string& pid) {
        for (const auto& t : tabs_) {
          if (t->space_id == space_id && t->pinned_id == pid &&
              seen.insert(t->id).second) {
            ordered.push_back(t.get());
          }
        }
      };
      for (const auto& item : *pinned) {
        if (!item.is_dict()) continue;
        const auto& d = item.GetDict();
        if (d.FindString("type") && *d.FindString("type") == "folder") {
          if (const auto* kids = d.FindList("children")) {
            for (const auto& kid : *kids) {
              if (kid.is_dict() && kid.GetDict().FindString("id")) {
                push_pinned(*kid.GetDict().FindString("id"));
              }
            }
          }
        } else if (d.FindString("id")) {
          push_pinned(*d.FindString("id"));
        }
      }
    }
  }
  for (const char* kind : {"favorite", "pinned", "today"}) {
    for (const auto& t : tabs_) {
      if (t->space_id == space_id && t->kind == kind &&
          seen.insert(t->id).second) {
        ordered.push_back(t.get());
      }
    }
  }

  int closing_idx = -1;
  for (size_t i = 0; i < ordered.size(); ++i) {
    if (ordered[i]->id == closing_tab_id) {
      closing_idx = static_cast<int>(i);
      break;
    }
  }
  if (closing_idx < 0) {
    for (const auto* t : ordered) {
      if (!t->is_sleeping && t->id != closing_tab_id) return t->id;
    }
    return "";
  }
  for (int dist = 1; dist < static_cast<int>(ordered.size()); ++dist) {
    int above = closing_idx - dist;
    if (above >= 0 && !ordered[above]->is_sleeping) return ordered[above]->id;
    int below = closing_idx + dist;
    if (below < static_cast<int>(ordered.size()) &&
        !ordered[below]->is_sleeping) {
      return ordered[below]->id;
    }
  }
  return "";
}

content::StoragePartitionConfig
VelvyBrowserHost::GetStoragePartitionConfigForSpace(
    const std::string& space_id) const {
  Profile* profile = browser_view_->GetProfile();
  // Default "space-work" uses Chromium's default StoragePartition (preserving
  // existing Work logins & Chrome Web Store state). Private windows already use
  // an ephemeral OTR Profile. Every other Space gets its own persistent on-disk
  // fixed StoragePartition ("velvy-space" / <space_id>) isolating cookies,
  // cache, localStorage, IndexedDB, Service Workers, and Google/web logins.
  if (is_private_window_ || space_id.empty() || space_id == "space-work") {
    return content::StoragePartitionConfig::CreateDefault(profile);
  }
  return content::StoragePartitionConfig::Create(
      profile, "velvy-space", space_id, /*in_memory=*/false);
}

content::WebContents* VelvyBrowserHost::AddTabInSpace(
    const GURL& url,
    const std::string& space_id,
    bool activate) {
  Profile* profile = browser_view_->GetProfile();
  if (!profile) return nullptr;

  const std::string resolved_space =
      space_id.empty() ? active_space_id_ : space_id;
  if (is_private_window_ || IsInternalBrowserScheme(url)) {
    const std::string prev_pending = pending_space_tab_id_;
    pending_space_tab_id_ = resolved_space;
    content::WebContents* wc =
        chrome::AddAndReturnTabAt(browser_view_->browser(), url, -1, activate);
    pending_space_tab_id_ = prev_pending;
    return wc;
  }

  // Always explicitly construct the WebContents with the target Space's exact
  // StoragePartition (default for "space-work", fixed "velvy-space" partition
  // for every other Space) and pin `pending_space_tab_id_`. This guarantees
  // Work tabs can NEVER accidentally inherit an isolated Space partition via
  // `active_space_id_`, `spaceRoutingRules`, or TabStripModel's active tab
  // fallback (e.g. closing Work's last tab while Personal is open, or moving a
  // tab from Personal -> Work while viewing Personal).
  const bool use_default_partition =
      resolved_space.empty() || resolved_space == "space-work";
  scoped_refptr<content::SiteInstance> site_instance;
  if (use_default_partition) {
    site_instance = content::SiteInstance::CreateForURL(profile, url);
  } else {
    const content::StoragePartitionConfig sp_cfg =
        GetStoragePartitionConfigForSpace(resolved_space);
    site_instance = content::SiteInstance::CreateForFixedStoragePartition(
        profile, url, sp_cfg);
  }
  content::WebContents::CreateParams create_params(profile, site_instance);
  if (!activate) {
    create_params.initially_hidden = true;
  }
  std::unique_ptr<content::WebContents> new_contents =
      content::WebContents::Create(create_params);
  content::WebContents* raw_wc = new_contents.get();

  const std::string prev_pending = pending_space_tab_id_;
  pending_space_tab_id_ = use_default_partition ? "space-work" : resolved_space;
  NavigateParams params(browser_view_->browser(), std::move(new_contents));
  params.url = url;
  params.disposition =
      activate ? ui::mojom::WindowOpenDisposition::kNewForegroundTab
               : ui::mojom::WindowOpenDisposition::kNewBackgroundTab;
  params.tabstrip_index = -1;
  params.web_app_navigation_data.emplace();
  params.web_app_navigation_data->SetNavigationCapturingForceOff(true);
  Navigate(&params);
  pending_space_tab_id_ = prev_pending;

  // Navigate() assumes pre-supplied contents_to_insert was already navigated,
  // so kick off the initial URL load right after TabHelpers have attached.
  if (raw_wc && !url.is_empty()) {
    content::NavigationController::LoadURLParams load_params(url);
    load_params.transition_type = ui::PAGE_TRANSITION_TYPED;
    raw_wc->GetController().LoadURLWithParams(load_params);
  }
  return raw_wc;
}

std::string VelvyBrowserHost::CreateOrNavigateTab(
    const std::string& raw_url,
    const std::string& kind,
    const std::string& favorite_id,
    const std::string& pinned_id,
    const std::string& title,
    bool app_mode,
    bool keep_alive,
    bool activate,
    const std::string& space_id_override,
    const std::string& custom_title) {
  const std::string url = ResolveUrlOrSearch(raw_url);
  if (url.empty()) return "";

  // Auto-route matching URLs to their configured Space (never in Private window).
  // Only switch the user's active Space when activating the tab in foreground;
  // background tabs route silently to their target Space without stealing focus.
  std::string target_space_id =
      (!is_private_window_ && !space_id_override.empty()) ? space_id_override
                                                          : active_space_id_;
  if (kind == "today" && !is_private_window_ && space_id_override.empty()) {
    std::string routed_space = MatchSpaceRoutingRule(url);
    if (!routed_space.empty()) {
      target_space_id = routed_space;
    }
  }

  content::WebContents* old_right_wc = nullptr;
  if (activate && !is_private_window_ && !target_space_id.empty() &&
      target_space_id != active_space_id_) {
    CleanupTransientUiForSpaceChange(&old_right_wc);
    active_space_id_ = target_space_id;
    auto* store = VelvyConfigStore::GetInstance();
    store->mutable_config().Set("activeSpaceId", active_space_id_);
    store->Save();
  }

  content::WebContents* wc = AddTabInSpace(GURL(url), target_space_id, activate);
  if (!wc) {
    if (old_right_wc && !old_right_wc->IsBeingDestroyed() &&
        old_right_wc != GetActiveTabWebContents() &&
        old_right_wc != GetSplitRightTabWebContents() &&
        old_right_wc->GetVisibility() != content::Visibility::HIDDEN) {
      old_right_wc->UpdateWebContentsVisibility(content::Visibility::HIDDEN);
    }
    return "";
  }

  TabRecord* rec = FindTabByWebContents(wc);
  if (!rec) {
    auto created = std::make_unique<TabRecord>();
    created->id = VelvyConfigStore::GenerateId("tab");
    created->web_contents = wc;
    created->observer = std::make_unique<TabObserver>(this, wc);
    rec = created.get();
    tabs_.push_back(std::move(created));
  }
  rec->space_id = target_space_id;
  rec->kind = kind;
  rec->favorite_id = favorite_id;
  rec->pinned_id = pinned_id;
  if (kind == "pinned") rec->pinned_url = url;
  rec->url = url;
  const std::string trimmed_custom = std::string(
      base::TrimWhitespaceASCII(custom_title, base::TRIM_ALL));
  if (!trimmed_custom.empty()) {
    rec->custom_title = trimmed_custom;
  }
  rec->title = !title.empty()
                   ? title
                   : (!trimmed_custom.empty() ? trimmed_custom : url);
  rec->app_mode = app_mode || MatchesAppModePattern(url);
  rec->keep_alive = keep_alive;
  rec->is_sleeping = false;
  rec->last_activated_at = base::TimeTicks::Now();

  if (activate) {
    ParkActiveSplitPairIfNeeded(target_space_id, rec->id);
    if (space_split_right_tab_id_[target_space_id] == rec->id) {
      space_split_right_tab_id_[target_space_id].clear();
    }
    space_active_tab_id_[target_space_id] = rec->id;
    space_focused_pane_[target_space_id] = "left";
    SyncActiveWebContentsToTabStrip();
    if (old_right_wc && !old_right_wc->IsBeingDestroyed() &&
        old_right_wc != GetActiveTabWebContents() &&
        old_right_wc != GetSplitRightTabWebContents() &&
        old_right_wc->GetVisibility() != content::Visibility::HIDDEN) {
      old_right_wc->UpdateWebContentsVisibility(content::Visibility::HIDDEN);
    }
    CleanupPlaceholderTabs();
    if (!overlay_state_.has_value()) {
      FocusTabWebContents(wc);
    }
  } else {
    CleanupPlaceholderTabs();
  }
  SchedulePersistSession();
  ScheduleSnapshotBroadcast();
  return rec->id;
}

void VelvyBrowserHost::WakeTab(TabRecord& tab, bool activate) {
  const std::string tab_id = tab.id;
  const std::string sp = tab.space_id;
  tab.last_activated_at = base::TimeTicks::Now();
  if (!tab.is_sleeping && tab.web_contents) {
    if (activate) {
      const std::string& cur_left = space_active_tab_id_[sp];
      const std::string& cur_right = space_split_right_tab_id_[sp];
      if (!cur_left.empty() && !cur_right.empty()) {
        if (cur_right == tab_id) {
          space_focused_pane_[sp] = "right";
          SyncActiveWebContentsToTabStrip();
          if (!overlay_state_.has_value() && tab.web_contents) {
            FocusTabWebContents(tab.web_contents);
          }
          ScheduleSnapshotBroadcast();
          return;
        }
        if (cur_left == tab_id) {
          space_focused_pane_[sp] = "left";
          SyncActiveWebContentsToTabStrip();
          if (!overlay_state_.has_value() && tab.web_contents) {
            FocusTabWebContents(tab.web_contents);
          }
          ScheduleSnapshotBroadcast();
          return;
        }
        // Clicking an unrelated tab parks the Split View pair and shows the clicked tab alone.
        ParkActiveSplitPairIfNeeded(sp, tab_id);
        space_active_tab_id_[sp] = tab_id;
        space_focused_pane_[sp] = "left";
      } else if (!TryRestoreSavedSplitPair(sp, tab_id)) {
        space_active_tab_id_[sp] = tab_id;
        space_focused_pane_[sp] = "left";
      }
      SyncActiveWebContentsToTabStrip();
      if (!overlay_state_.has_value()) {
        if (auto* target = FindTabById(tab_id); target && target->web_contents) {
          FocusTabWebContents(target->web_contents);
        }
      }
      ScheduleSnapshotBroadcast();
    }
    return;
  }
  content::WebContents* wc = AddTabInSpace(GURL(tab.url), sp, activate);
  if (!wc) return;
  tabs_.erase(std::remove_if(tabs_.begin(), tabs_.end(),
                             [wc, &tab_id](const std::unique_ptr<TabRecord>& t) {
                               return t->id != tab_id && t->web_contents == wc;
                             }),
              tabs_.end());
  TabRecord* woken = FindTabById(tab_id);
  if (!woken) return;
  woken->web_contents = wc;
  woken->observer = std::make_unique<TabObserver>(this, wc);
  woken->is_sleeping = false;
  woken->last_activated_at = base::TimeTicks::Now();
  if (activate) {
    ParkActiveSplitPairIfNeeded(sp, tab_id);
    if (!TryRestoreSavedSplitPair(sp, tab_id)) {
      space_active_tab_id_[sp] = tab_id;
      space_focused_pane_[sp] = "left";
    }
    SyncActiveWebContentsToTabStrip();
    CleanupPlaceholderTabs();
    if (!overlay_state_.has_value()) {
      if (auto* target = FindTabById(tab_id); target && target->web_contents) {
        FocusTabWebContents(target->web_contents);
      }
    }
  } else {
    CleanupPlaceholderTabs();
  }
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::SleepTab(const std::string& tab_id) {
  auto* tab = FindTabById(tab_id);
  if (!tab || tab->is_sleeping) return;
  if (api_inspector_ && api_inspector_->is_open() &&
      api_inspector_->inspected_tab_id() == tab_id) {
    CloseApiInspector();
  }
  std::string sp = tab->space_id;
  const bool was_visible_in_active_space =
      (sp == active_space_id_) &&
      (space_active_tab_id_[sp] == tab_id ||
       space_split_right_tab_id_[sp] == tab_id);
  if (space_split_right_tab_id_[sp] == tab_id) {
    if (sp == active_space_id_ && split_right_web_view_) {
      split_right_web_view_->SetWebContents(nullptr);
    }
    space_split_right_tab_id_[sp].clear();
    space_focused_pane_[sp] = "left";
  }
  if (space_active_tab_id_[sp] == tab_id) {
    std::string next_active = !space_split_right_tab_id_[sp].empty()
                                  ? space_split_right_tab_id_[sp]
                                  : FindClosestAwakeTabId(sp, tab_id);
    if (next_active == space_split_right_tab_id_[sp] && !next_active.empty()) {
      if (sp == active_space_id_ && split_right_web_view_) {
        split_right_web_view_->SetWebContents(nullptr);
      }
      space_split_right_tab_id_[sp].clear();
      space_focused_pane_[sp] = "left";
    }
    space_active_tab_id_[sp] = next_active;
  }
  tab->is_sleeping = true;
  content::WebContents* wc = tab->web_contents;
  tab->observer.reset();
  tab->web_contents = nullptr;
  if (wc) {
    TabStripModel* tsm = browser_view_->browser()->GetTabStripModel();
    int idx = tsm->GetIndexOfWebContents(wc);
    if (idx != TabStripModel::kNoTab) {
      if (tsm->count() == 1) {
        inserting_placeholder_tab_ = true;
        content::WebContents* ph = chrome::AddAndReturnTabAt(
            browser_view_->browser(), GURL("about:blank"), -1, false);
        inserting_placeholder_tab_ = false;
        if (ph) placeholder_tabs_.insert(ph);
        idx = tsm->GetIndexOfWebContents(wc);
      }
      if (idx != TabStripModel::kNoTab) {
        tsm->CloseWebContentsAt(idx, TabCloseTypes::CLOSE_NONE);
      }
    }
  }
  SyncActiveWebContentsToTabStrip();
  if (was_visible_in_active_space && !overlay_state_.has_value()) {
    if (auto* next_wc = GetFocusedTabWebContents()) {
      FocusTabWebContents(next_wc);
    } else if (shell_web_view_) {
      shell_web_view_->RequestFocus();
      if (shell_web_view_->web_contents()) {
        shell_web_view_->web_contents()->Focus();
      }
    }
  }
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::CloseTabById(const std::string& tab_id,
                                    bool record_closed) {
  auto it = std::find_if(tabs_.begin(), tabs_.end(),
                         [&tab_id](const std::unique_ptr<TabRecord>& t) {
                           return t->id == tab_id;
                         });
  if (it == tabs_.end()) return;

  if (api_inspector_ && api_inspector_->is_open() &&
      api_inspector_->inspected_tab_id() == tab_id) {
    CloseApiInspector();
  }

  std::string sp = (*it)->space_id;
  const bool was_visible_in_active_space =
      (sp == active_space_id_) &&
      (space_active_tab_id_[sp] == tab_id ||
       space_split_right_tab_id_[sp] == tab_id);
  if (record_closed && (*it)->kind == "today" && !(*it)->url.empty()) {
    closed_tabs_.push_back(
        {sp, (*it)->url, (*it)->title, (*it)->custom_title, (*it)->app_mode});
    if (closed_tabs_.size() > 30) {
      closed_tabs_.erase(closed_tabs_.begin());
    }
  }

  if (space_split_right_tab_id_[sp] == tab_id) {
    if (sp == active_space_id_ && split_right_web_view_) {
      split_right_web_view_->SetWebContents(nullptr);
    }
    space_split_right_tab_id_[sp].clear();
    space_focused_pane_[sp] = "left";
  }

  std::string next_active =
      (space_active_tab_id_[sp] == tab_id)
          ? (!space_split_right_tab_id_[sp].empty()
                 ? space_split_right_tab_id_[sp]
                 : FindClosestAwakeTabId(sp, tab_id))
          : space_active_tab_id_[sp];
  if (next_active == space_split_right_tab_id_[sp] && !next_active.empty()) {
    if (sp == active_space_id_ && split_right_web_view_) {
      split_right_web_view_->SetWebContents(nullptr);
    }
    space_split_right_tab_id_[sp].clear();
    space_focused_pane_[sp] = "left";
  }

  content::WebContents* wc = (*it)->web_contents;
  tabs_.erase(it);
  ClearSavedSplitPairIfContains(sp, tab_id);
  space_active_tab_id_[sp] = next_active;

  if (wc) {
    TabStripModel* tsm = browser_view_->browser()->GetTabStripModel();
    int idx = tsm->GetIndexOfWebContents(wc);
    if (idx != TabStripModel::kNoTab) {
      // Keep 1 silent `about:blank` placeholder tab in TabStripModel so closing
      // the last Velvy tab reveals WelcomeCanvas instead of closing the window!
      if (tsm->count() == 1) {
        inserting_placeholder_tab_ = true;
        content::WebContents* ph = chrome::AddAndReturnTabAt(
            browser_view_->browser(), GURL("about:blank"), -1, false);
        inserting_placeholder_tab_ = false;
        if (ph) placeholder_tabs_.insert(ph);
        idx = tsm->GetIndexOfWebContents(wc);
      }
      if (idx != TabStripModel::kNoTab) {
        tsm->CloseWebContentsAt(idx, TabCloseTypes::CLOSE_USER_GESTURE);
      }
    }
  }
  SyncActiveWebContentsToTabStrip();
  if (was_visible_in_active_space && !overlay_state_.has_value()) {
    if (auto* next_wc = GetFocusedTabWebContents()) {
      FocusTabWebContents(next_wc);
    } else if (shell_web_view_) {
      shell_web_view_->RequestFocus();
      if (shell_web_view_->web_contents()) {
        shell_web_view_->web_contents()->Focus();
      }
    }
  }
  SchedulePersistSession();
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::MoveTabToSpace(const std::string& tab_id,
                                      const std::string& dest_sp) {
  if (is_private_window_) return;
  auto* t = FindTabById(tab_id);
  if (!t || dest_sp.empty()) return;
  if (!FindSpaceDictConst(VelvyConfigStore::GetInstance()->config(), dest_sp)) {
    return;
  }
  const std::string old_sp = t->space_id;
  if (dest_sp == old_sp) return;

  const bool was_awake = !t->is_sleeping && t->web_contents != nullptr;
  ClearSavedSplitPairIfContains(old_sp, tab_id);
  if (space_split_right_tab_id_[old_sp] == tab_id) {
    if (old_sp == active_space_id_ && split_right_web_view_) {
      split_right_web_view_->SetWebContents(nullptr);
    }
    space_split_right_tab_id_[old_sp].clear();
    space_focused_pane_[old_sp] = "left";
  }
  if (was_awake) {
    // Tear down the WebContents bound to old_sp's StoragePartition and
    // re-open cleanly in dest_sp's isolated StoragePartition.
    SleepTab(tab_id);
  } else if (space_active_tab_id_[old_sp] == tab_id) {
    space_active_tab_id_[old_sp] = FindClosestAwakeTabId(old_sp, tab_id);
  }
  if (auto* moved = FindTabById(tab_id)) {
    moved->space_id = dest_sp;
    moved->kind = "today";
    moved->favorite_id.clear();
    moved->pinned_id.clear();
    moved->pinned_url.clear();
    moved->keep_alive = false;
    if (was_awake && !moved->url.empty()) {
      WakeTab(*moved, /*activate=*/false);
    }
  }
  SyncActiveWebContentsToTabStrip();
  SchedulePersistSession();
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::RehomeTabToSpacePartition(
    const std::string& tab_id,
    const std::string& target_url) {
  if (is_destroying_ || is_private_window_ || target_url.empty()) return;
  auto* tab = FindTabById(tab_id);
  if (!tab || tab->is_sleeping || !tab->web_contents ||
      !tab->web_contents->GetSiteInstance()) {
    return;
  }
  const GURL dest_gurl(target_url);
  if (!dest_gurl.is_valid()) return;
  const content::StoragePartitionConfig expected_sp =
      IsInternalBrowserScheme(dest_gurl)
          ? content::StoragePartitionConfig::CreateDefault(
                browser_view_->GetProfile())
          : GetStoragePartitionConfigForSpace(tab->space_id);
  const content::StoragePartitionConfig actual_sp =
      tab->web_contents->GetSiteInstance()
          ->GetSecurityPrincipal()
          .GetStoragePartitionConfig();
  if (actual_sp == expected_sp) {
    return;
  }

  const std::string sp = tab->space_id;
  const bool was_active = (space_active_tab_id_[sp] == tab_id);
  const bool was_split_right = (space_split_right_tab_id_[sp] == tab_id);
  const bool was_focused_right = (space_focused_pane_[sp] == "right");
  tab->url = target_url;

  SleepTab(tab_id);
  if (auto* woken = FindTabById(tab_id)) {
    if (was_split_right) {
      WakeTab(*woken, /*activate=*/false);
      space_split_right_tab_id_[sp] = tab_id;
      if (was_focused_right) {
        space_focused_pane_[sp] = "right";
      }
      SyncActiveWebContentsToTabStrip();
      ScheduleSnapshotBroadcast();
    } else {
      WakeTab(*woken, /*activate=*/was_active);
    }
  }
}

void VelvyBrowserHost::ReopenClosedTab(const std::string& space_id) {
  for (auto it = closed_tabs_.rbegin(); it != closed_tabs_.rend(); ++it) {
    if (space_id.empty() || it->space_id == space_id) {
      ClosedTabRecord rec = *it;
      closed_tabs_.erase(std::next(it).base());
      CreateOrNavigateTab(rec.url, "today", "", "", rec.title, rec.app_mode,
                          false, true, rec.space_id, rec.custom_title);
      return;
    }
  }
}

// ---------------------------------------------------------------------------
// 2-Pane Split View, Favorites, Pinned & Auto-Sleep Policies
// ---------------------------------------------------------------------------

const VelvyBrowserHost::SavedSplitPair*
VelvyBrowserHost::GetValidSavedSplitPair(const std::string& space_id) const {
  auto it = space_saved_split_pair_.find(space_id);
  if (it == space_saved_split_pair_.end()) return nullptr;
  const TabRecord* left = FindTabById(it->second.left_tab_id);
  const TabRecord* right = FindTabById(it->second.right_tab_id);
  if (!left || !right || left->id == right->id ||
      left->space_id != space_id || right->space_id != space_id) {
    return nullptr;
  }
  return &it->second;
}

void VelvyBrowserHost::ParkActiveSplitPairIfNeeded(
    const std::string& space_id,
    const std::string& incoming_tab_id) {
  const std::string cur_left = space_active_tab_id_[space_id];
  const std::string cur_right = space_split_right_tab_id_[space_id];
  if (!cur_left.empty() && !cur_right.empty() &&
      incoming_tab_id != cur_left && incoming_tab_id != cur_right) {
    space_saved_split_pair_[space_id] = {
        cur_left, cur_right,
        space_focused_pane_[space_id] == "right" ? "right" : "left"};
    if (space_id == active_space_id_ && split_right_web_view_) {
      split_right_web_view_->SetWebContents(nullptr);
    }
    space_split_right_tab_id_[space_id].clear();
  }
}

void VelvyBrowserHost::ClearSavedSplitPairIfContains(
    const std::string& space_id,
    const std::string& tab_id) {
  auto it = space_saved_split_pair_.find(space_id);
  if (it != space_saved_split_pair_.end() &&
      (it->second.left_tab_id == tab_id || it->second.right_tab_id == tab_id)) {
    space_saved_split_pair_.erase(it);
  }
}

bool VelvyBrowserHost::TryRestoreSavedSplitPair(const std::string& space_id,
                                                const std::string& tab_id) {
  const SavedSplitPair* pair_ptr = GetValidSavedSplitPair(space_id);
  if (!pair_ptr) {
    space_saved_split_pair_.erase(space_id);
    return false;
  }
  if (tab_id != pair_ptr->left_tab_id && tab_id != pair_ptr->right_tab_id) {
    return false;
  }
  const SavedSplitPair pair = *pair_ptr;
  space_saved_split_pair_.erase(space_id);

  // Wake partner tab if it went to sleep while parked.
  const std::string partner_id =
      (tab_id == pair.left_tab_id) ? pair.right_tab_id : pair.left_tab_id;
  if (TabRecord* partner = FindTabById(partner_id);
      partner && (partner->is_sleeping || !partner->web_contents)) {
    WakeTab(*partner, /*activate=*/false);
  }

  space_active_tab_id_[space_id] = pair.left_tab_id;
  space_split_right_tab_id_[space_id] = pair.right_tab_id;
  space_focused_pane_[space_id] =
      (tab_id == pair.right_tab_id) ? "right" : "left";
  return true;
}

std::string VelvyBrowserHost::GetOpenInSplitViewMenuLabel(
    const std::string& space_id,
    const std::string& target_tab_id) const {
  auto left_it = space_active_tab_id_.find(space_id);
  auto right_it = space_split_right_tab_id_.find(space_id);
  const bool in_split =
      left_it != space_active_tab_id_.end() && !left_it->second.empty() &&
      right_it != space_split_right_tab_id_.end() && !right_it->second.empty();
  if (in_split) {
    if (!target_tab_id.empty() && target_tab_id == left_it->second) {
      return "Focus Left Split Pane";
    }
    if (!target_tab_id.empty() && target_tab_id == right_it->second) {
      return "Focus Right Split Pane";
    }
    auto fp_it = space_focused_pane_.find(space_id);
    const bool left_selected =
        (fp_it == space_focused_pane_.end() || fp_it->second != "right");
    return left_selected ? "Open in Split View (Replace Left)"
                         : "Open in Split View (Replace Right)";
  }
  return "Open in Split View";
}

void VelvyBrowserHost::OpenSplitView(const std::string& tab_id_or_url,
                                     const std::string& custom_title) {
  if (tab_id_or_url.empty()) return;
  const std::string& sp = active_space_id_;
  std::string target_id;

  if (TabRecord* existing = FindTabById(tab_id_or_url)) {
    if (existing->space_id != sp) {
      return;
    }
    if (existing->is_sleeping) {
      WakeTab(*existing, /*activate=*/false);
    }
    target_id = existing->id;
  } else {
    target_id = CreateOrNavigateTab(tab_id_or_url, "today", "", "",
                                    custom_title, false, false,
                                    /*activate=*/false, sp, custom_title);
  }
  if (target_id.empty()) return;

  space_saved_split_pair_.erase(sp);

  // If no left tab is active yet, open as the primary active tab instead.
  if (space_active_tab_id_[sp].empty()) {
    space_active_tab_id_[sp] = target_id;
    space_split_right_tab_id_[sp].clear();
    space_focused_pane_[sp] = "left";
  } else if (!space_split_right_tab_id_[sp].empty()) {
    // Already in Split View: focus if already one of the two panes, otherwise
    // replace whichever pane (left or right) is currently selected!
    if (target_id == space_active_tab_id_[sp]) {
      space_focused_pane_[sp] = "left";
    } else if (target_id == space_split_right_tab_id_[sp]) {
      space_focused_pane_[sp] = "right";
    } else if (space_focused_pane_[sp] == "left") {
      space_active_tab_id_[sp] = target_id;
      space_focused_pane_[sp] = "left";
    } else {
      space_split_right_tab_id_[sp] = target_id;
      space_focused_pane_[sp] = "right";
    }
  } else if (space_active_tab_id_[sp] == target_id) {
    space_focused_pane_[sp] = "left";
  } else {
    space_split_right_tab_id_[sp] = target_id;
    if (space_split_ratio_.find(sp) == space_split_ratio_.end()) {
      space_split_ratio_[sp] = 0.5;
    }
    space_focused_pane_[sp] = "right";
  }

  SyncActiveWebContentsToTabStrip();
  if (auto* t = FindTabById(target_id); t && t->web_contents) {
    FocusTabWebContents(t->web_contents);
  }
  SchedulePersistSession();
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::CloseSplitView(const std::string& pane) {
  const std::string& sp = active_space_id_;
  space_saved_split_pair_.erase(sp);
  const std::string right_id = space_split_right_tab_id_[sp];
  if (right_id.empty()) return;

  if (split_right_web_view_) {
    split_right_web_view_->SetWebContents(nullptr);
  }
  space_split_right_tab_id_[sp].clear();
  space_focused_pane_[sp] = "left";

  if (pane == "left") {
    // Promote right pane to become the primary active tab.
    space_active_tab_id_[sp] = right_id;
  }
  SyncActiveWebContentsToTabStrip();
  if (!overlay_state_.has_value()) {
    if (auto* next_wc = GetFocusedTabWebContents()) {
      FocusTabWebContents(next_wc);
    } else if (shell_web_view_) {
      shell_web_view_->RequestFocus();
      if (shell_web_view_->web_contents()) {
        shell_web_view_->web_contents()->Focus();
      }
    }
  }
  SchedulePersistSession();
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::SwapSplitPanes() {
  const std::string& sp = active_space_id_;
  if (space_active_tab_id_[sp].empty() || space_split_right_tab_id_[sp].empty()) {
    return;
  }
  if (split_right_web_view_) {
    split_right_web_view_->SetWebContents(nullptr);
  }
  std::swap(space_active_tab_id_[sp], space_split_right_tab_id_[sp]);
  space_focused_pane_[sp] =
      (space_focused_pane_[sp] == "right") ? "left" : "right";
  SyncActiveWebContentsToTabStrip();
  if (!overlay_state_.has_value()) {
    if (auto* next_wc = GetFocusedTabWebContents()) {
      FocusTabWebContents(next_wc);
    } else if (shell_web_view_) {
      shell_web_view_->RequestFocus();
      if (shell_web_view_->web_contents()) {
        shell_web_view_->web_contents()->Focus();
      }
    }
  }
  SchedulePersistSession();
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::OpenFavoriteItem(const std::string& space_id,
                                        const std::string& fav_id,
                                        bool in_split) {
  auto* store = VelvyConfigStore::GetInstance();
  content::WebContents* old_right_wc = nullptr;
  if (!is_private_window_ && !space_id.empty() && space_id != active_space_id_ &&
      FindSpaceDictConst(store->config(), space_id)) {
    CleanupTransientUiForSpaceChange(&old_right_wc);
    active_space_id_ = space_id;
    store->mutable_config().Set("activeSpaceId", space_id);
    store->Save();
    if (in_split) {
      EnsureValidActiveTabForSpace(active_space_id_);
    }
  }
  auto hide_old_right = [&]() {
    if (old_right_wc && !old_right_wc->IsBeingDestroyed() &&
        old_right_wc != GetActiveTabWebContents() &&
        old_right_wc != GetSplitRightTabWebContents() &&
        old_right_wc->GetVisibility() != content::Visibility::HIDDEN) {
      old_right_wc->UpdateWebContentsVisibility(content::Visibility::HIDDEN);
    }
  };
  for (auto& t : tabs_) {
    if (t->space_id == active_space_id_ && t->favorite_id == fav_id) {
      if (in_split) {
        OpenSplitView(t->id);
      } else {
        WakeTab(*t, true);
      }
      hide_old_right();
      return;
    }
  }
  if (const auto* sp = FindSpaceDictConst(store->config(), active_space_id_)) {
    if (const auto* favs = sp->FindList("favorites")) {
      for (const auto& f : *favs) {
        if (!f.is_dict()) continue;
        const auto& fd = f.GetDict();
        if (fd.FindString("id") && *fd.FindString("id") == fav_id) {
          std::string tid = CreateOrNavigateTab(
              fd.FindString("url") ? *fd.FindString("url") : "", "favorite",
              fav_id, "", fd.FindString("title") ? *fd.FindString("title") : "",
              fd.FindBool("appMode").value_or(false),
              fd.FindBool("keepAlive").value_or(true), !in_split,
              active_space_id_);
          if (!tid.empty()) {
            if (auto* t = FindTabById(tid)) {
              t->prevent_auto_sleep =
                  fd.FindBool("preventAutoSleep").value_or(false);
            }
            if (in_split) {
              OpenSplitView(tid);
            }
          }
          break;
        }
      }
    }
  }
  hide_old_right();
}

void VelvyBrowserHost::OpenPinnedItem(const std::string& space_id,
                                      const std::string& pin_id,
                                      bool in_split) {
  auto* store = VelvyConfigStore::GetInstance();
  content::WebContents* old_right_wc = nullptr;
  if (!is_private_window_ && !space_id.empty() && space_id != active_space_id_ &&
      FindSpaceDictConst(store->config(), space_id)) {
    CleanupTransientUiForSpaceChange(&old_right_wc);
    active_space_id_ = space_id;
    store->mutable_config().Set("activeSpaceId", space_id);
    store->Save();
    if (in_split) {
      EnsureValidActiveTabForSpace(active_space_id_);
    }
  }
  auto hide_old_right = [&]() {
    if (old_right_wc && !old_right_wc->IsBeingDestroyed() &&
        old_right_wc != GetActiveTabWebContents() &&
        old_right_wc != GetSplitRightTabWebContents() &&
        old_right_wc->GetVisibility() != content::Visibility::HIDDEN) {
      old_right_wc->UpdateWebContentsVisibility(content::Visibility::HIDDEN);
    }
  };
  for (auto& t : tabs_) {
    if (t->space_id == active_space_id_ && t->pinned_id == pin_id) {
      if (const auto* sp =
              FindSpaceDictConst(store->config(), active_space_id_)) {
        if (const auto* pd = FindPinnedTabDictConst(*sp, pin_id, nullptr)) {
          t->prevent_auto_sleep =
              pd->FindBool("preventAutoSleep").value_or(false);
        }
      }
      if (in_split) {
        OpenSplitView(t->id);
      } else {
        WakeTab(*t, true);
      }
      hide_old_right();
      return;
    }
  }
  if (const auto* sp = FindSpaceDictConst(store->config(), active_space_id_)) {
    if (const auto* pd = FindPinnedTabDictConst(*sp, pin_id, nullptr)) {
      std::string tid = CreateOrNavigateTab(
          pd->FindString("url") ? *pd->FindString("url") : "", "pinned", "",
          pin_id, pd->FindString("title") ? *pd->FindString("title") : "",
          pd->FindBool("appMode").value_or(false), false, !in_split,
          active_space_id_);
      if (!tid.empty()) {
        if (auto* t = FindTabById(tid)) {
          if (const std::string* ct = pd->FindString("customTitle")) {
            t->custom_title = *ct;
          }
          t->prevent_auto_sleep =
              pd->FindBool("preventAutoSleep").value_or(false);
        }
        if (in_split) {
          OpenSplitView(tid);
        }
      }
    }
  }
  hide_old_right();
}

void VelvyBrowserHost::ToggleFavoritePreventAutoSleep(
    const std::string& space_id,
    const std::string& fav_id) {
  auto* store = VelvyConfigStore::GetInstance();
  auto* sp = FindSpaceDict(store->mutable_config(), space_id);
  if (!sp) return;
  auto* favs = sp->FindList("favorites");
  if (!favs) return;
  bool next = false;
  bool found = false;
  for (auto& item : *favs) {
    if (!item.is_dict()) continue;
    auto& fd = item.GetDict();
    if (fd.FindString("id") && *fd.FindString("id") == fav_id) {
      next = !fd.FindBool("preventAutoSleep").value_or(false);
      fd.Set("preventAutoSleep", next);
      found = true;
      break;
    }
  }
  if (!found) return;
  store->Save();
  for (auto& t : tabs_) {
    if (t->space_id == space_id && t->favorite_id == fav_id) {
      t->prevent_auto_sleep = next;
      if (!next && !t->is_sleeping) {
        t->last_activated_at = base::TimeTicks::Now();
      }
    }
  }
  BroadcastAllHosts();
}

void VelvyBrowserHost::TogglePinnedPreventAutoSleep(
    const std::string& space_id,
    const std::string& pin_id) {
  auto* store = VelvyConfigStore::GetInstance();
  auto* sp = FindSpaceDict(store->mutable_config(), space_id);
  if (!sp) return;
  auto* pd = FindPinnedTabDictMutable(*sp, pin_id);
  if (!pd) return;
  bool next = !pd->FindBool("preventAutoSleep").value_or(false);
  pd->Set("preventAutoSleep", next);
  store->Save();
  for (auto& t : tabs_) {
    if (t->space_id == space_id && t->pinned_id == pin_id) {
      t->prevent_auto_sleep = next;
      if (!next && !t->is_sleeping) {
        t->last_activated_at = base::TimeTicks::Now();
      }
    }
  }
  BroadcastAllHosts();
}

// ---------------------------------------------------------------------------
// Native macOS Context Menus (Sidebar Items, Bookmarks, URL Bar Controls)
// ---------------------------------------------------------------------------

void VelvyBrowserHost::ShowTabContextMenu(const base::DictValue& payload) {
  const std::string* kind_ptr = payload.FindString("kind");
  const std::string* space_ptr = payload.FindString("spaceId");
  if (!kind_ptr || !space_ptr) return;
  const std::string kind = *kind_ptr;
  const std::string space_id = *space_ptr;

  auto* store = VelvyConfigStore::GetInstance();
  auto weak = weak_factory_.GetWeakPtr();
  MenuBuilder menu;

  auto add_site_items = [&](const std::string& url, int blocked_popups) {
    const std::string host = NormalizeHost(url);
    if (host.empty()) return;
    menu.AddSeparator();
    const bool blocked = IsHostBlockedForNewTabs(host);
    std::string popup_label = "Prevent Auto New Tabs for " + host;
    if (blocked && blocked_popups > 0) {
      popup_label += " (" + base::NumberToString(blocked_popups) + " blocked)";
    }
    menu.AddAction(popup_label,
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self, std::string h) {
                         if (self) self->ToggleHostBlockNewTabs(h);
                       },
                       weak, host),
                   true, blocked);
  };

  auto find_bookmark_id_by_url = [&](const std::string& sp_id,
                                     const std::string& url) -> std::string {
    const auto* sp = FindSpaceDictConst(store->config(), sp_id);
    if (!sp) return "";
    return FindBookmarkIdByUrlRecursive(sp->FindList("bookmarks"), url);
  };

  if (kind == "today") {
    const std::string* tid_ptr = payload.FindString("tabId");
    if (!tid_ptr) return;
    TabRecord* tab = FindTabById(*tid_ptr);
    if (!tab) return;
    const std::string tab_id = tab->id;
    const std::string tab_url = tab->url;
    const std::string tab_title =
        !tab->custom_title.empty() ? tab->custom_title
                                   : (!tab->title.empty() ? tab->title : tab->url);
    const std::string tab_fav = tab->favicon;
    const bool is_loading =
        tab->web_contents && !tab->is_sleeping && tab->web_contents->IsLoading();
    const bool is_audible =
        tab->web_contents && !tab->is_sleeping &&
        tab->web_contents->IsCurrentlyAudible();
    const bool is_muted =
        tab->web_contents && !tab->is_sleeping && tab->web_contents->IsAudioMuted();

    menu.AddAction("Rename\xE2\x80\xA6",
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self, std::string id,
                          std::string sp) {
                         if (self) self->EmitInlineRename("tab", id, sp);
                       },
                       weak, tab_id, tab->space_id));
    if (!tab->custom_title.empty()) {
      menu.AddAction("Reset Custom Name",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                           if (!self) return;
                           if (auto* t = self->FindTabById(id)) {
                             t->custom_title.clear();
                             self->SchedulePersistSession();
                             self->ScheduleSnapshotBroadcast();
                           }
                         },
                         weak, tab_id));
    }
    menu.AddSeparator();
    if (!is_private_window_) {
      menu.AddAction("Pin Tab",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                           if (!self) return;
                           auto* t = self->FindTabById(id);
                           if (!t) return;
                           auto* st = VelvyConfigStore::GetInstance();
                           if (auto* sp = FindSpaceDict(st->mutable_config(),
                                                        t->space_id)) {
                             std::string pid = VelvyConfigStore::GenerateId("pin");
                             base::DictValue entry;
                             entry.Set("id", pid);
                             entry.Set("type", "tab");
                             entry.Set("title",
                                       !t->title.empty() ? t->title : t->url);
                             if (!t->custom_title.empty()) {
                               entry.Set("customTitle", t->custom_title);
                             }
                             entry.Set("url", t->url);
                             if (!t->favicon.empty()) entry.Set("iconUrl", t->favicon);
                             entry.Set("appMode", t->app_mode);
                             sp->FindList("pinned")->Append(std::move(entry));
                             t->kind = "pinned";
                             t->pinned_id = pid;
                             t->pinned_url = t->url;
                             st->Save();
                             self->SchedulePersistSession();
                             self->ScheduleSnapshotBroadcast();
                           }
                         },
                         weak, tab_id));
    }
    menu.AddAction(GetOpenInSplitViewMenuLabel(tab->space_id, tab_id),
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                         if (self) self->OpenSplitView(id);
                       },
                       weak, tab_id));
    if (!is_private_window_) {
      std::string existing_bm = find_bookmark_id_by_url(tab->space_id, tab_url);
      if (!existing_bm.empty()) {
        menu.AddAction("Remove from Bookmarks",
                       base::BindOnce(
                           [](base::WeakPtr<VelvyBrowserHost> self,
                              std::string sp_id, std::string bid) {
                             if (!self) return;
                             auto* st = VelvyConfigStore::GetInstance();
                             if (auto* sp = FindSpaceDict(st->mutable_config(), sp_id)) {
                               RemoveBookmarkNodeByIdRecursive(
                                   sp->FindList("bookmarks"), bid);
                               st->Save();
                               self->ScheduleSnapshotBroadcast();
                             }
                           },
                           weak, tab->space_id, existing_bm));
      } else {
        menu.AddAction("Save to Bookmarks",
                       base::BindOnce(
                           [](base::WeakPtr<VelvyBrowserHost> self,
                              std::string sp_id, std::string title,
                              std::string custom_title, std::string url,
                              std::string fav) {
                             if (!self) return;
                             auto* st = VelvyConfigStore::GetInstance();
                             if (auto* sp = FindSpaceDict(st->mutable_config(), sp_id)) {
                               base::DictValue b;
                               b.Set("id", VelvyConfigStore::GenerateId("bm"));
                               b.Set("title", title);
                               if (!custom_title.empty()) {
                                 b.Set("customTitle", custom_title);
                               }
                               b.Set("url", url);
                               if (!fav.empty()) b.Set("iconUrl", fav);
                               b.Set("createdAt", VelvyConfigStore::CurrentIsoTimestamp());
                               sp->FindList("bookmarks")->Insert(
                                   sp->FindList("bookmarks")->begin(),
                                   base::Value(std::move(b)));
                               st->Save();
                               self->ScheduleSnapshotBroadcast();
                             }
                           },
                           weak, tab->space_id, tab_title, tab->custom_title,
                           tab_url, tab_fav));
      }
      menu.AddAction("Promote to Favorite",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                           if (!self) return;
                           auto* t = self->FindTabById(id);
                           if (!t) return;
                           auto* st = VelvyConfigStore::GetInstance();
                           if (auto* sp = FindSpaceDict(st->mutable_config(), t->space_id)) {
                             std::string fid = VelvyConfigStore::GenerateId("fav");
                             base::DictValue entry;
                             entry.Set("id", fid);
                             entry.Set("title", !t->custom_title.empty()
                                                    ? t->custom_title
                                                    : t->title);
                             entry.Set("url", t->url);
                             if (!t->favicon.empty()) entry.Set("iconUrl", t->favicon);
                             entry.Set("appMode", t->app_mode);
                             entry.Set("keepAlive", true);
                             sp->FindList("favorites")->Append(std::move(entry));
                             t->kind = "favorite";
                             t->favorite_id = fid;
                             t->keep_alive = true;
                             st->Save();
                             self->ScheduleSnapshotBroadcast();
                           }
                         },
                         weak, tab_id));

      // Move to Space submenu
      if (const auto* spaces = store->config().FindList("spaces")) {
        std::vector<std::pair<std::string, base::OnceClosure>> move_entries;
        for (const auto& sp_val : *spaces) {
          if (!sp_val.is_dict()) continue;
          const std::string* sid = sp_val.GetDict().FindString("id");
          if (!sid || *sid == tab->space_id) continue;
          const std::string* icon = sp_val.GetDict().FindString("icon");
          const std::string* name = sp_val.GetDict().FindString("name");
          std::string lbl =
              (icon ? *icon + " " : "") + (name ? *name : *sid);
          move_entries.emplace_back(
              std::move(lbl),
              base::BindOnce(
                  [](base::WeakPtr<VelvyBrowserHost> self, std::string tid,
                     std::string target_sp) {
                    if (self) {
                      self->MoveTabToSpace(tid, target_sp);
                    }
                  },
                  weak, tab_id, *sid));
        }
        if (!move_entries.empty()) {
          menu.AddSubmenu("Move to Space", std::move(move_entries));
        }
      }
    }

    menu.AddSeparator();
    if (is_audible || is_muted) {
      menu.AddAction(is_muted ? "Unmute Tab" : "Mute Tab",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                           if (!self) return;
                           if (auto* t = self->FindTabById(id);
                               t && t->web_contents) {
                             t->web_contents->SetAudioMuted(
                                 !t->web_contents->IsAudioMuted());
                             self->ScheduleSnapshotBroadcast();
                           }
                         },
                         weak, tab_id));
    }
    menu.AddAction("Duplicate Tab",
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                         if (!self) return;
                         if (auto* t = self->FindTabById(id)) {
                           self->CreateOrNavigateTab(t->url, "today", "", "",
                                                     t->title, t->app_mode,
                                                     false, true, t->space_id);
                         }
                       },
                       weak, tab_id));
    if (is_loading) {
      menu.AddAction("Stop Loading",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                           if (!self) return;
                           if (auto* t = self->FindTabById(id);
                               t && t->web_contents) {
                             t->web_contents->Stop();
                           }
                         },
                         weak, tab_id));
    } else {
      menu.AddAction("Reload",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                           if (!self) return;
                           if (auto* t = self->FindTabById(id);
                               t && t->web_contents) {
                             t->web_contents->GetController().Reload(
                                 content::ReloadType::NORMAL, true);
                           }
                         },
                         weak, tab_id));
    }
    if (!tab->is_sleeping) {
      menu.AddAction("Sleep Tab",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                           if (self) self->SleepTab(id);
                         },
                         weak, tab_id));
    }
    menu.AddAction("Copy URL",
                   base::BindOnce([](std::string u) { CopyTextToClipboard(u, false); },
                                  tab_url));
    add_site_items(tab_url, tab->blocked_popups_count);
    menu.AddSeparator();
    const bool has_closed_in_space = std::any_of(
        closed_tabs_.begin(), closed_tabs_.end(),
        [&tab](const ClosedTabRecord& rec) {
          return rec.space_id == tab->space_id;
        });
    if (has_closed_in_space) {
      menu.AddAction("Reopen Closed Tab",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self, std::string sp) {
                           if (self) self->ReopenClosedTab(sp);
                         },
                         weak, tab->space_id));
    }
    menu.AddAction("Close Tab",
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                         if (self) self->CloseTabById(id);
                       },
                       weak, tab_id));
    menu.Show();
    return;
  }

  if (kind == "pinned") {
    const std::string* pin_ptr = payload.FindString("pinnedId");
    if (!pin_ptr) return;
    const std::string pin_id = *pin_ptr;
    const auto* sp = FindSpaceDictConst(store->config(), space_id);
    if (!sp) return;
    const auto* pd = FindPinnedTabDictConst(*sp, pin_id, nullptr);
    if (!pd) return;

    const std::string entry_url = pd->FindString("url") ? *pd->FindString("url") : "";
    const std::string entry_title =
        pd->FindString("title") ? *pd->FindString("title") : entry_url;
    const std::string entry_custom =
        pd->FindString("customTitle") ? *pd->FindString("customTitle") : "";
    const bool prevent_sleep = pd->FindBool("preventAutoSleep").value_or(false);

    TabRecord* rt = nullptr;
    for (auto& t : tabs_) {
      if (t->space_id == space_id && t->pinned_id == pin_id) {
        rt = t.get();
        break;
      }
    }
    const std::string rt_id = rt ? rt->id : "";
    const std::string target_url = rt ? rt->url : entry_url;
    const bool has_custom =
        !entry_custom.empty() || (rt && !rt->custom_title.empty());

    menu.AddAction("Rename\xE2\x80\xA6",
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self, std::string id,
                          std::string sp_id) {
                         if (self) self->EmitInlineRename("pinned", id, sp_id);
                       },
                       weak, pin_id, space_id));
    if (has_custom) {
      menu.AddAction("Reset Custom Name",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self,
                            std::string sp_id, std::string pid) {
                           if (!self) return;
                           auto* st = VelvyConfigStore::GetInstance();
                           if (auto* s = FindSpaceDict(st->mutable_config(), sp_id)) {
                             if (auto* d = FindPinnedTabDictMutable(*s, pid)) {
                               d->Remove("customTitle");
                               st->Save();
                             }
                           }
                           for (auto& t : self->tabs_) {
                             if (t->space_id == sp_id && t->pinned_id == pid) {
                               t->custom_title.clear();
                             }
                           }
                           self->ScheduleSnapshotBroadcast();
                         },
                         weak, space_id, pin_id));
    }
    menu.AddSeparator();
    menu.AddAction(GetOpenInSplitViewMenuLabel(space_id, rt_id),
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self,
                          std::string sp_id, std::string pid) {
                         if (self) self->OpenPinnedItem(sp_id, pid, true);
                       },
                       weak, space_id, pin_id));
    std::string existing_bm = find_bookmark_id_by_url(space_id, target_url);
    if (!existing_bm.empty()) {
      menu.AddAction("Remove from Bookmarks",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self,
                            std::string sp_id, std::string bid) {
                           if (!self) return;
                           auto* st = VelvyConfigStore::GetInstance();
                           if (auto* s = FindSpaceDict(st->mutable_config(), sp_id)) {
                             RemoveBookmarkNodeByIdRecursive(
                                 s->FindList("bookmarks"), bid);
                             st->Save();
                             self->ScheduleSnapshotBroadcast();
                           }
                         },
                         weak, space_id, existing_bm));
    } else {
      const std::string pinned_custom =
          (rt && !rt->custom_title.empty()) ? rt->custom_title : entry_custom;
      const std::string pinned_icon =
          (rt && !rt->favicon.empty())
              ? rt->favicon
              : (pd->FindString("iconUrl") ? *pd->FindString("iconUrl") : "");
      menu.AddAction("Save to Bookmarks",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self,
                            std::string sp_id, std::string title,
                            std::string custom_title, std::string url,
                            std::string fav) {
                           if (!self) return;
                           auto* st = VelvyConfigStore::GetInstance();
                           if (auto* s = FindSpaceDict(st->mutable_config(), sp_id)) {
                             base::DictValue b;
                             b.Set("id", VelvyConfigStore::GenerateId("bm"));
                             b.Set("title", title);
                             if (!custom_title.empty()) {
                               b.Set("customTitle", custom_title);
                             }
                             b.Set("url", url);
                             if (!fav.empty()) b.Set("iconUrl", fav);
                             b.Set("createdAt", VelvyConfigStore::CurrentIsoTimestamp());
                             s->FindList("bookmarks")->Insert(
                                 s->FindList("bookmarks")->begin(),
                                 base::Value(std::move(b)));
                             st->Save();
                             self->ScheduleSnapshotBroadcast();
                           }
                         },
                         weak, space_id,
                         !pinned_custom.empty() ? pinned_custom : entry_title,
                         pinned_custom, target_url, pinned_icon));
    }
    if (rt && rt->url != entry_url) {
      menu.AddAction("Reset to Pinned URL",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self,
                            std::string tid, std::string orig_url) {
                           if (!self) return;
                           if (auto* t = self->FindTabById(tid)) {
                             t->url = orig_url;
                             if (t->web_contents && !t->is_sleeping) {
                               const GURL dest_gurl(orig_url);
                               const content::StoragePartitionConfig expected_sp =
                                   IsInternalBrowserScheme(dest_gurl)
                                       ? content::StoragePartitionConfig::CreateDefault(
                                             self->browser_view_->GetProfile())
                                       : self->GetStoragePartitionConfigForSpace(
                                             t->space_id);
                               const bool partition_matches =
                                   t->web_contents->GetSiteInstance() != nullptr &&
                                   t->web_contents->GetSiteInstance()
                                           ->GetSecurityPrincipal()
                                           .GetStoragePartitionConfig() ==
                                       expected_sp;
                               if (partition_matches) {
                                 content::NavigationController::LoadURLParams p{
                                     dest_gurl};
                                 t->web_contents->GetController()
                                     .LoadURLWithParams(p);
                               } else {
                                 self->RehomeTabToSpacePartition(t->id, orig_url);
                               }
                             } else {
                               self->WakeTab(*t, true);
                             }
                           }
                         },
                         weak, rt_id, entry_url));
    }
    menu.AddAction("Unpin",
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self,
                          std::string sp_id, std::string pid) {
                         if (!self) return;
                         auto* st = VelvyConfigStore::GetInstance();
                         if (auto* s = FindSpaceDict(st->mutable_config(), sp_id)) {
                           if (auto* plist = s->FindList("pinned")) {
                             plist->EraseIf([&pid](const base::Value& v) {
                               return v.is_dict() && v.GetDict().FindString("id") &&
                                      *v.GetDict().FindString("id") == pid;
                             });
                             for (auto& item : *plist) {
                               if (item.is_dict() && item.GetDict().FindList("children")) {
                                 item.GetDict().FindList("children")->EraseIf(
                                     [&pid](const base::Value& v) {
                                       return v.is_dict() && v.GetDict().FindString("id") &&
                                              *v.GetDict().FindString("id") == pid;
                                     });
                               }
                             }
                             st->Save();
                           }
                         }
                         for (auto& t : self->tabs_) {
                           if (t->space_id == sp_id && t->pinned_id == pid) {
                             t->kind = "today";
                             t->pinned_id.clear();
                             t->pinned_url.clear();
                           }
                         }
                         self->ScheduleSnapshotBroadcast();
                       },
                       weak, space_id, pin_id));

    menu.AddSeparator();
    if (rt && !rt->is_sleeping && rt->web_contents) {
      if (rt->web_contents->IsCurrentlyAudible() ||
          rt->web_contents->IsAudioMuted()) {
        menu.AddAction(rt->web_contents->IsAudioMuted() ? "Unmute Tab" : "Mute Tab",
                       base::BindOnce(
                           [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                             if (!self) return;
                             if (auto* t = self->FindTabById(id); t && t->web_contents) {
                               t->web_contents->SetAudioMuted(!t->web_contents->IsAudioMuted());
                               self->ScheduleSnapshotBroadcast();
                             }
                           },
                           weak, rt_id));
      }
      if (rt->web_contents->IsLoading()) {
        menu.AddAction("Stop Loading",
                       base::BindOnce(
                           [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                             if (!self) return;
                             if (auto* t = self->FindTabById(id); t && t->web_contents) {
                               t->web_contents->Stop();
                             }
                           },
                           weak, rt_id));
      } else {
        menu.AddAction("Reload",
                       base::BindOnce(
                           [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                             if (!self) return;
                             if (auto* t = self->FindTabById(id); t && t->web_contents) {
                               t->web_contents->GetController().Reload(
                                   content::ReloadType::NORMAL, true);
                             }
                           },
                           weak, rt_id));
      }
      menu.AddAction("Sleep Tab",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                           if (self) self->SleepTab(id);
                         },
                         weak, rt_id));
    }
    if (store->config().FindBool("autoSleepPinned").value_or(false)) {
      menu.AddAction("Prevent Auto-Sleep",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self,
                            std::string sp_id, std::string pid) {
                           if (self) self->TogglePinnedPreventAutoSleep(sp_id, pid);
                         },
                         weak, space_id, pin_id),
                     true, prevent_sleep);
    }
    menu.AddAction("Copy URL",
                   base::BindOnce([](std::string u) { CopyTextToClipboard(u, false); },
                                  target_url));
    add_site_items(target_url, rt ? rt->blocked_popups_count : 0);
    menu.Show();
    return;
  }

  if (kind == "favorite") {
    const std::string* fav_ptr = payload.FindString("favoriteId");
    if (!fav_ptr) return;
    const std::string fav_id = *fav_ptr;
    const auto* sp = FindSpaceDictConst(store->config(), space_id);
    if (!sp) return;
    const base::DictValue* fav = nullptr;
    if (const auto* favs = sp->FindList("favorites")) {
      for (const auto& f : *favs) {
        if (f.is_dict() && f.GetDict().FindString("id") &&
            *f.GetDict().FindString("id") == fav_id) {
          fav = &f.GetDict();
          break;
        }
      }
    }
    if (!fav) return;

    const std::string fav_url = fav->FindString("url") ? *fav->FindString("url") : "";
    const bool prevent_sleep = fav->FindBool("preventAutoSleep").value_or(false);
    TabRecord* rt = nullptr;
    for (auto& t : tabs_) {
      if (t->space_id == space_id && t->favorite_id == fav_id) {
        rt = t.get();
        break;
      }
    }
    const std::string rt_id = rt ? rt->id : "";
    const std::string target_url = rt ? rt->url : fav_url;

    menu.AddAction("Edit Favorite\xE2\x80\xA6",
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self,
                          std::string sp_id, std::string fid) {
                         if (!self) return;
                         base::DictValue ov;
                         ov.Set("type", "favorite-editor");
                         ov.Set("spaceId", sp_id);
                         ov.Set("favoriteId", fid);
                         self->ShowOverlayState(std::move(ov));
                       },
                       weak, space_id, fav_id));
    menu.AddAction(GetOpenInSplitViewMenuLabel(space_id, rt_id),
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self,
                          std::string sp_id, std::string fid) {
                         if (self) self->OpenFavoriteItem(sp_id, fid, true);
                       },
                       weak, space_id, fav_id));
    if (rt && !rt->is_sleeping && rt->web_contents) {
      menu.AddSeparator();
      if (rt->web_contents->IsCurrentlyAudible() ||
          rt->web_contents->IsAudioMuted()) {
        menu.AddAction(rt->web_contents->IsAudioMuted() ? "Unmute Tab" : "Mute Tab",
                       base::BindOnce(
                           [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                             if (!self) return;
                             if (auto* t = self->FindTabById(id); t && t->web_contents) {
                               t->web_contents->SetAudioMuted(!t->web_contents->IsAudioMuted());
                               self->ScheduleSnapshotBroadcast();
                             }
                           },
                           weak, rt_id));
      }
      if (rt->web_contents->IsLoading()) {
        menu.AddAction("Stop Loading",
                       base::BindOnce(
                           [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                             if (!self) return;
                             if (auto* t = self->FindTabById(id); t && t->web_contents) {
                               t->web_contents->Stop();
                             }
                           },
                           weak, rt_id));
      } else {
        menu.AddAction("Reload",
                       base::BindOnce(
                           [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                             if (!self) return;
                             if (auto* t = self->FindTabById(id); t && t->web_contents) {
                               t->web_contents->GetController().Reload(
                                   content::ReloadType::NORMAL, true);
                             }
                           },
                           weak, rt_id));
      }
      menu.AddAction("Sleep Tab",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                           if (self) self->SleepTab(id);
                         },
                         weak, rt_id));
    }
    if (store->config().FindBool("autoSleepFavorites").value_or(false)) {
      if (!rt || rt->is_sleeping) menu.AddSeparator();
      menu.AddAction("Prevent Auto-Sleep",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self,
                            std::string sp_id, std::string fid) {
                           if (self) self->ToggleFavoritePreventAutoSleep(sp_id, fid);
                         },
                         weak, space_id, fav_id),
                     true, prevent_sleep);
    }
    menu.AddAction("Copy URL",
                   base::BindOnce([](std::string u) { CopyTextToClipboard(u, false); },
                                  target_url));
    add_site_items(target_url, rt ? rt->blocked_popups_count : 0);
    menu.AddSeparator();
    if (rt) {
      menu.AddAction("Close Tab",
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self,
                            std::string id) {
                           if (self) self->CloseTabById(id);
                         },
                         weak, rt_id));
    }
    menu.AddAction("Remove Favorite",
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self,
                          std::string sp_id, std::string fid) {
                         if (!self) return;
                         auto* st = VelvyConfigStore::GetInstance();
                         if (auto* s = FindSpaceDict(st->mutable_config(), sp_id)) {
                           if (auto* favs = s->FindList("favorites")) {
                             favs->EraseIf([&fid](const base::Value& v) {
                               return v.is_dict() && v.GetDict().FindString("id") &&
                                      *v.GetDict().FindString("id") == fid;
                             });
                             for (VelvyBrowserHost* h : GetAllHosts()) {
                               if (!h || h->is_destroying_) continue;
                               bool demoted = false;
                               for (auto& t : h->tabs_) {
                                 if (t->space_id == sp_id &&
                                     t->favorite_id == fid) {
                                   t->kind = "today";
                                   t->favorite_id.clear();
                                   t->keep_alive = false;
                                   demoted = true;
                                 }
                               }
                               if (demoted) h->SchedulePersistSession();
                             }
                             st->Save();
                             BroadcastAllHosts();
                           }
                         }
                       },
                       weak, space_id, fav_id));
    menu.Show();
  }
}

void VelvyBrowserHost::ShowBookmarkContextMenu(const std::string& space_id,
                                               const std::string& bookmark_id) {
  auto* store = VelvyConfigStore::GetInstance();
  const auto* sp = FindSpaceDictConst(store->config(), space_id);
  if (!sp) return;
  const auto* bms = sp->FindList("bookmarks");
  if (!bms) return;

  std::string current_parent_id;
  int node_depth = 0;
  const base::DictValue* node = FindBookmarkNodeByIdConst(
      bms, bookmark_id, &current_parent_id, &node_depth);
  if (!node) return;

  auto weak = weak_factory_.GetWeakPtr();
  MenuBuilder menu;

  auto build_move_entries = [&](const std::string& item_id,
                                const std::string& cur_parent,
                                const std::string& exclude_subtree) {
    std::vector<MenuBuilder::SubmenuEntry> entries;
    entries.push_back(MenuBuilder::SubmenuEntry{
        "Top Level (No Folder)",
        base::BindOnce(
            [](base::WeakPtr<VelvyBrowserHost> self, std::string sp_id,
               std::string iid) {
              if (!self) return;
              auto* st = VelvyConfigStore::GetInstance();
              if (auto* s = FindSpaceDict(st->mutable_config(), sp_id)) {
                if (MoveBookmarkNodeRecursive(s->FindList("bookmarks"), iid, "",
                                              "")) {
                  st->Save();
                  self->BroadcastAllHosts();
                }
              }
            },
            weak, space_id, item_id),
        !cur_parent.empty(), cur_parent.empty(), false});

    std::vector<BookmarkFolderOption> folders;
    CollectBookmarkFoldersRecursive(bms, exclude_subtree, "", 0, &folders);
    if (!folders.empty()) {
      entries.push_back(MenuBuilder::SubmenuEntry{"", {}, true, false, true});
      for (const auto& f : folders) {
        const bool is_cur = (cur_parent == f.id);
        entries.push_back(MenuBuilder::SubmenuEntry{
            f.path,
            base::BindOnce(
                [](base::WeakPtr<VelvyBrowserHost> self, std::string sp_id,
                   std::string iid, std::string target_fid) {
                  if (!self) return;
                  auto* st = VelvyConfigStore::GetInstance();
                  if (auto* s = FindSpaceDict(st->mutable_config(), sp_id)) {
                    if (MoveBookmarkNodeRecursive(s->FindList("bookmarks"), iid,
                                                  target_fid, "")) {
                      st->Save();
                      self->BroadcastAllHosts();
                    }
                  }
                },
                weak, space_id, item_id, f.id),
            !is_cur, is_cur, false});
      }
    }
    return entries;
  };

  if (IsBookmarkFolderDict(*node)) {
    const auto* kids = node->FindList("children");
    std::vector<BookmarkLeafOpenInfo> leaves;
    CollectBookmarkLeavesRecursive(kids, &leaves);
    const int child_node_count = CountBookmarkNodesRecursive(kids);
    const TabRecord* focused = GetFocusedTab();
    const bool has_focused_page =
        focused && !focused->url.empty() && focused->url != "about:blank";

    if (!leaves.empty()) {
      menu.AddAction(
          "Open All in New Tabs (" + base::NumberToString(leaves.size()) + ")",
          base::BindOnce(
              [](base::WeakPtr<VelvyBrowserHost> self,
                 std::vector<BookmarkLeafOpenInfo> items) {
                if (!self) return;
                for (size_t i = 0; i < items.size(); ++i) {
                  self->CreateOrNavigateTab(
                      items[i].url, "today", "", "", items[i].custom_title,
                      false, false, i + 1 == items.size(), "",
                      items[i].custom_title);
                }
              },
              weak, std::move(leaves)));
    }
    if (has_focused_page) {
      std::string ft = !focused->custom_title.empty()
                           ? focused->custom_title
                           : (!focused->title.empty() ? focused->title
                                                      : focused->url);
      menu.AddAction(
          "Bookmark Current Page Here",
          base::BindOnce(
              [](base::WeakPtr<VelvyBrowserHost> self, std::string sp_id,
                 std::string fid, std::string title, std::string custom_title,
                 std::string url, std::string fav) {
                if (!self) return;
                auto* st = VelvyConfigStore::GetInstance();
                if (auto* s = FindSpaceDict(st->mutable_config(), sp_id)) {
                  if (auto* fld =
                          FindBookmarkNodeById(s->FindList("bookmarks"), fid);
                      fld && IsBookmarkFolderDict(*fld)) {
                    fld->Set("collapsed", false);
                    auto* children = fld->FindList("children");
                    base::DictValue* existing = nullptr;
                    for (auto& c : *children) {
                      if (c.is_dict() && IsBookmarkLeafDict(c.GetDict()) &&
                          c.GetDict().FindString("url") &&
                          *c.GetDict().FindString("url") == url) {
                        existing = &c.GetDict();
                        break;
                      }
                    }
                    if (existing) {
                      existing->Set("title", title);
                      if (!custom_title.empty()) {
                        existing->Set("customTitle", custom_title);
                      } else {
                        existing->Remove("customTitle");
                      }
                      if (!fav.empty()) existing->Set("iconUrl", fav);
                    } else {
                      base::DictValue b;
                      b.Set("id", VelvyConfigStore::GenerateId("bm"));
                      b.Set("title", title);
                      if (!custom_title.empty()) {
                        b.Set("customTitle", custom_title);
                      }
                      b.Set("url", url);
                      if (!fav.empty()) b.Set("iconUrl", fav);
                      b.Set("createdAt",
                            VelvyConfigStore::CurrentIsoTimestamp());
                      children->Insert(children->begin(),
                                       base::Value(std::move(b)));
                    }
                    st->Save();
                    self->BroadcastAllHosts();
                  }
                }
              },
              weak, space_id, bookmark_id, ft, focused->custom_title,
              focused->url, focused->favicon));
    }
    if (node_depth + 1 < kMaxBookmarkFolderDepth) {
      menu.AddAction(
          "New Sub-Folder",
          base::BindOnce(
              [](base::WeakPtr<VelvyBrowserHost> self, std::string sp_id,
                 std::string parent_fid) {
                if (!self) return;
                auto* st = VelvyConfigStore::GetInstance();
                if (auto* s = FindSpaceDict(st->mutable_config(), sp_id)) {
                  int pdepth = 0;
                  if (auto* parent = FindBookmarkNodeById(
                          s->FindList("bookmarks"), parent_fid, nullptr,
                          nullptr, nullptr, &pdepth);
                      parent && IsBookmarkFolderDict(*parent) &&
                      pdepth + 1 < kMaxBookmarkFolderDepth) {
                    parent->Set("collapsed", false);
                    std::string new_id = VelvyConfigStore::GenerateId("bm-fld");
                    base::DictValue fld;
                    fld.Set("id", new_id);
                    fld.Set("type", "folder");
                    fld.Set("title", "New Folder");
                    fld.Set("collapsed", false);
                    fld.Set("children", base::ListValue());
                    fld.Set("createdAt",
                            VelvyConfigStore::CurrentIsoTimestamp());
                    auto* children = parent->FindList("children");
                    children->Insert(children->begin(),
                                     base::Value(std::move(fld)));
                    st->Save();
                    self->BroadcastAllHosts();
                    self->EmitInlineRename("bookmark", new_id, sp_id);
                  }
                }
              },
              weak, space_id, bookmark_id));
    }
    menu.AddSeparator();
    menu.AddAction("Rename Folder\xE2\x80\xA6",
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self,
                          std::string sp_id, std::string bid) {
                         if (self) self->EmitInlineRename("bookmark", bid, sp_id);
                       },
                       weak, space_id, bookmark_id));
    menu.AddRichSubmenu(
        "Move to Folder",
        build_move_entries(bookmark_id, current_parent_id, bookmark_id));
    menu.AddSeparator();
    std::string del_label =
        child_node_count > 0
            ? ("Delete Folder (" + base::NumberToString(child_node_count) +
               (child_node_count == 1 ? " item)" : " items)"))
            : "Delete Folder";
    menu.AddAction(del_label,
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self,
                          std::string sp_id, std::string bid) {
                         if (!self) return;
                         auto* st = VelvyConfigStore::GetInstance();
                         if (auto* s = FindSpaceDict(st->mutable_config(), sp_id)) {
                           RemoveBookmarkNodeByIdRecursive(
                               s->FindList("bookmarks"), bid);
                           st->Save();
                           self->BroadcastAllHosts();
                         }
                       },
                       weak, space_id, bookmark_id));
    menu.Show();
    return;
  }

  const std::string url = node->FindString("url") ? *node->FindString("url") : "";
  const std::string custom_title =
      node->FindString("customTitle") ? *node->FindString("customTitle") : "";
  const std::string host = NormalizeHost(url);

  menu.AddAction("Open in New Tab",
                 base::BindOnce(
                     [](base::WeakPtr<VelvyBrowserHost> self, std::string u,
                        std::string ct) {
                       if (self) {
                         self->CreateOrNavigateTab(u, "today", "", "", ct,
                                                   false, false, true, "", ct);
                       }
                     },
                     weak, url, custom_title));
  menu.AddAction("Open in Glance",
                 base::BindOnce(
                     [](base::WeakPtr<VelvyBrowserHost> self, std::string u) {
                       if (self) self->OpenGlance(u);
                     },
                     weak, url));
  menu.AddAction(GetOpenInSplitViewMenuLabel(space_id, ""),
                 base::BindOnce(
                     [](base::WeakPtr<VelvyBrowserHost> self, std::string u,
                        std::string ct) {
                       if (self) self->OpenSplitView(u, ct);
                     },
                     weak, url, custom_title));
  menu.AddSeparator();
  menu.AddAction("Edit\xE2\x80\xA6",
                 base::BindOnce(
                     [](base::WeakPtr<VelvyBrowserHost> self,
                        std::string sp_id, std::string bid) {
                       if (!self) return;
                       base::DictValue ov;
                       ov.Set("type", "bookmark-editor");
                       ov.Set("spaceId", sp_id);
                       ov.Set("bookmarkId", bid);
                       self->ShowOverlayState(std::move(ov));
                     },
                     weak, space_id, bookmark_id));
  menu.AddAction("Rename\xE2\x80\xA6",
                 base::BindOnce(
                     [](base::WeakPtr<VelvyBrowserHost> self,
                        std::string sp_id, std::string bid) {
                       if (self) self->EmitInlineRename("bookmark", bid, sp_id);
                     },
                     weak, space_id, bookmark_id));
  menu.AddRichSubmenu("Move to Folder",
                      build_move_entries(bookmark_id, current_parent_id, ""));
  menu.AddAction("Copy URL",
                 base::BindOnce([](std::string u) { CopyTextToClipboard(u, false); },
                                url));
  if (!host.empty()) {
    menu.AddSeparator();
    menu.AddAction("Prevent Auto New Tabs for " + host,
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self, std::string h) {
                         if (self) self->ToggleHostBlockNewTabs(h);
                       },
                       weak, host),
                   true, IsHostBlockedForNewTabs(host));
  }
  menu.AddSeparator();
  menu.AddAction("Delete Bookmark",
                 base::BindOnce(
                     [](base::WeakPtr<VelvyBrowserHost> self,
                        std::string sp_id, std::string bid) {
                       if (!self) return;
                       auto* st = VelvyConfigStore::GetInstance();
                       if (auto* s = FindSpaceDict(st->mutable_config(), sp_id)) {
                         RemoveBookmarkNodeByIdRecursive(
                             s->FindList("bookmarks"), bid);
                         st->Save();
                         self->BroadcastAllHosts();
                       }
                     },
                     weak, space_id, bookmark_id));
  menu.Show();
}

void VelvyBrowserHost::ShowBlockNewTabsMenu() {
  const std::string target_url =
      glance_active_ ? glance_url_
                     : (GetFocusedTab() ? GetFocusedTab()->url : "");
  const std::string host = NormalizeHost(target_url);
  if (host.empty()) return;

  const bool global_on = VelvyConfigStore::GetInstance()
                             ->config()
                             .FindBool("blockNewTabsGlobal")
                             .value_or(false);
  const bool active = IsHostBlockedForNewTabs(host);
  const int blocked_count =
      glance_active_ ? 0
                     : (GetFocusedTab() ? GetFocusedTab()->blocked_popups_count : 0);

  std::string status =
      active
          ? (global_on ? "Blocking Auto New Tabs (All Sites) \xE2\x80\xA2 " +
                             base::NumberToString(blocked_count) + " blocked"
                       : "Blocking Auto New Tabs on " + host + " \xE2\x80\xA2 " +
                             base::NumberToString(blocked_count) + " blocked")
          : (global_on ? "Allowed Exception on " + host + " (Global Block On)"
                       : "Auto New Tabs Allowed on " + host);

  auto weak = weak_factory_.GetWeakPtr();
  MenuBuilder menu;
  menu.AddHeader(status);
  if (active) {
    menu.AddHeader(
        "\xE2\x8C\x98+Click or Right-Click still opens links in new tabs");
  }
  menu.AddSeparator();
  menu.AddAction(active ? ("Allow Auto New Tabs for " + host)
                        : ("Prevent Auto New Tabs for " + host),
                 base::BindOnce(
                     [](base::WeakPtr<VelvyBrowserHost> self, std::string h) {
                       if (self) self->ToggleHostBlockNewTabs(h);
                     },
                     weak, host));
  menu.AddAction(global_on ? "Turn Off Blocking on All Sites"
                           : "Block Auto New Tabs on All Sites",
                 base::BindOnce(
                     [](base::WeakPtr<VelvyBrowserHost> self, bool next_val) {
                       if (!self) return;
                       auto* st = VelvyConfigStore::GetInstance();
                       st->mutable_config().Set("blockNewTabsGlobal", next_val);
                       st->Save();
                       BroadcastAllHosts();
                     },
                     weak, !global_on));
  menu.AddSeparator();
  menu.AddAction("Privacy & Security Settings\xE2\x80\xA6",
                 base::BindOnce(
                     [](base::WeakPtr<VelvyBrowserHost> self) {
                       if (!self) return;
                       base::DictValue ov;
                       ov.Set("type", "settings");
                       ov.Set("initialTab", "privacy");
                       self->ShowOverlayState(std::move(ov));
                     },
                     weak));
  menu.Show();
}

void VelvyBrowserHost::ShowAdBlockerMenu() {
  const auto& cfg = VelvyConfigStore::GetInstance()->config();
  const auto* ab = cfg.FindDict("adBlocker");
  const bool enabled = ab ? ab->FindBool("enabled").value_or(true) : true;
  const std::string target_url =
      glance_active_ ? glance_url_
                     : (GetFocusedTab() ? GetFocusedTab()->url : "");
  const std::string host = NormalizeHost(target_url);
  const bool is_internal = IsInternalOrLocalHost(host);
  const bool disabled_on_host =
      ab && ListContainsString(ab->FindList("disabledHosts"), host);

  auto weak = weak_factory_.GetWeakPtr();
  MenuBuilder menu;
  auto apply_cosmetics_all_hosts = []() {
    auto* blocker = VelvyAdBlocker::GetInstance();
    for (VelvyBrowserHost* h : GetAllHosts()) {
      if (!h || h->is_destroying_) continue;
      for (const auto& t : h->tabs_) {
        if (t->web_contents && !t->is_sleeping) {
          blocker->ApplyCosmetics(t->web_contents,
                                  t->web_contents->GetLastCommittedURL());
        }
      }
      if (h->glance_contents_) {
        blocker->ApplyCosmetics(h->glance_contents_.get(),
                                h->glance_contents_->GetLastCommittedURL());
      }
    }
  };
  if (!enabled) {
    menu.AddHeader("Built-in Ad Blocker: Off (Chrome Extension Mode)");
    menu.AddSeparator();
    menu.AddAction("Turn On Built-in Ad Blocker",
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self,
                          base::OnceClosure apply_cosmetics) {
                         if (!self) return;
                         auto* st = VelvyConfigStore::GetInstance();
                         if (auto* d = st->mutable_config().FindDict("adBlocker")) {
                           d->Set("enabled", true);
                           st->Save();
                           std::move(apply_cosmetics).Run();
                           BroadcastAllHosts();
                         }
                       },
                       weak, base::BindOnce(apply_cosmetics_all_hosts)));
  } else {
    std::string status =
        host.empty()
            ? "Built-in Ad Blocker: Active"
            : (is_internal ? "Bypassed automatically for local host (" + host + ")"
                           : (disabled_on_host ? "Paused on " + host
                                               : "Active on " + host));
    menu.AddHeader(status);
    menu.AddSeparator();
    if (!host.empty() && !is_internal && !is_private_window_) {
      menu.AddAction(disabled_on_host ? ("Turn On Blocker for " + host)
                                      : ("Turn Off Blocker for " + host),
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self, std::string h,
                            base::OnceClosure apply_cosmetics) {
                           if (!self) return;
                           auto* st = VelvyConfigStore::GetInstance();
                           if (auto* d = st->mutable_config().FindDict("adBlocker")) {
                             if (auto* list = d->FindList("disabledHosts")) {
                               if (ListContainsString(list, h)) {
                                 ListRemoveString(*list, h);
                               } else {
                                 ListAddUniqueString(*list, h);
                               }
                               st->Save();
                               std::move(apply_cosmetics).Run();
                               BroadcastAllHosts();
                             }
                           }
                         },
                         weak, host, base::BindOnce(apply_cosmetics_all_hosts)));
    }
    menu.AddAction("Turn Off Built-in Blocker Globally (Use Chrome Extension)",
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self,
                          base::OnceClosure apply_cosmetics) {
                         if (!self) return;
                         auto* st = VelvyConfigStore::GetInstance();
                         if (auto* d = st->mutable_config().FindDict("adBlocker")) {
                           d->Set("enabled", false);
                           st->Save();
                           std::move(apply_cosmetics).Run();
                           BroadcastAllHosts();
                         }
                       },
                       weak, base::BindOnce(apply_cosmetics_all_hosts)));
  }
  menu.AddSeparator();
  menu.AddAction("Ad Blocker Settings\xE2\x80\xA6",
                 base::BindOnce(
                     [](base::WeakPtr<VelvyBrowserHost> self) {
                       if (!self) return;
                       base::DictValue ov;
                       ov.Set("type", "settings");
                       ov.Set("initialTab", "privacy");
                       self->ShowOverlayState(std::move(ov));
                     },
                     weak));
  menu.Show();
}

void VelvyBrowserHost::ShowPasswordMenu() {
  auto* vault = VelvyPasswordStore::GetInstance();
  auto weak = weak_factory_.GetWeakPtr();

  if (vault->IsLocked()) {
    MenuBuilder locked_menu;
    locked_menu.AddHeader("Local Password Vault is Locked");
    locked_menu.AddSeparator();
    locked_menu.AddAction(
        IsTouchIdAvailable() ? "Unlock with Touch ID\xE2\x80\xA6"
                             : "Unlock Vault with macOS Keychain\xE2\x80\xA6",
        base::BindOnce(
            [](base::WeakPtr<VelvyBrowserHost> self) {
              if (!self) return;
              base::DictValue ov;
              ov.Set("type", "settings");
              ov.Set("initialTab", "passwords");
              self->ShowOverlayState(std::move(ov));
            },
            weak));
    locked_menu.Show();
    return;
  }

  const std::string target_url =
      glance_active_ ? glance_url_
                     : (GetFocusedTab() ? GetFocusedTab()->url : "");
  const std::string host = NormalizeHost(target_url);
  auto matches = !target_url.empty() ? vault->FindForPageUrl(target_url)
                                     : std::vector<StoredPasswordEntry>();

  MenuBuilder menu;
  if (!matches.empty()) {
    menu.AddHeader("Saved Logins for " + host);
    for (const auto& entry : matches) {
      std::string lbl = "Autofill: " +
                        (entry.username.empty() ? "(Password only)" : entry.username);
      menu.AddAction(lbl,
                     base::BindOnce(
                         [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                           if (self) self->AutofillPasswordOnActivePage(id);
                         },
                         weak, entry.id));
    }
    menu.AddSeparator();
  }
  if (!host.empty()) {
    menu.AddAction("Add Login for " + host + "\xE2\x80\xA6",
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self, std::string url) {
                         if (!self) return;
                         base::DictValue ov;
                         ov.Set("type", "password-editor");
                         ov.Set("initialUrl", url);
                         self->ShowOverlayState(std::move(ov));
                       },
                       weak, target_url));
    menu.AddSeparator();
  }
  menu.AddAction("Manage Local Passwords\xE2\x80\xA6",
                 base::BindOnce(
                     [](base::WeakPtr<VelvyBrowserHost> self) {
                       if (!self) return;
                       base::DictValue ov;
                       ov.Set("type", "settings");
                       ov.Set("initialTab", "passwords");
                       self->ShowOverlayState(std::move(ov));
                     },
                     weak));
  menu.Show();
}

// ---------------------------------------------------------------------------
// Touch ID Password Vault Unlock & Isolated-World Autofill
// ---------------------------------------------------------------------------

void VelvyBrowserHost::StartTouchIdUnlock(VelvyWebUIHandler* handler,
                                          int call_id) {
  auto* vault = VelvyPasswordStore::GetInstance();
  if (!vault->IsLocked()) {
    base::DictValue res;
    res.Set("ok", true);
    handler->ResolveCall(call_id, true, base::Value(std::move(res)));
    return;
  }

  const uint64_t gen = vault->lock_generation();
  const bool use_mock =
      base::CommandLine::ForCurrentProcess()->HasSwitch("use-mock-keychain");

  if (!use_mock) {
    // Always authenticate with macOS LocalAuthentication (Touch ID + macOS
    // login password fallback via LAPolicyDeviceOwnerAuthentication). Never
    // silently unlock when Touch ID hardware is absent or lid is closed.
    PromptTouchId(
        "unlock your saved passwords",
        base::BindOnce(&VelvyBrowserHost::OnTouchIdUnlockFinished,
                       weak_factory_.GetWeakPtr(), handler, call_id, gen));
    return;
  }

  // Isolated --use-mock-keychain test run only.
  OnTouchIdUnlockFinished(handler, call_id, gen, /*ok=*/true,
                          /*cancelled=*/false, "");
}

void VelvyBrowserHost::OnTouchIdUnlockFinished(VelvyWebUIHandler* handler,
                                               int call_id,
                                               uint64_t generation,
                                               bool ok,
                                               bool cancelled,
                                               std::string error) {
  auto* vault = VelvyPasswordStore::GetInstance();
  base::DictValue res;

  if (!ok) {
    res.Set("ok", false);
    if (cancelled) res.Set("cancelled", true);
    res.Set("error",
            error.empty() ? "Touch ID authentication failed." : error);
  } else if (vault->lock_generation() != generation) {
    res.Set("ok", false);
    res.Set("error", "Vault was locked while unlocking.");
  } else {
    std::string err;
    if (vault->UnlockWithKeychain(&err)) {
      res.Set("ok", true);
      RefreshInlinePasswordHelpers();
      BroadcastAllHosts();
    } else {
      res.Set("ok", false);
      res.Set("error",
              err.empty() ? "Failed to unlock macOS Keychain vault." : err);
    }
  }

  if (ui_handlers_.count(handler)) {
    handler->ResolveCall(call_id, true, base::Value(std::move(res)));
  }
}

bool VelvyBrowserHost::AutofillPasswordOnActivePage(
    const std::string& password_id) {
  auto* vault = VelvyPasswordStore::GetInstance();
  auto entry = vault->GetEntry(password_id);
  if (!entry.has_value()) return false;

  content::WebContents* wc =
      glance_active_ ? glance_contents_.get() : GetFocusedTabWebContents();
  if (!wc || !wc->GetPrimaryMainFrame()) return false;

  content::RenderFrameHost* rfh = wc->GetPrimaryMainFrame();
  if (!rfh || rfh->GetLastCommittedOrigin().opaque()) return false;

  const std::string current_url = rfh->GetLastCommittedURL().spec();
  if (!VelvyPasswordStore::IsCredentialCompatibleWithPage(*entry, current_url)) {
    return false;
  }

  const bool require_https = base::StartsWith(
      entry->origin, "https://", base::CompareCase::INSENSITIVE_ASCII);

  // Isolated-world autofill with in-world host + HTTPS TOCTOU verification.
  const std::string js =
      "(() => {"
      "  const expectedHost = " + JsonStringLiteral(entry->host) + ";"
      "  const requireHttps = " + std::string(require_https ? "true" : "false") + ";"
      "  if (window.location.host.toLowerCase() !== expectedHost.toLowerCase()) return false;"
      "  if (requireHttps && window.location.protocol !== 'https:') return false;"
      "  const setVal = (el, v) => {"
      "    if (!el) return;"
      "    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');"
      "    if (desc && desc.set) desc.set.call(el, v); else el.value = v;"
      "    el.dispatchEvent(new Event('input', { bubbles: true }));"
      "    el.dispatchEvent(new Event('change', { bubbles: true }));"
      "  };"
      "  const pwInputs = Array.from(document.querySelectorAll('input[type=\"password\"]'))"
      "    .filter((i) => !i.disabled && !i.readOnly);"
      "  if (pwInputs.length === 0) return false;"
      "  const pw = pwInputs[0];"
      "  const u = " + JsonStringLiteral(entry->username) + ";"
      "  if (u) {"
      "    const scope = pw.form || document;"
      "    const all = Array.from(scope.querySelectorAll('input'));"
      "    const idx = all.indexOf(pw);"
      "    for (let i = idx - 1; i >= 0; i--) {"
      "      const t = (all[i].type || 'text').toLowerCase();"
      "      if ((t === 'text' || t === 'email' || t === 'tel') && !all[i].disabled && !all[i].readOnly) {"
      "        setVal(all[i], u); break;"
      "      }"
      "    }"
      "  }"
      "  setVal(pw, " + JsonStringLiteral(entry->password) + ");"
      "  pw.focus();"
      "  return true;"
      "})();";

  wc->GetPrimaryMainFrame()->ExecuteJavaScriptInIsolatedWorld(
      base::UTF8ToUTF16(js), base::NullCallback(), kVelvyIsolatedWorldId);
  return true;
}

// ---------------------------------------------------------------------------
// Awake-Only Ctrl+Tab Switcher (with Live RAM) & Glance
// ---------------------------------------------------------------------------

void VelvyBrowserHost::OpenTabSwitcher(bool reverse) {
  // Fast-path when already open: keep the existing entries intact and emit
  // stepNonce + stepDelta so TabSwitcherModal steps through its filtered list.
  if (overlay_state_.has_value()) {
    if (const std::string* type = overlay_state_->FindString("type");
        type && *type == "tab-switcher") {
      if (const auto* existing = overlay_state_->FindList("entries");
          existing && !existing->empty()) {
        const int n = static_cast<int>(existing->size());
        const int cur = overlay_state_->FindInt("selectedIndex").value_or(0);
        const int delta = reverse ? -1 : 1;
        const int next_index = (cur + delta + n) % n;
        const int next_nonce =
            overlay_state_->FindInt("stepNonce").value_or(0) + 1;
        overlay_state_->Set("selectedIndex", next_index);
        overlay_state_->Set("stepNonce", next_nonce);
        overlay_state_->Set("stepDelta", delta);
        if (overlay_web_view_ && !IsOverlayFocused()) {
          overlay_web_view_->RequestFocus();
          if (overlay_web_view_->web_contents()) {
            overlay_web_view_->web_contents()->Focus();
          }
        }
        BroadcastSnapshotNow();
        return;
      }
    }
  }

  base::ListValue entries;
  const std::string active_id = space_active_tab_id_[active_space_id_];
  const std::string split_id = space_split_right_tab_id_[active_space_id_];
  const auto* sp = FindSpaceDictConst(
      VelvyConfigStore::GetInstance()->config(), active_space_id_);

  std::set<std::string> seen;
  auto append_tab = [&](const TabRecord* t,
                        const std::string& custom_icon,
                        const std::string& folder_title,
                        bool allow_sleeping) {
    if (!t || (t->is_sleeping && !allow_sleeping) ||
        !seen.insert(t->id).second) {
      return;
    }
    const bool awake = !t->is_sleeping;
    base::DictValue e;
    e.Set("key", t->id);
    e.Set("kind", t->kind);
    e.Set("tabId", t->id);
    if (!t->favorite_id.empty()) e.Set("favoriteId", t->favorite_id);
    if (!t->pinned_id.empty()) e.Set("pinnedId", t->pinned_id);
    if (!folder_title.empty()) e.Set("folderTitle", folder_title);
    if (!custom_icon.empty()) e.Set("customIcon", custom_icon);
    e.Set("title", !t->custom_title.empty() ? t->custom_title : t->title);
    e.Set("url", t->url);
    const std::string safe_fav = SanitizeWebUiImageUrl(t->favicon, t->url);
    if (!safe_fav.empty()) e.Set("favicon", safe_fav);
    e.Set("isOpen", awake);
    e.Set("isActive", awake && (t->id == active_id || t->id == split_id));
    e.Set("isSplitRight", awake && t->id == split_id);
    e.Set("isSleeping", !awake);
    e.Set("appMode", t->app_mode);

    if (awake && t->web_contents && t->web_contents->GetPrimaryMainFrame() &&
        t->web_contents->GetPrimaryMainFrame()->GetProcess()) {
      const auto& proc =
          t->web_contents->GetPrimaryMainFrame()->GetProcess()->GetProcess();
      if (proc.IsValid()) {
        int64_t kb = GetProcessPhysicalFootprintKb(proc.Pid());
        if (kb > 0) e.Set("memoryKb", static_cast<double>(kb));
      }
    }
    entries.Append(std::move(e));
  };

  // 1. Opened Favorites (awake + sleeping) in exact sidebar order.
  if (sp) {
    if (const auto* favs = sp->FindList("favorites")) {
      for (const auto& f : *favs) {
        if (!f.is_dict()) continue;
        const auto& fd = f.GetDict();
        const std::string* fid = fd.FindString("id");
        if (!fid) continue;
        const std::string ci =
            fd.FindString("customIcon") ? *fd.FindString("customIcon") : "";
        for (const auto& t : tabs_) {
          if (t->space_id == active_space_id_ && t->favorite_id == *fid) {
            append_tab(t.get(), ci, "", /*allow_sleeping=*/true);
          }
        }
      }
    }
    // 2. Opened Pinned pages (awake + sleeping, including folders) in exact sidebar order.
    if (const auto* pinned = sp->FindList("pinned")) {
      auto check_pin = [&](const std::string& pid, const std::string& ftitle) {
        for (const auto& t : tabs_) {
          if (t->space_id == active_space_id_ && t->pinned_id == pid) {
            append_tab(t.get(), "", ftitle, /*allow_sleeping=*/true);
          }
        }
      };
      for (const auto& item : *pinned) {
        if (!item.is_dict()) continue;
        const auto& d = item.GetDict();
        if (d.FindString("type") && *d.FindString("type") == "folder") {
          const std::string ftitle =
              d.FindString("title") ? *d.FindString("title") : "";
          if (const auto* kids = d.FindList("children")) {
            for (const auto& kid : *kids) {
              if (kid.is_dict() && kid.GetDict().FindString("id")) {
                check_pin(*kid.GetDict().FindString("id"), ftitle);
              }
            }
          }
        } else if (d.FindString("id")) {
          check_pin(*d.FindString("id"), "");
        }
      }
    }
  }

  // 3. Remaining tabs (Favorites/Pinned fallback incl. sleeping; awake-only Today tabs).
  for (const char* kind : {"favorite", "pinned", "today"}) {
    const bool allow_sleep = std::string_view(kind) != "today";
    for (const auto& t : tabs_) {
      if (t->space_id == active_space_id_ && t->kind == kind) {
        append_tab(t.get(), "", "", allow_sleep);
      }
    }
  }

  if (entries.empty()) return;

  const int n = static_cast<int>(entries.size());
  int active_idx = 0;
  for (int i = 0; i < n; ++i) {
    if (entries[i].GetDict().FindBool("isActive").value_or(false)) {
      active_idx = i;
      break;
    }
  }
  const int next_index = (active_idx + (reverse ? -1 : 1) + n) % n;

  base::DictValue ov;
  ov.Set("type", "tab-switcher");
  ov.Set("entries", std::move(entries));
  ov.Set("selectedIndex", next_index);
  ov.Set("stepNonce", 0);
  ShowOverlayState(std::move(ov));
}

void VelvyBrowserHost::CommitTabSwitcher(std::optional<int> explicit_index,
                                         bool in_split) {
  std::string chosen_tab_id;
  if (overlay_state_.has_value()) {
    const std::string* type = overlay_state_->FindString("type");
    if (type && *type == "tab-switcher") {
      int idx = explicit_index.value_or(
          overlay_state_->FindInt("selectedIndex").value_or(0));
      if (const auto* entries = overlay_state_->FindList("entries");
          entries && idx >= 0 && static_cast<size_t>(idx) < entries->size()) {
        if (const auto& entry = (*entries)[idx]; entry.is_dict()) {
          if (const std::string* tid = entry.GetDict().FindString("tabId")) {
            chosen_tab_id = *tid;
          }
        }
      }
    }
  }
  overlay_state_.reset();
  if (!chosen_tab_id.empty()) {
    if (in_split) {
      OpenSplitView(chosen_tab_id);
    } else if (auto* t = FindTabById(chosen_tab_id)) {
      WakeTab(*t, true);
    }
  }
  LayoutBrowserView();
  if (auto* wc = GetFocusedTabWebContents()) {
    FocusTabWebContents(wc);
  }
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::OpenGlance(const std::string& raw_url) {
  const std::string url = ResolveUrlOrSearch(raw_url);
  if (url.empty()) return;
  const GURL gurl(url);
  if (!gurl.is_valid() || IsInternalBrowserScheme(gurl)) {
    return;
  }
  if (sidebar_peeking_ || sidebar_peek_closing_) {
    sidebar_peeking_ = false;
    sidebar_peek_closing_ = false;
    peek_close_timer_.Stop();
    hover_leave_since_.reset();
  }
  CloseGlance();
  Profile* profile = browser_view_->GetProfile();
  scoped_refptr<content::SiteInstance> glance_si;
  if (profile && !is_private_window_ && !active_space_id_.empty() &&
      active_space_id_ != "space-work") {
    glance_si = content::SiteInstance::CreateForFixedStoragePartition(
        profile, gurl, GetStoragePartitionConfigForSpace(active_space_id_));
  }
  content::WebContents::CreateParams params(profile, glance_si);
  glance_contents_ = content::WebContents::Create(params);
  glance_delegate_ =
      std::make_unique<GlanceWebContentsDelegate>(this, glance_contents_.get());
  glance_contents_->SetDelegate(glance_delegate_.get());
  glance_web_view_->SetWebContents(glance_contents_.get());
  glance_space_id_ = active_space_id_;
  glance_url_ = url;
  glance_title_ = url;
  glance_loading_ = true;
  glance_active_ = true;
  content::NavigationController::LoadURLParams load_params{gurl};
  load_params.transition_type = ui::PAGE_TRANSITION_LINK;
  glance_contents_->GetController().LoadURLWithParams(load_params);
  LayoutBrowserView();
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::CloseGlance() {
  if (!glance_active_ && !glance_contents_) return;
  if (element_picker_active_ && element_picker_wc_.get() == glance_contents_.get()) {
    CancelActiveElementPicker();
  }
  if (api_inspector_ && api_inspector_->is_open() &&
      api_inspector_->inspected_tab_id() == "glance") {
    CloseApiInspector();
  }
  glance_active_ = false;
  if (glance_web_view_) {
    glance_web_view_->SetWebContents(nullptr);
  }
  glance_delegate_.reset();
  glance_contents_.reset();
  glance_space_id_.clear();
  glance_url_.clear();
  glance_title_.clear();
  glance_favicon_.clear();
  glance_loading_ = false;
  if (!is_destroying_) {
    LayoutBrowserView();
    ScheduleSnapshotBroadcast();
  }
}

base::DictValue VelvyBrowserHost::BuildGlanceInfo() const {
  base::DictValue g;
  g.Set("spaceId", !glance_space_id_.empty() ? glance_space_id_ : active_space_id_);
  g.Set("url", glance_url_);
  g.Set("title", glance_title_);
  const std::string safe_glance_fav =
      SanitizeWebUiImageUrl(glance_favicon_, glance_url_);
  if (!safe_glance_fav.empty()) g.Set("favicon", safe_glance_fav);
  g.Set("isLoading", glance_loading_);
  g.Set("canGoBack",
        glance_contents_ && glance_contents_->GetController().CanGoBack());
  g.Set("canGoForward",
        glance_contents_ && glance_contents_->GetController().CanGoForward());
  g.Set("isAudible", glance_contents_ && glance_contents_->IsCurrentlyAudible());
  g.Set("isMuted", glance_contents_ && glance_contents_->IsAudioMuted());
  g.Set("blockedCount", glance_blocked_count_);
  gfx::Rect content_bounds =
      ComputeContentAreaBounds(browser_view_->GetLocalBounds());
  gfx::Rect card = ComputeGlanceCardRect(content_bounds);
  base::DictValue b;
  b.Set("x", card.x());
  b.Set("y", card.y());
  b.Set("width", card.width());
  b.Set("height", card.height());
  b.Set("headerHeight", kGlanceHeaderHeight);
  g.Set("bounds", std::move(b));
  return g;
}

// ---------------------------------------------------------------------------
// Idle Auto-Sleep Sweep & Session Persistence
// ---------------------------------------------------------------------------

void VelvyBrowserHost::RunAutoSleepSweep() {
  const auto& cfg = VelvyConfigStore::GetInstance()->config();
  const int minutes = cfg.FindInt("autoSleepMinutes").value_or(30);
  if (minutes <= 0) return;

  const bool allow_fav = cfg.FindBool("autoSleepFavorites").value_or(false);
  const bool allow_pin = cfg.FindBool("autoSleepPinned").value_or(false);
  const base::TimeDelta threshold = base::Minutes(minutes);
  const base::TimeTicks now = base::TimeTicks::Now();

  std::vector<std::string> to_sleep;
  for (const auto& t : tabs_) {
    if (t->is_sleeping || !t->web_contents) continue;
    if (space_active_tab_id_[t->space_id] == t->id) continue;
    if (space_split_right_tab_id_[t->space_id] == t->id) continue;
    if (t->web_contents->IsCurrentlyAudible()) continue;
    if (t->kind == "favorite" && (!allow_fav || t->prevent_auto_sleep)) continue;
    if (t->kind == "pinned" && (!allow_pin || t->prevent_auto_sleep)) continue;
    if (!t->last_activated_at.is_null() &&
        (now - t->last_activated_at) >= threshold) {
      to_sleep.push_back(t->id);
    }
  }
  for (const auto& id : to_sleep) {
    SleepTab(id);
  }
}

void VelvyBrowserHost::SchedulePersistSession() {
  if (is_private_window_ || session_persist_scheduled_) return;
  session_persist_scheduled_ = true;
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE,
      base::BindOnce(&VelvyBrowserHost::PersistSessionNow,
                     weak_factory_.GetWeakPtr()),
      base::Milliseconds(500));
}

void VelvyBrowserHost::PersistSessionNow() {
  session_persist_scheduled_ = false;
  if (is_private_window_) return;

  base::ListValue persisted_tabs;
  for (const auto& t : tabs_) {
    if (t->kind != "today" && t->kind != "pinned") continue;
    if (t->url.empty() || IsPlaceholderNewTabUrl(t->url)) continue;
    base::DictValue pt;
    pt.Set("id", t->id);
    pt.Set("spaceId", t->space_id);
    pt.Set("kind", t->kind);
    if (!t->pinned_id.empty()) pt.Set("pinnedId", t->pinned_id);
    if (!t->pinned_url.empty()) pt.Set("pinnedUrl", t->pinned_url);
    pt.Set("title", t->title.empty() ? t->url : t->title);
    if (!t->custom_title.empty()) pt.Set("customTitle", t->custom_title);
    pt.Set("url", t->url);
    if (!t->favicon.empty()) pt.Set("favicon", t->favicon);
    pt.Set("appMode", t->app_mode);
    pt.Set("keepAlive", t->keep_alive);
    persisted_tabs.Append(std::move(pt));
  }

  base::DictValue spaces_state;
  for (const auto& [sp_id, active_id] : space_active_tab_id_) {
    base::DictValue s;
    if (!active_id.empty()) s.Set("activeTabId", active_id);
    else s.Set("activeTabId", base::Value());
    auto sr_it = space_split_right_tab_id_.find(sp_id);
    if (sr_it != space_split_right_tab_id_.end() && !sr_it->second.empty()) {
      s.Set("splitRightTabId", sr_it->second);
    } else {
      s.Set("splitRightTabId", base::Value());
    }
    auto rat_it = space_split_ratio_.find(sp_id);
    s.Set("splitRatio", rat_it != space_split_ratio_.end() ? rat_it->second : 0.5);
    auto fp_it = space_focused_pane_.find(sp_id);
    s.Set("focusedPane", fp_it != space_focused_pane_.end() ? fp_it->second : "left");
    spaces_state.Set(sp_id, std::move(s));
  }

  base::DictValue session;
  session.Set("tabs", std::move(persisted_tabs));
  session.Set("spaces", std::move(spaces_state));

  auto* store = VelvyConfigStore::GetInstance();
  store->mutable_config().Set("sessionRestore", std::move(session));
  store->Save();
}

void VelvyBrowserHost::RestoreSessionFromConfig() {
  const auto* session =
      VelvyConfigStore::GetInstance()->config().FindDict("sessionRestore");
  if (!session) return;
  const auto* stabs = session->FindList("tabs");
  if (!stabs) return;

  for (const auto& item : *stabs) {
    if (!item.is_dict()) continue;
    const auto& d = item.GetDict();
    const std::string* id = d.FindString("id");
    const std::string* sp_id = d.FindString("spaceId");
    const std::string* kind = d.FindString("kind");
    const std::string* url = d.FindString("url");
    if (!id || !sp_id || !kind || !url || url->empty()) continue;

    auto rec = std::make_unique<TabRecord>();
    rec->id = *id;
    rec->space_id = *sp_id;
    rec->kind = *kind;
    if (const auto* s = d.FindString("pinnedId")) rec->pinned_id = *s;
    if (const auto* s = d.FindString("pinnedUrl")) rec->pinned_url = *s;
    if (const auto* s = d.FindString("title")) rec->title = *s;
    if (const auto* s = d.FindString("customTitle")) rec->custom_title = *s;
    rec->url = *url;
    if (const auto* s = d.FindString("favicon")) rec->favicon = *s;
    rec->app_mode = d.FindBool("appMode").value_or(false);
    rec->keep_alive = d.FindBool("keepAlive").value_or(false);
    if (rec->kind == "pinned" && !rec->pinned_id.empty()) {
      if (const auto* sp_dict = FindSpaceDictConst(
              VelvyConfigStore::GetInstance()->config(), rec->space_id)) {
        if (const auto* pd =
                FindPinnedTabDictConst(*sp_dict, rec->pinned_id, nullptr)) {
          rec->prevent_auto_sleep =
              pd->FindBool("preventAutoSleep").value_or(false);
        }
      }
    }
    rec->is_sleeping = true;  // Lazy sleep on startup = instant 0-RAM boot!
    tabs_.push_back(std::move(rec));
  }
}

// ---------------------------------------------------------------------------
// Extensions, Downloads, Versions, Tech Stack & Snapshot
// ---------------------------------------------------------------------------

namespace {

std::string SkColorToCss(SkColor c) {
  const unsigned int a = SkColorGetA(c);
  if (a == 0) return "";
  const unsigned int r = SkColorGetR(c);
  const unsigned int g = SkColorGetG(c);
  const unsigned int b = SkColorGetB(c);
  if (a == 255) {
    char buf[16];
    std::snprintf(buf, sizeof(buf), "#%02x%02x%02x", r, g, b);
    return std::string(buf);
  }
  char buf[48];
  std::snprintf(buf, sizeof(buf), "rgba(%u,%u,%u,%.2f)", r, g, b,
                static_cast<double>(a) / 255.0);
  return std::string(buf);
}

std::string ExtractWebStoreExtensionId(const std::string& raw) {
  std::string s = base::ToLowerASCII(
      std::string(base::TrimWhitespaceASCII(raw, base::TRIM_ALL)));
  auto is_ext_id = [](const std::string& cand) {
    if (cand.size() != 32) return false;
    for (char ch : cand) {
      if (ch < 'a' || ch > 'p') return false;
    }
    return true;
  };
  if (is_ext_id(s)) return s;
  // Scan path/query segments of Chrome Web Store URLs for a 32-char [a-p] ID.
  size_t i = 0;
  while (i < s.size()) {
    while (i < s.size() && (s[i] < 'a' || s[i] > 'p')) ++i;
    size_t start = i;
    while (i < s.size() && s[i] >= 'a' && s[i] <= 'p') ++i;
    if (i - start == 32) {
      bool left_ok = (start == 0 || s[start - 1] == '/' || s[start - 1] == '=' ||
                      s[start - 1] == '?');
      bool right_ok = (i == s.size() || s[i] == '/' || s[i] == '?' ||
                       s[i] == '#' || s[i] == '&');
      if (left_ok && right_ok) {
        return s.substr(start, 32);
      }
    }
  }
  return "";
}

}  // namespace

void VelvyBrowserHost::OnExtensionLoaded(
    content::BrowserContext* browser_context,
    const extensions::Extension* extension) {
  if (is_destroying_) return;
  if (extension) {
    extension_icon_cache_.erase(extension->id());
  }
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::OnExtensionReady(
    content::BrowserContext* browser_context,
    const extensions::Extension* extension) {
  if (is_destroying_) return;
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::OnExtensionUnloaded(
    content::BrowserContext* browser_context,
    const extensions::Extension* extension,
    extensions::UnloadedExtensionReason reason) {
  if (is_destroying_) return;
  if (extension) {
    extension_icon_cache_.erase(extension->id());
    if (active_extension_popup_id_ == extension->id()) {
      CloseActiveExtensionPopup();
    }
  }
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::OnExtensionInstalled(
    content::BrowserContext* browser_context,
    const extensions::Extension* extension,
    bool is_update) {
  if (is_destroying_) return;
  if (extension) {
    extension_icon_cache_.erase(extension->id());
  }
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::OnExtensionUninstalled(
    content::BrowserContext* browser_context,
    const extensions::Extension* extension,
    extensions::UninstallReason reason) {
  if (is_destroying_) return;
  if (extension) {
    extension_icon_cache_.erase(extension->id());
    if (active_extension_popup_id_ == extension->id()) {
      CloseActiveExtensionPopup();
    }
  }
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::OnShutdown(extensions::ExtensionRegistry* registry) {
  extension_registry_observation_.Reset();
}

void VelvyBrowserHost::OnExtensionActionUpdated(
    extensions::ExtensionAction* extension_action,
    content::WebContents* web_contents,
    content::BrowserContext* browser_context) {
  if (is_destroying_) return;
  ScheduleSnapshotBroadcast();
}

void VelvyBrowserHost::OnShuttingDown() {
  extension_action_observation_.Reset();
}

void VelvyBrowserHost::OnWidgetClosing(views::Widget* widget) {
  if (active_extension_popup_widget_.get() == widget) {
    last_extension_popup_closed_id_ = active_extension_popup_id_;
    last_extension_popup_closed_at_ = base::TimeTicks::Now();
    active_extension_popup_id_.clear();
    active_extension_popup_widget_.reset();
    active_extension_popup_contents_.reset();
    extension_popup_widget_observation_.Reset();
  }
}

void VelvyBrowserHost::OnWidgetDestroying(views::Widget* widget) {
  OnWidgetClosing(widget);
}

std::string VelvyBrowserHost::ResolveExtensionIconDataUrl(
    const extensions::Extension* ext,
    const extensions::ExtensionAction* action,
    int tab_id) const {
  if (!ext) return "";

  // 1. Prefer dynamic icon set via chrome.action.setIcon({ imageData })
  //    (e.g. Bitwarden locked vs unlocked shield icon).
  if (action) {
    gfx::Image dyn = action->GetExplicitlySetIcon(tab_id);
    if (dyn.IsEmpty() && tab_id != extensions::ExtensionAction::kDefaultTabId) {
      dyn = action->GetExplicitlySetIcon(
          extensions::ExtensionAction::kDefaultTabId);
    }
    if (!dyn.IsEmpty()) {
      SkBitmap bmp = dyn.AsBitmap();
      if (!bmp.empty()) {
        if (auto png = gfx::PNGCodec::FastEncodeBGRASkBitmap(
                bmp, /*discard_transparency=*/false);
            png.has_value() && !png->empty()) {
          return "data:image/png;base64," + base::Base64Encode(*png);
        }
      }
    }
  }

  // 2. Otherwise read static icon asset from the extension bundle once & cache.
  const std::string cache_key = ext->id();
  if (auto it = extension_icon_cache_.find(cache_key);
      it != extension_icon_cache_.end()) {
    return it->second;
  }

  auto pick_rel_path = [](const ExtensionIconSet& set) -> std::string {
    if (set.empty()) return "";
    std::string p = set.Get(48, ExtensionIconSet::Match::kBigger);
    if (p.empty()) p = set.Get(48, ExtensionIconSet::Match::kSmaller);
    if (p.empty()) p = set.Get(32, ExtensionIconSet::Match::kBigger);
    if (p.empty()) p = set.Get(32, ExtensionIconSet::Match::kSmaller);
    return p;
  };

  std::string rel_path;
  if (action && action->default_icon()) {
    rel_path = pick_rel_path(*action->default_icon());
  }
  if (rel_path.empty()) {
    rel_path = pick_rel_path(extensions::IconsInfo::GetIcons(ext));
  }

  std::string result;
  if (!rel_path.empty()) {
    while (!rel_path.empty() && rel_path.front() == '/') {
      rel_path.erase(rel_path.begin());
    }
    base::FilePath rel_fp = base::FilePath::FromUTF8Unsafe(rel_path);
    if (!rel_fp.IsAbsolute() && !rel_fp.ReferencesParent()) {
      base::FilePath full_path = ext->path().Append(rel_fp);
      std::string raw;
      if (base::ReadFileToStringWithMaxSize(full_path, &raw, 512 * 1024) &&
          !raw.empty()) {
        std::string lower = base::ToLowerASCII(rel_path);
        std::string mime = "image/png";
        if (base::EndsWith(lower, ".svg")) mime = "image/svg+xml";
        else if (base::EndsWith(lower, ".webp")) mime = "image/webp";
        else if (base::EndsWith(lower, ".jpg") || base::EndsWith(lower, ".jpeg"))
          mime = "image/jpeg";
        result = "data:" + mime + ";base64," + base::Base64Encode(raw);
      }
    }
  }

  extension_icon_cache_[cache_key] = result;
  return result;
}

bool VelvyBrowserHost::IsExtensionPinned(const std::string& ext_id) const {
  const auto* unpinned =
      VelvyConfigStore::GetInstance()->config().FindList("unpinnedExtensionIds");
  if (!unpinned) return true;
  for (const auto& v : *unpinned) {
    if (v.is_string() && v.GetString() == ext_id) return false;
  }
  return true;
}

void VelvyBrowserHost::ToggleExtensionPin(const std::string& ext_id) {
  auto* store = VelvyConfigStore::GetInstance();
  auto* unpinned = store->mutable_config().FindList("unpinnedExtensionIds");
  if (!unpinned) {
    store->mutable_config().Set("unpinnedExtensionIds", base::ListValue());
    unpinned = store->mutable_config().FindList("unpinnedExtensionIds");
  }
  bool removed = false;
  for (auto it = unpinned->begin(); it != unpinned->end(); ++it) {
    if (it->is_string() && it->GetString() == ext_id) {
      unpinned->erase(it);
      removed = true;
      break;
    }
  }
  if (!removed) {
    unpinned->Append(ext_id);
  }
  store->Save();
  BroadcastAllHosts();
}

void VelvyBrowserHost::CloseActiveExtensionPopup() {
  extension_popup_widget_observation_.Reset();
  if (active_extension_popup_widget_) {
    views::Widget* w = active_extension_popup_widget_.get();
    active_extension_popup_widget_.reset();
    if (!w->IsClosed()) {
      if (is_destroying_) {
        w->CloseNow();
      } else {
        w->Close();
      }
    }
  } else if (active_extension_popup_contents_) {
    if (auto* w = views::Widget::GetTopLevelWidgetForNativeView(
            active_extension_popup_contents_->GetNativeView());
        w && !w->IsClosed()) {
      if (is_destroying_) {
        w->CloseNow();
      } else {
        w->Close();
      }
    }
  }
  active_extension_popup_contents_.reset();
  active_extension_popup_id_.clear();
}

void VelvyBrowserHost::OnExtensionPopupShown(
    const std::string& ext_id,
    extensions::ExtensionHost* popup_host) {
  if (is_destroying_) return;
  if (!popup_host || !popup_host->host_contents()) {
    if (active_extension_popup_id_ == ext_id) {
      active_extension_popup_id_.clear();
      active_extension_popup_widget_.reset();
      active_extension_popup_contents_.reset();
      extension_popup_widget_observation_.Reset();
    }
    return;
  }
  if (auto* w = views::Widget::GetTopLevelWidgetForNativeView(
          popup_host->host_contents()->GetNativeView())) {
    active_extension_popup_id_ = ext_id;
    active_extension_popup_widget_ = w->GetWeakPtr();
    active_extension_popup_contents_ = popup_host->host_contents()->GetWeakPtr();
    extension_popup_widget_observation_.Reset();
    extension_popup_widget_observation_.Observe(w);
  }
}

base::DictValue VelvyBrowserHost::TriggerExtensionAction(
    const std::string& ext_id,
    std::optional<gfx::Rect> anchor_rect,
    bool inspect) {
  base::DictValue res;
  if (is_destroying_ || !browser_view_ || !browser_view_->GetWidget() ||
      !extension_popup_anchor_view_) {
    res.Set("ok", false);
    res.Set("error", "Browser window is unavailable.");
    return res;
  }
  Profile* profile = browser_view_->GetProfile();
  if (!profile || is_private_window_) {
    res.Set("ok", false);
    res.Set("error", "Extensions are unavailable in Private windows.");
    return res;
  }

  // Toggle closed if the user clicked the same extension icon whose popup is
  // currently open (or was just dismissed on mousedown of this exact click).
  if (!inspect) {
    if (active_extension_popup_id_ == ext_id &&
        (active_extension_popup_widget_ || active_extension_popup_contents_)) {
      CloseActiveExtensionPopup();
      res.Set("ok", true);
      res.Set("action", "closed");
      return res;
    }
    if (last_extension_popup_closed_id_ == ext_id &&
        (base::TimeTicks::Now() - last_extension_popup_closed_at_) <
            base::Milliseconds(350)) {
      last_extension_popup_closed_id_.clear();
      res.Set("ok", true);
      res.Set("action", "closed");
      return res;
    }
  }

  CloseActiveExtensionPopup();

  auto* registry = extensions::ExtensionRegistry::Get(profile);
  auto* action_mgr = extensions::ExtensionActionManager::Get(profile);
  const extensions::Extension* ext =
      registry ? registry->enabled_extensions().GetByID(ext_id) : nullptr;
  if (!ext || !action_mgr) {
    res.Set("ok", false);
    res.Set("error", "Extension is not installed or enabled.");
    return res;
  }

  extensions::ExtensionAction* ext_action =
      action_mgr->GetExtensionAction(*ext);
  if (!ext_action) {
    // No browser/page action; open options page if present.
    GURL opt = extensions::OptionsPageInfo::GetOptionsPage(ext);
    if (opt.is_valid()) {
      CreateOrNavigateTab(opt.spec(), "today", "", "", ext->name(), false,
                          false, true);
      DismissOverlay();
      res.Set("ok", true);
      res.Set("action", "options");
      return res;
    }
    res.Set("ok", false);
    res.Set("error", "This extension has no toolbar popup or options page.");
    return res;
  }

  // Dismiss any open Velvy modal (e.g., ExtensionsModal) or peeking sidebar
  // before popping up the native extension bubble so nothing overlaps it.
  if (overlay_state_.has_value()) {
    DismissOverlay();
  }
  if (sidebar_peeking_ || sidebar_peek_closing_) {
    sidebar_peeking_ = false;
    sidebar_peek_closing_ = false;
    LayoutBrowserView();
    ScheduleSnapshotBroadcast();
  }

  content::WebContents* wc = GetFocusedTabWebContents();
  if (!wc) wc = GetActiveTabWebContents();
  const int tab_id =
      wc ? sessions::SessionTabHelper::IdForTab(wc).id()
         : extensions::ExtensionAction::kDefaultTabId;

  extensions::ExtensionAction::ShowAction show_action =
      extensions::ExtensionAction::ShowAction::kShowPopup;
  if (wc) {
    if (auto* runner =
            extensions::ExtensionActionRunner::GetForWebContents(wc)) {
      show_action = runner->RunAction(ext, /*grant_tab_permissions=*/true);
    }
  } else if (!ext_action->HasPopup(tab_id) &&
             !ext_action->HasPopup(extensions::ExtensionAction::kDefaultTabId)) {
    // No active web tab and no popup — fire onClicked if possible.
    if (auto* dispatcher =
            extensions::ExtensionActionDispatcher::Get(profile)) {
      dispatcher->DispatchExtensionActionClicked(*ext_action, nullptr, ext);
    }
    show_action = extensions::ExtensionAction::ShowAction::kNone;
  }

  if (show_action != extensions::ExtensionAction::ShowAction::kShowPopup) {
    res.Set("ok", true);
    res.Set("action", "clicked");
    return res;
  }

  GURL popup_url = ext_action->GetPopupUrl(tab_id);
  if (!popup_url.is_valid()) {
    popup_url =
        ext_action->GetPopupUrl(extensions::ExtensionAction::kDefaultTabId);
  }
  if (!popup_url.is_valid()) {
    res.Set("ok", true);
    res.Set("action", "clicked");
    return res;
  }

  std::unique_ptr<extensions::ExtensionViewHost> host =
      extensions::ExtensionViewHostFactory::CreatePopupHost(
          *ext, popup_url, browser_view_->browser());
  if (!host) {
    res.Set("ok", false);
    res.Set("error", "Failed to create extension popup host.");
    return res;
  }

  // Anchor the native Chromium bubble cleanly at the clicked sidebar icon.
  const gfx::Rect win_bounds = browser_view_->GetLocalBounds();
  gfx::Rect target_anchor(168, 128, 24, 24);
  if (anchor_rect.has_value() && anchor_rect->width() > 0 &&
      anchor_rect->height() > 0) {
    int ax = std::clamp(anchor_rect->x(), 8, std::max(8, win_bounds.width() - 32));
    int ay = std::clamp(anchor_rect->y(), 8, std::max(8, win_bounds.height() - 32));
    int aw = std::clamp(anchor_rect->width(), 16, 120);
    int ah = std::clamp(anchor_rect->height(), 16, 64);
    target_anchor = gfx::Rect(ax, ay, aw, ah);
  }
  extension_popup_anchor_view_->SetBoundsRect(target_anchor);

  active_extension_popup_id_ = ext_id;
  if (host->host_contents()) {
    active_extension_popup_contents_ = host->host_contents()->GetWeakPtr();
  }

  ExtensionPopup::ShowPopup(
      browser_view_->browser(), std::move(host),
      views::BubbleAnchor(extension_popup_anchor_view_.get()),
      views::BubbleBorder::TOP_LEFT,
      inspect ? PopupShowAction::kShowAndInspect : PopupShowAction::kShow,
      base::BindOnce(&VelvyBrowserHost::OnExtensionPopupShown,
                     weak_factory_.GetWeakPtr(), ext_id));

  res.Set("ok", true);
  res.Set("action", "popup");
  return res;
}

void VelvyBrowserHost::ShowExtensionContextMenu(const std::string& ext_id) {
  Profile* profile = browser_view_->GetProfile();
  if (!profile || is_private_window_) return;
  auto* registry = extensions::ExtensionRegistry::Get(profile);
  const extensions::Extension* ext =
      registry ? registry->enabled_extensions().GetByID(ext_id) : nullptr;
  if (!ext) return;

  auto* action_mgr = extensions::ExtensionActionManager::Get(profile);
  extensions::ExtensionAction* ext_action =
      action_mgr ? action_mgr->GetExtensionAction(*ext) : nullptr;
  content::WebContents* wc = GetFocusedTabWebContents();
  if (!wc) wc = GetActiveTabWebContents();
  const int tab_id =
      wc ? sessions::SessionTabHelper::IdForTab(wc).id()
         : extensions::ExtensionAction::kDefaultTabId;
  const bool has_popup =
      ext_action &&
      (ext_action->HasPopup(tab_id) ||
       ext_action->HasPopup(extensions::ExtensionAction::kDefaultTabId));
  const bool pinned = IsExtensionPinned(ext_id);
  const GURL opt = extensions::OptionsPageInfo::GetOptionsPage(ext);
  const std::string ext_name = ext->name();

  MenuBuilder menu;
  menu.AddHeader(ext_name);
  menu.AddAction("Open " + ext_name,
                 base::BindOnce(
                     [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                       if (self) {
                         self->TriggerExtensionAction(id, std::nullopt, false);
                       }
                     },
                     weak_factory_.GetWeakPtr(), ext_id));
  if (has_popup) {
    menu.AddAction("Inspect Popup",
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                         if (self) {
                           self->TriggerExtensionAction(id, std::nullopt, true);
                         }
                       },
                       weak_factory_.GetWeakPtr(), ext_id));
  }
  menu.AddSeparator();
  menu.AddAction(pinned ? "Unpin from Sidebar" : "Pin to Sidebar",
                 base::BindOnce(
                     [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                       if (self) self->ToggleExtensionPin(id);
                     },
                     weak_factory_.GetWeakPtr(), ext_id));
  if (opt.is_valid()) {
    menu.AddAction("Extension Options",
                   base::BindOnce(
                       [](base::WeakPtr<VelvyBrowserHost> self, std::string url,
                          std::string title) {
                         if (self) {
                           self->CreateOrNavigateTab(url, "today", "", "", title,
                                                     false, false, true);
                         }
                       },
                       weak_factory_.GetWeakPtr(), opt.spec(), ext_name));
  }
  menu.AddAction("Manage Extensions…",
                 base::BindOnce(
                     [](base::WeakPtr<VelvyBrowserHost> self) {
                       if (self) {
                         base::DictValue ov;
                         ov.Set("type", "extensions");
                         self->ShowOverlayState(std::move(ov));
                       }
                     },
                     weak_factory_.GetWeakPtr()));
  menu.AddSeparator();
  menu.AddAction("Uninstall " + ext_name,
                 base::BindOnce(
                     [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
                       if (!self || !self->browser_view_) return;
                       if (auto* registrar = extensions::ExtensionRegistrar::Get(
                               self->browser_view_->GetProfile())) {
                         registrar->UninstallExtension(
                             id, extensions::UNINSTALL_REASON_USER_INITIATED,
                             nullptr);
                         BroadcastAllHosts();
                       }
                     },
                     weak_factory_.GetWeakPtr(), ext_id));
  menu.Show();
}

base::ListValue VelvyBrowserHost::BuildExtensionsList() const {
  base::ListValue list;
  Profile* profile = browser_view_->GetProfile();
  if (!profile || is_private_window_) return list;
  auto* registry = extensions::ExtensionRegistry::Get(profile);
  if (!registry) return list;
  auto* action_mgr = extensions::ExtensionActionManager::Get(profile);

  content::WebContents* wc = GetFocusedTabWebContents();
  if (!wc) wc = GetActiveTabWebContents();
  const int tab_id =
      wc ? sessions::SessionTabHelper::IdForTab(wc).id()
         : extensions::ExtensionAction::kDefaultTabId;

  auto append_set = [&](const extensions::ExtensionSet& set, bool enabled) {
    for (const auto& ext : set) {
      if (ext->location() == extensions::mojom::ManifestLocation::kComponent ||
          ext->location() ==
              extensions::mojom::ManifestLocation::kExternalComponent) {
        continue;
      }
      extensions::ExtensionAction* ext_action =
          (enabled && action_mgr) ? action_mgr->GetExtensionAction(*ext)
                                  : nullptr;

      base::DictValue d;
      d.Set("id", ext->id());
      d.Set("name", ext->name());
      d.Set("version", ext->VersionString());
      const std::string* desc =
          ext->manifest() ? ext->manifest()->FindStringPath("description")
                          : nullptr;
      d.Set("description", desc ? *desc : "");
      d.Set("path", ext->path().value());
      d.Set("isUnpacked",
            ext->location() == extensions::mojom::ManifestLocation::kUnpacked);
      d.Set("enabled", enabled);
      GURL opt = extensions::OptionsPageInfo::GetOptionsPage(ext.get());
      if (opt.is_valid()) d.Set("optionsUrl", opt.spec());

      const std::string icon_url =
          ResolveExtensionIconDataUrl(ext.get(), ext_action, tab_id);
      if (!icon_url.empty()) d.Set("iconDataUrl", icon_url);

      const bool has_action = ext_action != nullptr;
      const bool has_popup =
          ext_action &&
          (ext_action->HasPopup(tab_id) ||
           ext_action->HasPopup(extensions::ExtensionAction::kDefaultTabId));
      d.Set("hasAction", has_action);
      d.Set("hasPopup", has_popup);
      d.Set("pinned", IsExtensionPinned(ext->id()));

      if (ext_action) {
        std::string title = ext_action->GetTitle(tab_id);
        if (title.empty()) title = ext->name();
        d.Set("actionTitle", title);

        std::string badge = ext_action->GetDisplayBadgeText(tab_id);
        if (!badge.empty()) {
          d.Set("badgeText", badge);
        }
        std::string bg_css =
            SkColorToCss(ext_action->GetBadgeBackgroundColor(tab_id));
        if (!bg_css.empty()) d.Set("badgeBackgroundColor", bg_css);
        std::string fg_css =
            SkColorToCss(ext_action->GetBadgeTextColor(tab_id));
        if (!fg_css.empty()) d.Set("badgeTextColor", fg_css);
      }

      list.Append(std::move(d));
    }
  };
  append_set(registry->enabled_extensions(), true);
  append_set(registry->disabled_extensions(), false);
  return list;
}

base::ListValue VelvyBrowserHost::BuildDownloadsList() const {
  base::ListValue list;
  Profile* profile = browser_view_->GetProfile();
  if (!profile || !profile->GetDownloadManager()) return list;
  content::DownloadManager::DownloadVector items;
  profile->GetDownloadManager()->GetAllDownloads(&items);
  std::sort(items.begin(), items.end(),
            [](const auto& a, const auto& b) {
              return a->GetStartTime() > b->GetStartTime();
            });
  const size_t limit = std::min<size_t>(items.size(), 30);
  for (size_t i = 0; i < limit; ++i) {
    download::DownloadItem* item = items[i].get();
    base::DictValue d;
    d.Set("id", base::NumberToString(item->GetId()));
    d.Set("filename", item->GetTargetFilePath().BaseName().value());
    d.Set("url", item->GetURL().spec());
    d.Set("savePath", item->GetTargetFilePath().value());
    d.Set("totalBytes", static_cast<double>(item->GetTotalBytes()));
    d.Set("receivedBytes", static_cast<double>(item->GetReceivedBytes()));
    std::string state = "progressing";
    if (item->GetState() == download::DownloadItem::COMPLETE) state = "completed";
    else if (item->GetState() == download::DownloadItem::CANCELLED) state = "cancelled";
    else if (item->GetState() == download::DownloadItem::INTERRUPTED) state = "interrupted";
    d.Set("state", state);
    d.Set("startedAt", item->GetStartTime().InMillisecondsFSinceUnixEpoch());
    list.Append(std::move(d));
  }
  return list;
}

base::DictValue VelvyBrowserHost::BuildRuntimeVersions() const {
  base::DictValue v;
  v.Set("app", GetAppBundleVersion());
  v.Set("chrome", std::string(version_info::GetVersionNumber()));
  v.Set("engine", "native-chromium");
  v.Set("v8", "native");
  return v;
}

base::DictValue VelvyBrowserHost::BuildAppUpdateState() const {
  return VelvyUpdater::GetInstance()->BuildStateDict();
}

base::ListValue VelvyBrowserHost::BuildTechStackItems() const {
  return VelvyUpdater::GetInstance()->BuildTechStackItems();
}

base::DictValue VelvyBrowserHost::BuildSnapshot() const {
  auto* store = VelvyConfigStore::GetInstance();
  auto* vault = VelvyPasswordStore::GetInstance();
  base::DictValue cfg_copy = store->config().Clone();
  if (is_private_window_) {
    base::ListValue priv_spaces;
    priv_spaces.Append(MakePrivateSpaceConfig());
    cfg_copy.Set("spaces", std::move(priv_spaces));
    cfg_copy.Set("activeSpaceId", "space-private");
  }
  SanitizeConfigIconsForWebUi(cfg_copy);

  const std::string* theme_ptr = cfg_copy.FindString("theme");
  const std::string theme = theme_ptr ? *theme_ptr : "dark";
  std::string resolved_theme = theme;
  if (theme == "system") {
    resolved_theme = IsSystemDarkMode() ? "dark" : "light";
  }

  base::ListValue tabs_list;
  for (const auto& t : tabs_) {
    base::DictValue td;
    td.Set("id", t->id);
    if (t->web_contents && !t->is_sleeping) {
      td.Set("webContentsId", static_cast<int>(reinterpret_cast<uintptr_t>(
                                  t->web_contents.get()) &
                              0x7FFFFFFF));
    } else {
      td.Set("webContentsId", base::Value());
    }
    td.Set("spaceId", t->space_id);
    td.Set("kind", t->kind);
    if (!t->favorite_id.empty()) td.Set("favoriteId", t->favorite_id);
    if (!t->pinned_id.empty()) td.Set("pinnedId", t->pinned_id);
    if (!t->pinned_url.empty()) td.Set("pinnedUrl", t->pinned_url);
    td.Set("title", t->title.empty() ? t->url : t->title);
    if (!t->custom_title.empty()) td.Set("customTitle", t->custom_title);
    td.Set("url", t->url);
    const std::string safe_fav = SanitizeWebUiImageUrl(t->favicon, t->url);
    if (!safe_fav.empty()) td.Set("favicon", safe_fav);
    td.Set("isLoading",
           t->web_contents && !t->is_sleeping && t->web_contents->IsLoading());
    td.Set("canGoBack", t->web_contents && !t->is_sleeping &&
                            t->web_contents->GetController().CanGoBack());
    td.Set("canGoForward", t->web_contents && !t->is_sleeping &&
                               t->web_contents->GetController().CanGoForward());
    td.Set("isAudible", t->web_contents && !t->is_sleeping &&
                            t->web_contents->IsCurrentlyAudible());
    td.Set("isMuted", t->web_contents && !t->is_sleeping &&
                          t->web_contents->IsAudioMuted());
    td.Set("isSleeping", t->is_sleeping);
    td.Set("appMode", t->app_mode);
    td.Set("keepAlive", t->keep_alive);
    td.Set("preventAutoSleep", t->prevent_auto_sleep);

    double zoom_factor = 1.0;
    if (t->web_contents && !t->is_sleeping) {
      if (auto* zc = zoom::ZoomController::FromWebContents(t->web_contents)) {
        zoom_factor = blink::ZoomLevelToZoomFactor(zc->GetZoomLevel());
      }
    }
    td.Set("zoomFactor", zoom_factor);
    td.Set("hasPasswordForm", t->has_password_form);
    td.Set("blockedCount", t->blocked_count);
    td.Set("blockedPopupsCount", t->blocked_popups_count);
    if (t->web_contents && !t->is_sleeping) {
      if (is_private_window_) {
        td.Set("storagePartition", "private");
      } else if (auto* si = t->web_contents->GetSiteInstance()) {
        const auto& sp_cfg =
            si->GetSecurityPrincipal().GetStoragePartitionConfig();
        if (sp_cfg.is_default()) {
          td.Set("storagePartition", "default");
        } else {
          td.Set("storagePartition",
                 sp_cfg.partition_domain() + ":" + sp_cfg.partition_name());
        }
      }
    }
    tabs_list.Append(std::move(td));
  }

  base::DictValue snap;
  snap.Set("windowId", window_id_);
  snap.Set("isPrivateWindow", is_private_window_);
  snap.Set("windowCount", static_cast<int>(GetAllHosts().size()));
  snap.Set("defaultDownloadsDir", GetDefaultDownloadsDir().value());
  snap.Set("config", std::move(cfg_copy));
  snap.Set("resolvedTheme", resolved_theme);
  snap.Set("windowOuterCornerRadius", GetWindowOuterCornerRadius());
  snap.Set("activeSpaceId", active_space_id_);
  snap.Set("tabs", std::move(tabs_list));

  std::string emitted_active_id;
  auto active_it = space_active_tab_id_.find(active_space_id_);
  if (active_it != space_active_tab_id_.end() && !active_it->second.empty()) {
    if (const auto* active_tab = FindTabById(active_it->second);
        active_tab && active_tab->space_id == active_space_id_ &&
        !active_tab->is_sleeping && active_tab->web_contents) {
      emitted_active_id = active_tab->id;
    }
  }
  if (!emitted_active_id.empty()) {
    snap.Set("activeTabId", emitted_active_id);
  } else {
    snap.Set("activeTabId", base::Value());
  }

  std::string emitted_split_id;
  auto split_it = space_split_right_tab_id_.find(active_space_id_);
  if (split_it != space_split_right_tab_id_.end() && !split_it->second.empty()) {
    if (const auto* right_tab = FindTabById(split_it->second);
        right_tab && right_tab->space_id == active_space_id_ &&
        !right_tab->is_sleeping && right_tab->web_contents &&
        right_tab->id != emitted_active_id) {
      emitted_split_id = right_tab->id;
    }
  }
  if (!emitted_split_id.empty()) {
    snap.Set("splitRightTabId", emitted_split_id);
  } else {
    snap.Set("splitRightTabId", base::Value());
  }

  if (const SavedSplitPair* sp_pair = GetValidSavedSplitPair(active_space_id_)) {
    base::DictValue pair_dict;
    pair_dict.Set("leftTabId", sp_pair->left_tab_id);
    pair_dict.Set("rightTabId", sp_pair->right_tab_id);
    snap.Set("savedSplitPair", std::move(pair_dict));
  } else {
    snap.Set("savedSplitPair", base::Value());
  }

  auto fp_it = space_focused_pane_.find(active_space_id_);
  snap.Set("focusedPane",
           (fp_it != space_focused_pane_.end() && fp_it->second == "right")
               ? "right"
               : "left");

  auto rat_it = space_split_ratio_.find(active_space_id_);
  snap.Set("splitRatio", rat_it != space_split_ratio_.end() ? rat_it->second : 0.5);

  const bool cfg_collapsed =
      store->config().FindBool("sidebarCollapsed").value_or(false);
  snap.Set("sidebarCollapsed", cfg_collapsed && !sidebar_peeking_);
  snap.Set("sidebarPeeking", cfg_collapsed && sidebar_peeking_);
  snap.Set("sidebarWidth",
           store->config().FindInt("sidebarWidth").value_or(248));
  if (!dragging_resize_.empty()) {
    snap.Set("draggingResize", dragging_resize_);
  } else {
    snap.Set("draggingResize", base::Value());
  }
  if (overlay_state_.has_value()) {
    snap.Set("overlay", overlay_state_->Clone());
  } else {
    snap.Set("overlay", base::Value());
  }
  if (glance_active_) {
    snap.Set("glance", BuildGlanceInfo());
  } else {
    snap.Set("glance", base::Value());
  }
  snap.Set("downloads", BuildDownloadsList());
  snap.Set("extensions", BuildExtensionsList());
  snap.Set("activePartition",
           is_private_window_ ? "velvy-private" : ("persist:" + active_space_id_));

  if (content::WebContents* focused_wc = GetFocusedTabWebContents()) {
    snap.Set("activeWebContentsId",
             static_cast<int>(reinterpret_cast<uintptr_t>(focused_wc) &
                              0x7FFFFFFF));
  } else {
    snap.Set("activeWebContentsId", base::Value());
  }

  snap.Set("configPath", store->config_path().value());
  snap.Set("extensionsDir", store->extensions_dir().value());
  snap.Set("versions", BuildRuntimeVersions());
  snap.Set("techStack", BuildTechStackItems());
  const std::string& ts_checked =
      VelvyUpdater::GetInstance()->tech_stack_checked_at();
  if (!ts_checked.empty()) snap.Set("techStackCheckedAt", ts_checked);
  else snap.Set("techStackCheckedAt", base::Value());
  const bool can_reopen_in_space = std::any_of(
      closed_tabs_.begin(), closed_tabs_.end(),
      [this](const ClosedTabRecord& rec) {
        return rec.space_id == active_space_id_;
      });
  snap.Set("canReopenClosedTab", can_reopen_in_space);
  snap.Set("isDefaultBrowser", IsDefaultBrowser());
  snap.Set("savedPasswords", vault->GetSummaries());
  snap.Set("passwordVaultAvailable", vault->IsAvailable());
  snap.Set("passwordVaultLocked", vault->IsLocked());
  snap.Set("passwordVaultTouchIdAvailable", IsTouchIdAvailable());

  snap.Set("adBlockerStatus", VelvyAdBlocker::GetInstance()->BuildStatusDict());

  base::ListValue blocked_hosts;
  base::ListValue allowed_hosts;
  if (const auto* bh = store->config().FindList("blockNewTabsHosts")) {
    blocked_hosts = bh->Clone();
  }
  if (const auto* ah = store->config().FindList("blockNewTabsAllowedHosts")) {
    allowed_hosts = ah->Clone();
  }
  if (is_private_window_) {
    for (const auto& h : private_block_new_tabs_hosts_) {
      ListAddUniqueString(blocked_hosts, h);
    }
    for (const auto& h : private_allow_new_tabs_hosts_) {
      ListAddUniqueString(allowed_hosts, h);
    }
  }
  snap.Set("blockNewTabsHosts", std::move(blocked_hosts));
  snap.Set("blockNewTabsAllowedHosts", std::move(allowed_hosts));
  if (is_private_window_) {
    snap.Set("sessionSitePermissions", BuildPrivateSessionSitePermissions());
  }
  if (!secure_dns_error_.empty()) {
    snap.Set("secureDnsApplyError", secure_dns_error_);
  } else {
    snap.Set("secureDnsApplyError", base::Value());
  }
  snap.Set("appUpdate", BuildAppUpdateState());
  return snap;
}

void VelvyBrowserHost::RegisterUIHandler(VelvyWebUIHandler* handler) {
  ui_handlers_.insert(handler);
}

void VelvyBrowserHost::UnregisterUIHandler(VelvyWebUIHandler* handler) {
  ui_handlers_.erase(handler);
}

void VelvyBrowserHost::ScheduleSnapshotBroadcast() {
  if (is_destroying_ || snapshot_broadcast_scheduled_) return;
  snapshot_broadcast_scheduled_ = true;
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE,
      base::BindOnce(&VelvyBrowserHost::BroadcastSnapshotNow,
                     weak_factory_.GetWeakPtr()),
      base::Milliseconds(16));
}

void VelvyBrowserHost::BroadcastSnapshotNow() {
  snapshot_broadcast_scheduled_ = false;
  if (is_destroying_) return;
  base::DictValue snap = BuildSnapshot();
  for (VelvyWebUIHandler* h : ui_handlers_) {
    h->EmitSnapshot(snap);
  }
}

// ---------------------------------------------------------------------------
// Complete `VelvyApi` IPC Channel Dispatcher (`chrome.send('velvy.invoke')`)
// ---------------------------------------------------------------------------

void VelvyBrowserHost::HandleInvoke(VelvyWebUIHandler* handler,
                                    int call_id,
                                    const std::string& channel,
                                    const base::ListValue& args) {
  auto* store = VelvyConfigStore::GetInstance();
  auto* vault = VelvyPasswordStore::GetInstance();
  auto reply_ok = [&](base::Value val = base::Value()) {
    handler->ResolveCall(call_id, true, val);
  };

  if (channel == "velvy:get-snapshot") {
    reply_ok(base::Value(BuildSnapshot()));
    return;
  }

  // ---- Spaces ----
  if (channel == "velvy:switch-space" && !args.empty() && args[0].is_string()) {
    SwitchToSpace(args[0].GetString());
    reply_ok();
    return;
  }

  if (channel == "velvy:create-space" && !args.empty() && args[0].is_dict()) {
    const auto& in = args[0].GetDict();
    std::string id = VelvyConfigStore::GenerateId("space");
    base::DictValue s;
    s.Set("id", id);
    s.Set("name", in.FindString("name") ? *in.FindString("name") : "Space");
    s.Set("icon",
          in.FindString("icon") ? *in.FindString("icon") : "\xE2\x9C\xA8");
    s.Set("accentColor", in.FindString("accentColor")
                             ? *in.FindString("accentColor")
                             : "#6366f1");
    s.Set("isolatedSession", true);
    s.Set("partition", "persist:" + id);
    s.Set("favorites", base::ListValue());
    s.Set("favoritesCollapsed", false);
    s.Set("pinned", base::ListValue());
    s.Set("pinnedCollapsed", false);
    s.Set("bookmarks", base::ListValue());
    store->mutable_config().FindList("spaces")->Append(std::move(s));
    DismissOverlay();
    SwitchToSpace(id, /*broadcast_all=*/true);
    reply_ok();
    return;
  }

  if (channel == "velvy:update-space" && !args.empty() && args[0].is_dict()) {
    const auto& in = args[0].GetDict();
    if (const std::string* id = in.FindString("id")) {
      if (auto* s = FindSpaceDict(store->mutable_config(), *id)) {
        if (const std::string* n = in.FindString("name")) s->Set("name", *n);
        if (const std::string* ic = in.FindString("icon")) s->Set("icon", *ic);
        if (const std::string* ac = in.FindString("accentColor")) {
          s->Set("accentColor", *ac);
        }
        store->Save();
        DismissOverlay();
        BroadcastAllHosts();
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:delete-space" && !args.empty() && args[0].is_string()) {
    const std::string id = args[0].GetString();
    if (is_private_window_) {
      reply_ok();
      return;
    }
    auto* spaces = store->mutable_config().FindList("spaces");
    if (spaces && spaces->size() > 1 && id != "space-work" &&
        FindSpaceDictConst(store->config(), id)) {
      spaces->EraseIf([&id](const base::Value& v) {
        return v.is_dict() && v.GetDict().FindString("id") &&
               *v.GetDict().FindString("id") == id;
      });
      if (auto* rules = store->mutable_config().FindList("spaceRoutingRules")) {
        rules->EraseIf([&id](const base::Value& v) {
          return v.is_dict() && v.GetDict().FindString("spaceId") &&
                 *v.GetDict().FindString("spaceId") == id;
        });
      }
      std::string fallback_id = "space-work";
      if (!spaces->empty() && (*spaces)[0].is_dict()) {
        if (const std::string* fid = (*spaces)[0].GetDict().FindString("id")) {
          fallback_id = *fid;
        }
      }
      std::vector<VelvyBrowserHost*> hosts(GetAllHosts().begin(),
                                           GetAllHosts().end());
      for (VelvyBrowserHost* host : hosts) {
        if (!host || host->is_destroying_ || host->is_private_window_) continue;
        if (host->glance_active_ && host->glance_space_id_ == id) {
          host->CloseGlance();
        }
        std::vector<std::string> doomed_tabs;
        for (const auto& t : host->tabs_) {
          if (t->space_id == id) doomed_tabs.push_back(t->id);
        }
        for (const auto& tid : doomed_tabs) {
          host->CloseTabById(tid, /*record_closed=*/false);
        }
        std::erase_if(host->closed_tabs_, [&id](const ClosedTabRecord& rec) {
          return rec.space_id == id;
        });
        host->space_active_tab_id_.erase(id);
        host->space_split_right_tab_id_.erase(id);
        host->space_focused_pane_.erase(id);
        host->space_split_ratio_.erase(id);
        host->space_saved_split_pair_.erase(id);
        if (host->active_space_id_ == id) {
          host->SwitchToSpace(fallback_id, /*broadcast_all=*/false);
        } else {
          host->SyncActiveWebContentsToTabStrip();
        }
      }
      ClearStoragePartitionForSpace(id, "all");
      store->Save();
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }

  // ---- Favorites ----
  if (channel == "velvy:open-favorite" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    bool in_split = (args.size() >= 3 && args[2].is_bool() && args[2].GetBool());
    OpenFavoriteItem(args[0].GetString(), args[1].GetString(), in_split);
    reply_ok();
    return;
  }

  if (channel == "velvy:save-favorite" && !args.empty() && args[0].is_dict()) {
    const auto& in = args[0].GetDict();
    const std::string sp_id =
        in.FindString("spaceId") ? *in.FindString("spaceId") : active_space_id_;
    if (auto* sp = FindSpaceDict(store->mutable_config(), sp_id)) {
      auto* favs = sp->FindList("favorites");
      std::string fav_id =
          in.FindString("id") && !in.FindString("id")->empty()
              ? *in.FindString("id")
              : VelvyConfigStore::GenerateId("fav");
      const bool next_app_mode = in.FindBool("appMode").value_or(false);
      const bool next_keep_alive = in.FindBool("keepAlive").value_or(true);
      const std::optional<bool> next_prevent_sleep =
          in.FindBool("preventAutoSleep");

      base::DictValue entry;
      entry.Set("id", fav_id);
      entry.Set("title", in.FindString("title") ? *in.FindString("title") : "App");
      entry.Set("url", ResolveUrlOrSearch(in.FindString("url") ? *in.FindString("url") : ""));
      if (const std::string* ci = in.FindString("customIcon")) entry.Set("customIcon", *ci);
      if (const std::string* iu = in.FindString("iconUrl"); iu && !iu->empty()) {
        entry.Set("iconUrl", *iu);
      }
      entry.Set("appMode", next_app_mode);
      entry.Set("keepAlive", next_keep_alive);
      if (next_prevent_sleep.has_value()) {
        entry.Set("preventAutoSleep", *next_prevent_sleep);
      }

      bool replaced = false;
      for (auto& item : *favs) {
        if (item.is_dict() && item.GetDict().FindString("id") &&
            *item.GetDict().FindString("id") == fav_id) {
          // Preserve existing cached iconUrl & preventAutoSleep when editing
          // without explicitly replacing them.
          if (!entry.FindString("iconUrl")) {
            if (const std::string* prev_iu = item.GetDict().FindString("iconUrl");
                prev_iu && !prev_iu->empty()) {
              entry.Set("iconUrl", *prev_iu);
            }
          }
          if (!next_prevent_sleep.has_value()) {
            if (auto prev_pas = item.GetDict().FindBool("preventAutoSleep");
                prev_pas.has_value()) {
              entry.Set("preventAutoSleep", *prev_pas);
            }
          }
          item = base::Value(std::move(entry));
          replaced = true;
          break;
        }
      }
      if (!replaced) favs->Append(std::move(entry));
      // Propagate updated flags to live matching Favorite tabs across windows.
      for (VelvyBrowserHost* h : GetAllHosts()) {
        if (!h || h->is_destroying_) continue;
        for (auto& t : h->tabs_) {
          if (t->space_id == sp_id && t->favorite_id == fav_id) {
            t->app_mode = next_app_mode;
            t->keep_alive = next_keep_alive;
            if (next_prevent_sleep.has_value()) {
              t->prevent_auto_sleep = *next_prevent_sleep;
            }
          }
        }
      }
      store->Save();
      DismissOverlay();
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:delete-favorite" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    const std::string sp_id = args[0].GetString();
    if (auto* sp = FindSpaceDict(store->mutable_config(), sp_id)) {
      if (auto* favs = sp->FindList("favorites")) {
        const std::string fav_id = args[1].GetString();
        favs->EraseIf([&fav_id](const base::Value& v) {
          return v.is_dict() && v.GetDict().FindString("id") &&
                 *v.GetDict().FindString("id") == fav_id;
        });
        for (VelvyBrowserHost* h : GetAllHosts()) {
          if (!h || h->is_destroying_) continue;
          bool demoted = false;
          for (auto& t : h->tabs_) {
            if (t->space_id == sp_id && t->favorite_id == fav_id) {
              t->kind = "today";
              t->favorite_id.clear();
              t->keep_alive = false;
              demoted = true;
            }
          }
          if (demoted) h->SchedulePersistSession();
        }
        store->Save();
        BroadcastAllHosts();
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:reorder-favorites" && args.size() >= 3 &&
      args[0].is_string() && args[1].is_string() && args[2].is_string()) {
    if (auto* sp = FindSpaceDict(store->mutable_config(), args[0].GetString())) {
      if (ReorderDictListById(sp->FindList("favorites"), args[1].GetString(),
                              args[2].GetString())) {
        store->Save();
        BroadcastAllHosts();
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:toggle-favorites-section") {
    std::string sp_id = (!args.empty() && args[0].is_string())
                            ? args[0].GetString()
                            : active_space_id_;
    if (auto* sp = FindSpaceDict(store->mutable_config(), sp_id)) {
      bool cur = sp->FindBool("favoritesCollapsed").value_or(false);
      sp->Set("favoritesCollapsed", !cur);
      store->Save();
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }

  // ---- Pinned Tabs & Folders ----
  if (channel == "velvy:toggle-pinned-section") {
    std::string sp_id = (!args.empty() && args[0].is_string())
                            ? args[0].GetString()
                            : active_space_id_;
    if (auto* sp = FindSpaceDict(store->mutable_config(), sp_id)) {
      bool cur = sp->FindBool("pinnedCollapsed").value_or(false);
      sp->Set("pinnedCollapsed", !cur);
      store->Save();
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:open-pinned" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    bool in_split = (args.size() >= 3 && args[2].is_bool() && args[2].GetBool());
    OpenPinnedItem(args[0].GetString(), args[1].GetString(), in_split);
    reply_ok();
    return;
  }

  if (channel == "velvy:pin-tab" && !args.empty() && args[0].is_string()) {
    if (auto* t = FindTabById(args[0].GetString())) {
      if (auto* sp = FindSpaceDict(store->mutable_config(), t->space_id)) {
        std::string pin_id = VelvyConfigStore::GenerateId("pin");
        base::DictValue entry;
        entry.Set("id", pin_id);
        entry.Set("type", "tab");
        entry.Set("title", !t->title.empty() ? t->title : t->url);
        if (!t->custom_title.empty()) {
          entry.Set("customTitle", t->custom_title);
        }
        entry.Set("url", t->url);
        if (!t->favicon.empty()) entry.Set("iconUrl", t->favicon);
        entry.Set("appMode", t->app_mode);
        sp->FindList("pinned")->Append(std::move(entry));
        t->kind = "pinned";
        t->pinned_id = pin_id;
        t->pinned_url = t->url;
        store->Save();
        SchedulePersistSession();
        BroadcastAllHosts();
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:promote-to-favorite" && !args.empty() &&
      args[0].is_string()) {
    if (auto* t = FindTabById(args[0].GetString())) {
      if (auto* sp = FindSpaceDict(store->mutable_config(), t->space_id)) {
        std::string fav_id = VelvyConfigStore::GenerateId("fav");
        base::DictValue entry;
        entry.Set("id", fav_id);
        entry.Set("title", !t->custom_title.empty() ? t->custom_title : t->title);
        entry.Set("url", t->url);
        if (!t->favicon.empty()) entry.Set("iconUrl", t->favicon);
        entry.Set("appMode", t->app_mode);
        entry.Set("keepAlive", true);
        sp->FindList("favorites")->Append(std::move(entry));
        t->kind = "favorite";
        t->favorite_id = fav_id;
        t->keep_alive = true;
        store->Save();
        BroadcastAllHosts();
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:rename-pinned" && args.size() >= 3 &&
      args[0].is_string() && args[1].is_string() && args[2].is_string()) {
    const std::string sp_id = args[0].GetString();
    const std::string pid = args[1].GetString();
    const std::string cleaned =
        std::string(base::TrimWhitespaceASCII(args[2].GetString(), base::TRIM_ALL));
    if (auto* sp = FindSpaceDict(store->mutable_config(), sp_id)) {
      if (auto* pd = FindPinnedTabDictMutable(*sp, pid)) {
        if (cleaned.empty()) pd->Remove("customTitle");
        else pd->Set("customTitle", cleaned);
        store->Save();
      }
    }
    for (auto& t : tabs_) {
      if (t->space_id == sp_id && t->pinned_id == pid) {
        t->custom_title = cleaned;
      }
    }
    SchedulePersistSession();
    BroadcastAllHosts();
    reply_ok();
    return;
  }

  if (channel == "velvy:reset-pinned-tab" && !args.empty() &&
      args[0].is_string()) {
    if (auto* t = FindTabById(args[0].GetString());
        t && !t->pinned_url.empty()) {
      t->url = t->pinned_url;
      if (t->web_contents && !t->is_sleeping) {
        const GURL dest_gurl(t->pinned_url);
        const content::StoragePartitionConfig expected_sp =
            IsInternalBrowserScheme(dest_gurl)
                ? content::StoragePartitionConfig::CreateDefault(
                      browser_view_->GetProfile())
                : GetStoragePartitionConfigForSpace(t->space_id);
        const bool partition_matches =
            t->web_contents->GetSiteInstance() != nullptr &&
            t->web_contents->GetSiteInstance()
                    ->GetSecurityPrincipal()
                    .GetStoragePartitionConfig() == expected_sp;
        if (partition_matches) {
          content::NavigationController::LoadURLParams p{dest_gurl};
          t->web_contents->GetController().LoadURLWithParams(p);
        } else {
          RehomeTabToSpacePartition(t->id, t->pinned_url);
        }
      } else {
        WakeTab(*t, true);
      }
      ScheduleSnapshotBroadcast();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:delete-pinned" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    const std::string sp_id = args[0].GetString();
    const std::string pid = args[1].GetString();
    std::set<std::string> doomed_pids;
    doomed_pids.insert(pid);
    if (auto* sp = FindSpaceDict(store->mutable_config(), sp_id)) {
      if (auto* pinned = sp->FindList("pinned")) {
        // If deleting a Pinned Folder, collect every child pinned ID first so
        // open child tabs across all windows demote cleanly to Today.
        for (const auto& item : *pinned) {
          if (item.is_dict() && item.GetDict().FindString("id") &&
              *item.GetDict().FindString("id") == pid) {
            if (const auto* kids = item.GetDict().FindList("children")) {
              for (const auto& kid : *kids) {
                if (kid.is_dict()) {
                  if (const std::string* cid = kid.GetDict().FindString("id")) {
                    doomed_pids.insert(*cid);
                  }
                }
              }
            }
          }
        }
        pinned->EraseIf([&pid](const base::Value& v) {
          return v.is_dict() && v.GetDict().FindString("id") &&
                 *v.GetDict().FindString("id") == pid;
        });
        for (auto& item : *pinned) {
          if (item.is_dict() && item.GetDict().FindList("children")) {
            item.GetDict().FindList("children")->EraseIf([&pid](const base::Value& v) {
              return v.is_dict() && v.GetDict().FindString("id") &&
                     *v.GetDict().FindString("id") == pid;
            });
          }
        }
        store->Save();
      }
    }
    for (VelvyBrowserHost* h : GetAllHosts()) {
      if (!h || h->is_destroying_) continue;
      bool demoted = false;
      for (auto& t : h->tabs_) {
        if (t->space_id == sp_id && doomed_pids.count(t->pinned_id)) {
          t->kind = "today";
          t->pinned_id.clear();
          t->pinned_url.clear();
          demoted = true;
        }
      }
      if (demoted) h->SchedulePersistSession();
    }
    BroadcastAllHosts();
    reply_ok();
    return;
  }

  if (channel == "velvy:reorder-pinned-items" && args.size() >= 3 &&
      args[0].is_string() && args[1].is_string() && args[2].is_string()) {
    if (auto* sp = FindSpaceDict(store->mutable_config(), args[0].GetString())) {
      if (ReorderDictListById(sp->FindList("pinned"), args[1].GetString(),
                              args[2].GetString())) {
        store->Save();
        BroadcastAllHosts();
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:toggle-pinned-folder" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    const std::string sp_id = args[0].GetString();
    const std::string fid = args[1].GetString();
    if (auto* sp = FindSpaceDict(store->mutable_config(), sp_id)) {
      if (auto* pinned = sp->FindList("pinned")) {
        for (auto& item : *pinned) {
          if (item.is_dict() && item.GetDict().FindString("id") &&
              *item.GetDict().FindString("id") == fid) {
            bool col = item.GetDict().FindBool("collapsed").value_or(false);
            item.GetDict().Set("collapsed", !col);
            store->Save();
            BroadcastAllHosts();
            break;
          }
        }
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:create-pinned-folder" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    if (auto* sp = FindSpaceDict(store->mutable_config(), args[0].GetString())) {
      base::DictValue folder;
      folder.Set("id", VelvyConfigStore::GenerateId("folder"));
      folder.Set("type", "folder");
      folder.Set("title", args[1].GetString());
      folder.Set("collapsed", false);
      folder.Set("children", base::ListValue());
      sp->FindList("pinned")->Append(std::move(folder));
      store->Save();
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }

  // ---- Bookmarks ----
  if (channel == "velvy:add-bookmark" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_dict()) {
    if (auto* sp = FindSpaceDict(store->mutable_config(), args[0].GetString())) {
      const auto& in = args[1].GetDict();
      const std::string raw_url = in.FindString("url") ? *in.FindString("url") : "";
      const std::string url = ResolveUrlOrSearch(raw_url);
      if (!url.empty() && url != "about:blank") {
        const std::string title =
            (in.FindString("title") && !in.FindString("title")->empty())
                ? *in.FindString("title")
                : url;
        const std::string custom_title =
            in.FindString("customTitle")
                ? std::string(base::TrimWhitespaceASCII(
                      *in.FindString("customTitle"), base::TRIM_ALL))
                : "";
        const std::string icon_url =
            in.FindString("iconUrl") ? *in.FindString("iconUrl") : "";
        const std::string parent_id =
            in.FindString("parentId") ? *in.FindString("parentId") : "";
        auto* bms = sp->FindList("bookmarks");
        if (bms) {
          bool handled = false;
          if (!parent_id.empty()) {
            if (auto* parent = FindBookmarkNodeById(bms, parent_id);
                parent && IsBookmarkFolderDict(*parent)) {
              parent->Set("collapsed", false);
              auto* children = parent->FindList("children");
              base::DictValue* existing = nullptr;
              for (auto& c : *children) {
                if (c.is_dict() && IsBookmarkLeafDict(c.GetDict()) &&
                    c.GetDict().FindString("url") &&
                    *c.GetDict().FindString("url") == url) {
                  existing = &c.GetDict();
                  break;
                }
              }
              if (existing) {
                existing->Set("title", title);
                if (!custom_title.empty()) {
                  existing->Set("customTitle", custom_title);
                } else {
                  existing->Remove("customTitle");
                }
                if (!icon_url.empty()) existing->Set("iconUrl", icon_url);
              } else {
                base::DictValue b;
                b.Set("id", VelvyConfigStore::GenerateId("bm"));
                b.Set("title", title);
                if (!custom_title.empty()) {
                  b.Set("customTitle", custom_title);
                }
                b.Set("url", url);
                if (!icon_url.empty()) b.Set("iconUrl", icon_url);
                b.Set("createdAt", VelvyConfigStore::CurrentIsoTimestamp());
                children->Insert(children->begin(), base::Value(std::move(b)));
              }
              handled = true;
            }
          }
          if (!handled) {
            if (auto* existing = FindBookmarkDictByUrlRecursive(bms, url)) {
              existing->Set("title", title);
              if (!custom_title.empty()) {
                existing->Set("customTitle", custom_title);
              } else {
                existing->Remove("customTitle");
              }
              if (!icon_url.empty()) existing->Set("iconUrl", icon_url);
            } else {
              base::DictValue b;
              b.Set("id", VelvyConfigStore::GenerateId("bm"));
              b.Set("title", title);
              if (!custom_title.empty()) {
                b.Set("customTitle", custom_title);
              }
              b.Set("url", url);
              if (!icon_url.empty()) b.Set("iconUrl", icon_url);
              b.Set("createdAt", VelvyConfigStore::CurrentIsoTimestamp());
              bms->Insert(bms->begin(), base::Value(std::move(b)));
            }
          }
          store->Save();
          BroadcastAllHosts();
        }
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:update-bookmark" && args.size() >= 3 &&
      args[0].is_string() && args[1].is_string() && args[2].is_dict()) {
    if (auto* sp = FindSpaceDict(store->mutable_config(), args[0].GetString())) {
      const std::string bid = args[1].GetString();
      const auto& patch = args[2].GetDict();
      if (auto* bms = sp->FindList("bookmarks")) {
        std::string cur_parent;
        if (auto* node = FindBookmarkNodeById(bms, bid, &cur_parent);
            node && IsBookmarkLeafDict(*node)) {
          std::string resolved_url =
              node->FindString("url") ? *node->FindString("url") : "";
          if (const auto* u = patch.FindString("url")) {
            std::string next_url = ResolveUrlOrSearch(*u);
            if (!next_url.empty() && next_url != "about:blank") {
              resolved_url = next_url;
              node->Set("url", resolved_url);
            }
          }
          if (const auto* t = patch.FindString("title")) {
            const std::string trimmed = std::string(
                base::TrimWhitespaceASCII(*t, base::TRIM_ALL));
            const std::string prev_title =
                node->FindString("title") ? *node->FindString("title") : "";
            if (!trimmed.empty()) {
              node->Set("title", trimmed);
              if (trimmed == resolved_url) {
                node->Remove("customTitle");
              } else if (trimmed != prev_title) {
                node->Set("customTitle", trimmed);
              }
            }
          }
          if (const base::Value* pval = patch.Find("parentId")) {
            std::string next_parent =
                pval->is_string() ? pval->GetString() : "";
            if (next_parent != cur_parent) {
              MoveBookmarkNodeRecursive(bms, bid, next_parent, "");
            }
          }
          store->Save();
        }
      }
    }
    DismissOverlay();
    BroadcastAllHosts();
    reply_ok();
    return;
  }

  if (channel == "velvy:rename-bookmark" && args.size() >= 3 &&
      args[0].is_string() && args[1].is_string() && args[2].is_string()) {
    const std::string cleaned =
        std::string(base::TrimWhitespaceASCII(args[2].GetString(), base::TRIM_ALL));
    if (!cleaned.empty()) {
      if (auto* sp = FindSpaceDict(store->mutable_config(), args[0].GetString())) {
        if (auto* node = FindBookmarkNodeById(sp->FindList("bookmarks"),
                                              args[1].GetString())) {
          node->Set("title", cleaned);
          if (IsBookmarkLeafDict(*node)) {
            node->Set("customTitle", cleaned);
          }
          store->Save();
          BroadcastAllHosts();
        }
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:delete-bookmark" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    if (auto* sp = FindSpaceDict(store->mutable_config(), args[0].GetString())) {
      if (RemoveBookmarkNodeByIdRecursive(sp->FindList("bookmarks"),
                                          args[1].GetString())) {
        store->Save();
        BroadcastAllHosts();
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:reorder-bookmarks" && args.size() >= 3 &&
      args[0].is_string() && args[1].is_string() && args[2].is_string()) {
    if (auto* sp = FindSpaceDict(store->mutable_config(), args[0].GetString())) {
      if (ReorderBookmarkNodeBeforeRecursive(sp->FindList("bookmarks"),
                                             args[1].GetString(),
                                             args[2].GetString())) {
        store->Save();
        BroadcastAllHosts();
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:create-bookmark-folder" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    std::string created_id;
    if (!is_private_window_) {
      if (auto* sp = FindSpaceDict(store->mutable_config(), args[0].GetString())) {
        auto* bms = sp->FindList("bookmarks");
        const std::string parent_id =
            (args.size() >= 3 && args[2].is_string()) ? args[2].GetString() : "";
        std::string cleaned = std::string(
            base::TrimWhitespaceASCII(args[1].GetString(), base::TRIM_ALL));
        if (cleaned.empty()) cleaned = "New Folder";

        base::ListValue* target_list = bms;
        bool allowed = (bms != nullptr);
        if (allowed && !parent_id.empty()) {
          int pdepth = 0;
          if (auto* parent = FindBookmarkNodeById(bms, parent_id, nullptr,
                                                  nullptr, nullptr, &pdepth);
              parent && IsBookmarkFolderDict(*parent) &&
              pdepth + 1 < kMaxBookmarkFolderDepth) {
            parent->Set("collapsed", false);
            target_list = parent->FindList("children");
          } else {
            allowed = false;
          }
        }
        if (allowed && target_list) {
          created_id = VelvyConfigStore::GenerateId("bm-fld");
          base::DictValue fld;
          fld.Set("id", created_id);
          fld.Set("type", "folder");
          fld.Set("title", cleaned);
          fld.Set("collapsed", false);
          fld.Set("children", base::ListValue());
          fld.Set("createdAt", VelvyConfigStore::CurrentIsoTimestamp());
          target_list->Insert(target_list->begin(), base::Value(std::move(fld)));
          store->Save();
          BroadcastAllHosts();
        }
      }
    }
    reply_ok(created_id.empty() ? base::Value() : base::Value(created_id));
    return;
  }

  if (channel == "velvy:toggle-bookmark-folder" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    if (auto* sp = FindSpaceDict(store->mutable_config(), args[0].GetString())) {
      if (auto* node = FindBookmarkNodeById(sp->FindList("bookmarks"),
                                            args[1].GetString());
          node && IsBookmarkFolderDict(*node)) {
        node->Set("collapsed", !node->FindBool("collapsed").value_or(false));
        store->Save();
        BroadcastAllHosts();
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:set-all-bookmark-folders-collapsed" &&
      args.size() >= 2 && args[0].is_string() && args[1].is_bool()) {
    if (auto* sp = FindSpaceDict(store->mutable_config(), args[0].GetString())) {
      if (SetAllBookmarkFoldersCollapsedRecursive(sp->FindList("bookmarks"),
                                                  args[1].GetBool())) {
        store->Save();
        BroadcastAllHosts();
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:move-bookmark-item" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    const std::string target_parent =
        (args.size() >= 3 && args[2].is_string()) ? args[2].GetString() : "";
    const std::string before_id =
        (args.size() >= 4 && args[3].is_string()) ? args[3].GetString() : "";
    if (auto* sp = FindSpaceDict(store->mutable_config(), args[0].GetString())) {
      if (MoveBookmarkNodeRecursive(sp->FindList("bookmarks"),
                                    args[1].GetString(), target_parent,
                                    before_id)) {
        store->Save();
        BroadcastAllHosts();
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:export-bookmarks-html") {
    std::string sp_id = (!args.empty() && args[0].is_string())
                            ? args[0].GetString()
                            : active_space_id_;
    std::string path_str =
        PickSaveFileDialog("Export Bookmarks (Netscape HTML)",
                           "velvy-bookmarks.html", "html");
    base::DictValue res;
    if (path_str.empty()) {
      res.Set("ok", false);
      res.Set("cancelled", true);
      reply_ok(base::Value(std::move(res)));
      return;
    }
    std::string space_name = "Space";
    if (const auto* sp = FindSpaceDictConst(store->config(), sp_id)) {
      if (const std::string* nm = sp->FindString("name"); nm && !nm->empty()) {
        space_name = *nm;
      }
    }
    std::string html =
        "<!DOCTYPE NETSCAPE-Bookmark-file-1>\n"
        "<META HTTP-EQUIV=\"Content-Type\" CONTENT=\"text/html; charset=UTF-8\">\n"
        "<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n"
        "    <DT><H3>Velvy \xE2\x80\x94 " +
        EscapeHtml(space_name) + "</H3>\n    <DL><p>\n";
    int count = 0;
    if (const auto* sp = FindSpaceDictConst(store->config(), sp_id)) {
      EmitBookmarkHtmlRecursive(sp->FindList("bookmarks"), 2, &html, &count);
    }
    html += "    </DL><p>\n</DL><p>\n";
    bool ok = base::WriteFile(base::FilePath(path_str), html);
    res.Set("ok", ok);
    res.Set("count", count);
    res.Set("filePath", path_str);
    if (!ok) res.Set("error", "Failed to write bookmarks HTML file.");
    reply_ok(base::Value(std::move(res)));
    return;
  }

  if (channel == "velvy:import-bookmarks-html") {
    std::string sp_id = (!args.empty() && args[0].is_string())
                            ? args[0].GetString()
                            : active_space_id_;
    std::string path_str =
        PickOpenFileDialog("Import Bookmarks HTML", {"html", "htm"});
    base::DictValue res;
    if (path_str.empty()) {
      res.Set("ok", false);
      res.Set("cancelled", true);
      reply_ok(base::Value(std::move(res)));
      return;
    }
    std::string content;
    if (!base::ReadFileToString(base::FilePath(path_str), &content)) {
      res.Set("ok", false);
      res.Set("error", "Unable to read bookmarks file.");
      reply_ok(base::Value(std::move(res)));
      return;
    }
    int count = 0;
    int skipped = 0;
    if (auto* sp = FindSpaceDict(store->mutable_config(), sp_id)) {
      ImportNetscapeBookmarksHtmlTree(content, sp->FindList("bookmarks"),
                                      &count, &skipped);
      if (count > 0) {
        store->Save();
        BroadcastAllHosts();
      }
    }
    res.Set("ok", true);
    res.Set("count", count);
    res.Set("skipped", skipped);
    res.Set("filePath", path_str);
    reply_ok(base::Value(std::move(res)));
    return;
  }

  // ---- Native macOS Context Menus ----
  if (channel == "velvy:show-tab-context-menu" && !args.empty() &&
      args[0].is_dict()) {
    ShowTabContextMenu(args[0].GetDict());
    reply_ok();
    return;
  }

  if (channel == "velvy:show-bookmark-context-menu" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    ShowBookmarkContextMenu(args[0].GetString(), args[1].GetString());
    reply_ok();
    return;
  }

  if (channel == "velvy:show-block-new-tabs-menu") {
    ShowBlockNewTabsMenu();
    reply_ok();
    return;
  }

  if (channel == "velvy:show-adblocker-menu") {
    ShowAdBlockerMenu();
    reply_ok();
    return;
  }

  if (channel == "velvy:show-password-menu") {
    ShowPasswordMenu();
    reply_ok();
    return;
  }

  // ---- Local Password Vault (Touch ID + macOS Keychain AES-256-GCM) ----
  if (channel == "velvy:unlock-password-vault") {
    StartTouchIdUnlock(handler, call_id);
    return;  // Resolves asynchronously after Touch ID completes!
  }

  if (channel == "velvy:lock-password-vault") {
    vault->Lock();
    IsTouchIdAvailable(/*force_refresh=*/true);
    RefreshInlinePasswordHelpers();
    BroadcastAllHosts();
    reply_ok();
    return;
  }

  if (channel == "velvy:save-password" && !args.empty() && args[0].is_dict()) {
    std::string err;
    bool ok = vault->Upsert(args[0].GetDict(), &err);
    base::DictValue res;
    res.Set("ok", ok);
    if (!ok) {
      res.Set("error", err);
    } else {
      if (overlay_state_.has_value() && overlay_state_->FindString("type") &&
          *overlay_state_->FindString("type") == "password-editor") {
        DismissOverlay();
      }
      RefreshInlinePasswordHelpers();
      BroadcastAllHosts();
    }
    reply_ok(base::Value(std::move(res)));
    return;
  }

  if (channel == "velvy:delete-password" && !args.empty() &&
      args[0].is_string()) {
    std::string err;
    if (vault->Delete(args[0].GetString(), &err)) {
      RefreshInlinePasswordHelpers();
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:reveal-password" && !args.empty() &&
      args[0].is_string()) {
    auto entry = vault->GetEntry(args[0].GetString());
    if (!entry.has_value()) {
      reply_ok(base::Value());
      return;
    }
    base::DictValue d;
    d.Set("username", entry->username);
    d.Set("password", entry->password);
    if (!entry->note.empty()) d.Set("note", entry->note);
    reply_ok(base::Value(std::move(d)));
    return;
  }

  if (channel == "velvy:copy-password" && !args.empty() &&
      args[0].is_string()) {
    auto entry = vault->GetEntry(args[0].GetString());
    if (!entry.has_value()) {
      reply_ok(base::Value(false));
      return;
    }
    CopyTextToClipboard(entry->password, /*concealed=*/true);
    last_copied_secret_ = entry->password;
    clipboard_clear_timer_.Start(
        FROM_HERE, base::Seconds(30),
        base::BindOnce(
            [](base::WeakPtr<VelvyBrowserHost> self, std::string expected) {
              ClearClipboardIfMatches(expected);
              if (self && self->last_copied_secret_ == expected) {
                std::fill(self->last_copied_secret_.begin(),
                          self->last_copied_secret_.end(), '\0');
                self->last_copied_secret_.clear();
              }
            },
            weak_factory_.GetWeakPtr(), entry->password));
    reply_ok(base::Value(true));
    return;
  }

  if (channel == "velvy:autofill-password" && !args.empty() &&
      args[0].is_string()) {
    reply_ok(base::Value(AutofillPasswordOnActivePage(args[0].GetString())));
    return;
  }

  if (channel == "velvy:capture-page-login") {
    const std::string target_url =
        glance_active_ ? glance_url_
                       : (GetFocusedTab() ? GetFocusedTab()->url : "");
    base::DictValue ov;
    ov.Set("type", "password-editor");
    if (!target_url.empty()) ov.Set("initialUrl", target_url);
    ShowOverlayState(std::move(ov));
    reply_ok();
    return;
  }

  if (channel == "velvy:remove-ignored-password-host" && !args.empty() &&
      args[0].is_string()) {
    if (auto* list = store->mutable_config().FindList("ignoredPasswordHosts")) {
      ListRemoveString(*list, NormalizeHost(args[0].GetString()));
      store->Save();
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:export-passwords-csv") {
    std::string path_str =
        PickSaveFileDialog("Export Passwords (CSV)", "velvy-passwords.csv", "csv");
    base::DictValue res;
    if (path_str.empty()) {
      res.Set("ok", false);
      res.Set("cancelled", true);
      reply_ok(base::Value(std::move(res)));
      return;
    }
    int count = 0;
    std::string err;
    bool ok = vault->ExportCsv(base::FilePath(path_str), &count, &err);
    res.Set("ok", ok);
    res.Set("count", count);
    res.Set("filePath", path_str);
    if (!ok) res.Set("error", err);
    reply_ok(base::Value(std::move(res)));
    return;
  }

  if (channel == "velvy:import-passwords-csv") {
    std::string path_str = PickOpenFileDialog("Import Passwords CSV", {"csv"});
    base::DictValue res;
    if (path_str.empty()) {
      res.Set("ok", false);
      res.Set("cancelled", true);
      reply_ok(base::Value(std::move(res)));
      return;
    }
    int count = 0;
    int skipped = 0;
    std::string err;
    bool ok = vault->ImportCsv(base::FilePath(path_str), &count, &skipped, &err);
    if (ok && count > 0) {
      RefreshInlinePasswordHelpers();
      BroadcastAllHosts();
    }
    res.Set("ok", ok);
    res.Set("count", count);
    res.Set("skipped", skipped);
    res.Set("filePath", path_str);
    if (!ok) res.Set("error", err);
    if (ok) BroadcastAllHosts();
    reply_ok(base::Value(std::move(res)));
    return;
  }

  // ---- Split View ----
  if (channel == "velvy:open-split-view" && !args.empty() &&
      args[0].is_string()) {
    OpenSplitView(args[0].GetString());
    reply_ok();
    return;
  }

  if (channel == "velvy:close-split-view") {
    std::string pane = (!args.empty() && args[0].is_string())
                           ? args[0].GetString()
                           : "right";
    CloseSplitView(pane);
    reply_ok();
    return;
  }

  if (channel == "velvy:swap-split-panes") {
    SwapSplitPanes();
    reply_ok();
    return;
  }

  if (channel == "velvy:set-split-ratio" && !args.empty() &&
      (args[0].is_double() || args[0].is_int())) {
    double ratio = std::clamp(args[0].GetDouble(), 0.2, 0.8);
    if (space_split_ratio_[active_space_id_] != ratio) {
      space_split_ratio_[active_space_id_] = ratio;
      LayoutBrowserView();
      ScheduleSnapshotBroadcast();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:focus-pane" && !args.empty() && args[0].is_string()) {
    const std::string pane = args[0].GetString() == "right" ? "right" : "left";
    space_focused_pane_[active_space_id_] = pane;
    if (auto* wc = GetFocusedTabWebContents()) {
      FocusTabWebContents(wc);
    }
    ScheduleSnapshotBroadcast();
    reply_ok();
    return;
  }

  // ---- Tabs & Navigation ----
  if (channel == "velvy:open-url" && !args.empty() && args[0].is_string()) {
    const std::string raw = args[0].GetString();
    const std::string target = (args.size() >= 2 && args[1].is_string())
                                   ? args[1].GetString()
                                   : "new-tab";
    const std::string custom_title =
        (args.size() >= 3 && args[2].is_string())
            ? std::string(base::TrimWhitespaceASCII(args[2].GetString(),
                                                    base::TRIM_ALL))
            : "";
    const std::string resolved = ResolveUrlOrSearch(raw);
    if (!resolved.empty()) {
      if (target == "split-right") {
        OpenSplitView(resolved, custom_title);
      } else if (target == "current-tab") {
        if (auto* wc = GetFocusedTabWebContents()) {
          const GURL dest_gurl(resolved);
          const content::StoragePartitionConfig expected_sp =
              IsInternalBrowserScheme(dest_gurl)
                  ? content::StoragePartitionConfig::CreateDefault(
                        browser_view_->GetProfile())
                  : GetStoragePartitionConfigForSpace(active_space_id_);
          const bool partition_matches =
              wc->GetSiteInstance() != nullptr &&
              wc->GetSiteInstance()
                      ->GetSecurityPrincipal()
                      .GetStoragePartitionConfig() == expected_sp;
          if (partition_matches) {
            if (!custom_title.empty()) {
              if (auto* cur_t = FindTabByWebContents(wc)) {
                cur_t->custom_title = custom_title;
                SchedulePersistSession();
                ScheduleSnapshotBroadcast();
              }
            }
            content::NavigationController::LoadURLParams params{dest_gurl};
            params.transition_type = ui::PAGE_TRANSITION_TYPED;
            wc->GetController().LoadURLWithParams(params);
          } else {
            // Never load chrome:// inside a fixed Space partition or load a
            // web URL on the default partition inside an isolated Space.
            // Re-home the tab in place so Split View, Pinned/Favorite identity,
            // and Space isolation are preserved cleanly.
            if (auto* old_t = FindTabByWebContents(wc)) {
              if (!custom_title.empty()) {
                old_t->custom_title = custom_title;
              }
              RehomeTabToSpacePartition(old_t->id, resolved);
            } else {
              CreateOrNavigateTab(resolved, "today", "", "", custom_title,
                                  false, false, true, active_space_id_,
                                  custom_title);
            }
          }
        } else {
          CreateOrNavigateTab(resolved, "today", "", "", custom_title, false,
                              false, true, "", custom_title);
        }
      } else {
        const bool activate = (target != "background-tab");
        CreateOrNavigateTab(resolved, "today", "", "", custom_title, false,
                            false, activate, "", custom_title);
      }
    }
    DismissOverlay();
    reply_ok();
    return;
  }

  if (channel == "velvy:activate-tab" && !args.empty() && args[0].is_string()) {
    if (auto* t = FindTabById(args[0].GetString())) {
      content::WebContents* old_right_wc = nullptr;
      if (!is_private_window_ && !t->space_id.empty() &&
          t->space_id != active_space_id_) {
        CleanupTransientUiForSpaceChange(&old_right_wc);
        active_space_id_ = t->space_id;
        store->mutable_config().Set("activeSpaceId", active_space_id_);
        store->Save();
      }
      WakeTab(*t, true);
      if (old_right_wc && !old_right_wc->IsBeingDestroyed() &&
          old_right_wc != GetActiveTabWebContents() &&
          old_right_wc != GetSplitRightTabWebContents() &&
          old_right_wc->GetVisibility() != content::Visibility::HIDDEN) {
        old_right_wc->UpdateWebContentsVisibility(content::Visibility::HIDDEN);
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:close-tab" && !args.empty() && args[0].is_string()) {
    CloseTabById(args[0].GetString());
    reply_ok();
    return;
  }

  if (channel == "velvy:reopen-closed-tab") {
    std::string sp = (!args.empty() && args[0].is_string())
                         ? args[0].GetString()
                         : active_space_id_;
    ReopenClosedTab(sp);
    reply_ok();
    return;
  }

  if (channel == "velvy:clear-today-tabs") {
    std::string sp_id = (!args.empty() && args[0].is_string())
                            ? args[0].GetString()
                            : active_space_id_;
    std::string active_id = space_active_tab_id_[sp_id];
    std::string split_id = space_split_right_tab_id_[sp_id];
    std::vector<std::string> to_close;
    for (const auto& t : tabs_) {
      if (t->space_id == sp_id && t->kind == "today" && t->id != active_id &&
          t->id != split_id) {
        to_close.push_back(t->id);
      }
    }
    for (const auto& id : to_close) {
      CloseTabById(id);
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:sleep-tab" && !args.empty() && args[0].is_string()) {
    SleepTab(args[0].GetString());
    reply_ok();
    return;
  }

  if (channel == "velvy:duplicate-tab" && !args.empty() && args[0].is_string()) {
    if (auto* t = FindTabById(args[0].GetString())) {
      CreateOrNavigateTab(t->url, "today", "", "", t->title, t->app_mode, false,
                          true, t->space_id);
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:move-tab-to-space" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    MoveTabToSpace(args[0].GetString(), args[1].GetString());
    reply_ok();
    return;
  }

  if (channel == "velvy:reorder-today-tabs" && args.size() >= 3 &&
      args[0].is_string() && args[1].is_string() && args[2].is_string()) {
    const std::string from_id = args[1].GetString();
    const std::string to_id = args[2].GetString();
    int from_idx = -1;
    int to_idx = -1;
    for (size_t i = 0; i < tabs_.size(); ++i) {
      if (tabs_[i]->id == from_id) from_idx = static_cast<int>(i);
      if (tabs_[i]->id == to_id) to_idx = static_cast<int>(i);
    }
    if (from_idx >= 0 && to_idx >= 0 && from_idx != to_idx) {
      auto moved = std::move(tabs_[from_idx]);
      tabs_.erase(tabs_.begin() + from_idx);
      tabs_.insert(tabs_.begin() + to_idx, std::move(moved));
      SchedulePersistSession();
      ScheduleSnapshotBroadcast();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:rename-tab" && args.size() >= 2 && args[0].is_string() &&
      args[1].is_string()) {
    if (auto* t = FindTabById(args[0].GetString())) {
      t->custom_title =
          std::string(base::TrimWhitespaceASCII(args[1].GetString(), base::TRIM_ALL));
      if (!t->pinned_id.empty()) {
        if (auto* sp = FindSpaceDict(store->mutable_config(), t->space_id)) {
          if (auto* pd = FindPinnedTabDictMutable(*sp, t->pinned_id)) {
            if (t->custom_title.empty()) pd->Remove("customTitle");
            else pd->Set("customTitle", t->custom_title);
            store->Save();
          }
        }
      }
      SchedulePersistSession();
      ScheduleSnapshotBroadcast();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:toggle-mute-tab") {
    std::string tid = (!args.empty() && args[0].is_string())
                          ? args[0].GetString()
                          : (GetFocusedTab() ? GetFocusedTab()->id : "");
    if (auto* t = FindTabById(tid); t && t->web_contents) {
      t->web_contents->SetAudioMuted(!t->web_contents->IsAudioMuted());
      ScheduleSnapshotBroadcast();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:toggle-app-mode") {
    std::string tid = (!args.empty() && args[0].is_string())
                          ? args[0].GetString()
                          : (GetFocusedTab() ? GetFocusedTab()->id : "");
    if (auto* t = FindTabById(tid)) {
      t->app_mode = !t->app_mode;
      // Persist appMode on the matching Favorite
      if (!t->favorite_id.empty()) {
        if (auto* sp = FindSpaceDict(store->mutable_config(), t->space_id)) {
          if (auto* favs = sp->FindList("favorites")) {
            for (auto& item : *favs) {
              if (!item.is_dict()) continue;
              auto& fd = item.GetDict();
              if (const std::string* fid = fd.FindString("id");
                  fid && *fid == t->favorite_id) {
                fd.Set("appMode", t->app_mode);
                store->Save();
                break;
              }
            }
          }
        }
      }
      if (!overlay_state_.has_value() && !glance_active_ &&
          t == GetFocusedTab() && t->web_contents) {
        FocusTabWebContents(t->web_contents);
      }
      SchedulePersistSession();
      ScheduleSnapshotBroadcast();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:toggle-keep-alive" && !args.empty() &&
      args[0].is_string()) {
    if (auto* t = FindTabById(args[0].GetString())) {
      t->keep_alive = !t->keep_alive;
      SchedulePersistSession();
      ScheduleSnapshotBroadcast();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:go-back") {
    content::WebContents* wc = (!args.empty() && args[0].is_string())
                                   ? (FindTabById(args[0].GetString())
                                          ? FindTabById(args[0].GetString())->web_contents.get()
                                          : nullptr)
                                   : GetFocusedTabWebContents();
    if (wc && wc->GetController().CanGoBack()) {
      wc->GetController().GoBack();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:go-forward") {
    content::WebContents* wc = (!args.empty() && args[0].is_string())
                                   ? (FindTabById(args[0].GetString())
                                          ? FindTabById(args[0].GetString())->web_contents.get()
                                          : nullptr)
                                   : GetFocusedTabWebContents();
    if (wc && wc->GetController().CanGoForward()) {
      wc->GetController().GoForward();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:reload-tab") {
    std::string tid = (!args.empty() && args[0].is_string())
                          ? args[0].GetString()
                          : (GetFocusedTab() ? GetFocusedTab()->id : "");
    bool hard = (args.size() >= 2 && args[1].is_bool() && args[1].GetBool());
    if (auto* t = FindTabById(tid); t && t->web_contents) {
      t->web_contents->GetController().Reload(
          hard ? content::ReloadType::BYPASSING_CACHE
               : content::ReloadType::NORMAL,
          true);
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:stop-tab") {
    std::string tid = (!args.empty() && args[0].is_string())
                          ? args[0].GetString()
                          : (GetFocusedTab() ? GetFocusedTab()->id : "");
    if (auto* t = FindTabById(tid); t && t->web_contents) {
      t->web_contents->Stop();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:print-page" || channel == "velvy:save-page-as-pdf") {
    chrome::Print(browser_view_->browser());
    reply_ok();
    return;
  }

  if (channel == "velvy:set-zoom" && !args.empty() &&
      (args[0].is_double() || args[0].is_int())) {
    double factor = std::clamp(args[0].GetDouble(), 0.25, 5.0);
    std::string tid = (args.size() >= 2 && args[1].is_string())
                          ? args[1].GetString()
                          : (GetFocusedTab() ? GetFocusedTab()->id : "");
    if (auto* t = FindTabById(tid); t && t->web_contents) {
      if (auto* zc = zoom::ZoomController::FromWebContents(t->web_contents)) {
        zc->SetZoomLevel(blink::ZoomFactorToZoomLevel(factor));
        ScheduleSnapshotBroadcast();
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:open-devtools") {
    DevToolsWindow::ToggleDevToolsWindow(browser_view_->browser(),
                                         DevToolsToggleAction::Toggle());
    reply_ok();
    return;
  }

  if (channel == "velvy:copy-current-url") {
    if (auto* wc = GetFocusedTabWebContents()) {
      CopyTextToClipboard(wc->GetVisibleURL().spec(), false);
    }
    reply_ok();
    return;
  }

  // ---- Sidebar & Resize ----
  if (channel == "velvy:toggle-sidebar") {
    ToggleSidebar();
    reply_ok();
    return;
  }

  if (channel == "velvy:set-sidebar-width" && !args.empty() &&
      (args[0].is_int() || args[0].is_double())) {
    int w = std::clamp(static_cast<int>(args[0].GetDouble()), 190, 400);
    if (store->config().FindInt("sidebarWidth").value_or(248) != w) {
      store->mutable_config().Set("sidebarWidth", w);
      if (dragging_resize_.empty()) {
        store->Save();
      }
      LayoutBrowserView();
      ScheduleSnapshotBroadcast();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:set-sidebar-peek" && !args.empty() &&
      args[0].is_bool()) {
    SetSidebarPeek(args[0].GetBool());
    reply_ok();
    return;
  }

  if (channel == "velvy:begin-resize-drag" && !args.empty() &&
      args[0].is_string()) {
    const std::string mode = args[0].GetString();
    if (mode == "split" && (sidebar_peeking_ || sidebar_peek_closing_)) {
      sidebar_peeking_ = false;
      sidebar_peek_closing_ = false;
      peek_close_timer_.Stop();
      hover_leave_since_.reset();
    } else if (mode == "sidebar" && sidebar_peeking_) {
      // Keep the floating Hover-to-Peek Sidebar visible while resizing its width.
      sidebar_peek_closing_ = false;
      peek_close_timer_.Stop();
      hover_leave_since_.reset();
    }
    dragging_resize_ = mode;
    LayoutBrowserView();
    BroadcastSnapshotNow();
    reply_ok();
    return;
  }

  if (channel == "velvy:end-resize-drag") {
    const bool was_sidebar = (dragging_resize_ == "sidebar");
    const bool was_split = (dragging_resize_ == "split");
    dragging_resize_.clear();
    if (was_sidebar) {
      store->Save();
    }
    if (was_split) {
      SchedulePersistSession();
    }
    LayoutBrowserView();
    BroadcastSnapshotNow();
    reply_ok();
    return;
  }

  // ---- Overlay & Tab Switcher ----
  if (channel == "velvy:show-overlay") {
    if (!args.empty() && args[0].is_dict()) {
      base::DictValue ov = args[0].GetDict().Clone();
      if (const std::string* t = ov.FindString("type");
          t && (*t == "command-bar" || *t == "find") &&
          !ov.FindInt("openNonce").has_value()) {
        ov.Set("openNonce", static_cast<int>(++overlay_open_nonce_));
      }
      ShowOverlayState(std::move(ov));
    } else {
      DismissOverlay();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:hide-overlay") {
    DismissOverlay();
    reply_ok();
    return;
  }

  if (channel == "velvy:set-tab-switcher-index" && !args.empty() &&
      args[0].is_int() && overlay_state_.has_value()) {
    overlay_state_->Set("selectedIndex", args[0].GetInt());
    ScheduleSnapshotBroadcast();
    reply_ok();
    return;
  }

  if (channel == "velvy:commit-tab-switcher") {
    std::optional<int> idx;
    if (!args.empty() && args[0].is_int()) {
      idx = args[0].GetInt();
    }
    bool in_split = (args.size() >= 2 && args[1].is_bool() && args[1].GetBool());
    CommitTabSwitcher(idx, in_split);
    reply_ok();
    return;
  }

  // ---- Glance ----
  if (channel == "velvy:open-glance" && !args.empty() && args[0].is_string()) {
    OpenGlance(args[0].GetString());
    reply_ok();
    return;
  }
  if (channel == "velvy:close-glance") {
    CloseGlance();
    reply_ok();
    return;
  }
  if (channel == "velvy:expand-glance") {
    bool in_split = (!args.empty() && args[0].is_bool() && args[0].GetBool());
    std::string url = glance_url_;
    std::string sp = !glance_space_id_.empty() ? glance_space_id_ : active_space_id_;
    CloseGlance();
    if (!url.empty()) {
      if (in_split) {
        if (!is_private_window_ && !sp.empty() && sp != active_space_id_) {
          SwitchToSpace(sp, /*broadcast_all=*/false);
        }
        OpenSplitView(url);
      } else {
        CreateOrNavigateTab(url, "today", "", "", "", false, false, true, sp);
      }
    }
    reply_ok();
    return;
  }
  if (channel == "velvy:glance-go-back" && glance_contents_) {
    if (glance_contents_->GetController().CanGoBack()) {
      glance_contents_->GetController().GoBack();
    }
    reply_ok();
    return;
  }
  if (channel == "velvy:glance-go-forward" && glance_contents_) {
    if (glance_contents_->GetController().CanGoForward()) {
      glance_contents_->GetController().GoForward();
    }
    reply_ok();
    return;
  }
  if (channel == "velvy:glance-reload" && glance_contents_) {
    bool hard = (!args.empty() && args[0].is_bool() && args[0].GetBool());
    glance_contents_->GetController().Reload(
        hard ? content::ReloadType::BYPASSING_CACHE
             : content::ReloadType::NORMAL,
        true);
    reply_ok();
    return;
  }
  if (channel == "velvy:glance-stop" && glance_contents_) {
    glance_contents_->Stop();
    reply_ok();
    return;
  }
  if (channel == "velvy:glance-toggle-mute" && glance_contents_) {
    glance_contents_->SetAudioMuted(!glance_contents_->IsAudioMuted());
    ScheduleSnapshotBroadcast();
    reply_ok();
    return;
  }
  if (channel == "velvy:glance-copy-url" && !glance_url_.empty()) {
    CopyTextToClipboard(glance_url_, false);
    reply_ok();
    return;
  }

  // ---- Find in Page ----
  if (channel == "velvy:find-in-page" && !args.empty() && args[0].is_string()) {
    const std::string query = args[0].GetString();
    if (overlay_state_.has_value() && overlay_state_->FindString("type") &&
        *overlay_state_->FindString("type") == "find") {
      overlay_state_->Set("query", query);
    }
    if (auto* wc = GetFocusedTabWebContents()) {
      if (auto* finder = find_in_page::FindTabHelper::FromWebContents(wc)) {
        if (query.empty()) {
          finder->StopFinding(find_in_page::SelectionAction::kClear);
          if (overlay_state_.has_value() &&
              overlay_state_->FindString("type") &&
              *overlay_state_->FindString("type") == "find") {
            overlay_state_->Set("activeMatchOrdinal", 0);
            overlay_state_->Set("matches", 0);
            ScheduleSnapshotBroadcast();
          }
        } else {
          SetObservedFindHelper(finder);
          bool forward =
              (args.size() >= 2 && args[1].is_bool()) ? args[1].GetBool() : true;
          bool find_next =
              (args.size() >= 3 && args[2].is_bool()) ? args[2].GetBool() : false;
          finder->StartFinding(base::UTF8ToUTF16(query), forward, false,
                               /*find_match=*/true, /*scroll_to_match=*/true);
          (void)find_next;
        }
      }
    }
    reply_ok();
    return;
  }
  if (channel == "velvy:stop-find") {
    if (observed_find_helper_) {
      observed_find_helper_->StopFinding(find_in_page::SelectionAction::kClear);
    } else if (auto* wc = GetFocusedTabWebContents()) {
      if (auto* finder = find_in_page::FindTabHelper::FromWebContents(wc)) {
        finder->StopFinding(find_in_page::SelectionAction::kClear);
      }
    }
    SetObservedFindHelper(nullptr);
    DismissOverlay();
    reply_ok();
    return;
  }

  // ---- History ----
  if (channel == "velvy:get-history") {
    std::string q =
        (!args.empty() && args[0].is_string()) ? args[0].GetString() : "";
    int lim = (args.size() >= 2 && args[1].is_int()) ? args[1].GetInt() : 300;
    base::DictValue res = store->QueryHistory(q, lim);
    if (auto* entries = res.FindList("entries")) {
      for (auto& e : *entries) {
        if (e.is_dict()) SanitizeIconField(e.GetDict(), "favicon", "url");
      }
    }
    reply_ok(base::Value(std::move(res)));
    return;
  }
  if (channel == "velvy:delete-history-entry" && !args.empty() &&
      args[0].is_string()) {
    store->DeleteHistoryEntry(args[0].GetString());
    reply_ok(base::Value(true));
    return;
  }
  if (channel == "velvy:clear-history" && !args.empty() && args[0].is_string()) {
    const std::string range = args[0].GetString();
    const int removed = store->ClearHistory(range);
    if (range == "all") {
      store->mutable_config().Set("recentUrls", base::ListValue());
      store->Save();
      BroadcastAllHosts();
    }
    base::DictValue res;
    res.Set("removed", removed);
    reply_ok(base::Value(std::move(res)));
    return;
  }

  // ---- Multi-Window & Private Windows ----
  if (channel == "velvy:new-window") {
    chrome::NewWindow(browser_view_->browser());
    reply_ok();
    return;
  }
  if (channel == "velvy:new-private-window") {
    chrome::NewIncognitoWindow(browser_view_->GetProfile());
    reply_ok();
    return;
  }

  // ---- Chrome Extensions & Native Chrome Web Store ----
  if (channel == "velvy:open-web-store") {
    CreateOrNavigateTab("https://chromewebstore.google.com/", "today", "", "",
                        "Chrome Web Store", false, false, true);
    DismissOverlay();
    reply_ok();
    return;
  }
  if (channel == "velvy:toggle-extension" && !args.empty() &&
      args[0].is_string()) {
    const std::string ext_id = args[0].GetString();
    Profile* profile = browser_view_->GetProfile();
    auto* registry = extensions::ExtensionRegistry::Get(profile);
    auto* registrar = extensions::ExtensionRegistrar::Get(profile);
    if (registry && registrar) {
      bool currently_enabled = registry->enabled_extensions().Contains(ext_id);
      if (currently_enabled) {
        registrar->DisableExtension(
            ext_id, {extensions::disable_reason::DISABLE_USER_ACTION});
      } else {
        if (const auto* disabled_ext =
                registry->disabled_extensions().GetByID(ext_id);
            disabled_ext &&
            disabled_ext->location() ==
                extensions::mojom::ManifestLocation::kUnpacked) {
          if (PrefService* prefs = profile->GetPrefs();
              prefs && prefs->FindPreference("extensions.ui.developer_mode")) {
            prefs->SetBoolean("extensions.ui.developer_mode", true);
          }
        }
        registrar->EnableExtension(ext_id);
      }
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }
  if (channel == "velvy:uninstall-extension" && !args.empty() &&
      args[0].is_string()) {
    if (auto* registrar =
            extensions::ExtensionRegistrar::Get(browser_view_->GetProfile())) {
      registrar->UninstallExtension(
          args[0].GetString(), extensions::UNINSTALL_REASON_USER_INITIATED,
          nullptr);
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }
  if (channel == "velvy:open-extension-options" && !args.empty() &&
      args[0].is_string()) {
    Profile* profile = browser_view_->GetProfile();
    if (auto* registry = extensions::ExtensionRegistry::Get(profile)) {
      if (const auto* ext = registry->enabled_extensions().GetByID(
              args[0].GetString())) {
        GURL opt = extensions::OptionsPageInfo::GetOptionsPage(ext);
        if (opt.is_valid()) {
          CreateOrNavigateTab(opt.spec(), "today", "", "", ext->name(), false,
                              false, true);
          DismissOverlay();
        }
      }
    }
    reply_ok();
    return;
  }
  if (channel == "velvy:toggle-extension-pin" && !args.empty() &&
      args[0].is_string()) {
    ToggleExtensionPin(args[0].GetString());
    reply_ok();
    return;
  }
  if (channel == "velvy:trigger-extension-action" && !args.empty() &&
      args[0].is_string()) {
    std::optional<gfx::Rect> anchor;
    if (args.size() >= 2 && args[1].is_dict()) {
      const auto& ad = args[1].GetDict();
      int ax = static_cast<int>(std::round(ad.FindDouble("x").value_or(0)));
      int ay = static_cast<int>(std::round(ad.FindDouble("y").value_or(0)));
      int aw = static_cast<int>(std::round(ad.FindDouble("width").value_or(24)));
      int ah = static_cast<int>(std::round(ad.FindDouble("height").value_or(24)));
      if (aw > 0 && ah > 0) {
        anchor = gfx::Rect(ax, ay, aw, ah);
      }
    }
    const bool inspect =
        args.size() >= 3 && args[2].is_bool() && args[2].GetBool();
    reply_ok(base::Value(
        TriggerExtensionAction(args[0].GetString(), anchor, inspect)));
    return;
  }
  if (channel == "velvy:show-extension-menu" && !args.empty() &&
      args[0].is_string()) {
    ShowExtensionContextMenu(args[0].GetString());
    reply_ok();
    return;
  }
  if (channel == "velvy:update-extensions") {
    Profile* profile = browser_view_->GetProfile()
                           ? browser_view_->GetProfile()->GetOriginalProfile()
                           : nullptr;
    if (profile && !profile->ShutdownStarted()) {
      if (auto* updater = extensions::ExtensionUpdater::Get(profile);
          updater && updater->enabled()) {
        extensions::ExtensionUpdater::CheckParams params;
        params.install_immediately = true;
        params.fetch_priority = extensions::DownloadFetchPriority::kForeground;
        params.callback = base::BindOnce(
            [](base::WeakPtr<VelvyBrowserHost> self, VelvyWebUIHandler* h,
               int cid) {
              if (!self) return;
              BroadcastAllHosts();
              if (self->ui_handlers_.count(h)) {
                h->ResolveCall(cid, true, base::Value());
              }
            },
            weak_factory_.GetWeakPtr(), handler, call_id);
        updater->CheckNow(std::move(params));
        return;
      }
    }
    reply_ok();
    return;
  }
  if (channel == "velvy:install-extension-id") {
    base::DictValue res;
    std::string raw =
        (!args.empty() && args[0].is_string()) ? args[0].GetString() : "";
    std::string ext_id = ExtractWebStoreExtensionId(raw);
    if (ext_id.empty()) {
      res.Set("ok", false);
      res.Set("error",
              "Enter a valid 32-character Chrome Web Store Extension ID or URL.");
      reply_ok(base::Value(std::move(res)));
      return;
    }
    CreateOrNavigateTab("https://chromewebstore.google.com/detail/" + ext_id,
                        "today", "", "", "Chrome Web Store", false, false,
                        true);
    DismissOverlay();
    res.Set("ok", true);
    res.Set("id", ext_id);
    res.Set("name", ext_id);
    reply_ok(base::Value(std::move(res)));
    return;
  }
  if (channel == "velvy:install-unpacked-extension") {
    std::string dir_str;
    if (!args.empty() && args[0].is_string()) {
      dir_str = args[0].GetString();
    }
    if (dir_str.empty()) {
      dir_str =
          PickDirectoryDialog("Select Unpacked Chrome Extension Folder", "");
    }
    if (dir_str.empty()) {
      base::DictValue res;
      res.Set("ok", false);
      res.Set("error", "Cancelled.");
      reply_ok(base::Value(std::move(res)));
      return;
    }
    base::FilePath ext_dir(dir_str);
    if (!base::PathExists(ext_dir.Append("manifest.json"))) {
      base::DictValue res;
      res.Set("ok", false);
      res.Set("error",
              "Selected folder does not contain a manifest.json file.");
      reply_ok(base::Value(std::move(res)));
      return;
    }
    Profile* profile = browser_view_->GetProfile();
    if (!profile || is_private_window_) {
      base::DictValue res;
      res.Set("ok", false);
      res.Set("error", "Extensions cannot be loaded in a Private window.");
      reply_ok(base::Value(std::move(res)));
      return;
    }
    // Enable Chromium Extensions Developer Mode so unpacked local extensions
    // activate immediately instead of being disabled with
    // DISABLE_UNSUPPORTED_DEVELOPER_EXTENSION.
    if (PrefService* prefs = profile->GetPrefs();
        prefs && prefs->FindPreference("extensions.ui.developer_mode")) {
      prefs->SetBoolean("extensions.ui.developer_mode", true);
    }
    auto installer = extensions::UnpackedInstaller::Create(profile);
    installer->set_be_noisy_on_failure(false);
    installer->set_completion_callback(base::BindOnce(
        [](base::WeakPtr<VelvyBrowserHost> weak_self,
           VelvyWebUIHandler* ui_handler, int cid,
           const extensions::Extension* ext, const base::FilePath&,
           const std::u16string& err_u16) {
          if (!weak_self) return;
          base::DictValue res;
          if (ext) {
            res.Set("ok", true);
            res.Set("id", ext->id());
            res.Set("name", ext->name());
            weak_self->extension_icon_cache_.erase(ext->id());
            BroadcastAllHosts();
          } else {
            res.Set("ok", false);
            std::string err = base::UTF16ToUTF8(err_u16);
            res.Set("error",
                    err.empty() ? "Failed to load unpacked extension." : err);
          }
          if (weak_self->ui_handlers_.count(ui_handler)) {
            ui_handler->ResolveCall(cid, true, base::Value(std::move(res)));
          }
        },
        weak_factory_.GetWeakPtr(), handler, call_id));
    installer->Load(ext_dir);
    return;
  }

  // ---- Downloads ----
  if ((channel == "velvy:open-download" || channel == "velvy:reveal-download" ||
       channel == "velvy:cancel-download") &&
      !args.empty() && args[0].is_string()) {
    uint32_t target_id = 0;
    if (base::StringToUint(args[0].GetString(), &target_id) &&
        browser_view_->GetProfile() &&
        browser_view_->GetProfile()->GetDownloadManager()) {
      if (auto* item = browser_view_->GetProfile()
                           ->GetDownloadManager()
                           ->GetDownload(target_id)) {
        if (channel == "velvy:cancel-download") item->Cancel(true);
        else if (channel == "velvy:open-download") OpenPathInSystem(item->GetTargetFilePath());
        else if (channel == "velvy:reveal-download") RevealPathInFinder(item->GetTargetFilePath());
        ScheduleSnapshotBroadcast();
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:clear-downloads") {
    if (browser_view_->GetProfile() &&
        browser_view_->GetProfile()->GetDownloadManager()) {
      content::DownloadManager::DownloadVector items;
      browser_view_->GetProfile()->GetDownloadManager()->GetAllDownloads(&items);
      for (auto& item : items) {
        if (item->GetState() != download::DownloadItem::IN_PROGRESS) {
          item->Remove();
        }
      }
      ScheduleSnapshotBroadcast();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:choose-download-dir") {
    std::string chosen = PickDirectoryDialog(
        "Choose Download Folder", GetDefaultDownloadsDir().value());
    base::DictValue res;
    if (!chosen.empty()) {
      store->mutable_config().Set("downloadDir", chosen);
      store->Save();
      BroadcastAllHosts();
      res.Set("ok", true);
      res.Set("downloadDir", chosen);
    } else {
      res.Set("ok", false);
      res.Set("cancelled", true);
    }
    reply_ok(base::Value(std::move(res)));
    return;
  }

  // ---- Ad Blocker, Page Zapper, Certs & Site Permissions ----
  if (channel == "velvy:adblocker-update-config" && !args.empty() &&
      args[0].is_dict()) {
    if (auto* ab = store->mutable_config().FindDict("adBlocker")) {
      for (auto [k, v] : args[0].GetDict()) {
        ab->Set(k, v.Clone());
      }
      store->Save();
      for (auto& t : tabs_) {
        if (t->web_contents && !t->is_sleeping) {
          VelvyAdBlocker::GetInstance()->ApplyCosmetics(t->web_contents,
                                                        GURL(t->url));
        }
      }
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:adblocker-toggle-host" && !args.empty() &&
      args[0].is_string()) {
    const std::string host = NormalizeHost(args[0].GetString());
    if (!host.empty() && !is_private_window_) {
      if (auto* ab = store->mutable_config().FindDict("adBlocker")) {
        if (auto* list = ab->FindList("disabledHosts")) {
          if (ListContainsString(list, host)) ListRemoveString(*list, host);
          else ListAddUniqueString(*list, host);
          store->Save();
          for (auto& t : tabs_) {
            if (t->web_contents && !t->is_sleeping &&
                NormalizeHost(t->url) == host) {
              VelvyAdBlocker::GetInstance()->ApplyCosmetics(t->web_contents,
                                                            GURL(t->url));
              t->web_contents->GetController().Reload(
                  content::ReloadType::NORMAL, true);
            }
          }
          BroadcastAllHosts();
        }
      }
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:adblocker-update-lists") {
    auto* factory = browser_view_->GetProfile()
                        ->GetDefaultStoragePartition()
                        ->GetURLLoaderFactoryForBrowserProcess()
                        .get();
    VelvyAdBlocker::GetInstance()->UpdateFilterLists(
        factory, base::BindOnce([]() { VelvyBrowserHost::BroadcastAllHosts(); }));
    BroadcastAllHosts();
    reply_ok();
    return;
  }

  if (channel == "velvy:start-element-picker") {
    DismissOverlay();
    StartElementPickerOnFocusedTab();
    reply_ok();
    return;
  }

  if (channel == "velvy:remove-page-selector" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    const std::string host = NormalizeHost(args[0].GetString());
    const std::string sel = args[1].GetString();
    if (auto* mods = store->mutable_config().FindList("pageModifications")) {
      for (auto& m : *mods) {
        if (m.is_dict() && m.GetDict().FindString("host") &&
            *m.GetDict().FindString("host") == host) {
          if (auto* sels = m.GetDict().FindList("selectors")) {
            ListRemoveString(*sels, sel);
          }
        }
      }
      mods->EraseIf([](const base::Value& v) {
        return v.is_dict() && (!v.GetDict().FindList("selectors") ||
                               v.GetDict().FindList("selectors")->empty());
      });
      store->Save();
      ApplyPageModificationsToAllTabs();
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:clear-page-modifications" && !args.empty() &&
      args[0].is_string()) {
    ClearPageModificationsForHost(args[0].GetString());
    reply_ok();
    return;
  }

  if (channel == "velvy:respond-cert-prompt" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    const std::string req_id = args[0].GetString();
    const std::string decision = args[1].GetString();
    auto it = pending_cert_prompts_.find(req_id);
    if (it != pending_cert_prompts_.end()) {
      auto prompt = std::move(it->second);
      pending_cert_prompts_.erase(it);
      if (decision == "trust-permanent" && !is_private_window_) {
        if (auto* certs = store->mutable_config().FindList("trustedCerts")) {
          certs->EraseIf([&prompt](const base::Value& v) {
            return v.is_dict() && v.GetDict().FindString("host") &&
                   *v.GetDict().FindString("host") == prompt.host;
          });
          base::DictValue rule;
          rule.Set("host", prompt.host);
          rule.Set("fingerprint", prompt.fingerprint);
          rule.Set("issuerName", prompt.issuer_name);
          rule.Set("subjectName", prompt.subject_name);
          rule.Set("validExpiry", prompt.valid_expiry);
          rule.Set("trustedAt", VelvyConfigStore::CurrentIsoTimestamp());
          certs->Append(std::move(rule));
          store->Save();
        }
        if (prompt.callback) {
          std::move(prompt.callback)
              .Run(content::CERTIFICATE_REQUEST_RESULT_TYPE_CONTINUE);
        }
      } else if (decision == "trust-once") {
        session_trusted_certs_.insert(prompt.host + "|" + prompt.fingerprint);
        if (prompt.callback) {
          std::move(prompt.callback)
              .Run(content::CERTIFICATE_REQUEST_RESULT_TYPE_CONTINUE);
        }
      } else {
        if (prompt.callback) {
          std::move(prompt.callback)
              .Run(content::CERTIFICATE_REQUEST_RESULT_TYPE_DENY);
        }
      }
      DismissOverlay();
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:respond-auth-prompt" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_dict()) {
    const std::string req_id = args[0].GetString();
    const auto& payload = args[1].GetDict();
    auto it = pending_auth_prompts_.find(req_id);
    if (it != pending_auth_prompts_.end()) {
      auto prompt = std::move(it->second);
      pending_auth_prompts_.erase(it);
      if (payload.FindBool("cancelled").value_or(false)) {
        if (prompt.callback) std::move(prompt.callback).Run(std::nullopt);
      } else if (payload.FindBool("useSaved").value_or(false)) {
        auto matches = vault->FindForPageUrl(prompt.url);
        if (!matches.empty() && prompt.callback) {
          std::move(prompt.callback)
              .Run(net::AuthCredentials(base::UTF8ToUTF16(matches[0].username),
                                        base::UTF8ToUTF16(matches[0].password)));
        } else if (prompt.callback) {
          std::move(prompt.callback).Run(std::nullopt);
        }
      } else {
        std::string user =
            payload.FindString("username") ? *payload.FindString("username") : "";
        std::string pass =
            payload.FindString("password") ? *payload.FindString("password") : "";
        if (payload.FindBool("remember").value_or(false) && !is_private_window_ &&
            !vault->IsLocked() && !pass.empty()) {
          base::DictValue save_in;
          save_in.Set("urlOrHost", prompt.url);
          save_in.Set("username", user);
          save_in.Set("password", pass);
          save_in.Set("note", "HTTP Basic Auth");
          std::string err;
          vault->Upsert(save_in, &err);
        }
        if (prompt.callback) {
          std::move(prompt.callback)
              .Run(net::AuthCredentials(base::UTF8ToUTF16(user),
                                        base::UTF8ToUTF16(pass)));
        }
      }
      DismissOverlay();
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:respond-permission-prompt" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    const std::string req_id = args[0].GetString();
    const std::string decision = args[1].GetString();
    auto it = pending_permission_prompts_.find(req_id);
    if (it != pending_permission_prompts_.end()) {
      auto prompt = std::move(it->second);
      pending_permission_prompts_.erase(it);
      const bool allow =
          (decision == "allow-always" || decision == "allow-once");
      if ((decision == "allow-always" || decision == "deny-always") &&
          !(prompt.permission == "openExternal" && allow)) {
        SetSitePermissionRule(prompt.host, prompt.permission,
                              allow ? "allow" : "deny");
      }
      DismissOverlay();
      if (prompt.permission_delegate) {
        PromptOptions opts =
            prompt.uses_geo_options
                ? PromptOptions(GeolocationPromptOptions{
                      .selected_accuracy = GeolocationAccuracy::kPrecise})
                : PromptOptions(std::monostate());
        if (decision == "allow-always") {
          prompt.permission_delegate->Accept(opts);
        } else if (decision == "allow-once") {
          prompt.permission_delegate->AcceptThisTime(opts);
        } else if (decision == "deny-always") {
          prompt.permission_delegate->Deny(opts);
        } else {
          prompt.permission_delegate->Dismiss(opts);
        }
      } else if (prompt.media_callback) {
        if (allow && prompt.web_contents && prompt.media_request.has_value()) {
          MediaCaptureDevicesDispatcher::GetInstance()
              ->ProcessMediaAccessRequest(prompt.web_contents.get(),
                                          *prompt.media_request,
                                          std::move(prompt.media_callback),
                                          nullptr);
        } else {
          std::move(prompt.media_callback)
              .Run(blink::mojom::StreamDevicesSet(),
                   blink::mojom::MediaStreamRequestResult::PERMISSION_DENIED,
                   nullptr);
        }
      }
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:respond-extension-permission-prompt") {
    DismissOverlay();
    reply_ok();
    return;
  }

  if (channel == "velvy:respond-password-save-prompt" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_dict()) {
    const std::string req_id = args[0].GetString();
    const auto& payload = args[1].GetDict();
    const std::string action =
        payload.FindString("action") ? *payload.FindString("action") : "not-now";
    base::DictValue res;
    res.Set("ok", true);
    auto it = pending_password_saves_.find(req_id);
    if (it != pending_password_saves_.end()) {
      if (action == "save") {
        const PendingPasswordSave& pending = it->second;
        std::string user = payload.FindString("username")
                               ? *payload.FindString("username")
                               : pending.username;
        base::DictValue in;
        if (!pending.existing_id.empty()) in.Set("id", pending.existing_id);
        in.Set("urlOrHost", pending.origin);
        in.Set("username", user);
        in.Set("password", pending.password);
        std::string err;
        bool ok = vault->Upsert(in, &err);
        res.Set("ok", ok);
        if (!ok) {
          // Keep the pending password entry and modal open so the user can
          // unlock the vault or fix the error without losing the credential.
          res.Set("error", err);
          reply_ok(base::Value(std::move(res)));
          return;
        }
        pending_password_saves_.erase(it);
        RefreshInlinePasswordHelpers();
      } else {
        PendingPasswordSave pending = std::move(it->second);
        pending_password_saves_.erase(it);
        if (action == "never" && !is_private_window_) {
          if (auto* ignored =
                  store->mutable_config().FindList("ignoredPasswordHosts")) {
            ListAddUniqueString(*ignored, pending.host);
            store->Save();
          }
        }
      }
      DismissOverlay();
      BroadcastAllHosts();
    }
    reply_ok(base::Value(std::move(res)));
    return;
  }

  if (channel == "velvy:clear-site-data" && !args.empty() &&
      args[0].is_string()) {
    const std::string sp_id =
        (args.size() >= 2 && args[1].is_string() && !args[1].GetString().empty())
            ? args[1].GetString()
            : active_space_id_;
    ClearSiteBrowsingData(args[0].GetString(), sp_id);
    reply_ok();
    return;
  }

  if (channel == "velvy:clear-space-data" && args.size() >= 2 &&
      args[1].is_string()) {
    const std::string sp_id =
        args[0].is_string() && !args[0].GetString().empty()
            ? args[0].GetString()
            : active_space_id_;
    ClearStoragePartitionForSpace(sp_id, args[1].GetString());
    reply_ok();
    return;
  }

  if (channel == "velvy:revoke-trusted-cert" && !args.empty() &&
      args[0].is_string()) {
    const std::string host = NormalizeHost(args[0].GetString());
    if (auto* certs = store->mutable_config().FindList("trustedCerts")) {
      certs->EraseIf([&host](const base::Value& v) {
        return v.is_dict() && v.GetDict().FindString("host") &&
               *v.GetDict().FindString("host") == host;
      });
      store->Save();
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:set-site-permission" && args.size() >= 3 &&
      args[0].is_string() && args[1].is_string() && args[2].is_string()) {
    const std::string decision = args[2].GetString();
    if (decision == "allow" || decision == "deny") {
      SetSitePermissionRule(args[0].GetString(), args[1].GetString(), decision);
      BroadcastAllHosts();
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:revoke-site-permission" && args.size() >= 2 &&
      args[0].is_string() && args[1].is_string()) {
    RevokeSitePermissionRule(args[0].GetString(), args[1].GetString());
    BroadcastAllHosts();
    reply_ok();
    return;
  }

  if (channel == "velvy:reset-site-permissions" && !args.empty() &&
      args[0].is_string()) {
    ResetSitePermissionRules(args[0].GetString());
    BroadcastAllHosts();
    reply_ok();
    return;
  }

  // ---- Settings, Default Browser, Tech Stack & Updater ----
  if (channel == "velvy:update-settings" && !args.empty() && args[0].is_dict()) {
    const auto& patch = args[0].GetDict();
    auto& cfg = store->mutable_config();
    bool theme_changed = false;
    bool bezel_changed = false;
    bool peek_changed = false;
    bool scrollbars_changed = false;
    bool dns_changed = false;
    bool ad_blocker_changed = false;
    for (auto [k, v] : patch) {
      if ((k == "secureDns" || k == "adBlocker") && v.is_dict()) {
        base::DictValue* target_dict = cfg.EnsureDict(k);
        for (auto [sub_k, sub_v] : v.GetDict()) {
          target_dict->Set(sub_k, sub_v.Clone());
        }
      } else {
        cfg.Set(k, v.Clone());
      }
      if (k == "theme") theme_changed = true;
      if (k == "windowBezel" || k == "windowBezelWidth" ||
          k == "sidebarWidth" || k == "sidebarCollapsed") {
        bezel_changed = true;
      }
      if (k == "sidebarCollapsed" || k == "hoverPeekEnabled") {
        peek_changed = true;
      }
      if (k == "showScrollbars") scrollbars_changed = true;
      if (k == "secureDns") dns_changed = true;
      if (k == "adBlocker") ad_blocker_changed = true;
      if (k == "appIcon" && v.is_string()) {
        ApplyAppIcon(v.GetString(), GetBundleResourcesDir());
      }
    }
    store->Save();
    if (theme_changed) {
      for (VelvyBrowserHost* h : GetAllHosts()) {
        if (h && !h->is_destroying_) h->ApplyThemeAndWindowAppearance();
      }
    }
    if (peek_changed) {
      for (VelvyBrowserHost* h : GetAllHosts()) {
        if (h && !h->is_destroying_) h->SyncHoverPeekWatcher();
      }
    }
    if (bezel_changed) {
      for (VelvyBrowserHost* h : GetAllHosts()) {
        if (h && !h->is_destroying_) h->LayoutBrowserView();
      }
    }
    if (scrollbars_changed) {
      for (VelvyBrowserHost* h : GetAllHosts()) {
        if (h && !h->is_destroying_) h->ApplyScrollbarsToAllTabs();
      }
    }
    if (ad_blocker_changed) {
      auto* blocker = VelvyAdBlocker::GetInstance();
      for (VelvyBrowserHost* h : GetAllHosts()) {
        if (!h || h->is_destroying_) continue;
        for (const auto& t : h->tabs_) {
          if (t->web_contents && !t->is_sleeping) {
            blocker->ApplyCosmetics(t->web_contents,
                                    t->web_contents->GetLastCommittedURL());
          }
        }
        if (h->glance_contents_) {
          blocker->ApplyCosmetics(h->glance_contents_.get(),
                                  h->glance_contents_->GetLastCommittedURL());
        }
      }
    }
    if (dns_changed) secure_dns_error_ = store->ApplySecureDnsToLocalState();
    BroadcastAllHosts();
    reply_ok();
    return;
  }

  if (channel == "velvy:set-default-browser") {
    bool ok = SetAsDefaultBrowser();
    BroadcastAllHosts();
    reply_ok(base::Value(ok));
    return;
  }

  if (channel == "velvy:check-app-update") {
    auto factory = browser_view_->GetProfile()
                       ->GetDefaultStoragePartition()
                       ->GetURLLoaderFactoryForBrowserProcess();
    VelvyUpdater::GetInstance()->CheckForUpdates(
        std::move(factory),
        base::BindOnce(
            [](base::WeakPtr<VelvyBrowserHost> self, VelvyWebUIHandler* h,
               int cid, base::DictValue state) {
              if (self && self->ui_handlers_.count(h)) {
                h->ResolveCall(cid, true, base::Value(std::move(state)));
              }
            },
            weak_factory_.GetWeakPtr(), handler, call_id));
    return;
  }

  if (channel == "velvy:select-local-app-update") {
    std::string picked;
    // Allow automated E2E tests to inject a temp-confined local update path
    // without blocking on NSOpenPanel.
    if (const char* env_path = std::getenv("VELVY_TEST_LOCAL_UPDATE_PATH");
        env_path && env_path[0] != '\0') {
      base::FilePath tmp_dir;
      if (base::GetTempDir(&tmp_dir)) {
        base::FilePath abs_tmp = base::MakeAbsoluteFilePath(tmp_dir);
        base::FilePath abs_cand =
            base::MakeAbsoluteFilePath(base::FilePath(env_path));
        if (!abs_tmp.empty() && !abs_cand.empty() &&
            (abs_cand == abs_tmp || abs_tmp.IsParent(abs_cand))) {
          picked = abs_cand.value();
        }
      }
    }
    if (picked.empty()) {
      picked = PickLocalUpdatePackageDialog();
    }
    if (picked.empty()) {
      reply_ok(base::Value(VelvyUpdater::GetInstance()->BuildStateDict()));
      return;
    }
    VelvyUpdater::GetInstance()->PrepareLocalUpdate(
        base::FilePath(picked),
        base::BindOnce(
            [](base::WeakPtr<VelvyBrowserHost> self, VelvyWebUIHandler* h,
               int cid, base::DictValue state) {
              if (self && self->ui_handlers_.count(h)) {
                h->ResolveCall(cid, true, base::Value(std::move(state)));
              }
            },
            weak_factory_.GetWeakPtr(), handler, call_id));
    return;
  }

  if (channel == "velvy:download-app-update") {
    auto factory = browser_view_->GetProfile()
                       ->GetDefaultStoragePartition()
                       ->GetURLLoaderFactoryForBrowserProcess();
    VelvyUpdater::GetInstance()->DownloadUpdate(
        std::move(factory),
        base::BindOnce(
            [](base::WeakPtr<VelvyBrowserHost> self, VelvyWebUIHandler* h,
               int cid, base::DictValue state) {
              if (self && self->ui_handlers_.count(h)) {
                h->ResolveCall(cid, true, base::Value(std::move(state)));
              }
            },
            weak_factory_.GetWeakPtr(), handler, call_id));
    return;
  }

  if (channel == "velvy:cancel-app-update") {
    reply_ok(base::Value(VelvyUpdater::GetInstance()->CancelDownload()));
    return;
  }

  if (channel == "velvy:install-app-update") {
    base::DictValue res =
        VelvyUpdater::GetInstance()->InstallDownloadedUpdate();
    bool ok = res.FindBool("ok").value_or(false);
    reply_ok(base::Value(std::move(res)));
    if (ok) {
      base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
          FROM_HERE, base::BindOnce(&chrome::AttemptExit),
          base::Milliseconds(200));
    }
    return;
  }

  if (channel == "velvy:open-update-release-page") {
    bool prefer_dmg = (!args.empty() && args[0].is_bool() && args[0].GetBool());
    OpenExternalUrl(VelvyUpdater::GetInstance()->GetReleasePageUrl(prefer_dmg));
    reply_ok();
    return;
  }

  if (channel == "velvy:check-tech-stack-updates") {
    auto factory = browser_view_->GetProfile()
                       ->GetDefaultStoragePartition()
                       ->GetURLLoaderFactoryForBrowserProcess();
    VelvyUpdater::GetInstance()->CheckTechStackUpdates(
        std::move(factory),
        base::BindOnce(
            [](base::WeakPtr<VelvyBrowserHost> self, VelvyWebUIHandler* h,
               int cid, base::DictValue res) {
              if (self && self->ui_handlers_.count(h)) {
                h->ResolveCall(cid, true, base::Value(std::move(res)));
              }
            },
            weak_factory_.GetWeakPtr(), handler, call_id));
    return;
  }

  if (channel == "velvy:toggle-block-new-tabs-host" && !args.empty() &&
      args[0].is_string()) {
    ToggleHostBlockNewTabs(args[0].GetString());
    reply_ok();
    return;
  }

  if (channel == "velvy:remove-block-new-tabs-host" && !args.empty() &&
      args[0].is_string()) {
    const std::string host = NormalizeHost(args[0].GetString());
    const std::string which = (args.size() >= 2 && args[1].is_string())
                                  ? args[1].GetString()
                                  : "blocked";
    if (is_private_window_) {
      if (which == "allowed") private_allow_new_tabs_hosts_.erase(host);
      else private_block_new_tabs_hosts_.erase(host);
    } else {
      auto* list = store->mutable_config().FindList(
          which == "allowed" ? "blockNewTabsAllowedHosts" : "blockNewTabsHosts");
      if (list) {
        ListRemoveString(*list, host);
        store->Save();
      }
    }
    BroadcastAllHosts();
    reply_ok();
    return;
  }

  if (channel == "velvy:clear-block-new-tabs-hosts") {
    const std::string which = (!args.empty() && args[0].is_string())
                                  ? args[0].GetString()
                                  : "blocked";
    if (is_private_window_) {
      if (which == "allowed") private_allow_new_tabs_hosts_.clear();
      else private_block_new_tabs_hosts_.clear();
    } else {
      store->mutable_config().Set(
          which == "allowed" ? "blockNewTabsAllowedHosts" : "blockNewTabsHosts",
          base::ListValue());
      store->Save();
    }
    BroadcastAllHosts();
    reply_ok();
    return;
  }

  if (channel == "velvy:set-recording-shortcut" && !args.empty() &&
      args[0].is_bool()) {
    shortcut_recording_ = args[0].GetBool();
    reply_ok();
    return;
  }

  if (channel == "velvy:open-config-file") {
    OpenPathInSystem(store->config_path());
    reply_ok();
    return;
  }

  if (channel == "velvy:fetch-search-suggestions") {
    std::string q =
        (!args.empty() && args[0].is_string()) ? args[0].GetString() : "";
    FetchSearchSuggestions(handler, call_id, q);
    return;
  }

  // ---- Inspect API (CDP Network: HTTP / WebSocket / SSE) ----
  if (channel == "velvy:open-api-inspector") {
    std::string target_tab_id;
    if (!args.empty() && args[0].is_string()) {
      target_tab_id = args[0].GetString();
    }
    OpenApiInspectorForTabId(target_tab_id);
    reply_ok();
    return;
  }

  if (channel == "velvy:close-api-inspector") {
    const bool from_detached =
        api_inspector_detached_web_view_ &&
        handler->GetWebContents() ==
            api_inspector_detached_web_view_->web_contents();
    reply_ok();
    if (from_detached) {
      base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE, base::BindOnce(&VelvyBrowserHost::CloseApiInspector,
                                    weak_factory_.GetWeakPtr()));
    } else {
      CloseApiInspector();
    }
    return;
  }

  if (channel == "velvy:get-api-inspector-state") {
    reply_ok(api_inspector_ ? base::Value(api_inspector_->BuildStateDict())
                            : base::Value(base::DictValue()));
    return;
  }

  if (channel == "velvy:set-api-inspector-dock" && !args.empty() &&
      args[0].is_string()) {
    const std::string side = args[0].GetString();
    const bool from_detached =
        api_inspector_detached_web_view_ &&
        handler->GetWebContents() ==
            api_inspector_detached_web_view_->web_contents();
    reply_ok();
    if (from_detached && side != "detached") {
      base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE, base::BindOnce(&VelvyBrowserHost::SetApiInspectorDock,
                                    weak_factory_.GetWeakPtr(), side));
    } else {
      SetApiInspectorDock(side);
    }
    return;
  }

  if (channel == "velvy:set-api-inspector-size-ratio" && !args.empty()) {
    if (std::optional<double> ratio = args[0].GetIfDouble(); ratio.has_value()) {
      SetApiInspectorSizeRatio(*ratio);
    }
    reply_ok();
    return;
  }

  if (channel == "velvy:set-api-inspector-paused" && !args.empty() &&
      args[0].is_bool()) {
    if (api_inspector_) api_inspector_->SetPaused(args[0].GetBool());
    reply_ok();
    return;
  }

  if (channel == "velvy:set-api-inspector-preserve-log" && !args.empty() &&
      args[0].is_bool()) {
    if (api_inspector_) api_inspector_->SetPreserveLog(args[0].GetBool());
    reply_ok();
    return;
  }

  if (channel == "velvy:clear-api-inspector") {
    if (api_inspector_) api_inspector_->Clear();
    reply_ok();
    return;
  }

  if (channel == "velvy:get-api-inspector-response-body" && !args.empty() &&
      args[0].is_string()) {
    if (!api_inspector_) {
      base::DictValue err;
      err.Set("body", "");
      err.Set("base64Encoded", false);
      err.Set("error", "API Inspector is not open.");
      reply_ok(base::Value(std::move(err)));
      return;
    }
    api_inspector_->GetResponseBody(
        args[0].GetString(),
        base::BindOnce(
            [](base::WeakPtr<VelvyBrowserHost> self, VelvyWebUIHandler* h,
               int cid, base::DictValue res) {
              if (self && self->ui_handlers_.count(h)) {
                h->ResolveCall(cid, true, base::Value(std::move(res)));
              }
            },
            weak_factory_.GetWeakPtr(), handler, call_id));
    return;
  }

  // Graceful no-op fallback for remaining secondary channels.
  VLOG(1) << "[velvy-chromium] Unhandled channel (no-op): " << channel;
  reply_ok();
}

// ---------------------------------------------------------------------------
// Global Chromium Hooks, Ad Blocker, TLS/Auth/Permissions, Inline Autofill,
// Element Zapper, Link Hover Pill, Space Routing, Search Suggestions & Data
// ---------------------------------------------------------------------------

// static
VelvyBrowserHost* VelvyBrowserHost::FindHostForWebContents(
    content::WebContents* wc) {
  if (!wc) return nullptr;
  for (VelvyBrowserHost* host : GetAllHosts()) {
    if (host->FindTabByWebContents(wc) || host->glance_contents_.get() == wc) {
      return host;
    }
  }
  // Fallback to matching BrowserView TabStripModel for newly navigating tabs.
  for (VelvyBrowserHost* host : GetAllHosts()) {
    if (host->browser_view_ && host->browser_view_->browser() &&
        host->browser_view_->browser()
                ->GetTabStripModel()
                ->GetIndexOfWebContents(wc) != TabStripModel::kNoTab) {
      return host;
    }
  }
  return nullptr;
}

// static
void VelvyBrowserHost::EnsureGlobalHooksRegistered() {
  static bool registered = false;
  if (registered) return;
  registered = true;

  VelvyUpdater::GetInstance()->SetChangeObserver(
      base::BindRepeating(&VelvyBrowserHost::BroadcastAllHosts));

  VelvyAdBlocker::GetInstance()->SetBlockedNotifier(
      base::BindRepeating([](content::WebContents* wc) {
        if (auto* host = VelvyBrowserHost::FindHostForWebContents(wc)) {
          host->OnAdBlockedInWebContents(wc);
        }
      }));

  VelvyHooks::SetThrottleFactory(base::BindRepeating(
      [](const network::ResourceRequest& req,
         const base::RepeatingCallback<content::WebContents*()>& wc_getter) {
        return VelvyAdBlocker::GetInstance()->CreateThrottle(req, wc_getter);
      }));

  VelvyHooks::SetSubresourceProxyHandler(base::BindRepeating(
      [](content::RenderFrameHost* frame, const url::Origin& request_initiator,
         network::URLLoaderFactoryBuilder& factory_builder) {
        VelvyAdBlocker::GetInstance()->MaybeProxySubresourceFactory(
            frame, request_initiator, factory_builder);
      }));

  VelvyHooks::SetCertErrorHandler(base::BindRepeating(
      [](content::WebContents* wc, int cert_error, const net::SSLInfo& ssl_info,
         const GURL& request_url,
         base::OnceCallback<void(content::CertificateRequestResultType)>* cb) {
        if (auto* host = VelvyBrowserHost::FindHostForWebContents(wc)) {
          return host->HandleCertError(wc, cert_error, ssl_info, request_url,
                                       cb);
        }
        return false;
      }));

  VelvyHooks::SetLoginDelegateFactory(base::BindRepeating(
      [](const net::AuthChallengeInfo& auth_info, content::WebContents* wc,
         const GURL& url,
         content::LoginDelegate::LoginAuthRequiredCallback* cb)
          -> std::unique_ptr<content::LoginDelegate> {
        if (auto* host = VelvyBrowserHost::FindHostForWebContents(wc)) {
          return host->HandleHttpAuthRequest(auth_info, wc, url, cb);
        }
        return nullptr;
      }));

  VelvyHooks::SetTargetUrlHandler(base::BindRepeating(
      [](content::WebContents* source, const GURL& url) {
        if (auto* host = VelvyBrowserHost::FindHostForWebContents(source)) {
          host->OnLinkHoverTargetUrl(source, url);
        }
      }));

  VelvyHooks::SetMediaPermissionHandler(base::BindRepeating(
      [](content::WebContents* wc, const content::MediaStreamRequest& request,
         content::MediaResponseCallback* cb) {
        if (auto* host = VelvyBrowserHost::FindHostForWebContents(wc)) {
          return host->HandleMediaPermissionRequest(wc, request, cb);
        }
        return false;
      }));

  VelvyHooks::SetPermissionPromptFactory(base::BindRepeating(
      [](content::WebContents* wc,
         permissions::PermissionPrompt::Delegate* delegate)
          -> std::unique_ptr<permissions::PermissionPrompt> {
        if (auto* host = VelvyBrowserHost::FindHostForWebContents(wc)) {
          return host->CreateVelvyPermissionPrompt(wc, delegate);
        }
        return nullptr;
      }));

  VelvyHooks::SetContextMenuProvider(base::BindRepeating(
      [](content::WebContents* wc)
          -> std::vector<VelvyHooks::ContextMenuItem> {
        if (auto* host = VelvyBrowserHost::FindHostForWebContents(wc)) {
          return host->GetPageContextMenuItems(wc);
        }
        return {};
      }));

  VelvyHooks::SetPostInspectContextMenuProvider(base::BindRepeating(
      [](content::WebContents* wc)
          -> std::vector<VelvyHooks::ContextMenuItem> {
        if (auto* host = VelvyBrowserHost::FindHostForWebContents(wc)) {
          return host->GetPostInspectPageContextMenuItems(wc);
        }
        return {};
      }));

  VelvyHooks::SetContextMenuExecutor(base::BindRepeating(
      [](content::WebContents* wc, int command_id) {
        if (auto* host = VelvyBrowserHost::FindHostForWebContents(wc)) {
          host->ExecutePageContextMenuCommand(wc, command_id);
        }
      }));

  VelvyHooks::SetDevToolsRemoveElementHandler(base::BindRepeating(
      [](content::WebContents* inspected_wc, const std::string& selector,
         const std::string& frame_url) {
        if (!inspected_wc || selector.empty()) return;
        const GURL top_gurl =
            inspected_wc->GetPrimaryMainFrame()
                ? inspected_wc->GetPrimaryMainFrame()->GetLastCommittedURL()
                : inspected_wc->GetLastCommittedURL();
        const std::string top_url = top_gurl.spec();
        if (!top_gurl.is_valid() ||
            (!top_gurl.SchemeIs("http") && !top_gurl.SchemeIs("https"))) {
          return;
        }
        if (auto* host =
                VelvyBrowserHost::FindHostForWebContents(inspected_wc)) {
          // DevTools passes empty frame_url for main-frame nodes and non-empty
          // frame_url for same-origin or cross-origin subframes.
          const bool is_main_frame = frame_url.empty();
          host->AddPageModificationSelector(top_url, is_main_frame, frame_url,
                                            selector);
        }
      }));

  VelvyHooks::SetTargetSpacePartitionResolver(base::BindRepeating(
      [](const void* browser_ptr, const GURL& url) -> std::string {
        if (!browser_ptr) return "";
        for (VelvyBrowserHost* host : GetAllHosts()) {
          if (!host || !host->browser_view_ || host->is_private_window_) {
            continue;
          }
          const BrowserWindowInterface* bwi = host->browser_view_->browser();
          if (static_cast<const void*>(bwi) != browser_ptr) {
            continue;
          }
          if (host->inserting_placeholder_tab_) {
            return "";
          }
          if (!host->pending_space_tab_id_.empty()) {
            return host->pending_space_tab_id_ == "space-work"
                       ? ""
                       : host->pending_space_tab_id_;
          }
          std::string sp = host->MatchSpaceRoutingRule(url.spec());
          if (sp.empty()) {
            sp = host->active_space_id_;
          }
          if (sp.empty() || sp == "space-work") {
            return "";
          }
          return sp;
        }
        return "";
      }));
}

std::string VelvyBrowserHost::MatchSpaceRoutingRule(
    const std::string& url) const {
  if (is_private_window_ || url.empty()) return "";
  const auto& cfg = VelvyConfigStore::GetInstance()->config();
  const auto* rules = cfg.FindList("spaceRoutingRules");
  if (!rules) return "";
  for (const auto& item : *rules) {
    if (!item.is_dict()) continue;
    const auto& d = item.GetDict();
    if (!d.FindBool("enabled").value_or(true)) continue;
    const std::string* pat = d.FindString("pattern");
    const std::string* sp_id = d.FindString("spaceId");
    if (!pat || !sp_id || pat->empty() || sp_id->empty()) continue;
    if (!FindSpaceDictConst(cfg, *sp_id)) continue;
    if (MatchesGlobOrSubstring(*pat, url)) {
      return *sp_id;
    }
  }
  return "";
}

void VelvyBrowserHost::OnAdBlockedInWebContents(content::WebContents* wc) {
  if (auto* tab = FindTabByWebContents(wc)) {
    tab->blocked_count++;
    ScheduleSnapshotBroadcast();
  } else if (glance_contents_.get() == wc) {
    glance_blocked_count_++;
    ScheduleSnapshotBroadcast();
  }
}

bool VelvyBrowserHost::HandleCertError(
    content::WebContents* wc,
    int cert_error,
    const net::SSLInfo& ssl_info,
    const GURL& request_url,
    base::OnceCallback<void(content::CertificateRequestResultType)>* cb) {
  if (!ssl_info.cert || !cb || !*cb) return false;
  const std::string host = NormalizeHost(request_url.spec());
  if (host.empty()) return false;

  const std::string fingerprint = FormatSha256Fingerprint(
      net::X509Certificate::CalculateFingerprint256(
          ssl_info.cert->cert_buffer()));

  // 1. Check session-trusted one-shot pin
  if (session_trusted_certs_.count(host + "|" + fingerprint)) {
    std::move(*cb).Run(content::CERTIFICATE_REQUEST_RESULT_TYPE_CONTINUE);
    return true;
  }

  // 2. Check permanent SHA-256 fingerprint pin in config.trustedCerts
  std::string prev_fp;
  if (const auto* certs =
          VelvyConfigStore::GetInstance()->config().FindList("trustedCerts")) {
    for (const auto& c : *certs) {
      if (!c.is_dict()) continue;
      const auto& d = c.GetDict();
      const std::string* ch = d.FindString("host");
      const std::string* cfp = d.FindString("fingerprint");
      if (ch && cfp && *ch == host) {
        if (*cfp == fingerprint) {
          std::move(*cb).Run(content::CERTIFICATE_REQUEST_RESULT_TYPE_CONTINUE);
          return true;
        }
        prev_fp = *cfp;
      }
    }
  }

  // 3. Prompt user with Velvy's Layer 3 cert-prompt modal!
  const std::string req_id = VelvyConfigStore::GenerateId("cert");
  const std::string issuer = ssl_info.cert->issuer().GetDisplayName();
  const std::string subject = ssl_info.cert->subject().GetDisplayName();
  const double valid_start =
      ssl_info.cert->valid_start().InSecondsFSinceUnixEpoch();
  const double valid_expiry =
      ssl_info.cert->valid_expiry().InSecondsFSinceUnixEpoch();

  PendingCertPrompt p;
  p.host = host;
  p.fingerprint = fingerprint;
  p.issuer_name = issuer;
  p.subject_name = subject;
  p.valid_expiry = valid_expiry;
  p.callback = std::move(*cb);
  pending_cert_prompts_[req_id] = std::move(p);

  base::DictValue ov;
  ov.Set("type", "cert-prompt");
  ov.Set("requestId", req_id);
  ov.Set("host", host);
  ov.Set("url", request_url.spec());
  ov.Set("error", net::ErrorToShortString(cert_error));
  ov.Set("fingerprint", fingerprint);
  ov.Set("issuerName", issuer);
  ov.Set("subjectName", subject);
  ov.Set("validStart", valid_start);
  ov.Set("validExpiry", valid_expiry);
  if (!prev_fp.empty()) ov.Set("previouslyTrustedFingerprint", prev_fp);
  ShowOverlayState(std::move(ov));
  return true;
}

std::unique_ptr<content::LoginDelegate>
VelvyBrowserHost::HandleHttpAuthRequest(
    const net::AuthChallengeInfo& auth_info,
    content::WebContents* wc,
    const GURL& url,
    content::LoginDelegate::LoginAuthRequiredCallback* cb) {
  if (!cb || !*cb) return nullptr;
  const std::string req_id = VelvyConfigStore::GenerateId("auth");
  const std::string host = NormalizeHost(url.spec());

  PendingAuthPrompt p;
  p.host = host;
  p.url = url.spec();
  p.callback = std::move(*cb);
  pending_auth_prompts_[req_id] = std::move(p);

  const bool has_saved =
      !VelvyPasswordStore::GetInstance()->FindForPageUrl(url.spec()).empty();

  base::DictValue ov;
  ov.Set("type", "auth-prompt");
  ov.Set("requestId", req_id);
  ov.Set("host", host);
  ov.Set("realm", auth_info.realm);
  ov.Set("url", url.spec());
  ov.Set("isProxy", auth_info.is_proxy);
  ov.Set("hasSavedCredential", has_saved);
  ShowOverlayState(std::move(ov));

  return std::make_unique<VelvyLoginDelegate>(base::BindOnce(
      [](base::WeakPtr<VelvyBrowserHost> self, std::string id) {
        if (!self) return;
        self->pending_auth_prompts_.erase(id);
      },
      weak_factory_.GetWeakPtr(), req_id));
}

VelvyBrowserHost::PendingPermissionPrompt::PendingPermissionPrompt() = default;
VelvyBrowserHost::PendingPermissionPrompt::~PendingPermissionPrompt() = default;
VelvyBrowserHost::PendingPermissionPrompt::PendingPermissionPrompt(
    PendingPermissionPrompt&&) = default;
VelvyBrowserHost::PendingPermissionPrompt&
VelvyBrowserHost::PendingPermissionPrompt::operator=(
    PendingPermissionPrompt&&) = default;

class VelvyBrowserHost::VelvyPermissionPrompt
    : public permissions::PermissionPrompt {
 public:
  VelvyPermissionPrompt(base::WeakPtr<VelvyBrowserHost> host,
                        std::string request_id)
      : host_(std::move(host)), request_id_(std::move(request_id)) {}

  ~VelvyPermissionPrompt() override {
    if (host_) {
      host_->OnPermissionPromptDestroyed(request_id_);
    }
  }

  bool UpdateAnchor() override { return true; }

  TabSwitchingBehavior GetTabSwitchingBehavior() override {
    return TabSwitchingBehavior::kDestroyPromptButKeepRequestPending;
  }

  permissions::PermissionPromptDisposition GetPromptDisposition()
      const override {
    return permissions::PermissionPromptDisposition::ANCHORED_BUBBLE;
  }

  bool IsAskPrompt() const override { return true; }

  std::optional<gfx::Rect> GetViewBoundsInScreen() const override {
    return std::nullopt;
  }

  std::vector<permissions::ElementAnchoredBubbleVariant> GetPromptVariants()
      const override {
    return {};
  }

  std::optional<permissions::feature_params::PermissionElementPromptPosition>
  GetPromptPosition() const override {
    return std::nullopt;
  }

 private:
  base::WeakPtr<VelvyBrowserHost> host_;
  std::string request_id_;
};

namespace {

constexpr const char* kCanonicalSitePermissions[] = {
    "geolocation",      "camera",            "microphone",
    "notifications",    "display-capture",   "clipboard-read",
    "midi",             "sensors",           "window-management",
    "idle-detection",   "speaker-selection", "local-network",
    "openExternal"};

bool IsCanonicalSitePermission(const std::string& perm) {
  for (const char* p : kCanonicalSitePermissions) {
    if (perm == p) return true;
  }
  return false;
}

}  // namespace

void VelvyBrowserHost::ApplySitePermissionToHostContentSettingsMap(
    const std::string& host,
    const std::string& permission,
    const std::optional<std::string>& decision) {
  if (!browser_view_ || !browser_view_->GetProfile() || host.empty()) return;
  auto* map =
      HostContentSettingsMapFactory::GetForProfile(browser_view_->GetProfile());
  if (!map) return;

  std::vector<GURL> origins;
  GURL https_url("https://" + host + "/");
  GURL http_url("http://" + host + "/");
  if (https_url.is_valid()) origins.push_back(https_url);
  if (http_url.is_valid()) origins.push_back(http_url);

  const ContentSetting cs =
      !decision.has_value()
          ? CONTENT_SETTING_DEFAULT
          : (*decision == "allow" ? CONTENT_SETTING_ALLOW
                                  : CONTENT_SETTING_BLOCK);

  auto apply_type = [&](ContentSettingsType type) {
    for (const GURL& origin : origins) {
      if (type == ContentSettingsType::GEOLOCATION_WITH_OPTIONS) {
        if (!decision.has_value()) {
          map->SetPermissionSettingDefaultScope(origin, origin, type,
                                                std::nullopt);
        } else {
          GeolocationSetting geo;
          const PermissionOption opt = *decision == "allow"
                                           ? PermissionOption::kAllowed
                                           : PermissionOption::kDenied;
          geo.approximate = opt;
          geo.precise = opt;
          map->SetPermissionSettingDefaultScope(origin, origin, type, geo);
        }
      } else {
        map->SetContentSettingDefaultScope(origin, origin, type, cs);
      }
    }
  };

  if (permission == "geolocation") {
    apply_type(content_settings::GeolocationContentSettingsType());
  } else if (permission == "camera") {
    apply_type(ContentSettingsType::MEDIASTREAM_CAMERA);
  } else if (permission == "microphone") {
    apply_type(ContentSettingsType::MEDIASTREAM_MIC);
  } else if (permission == "media") {
    apply_type(ContentSettingsType::MEDIASTREAM_CAMERA);
    apply_type(ContentSettingsType::MEDIASTREAM_MIC);
  } else if (permission == "notifications") {
    apply_type(ContentSettingsType::NOTIFICATIONS);
  } else if (permission == "clipboard-read") {
    apply_type(ContentSettingsType::CLIPBOARD_READ_WRITE);
  } else if (permission == "midi") {
    apply_type(ContentSettingsType::MIDI_SYSEX);
  } else if (permission == "sensors") {
    apply_type(ContentSettingsType::SENSORS);
  } else if (permission == "window-management") {
    apply_type(ContentSettingsType::WINDOW_MANAGEMENT);
  } else if (permission == "idle-detection") {
    apply_type(ContentSettingsType::IDLE_DETECTION);
  } else if (permission == "speaker-selection") {
    apply_type(ContentSettingsType::SPEAKER_SELECTION);
  } else if (permission == "local-network") {
    apply_type(ContentSettingsType::LOCAL_NETWORK_ACCESS);
    apply_type(ContentSettingsType::LOCAL_NETWORK);
    apply_type(ContentSettingsType::LOOPBACK_NETWORK);
  }
}

void VelvyBrowserHost::SyncSavedPermissionsToHostContentSettingsMap() {
  const auto* perms =
      VelvyConfigStore::GetInstance()->config().FindList("sitePermissions");
  if (!perms) return;
  for (const auto& item : *perms) {
    if (!item.is_dict()) continue;
    const auto& d = item.GetDict();
    const std::string* h = d.FindString("host");
    const std::string* p = d.FindString("permission");
    const std::string* dec = d.FindString("decision");
    if (h && p && dec && (*dec == "allow" || *dec == "deny")) {
      ApplySitePermissionToHostContentSettingsMap(*h, *p, *dec);
    }
  }
}

std::optional<std::string>
VelvyBrowserHost::LookupEffectiveSitePermissionDecision(
    const std::string& host,
    const std::string& permission) const {
  if (host.empty()) return std::nullopt;
  const std::string key = host + "::" + permission;
  if (is_private_window_) {
    if (auto it = private_site_permissions_.find(key);
        it != private_site_permissions_.end()) {
      if (const auto* dec = it->second.FindString("decision")) {
        return *dec;
      }
    }
    if (private_revoked_permissions_.count(key)) {
      return std::nullopt;
    }
  }
  if (const auto* perms = VelvyConfigStore::GetInstance()->config().FindList(
          "sitePermissions")) {
    for (const auto& item : *perms) {
      if (!item.is_dict()) continue;
      const auto& d = item.GetDict();
      const auto* ph = d.FindString("host");
      const auto* pt = d.FindString("permission");
      const auto* dec = d.FindString("decision");
      if (ph && pt && dec && *ph == host && *pt == permission) {
        return *dec;
      }
    }
  }
  return std::nullopt;
}

base::ListValue VelvyBrowserHost::BuildPrivateSessionSitePermissions() const {
  std::map<std::string, base::DictValue> merged;
  if (const auto* perms = VelvyConfigStore::GetInstance()->config().FindList(
          "sitePermissions")) {
    for (const auto& item : *perms) {
      if (!item.is_dict()) continue;
      const auto& d = item.GetDict();
      const auto* ph = d.FindString("host");
      const auto* pt = d.FindString("permission");
      if (!ph || !pt) continue;
      std::string key = *ph + "::" + *pt;
      if (private_revoked_permissions_.count(key)) continue;
      merged[key] = d.Clone();
    }
  }
  for (const auto& [key, rule] : private_site_permissions_) {
    merged[key] = rule.Clone();
  }
  base::ListValue out;
  for (auto& [key, rule] : merged) {
    out.Append(std::move(rule));
  }
  return out;
}

void VelvyBrowserHost::SetSitePermissionRule(const std::string& raw_host,
                                             const std::string& permission,
                                             const std::string& decision) {
  const std::string host = NormalizeSiteHostWithPort(raw_host);
  if (host.empty()) return;
  if (decision != "allow" && decision != "deny") return;
  if (permission != "media" && !IsCanonicalSitePermission(permission)) return;
  // Security invariant: never persist blanket 'allow' for external apps.
  if (permission == "openExternal" && decision == "allow") return;

  std::vector<std::string> targets;
  if (permission == "media") {
    targets = {"camera", "microphone"};
  } else {
    targets = {permission};
  }
  const std::string now = VelvyConfigStore::CurrentIsoTimestamp();

  if (is_private_window_) {
    for (const auto& perm : targets) {
      std::string key = host + "::" + perm;
      private_revoked_permissions_.erase(key);
      base::DictValue rule;
      rule.Set("host", host);
      rule.Set("permission", perm);
      rule.Set("decision", decision);
      rule.Set("updatedAt", now);
      private_site_permissions_[key] = std::move(rule);
      ApplySitePermissionToHostContentSettingsMap(host, perm, decision);
    }
    return;
  }

  auto* store = VelvyConfigStore::GetInstance();
  if (auto* perms = store->mutable_config().FindList("sitePermissions")) {
    for (const auto& perm : targets) {
      perms->EraseIf([&host, &perm](const base::Value& v) {
        if (!v.is_dict()) return false;
        const auto* vh = v.GetDict().FindString("host");
        const auto* vp = v.GetDict().FindString("permission");
        if (!vh || !vp || *vh != host) return false;
        return *vp == perm ||
               ((perm == "camera" || perm == "microphone") && *vp == "media");
      });
      base::DictValue rule;
      rule.Set("host", host);
      rule.Set("permission", perm);
      rule.Set("decision", decision);
      rule.Set("updatedAt", now);
      perms->Append(std::move(rule));
      ApplySitePermissionToHostContentSettingsMap(host, perm, decision);
    }
    store->Save();
  }
}

void VelvyBrowserHost::RevokeSitePermissionRule(const std::string& raw_host,
                                                const std::string& permission) {
  const std::string host = NormalizeSiteHostWithPort(raw_host);
  if (host.empty()) return;

  std::vector<std::string> drop_perms;
  if (permission == "media") {
    drop_perms = {"media", "camera", "microphone"};
  } else if (permission == "camera" || permission == "microphone") {
    drop_perms = {permission, "media"};
  } else {
    drop_perms = {permission};
  }

  if (is_private_window_) {
    for (const auto& perm : drop_perms) {
      std::string key = host + "::" + perm;
      private_site_permissions_.erase(key);
      private_revoked_permissions_.insert(key);
      ApplySitePermissionToHostContentSettingsMap(host, perm, std::nullopt);
    }
    return;
  }

  auto* store = VelvyConfigStore::GetInstance();
  if (auto* perms = store->mutable_config().FindList("sitePermissions")) {
    perms->EraseIf([&host, &drop_perms](const base::Value& v) {
      if (!v.is_dict()) return false;
      const auto* vh = v.GetDict().FindString("host");
      const auto* vp = v.GetDict().FindString("permission");
      if (!vh || !vp || *vh != host) return false;
      return std::find(drop_perms.begin(), drop_perms.end(), *vp) !=
             drop_perms.end();
    });
    store->Save();
  }
  for (const auto& perm : drop_perms) {
    ApplySitePermissionToHostContentSettingsMap(host, perm, std::nullopt);
  }
}

void VelvyBrowserHost::ResetSitePermissionRules(const std::string& raw_host) {
  const std::string host = NormalizeSiteHostWithPort(raw_host);
  if (host.empty()) return;

  if (is_private_window_) {
    for (auto it = private_site_permissions_.begin();
         it != private_site_permissions_.end();) {
      if (base::StartsWith(it->first, host + "::")) {
        it = private_site_permissions_.erase(it);
      } else {
        ++it;
      }
    }
    for (const char* perm : kCanonicalSitePermissions) {
      private_revoked_permissions_.insert(host + "::" + perm);
      ApplySitePermissionToHostContentSettingsMap(host, perm, std::nullopt);
    }
    private_revoked_permissions_.insert(host + "::media");
    return;
  }

  auto* store = VelvyConfigStore::GetInstance();
  if (auto* perms = store->mutable_config().FindList("sitePermissions")) {
    perms->EraseIf([&host](const base::Value& v) {
      return v.is_dict() && v.GetDict().FindString("host") &&
             *v.GetDict().FindString("host") == host;
    });
    store->Save();
  }
  for (const char* perm : kCanonicalSitePermissions) {
    ApplySitePermissionToHostContentSettingsMap(host, perm, std::nullopt);
  }
}

std::unique_ptr<permissions::PermissionPrompt>
VelvyBrowserHost::CreateVelvyPermissionPrompt(
    content::WebContents* wc,
    permissions::PermissionPrompt::Delegate* delegate) {
  if (!wc || !delegate) return nullptr;
  const auto& requests = delegate->Requests();
  if (requests.empty()) return nullptr;

  bool has_cam = false;
  bool has_mic = false;
  bool uses_geo_options = false;
  std::string perm_type;

  for (const auto& req : requests) {
    if (!req) continue;
    const auto rt = req->request_type();
    switch (rt) {
      case permissions::RequestType::kCameraStream:
      case permissions::RequestType::kCameraPanTiltZoom:
        has_cam = true;
        break;
      case permissions::RequestType::kMicStream:
        has_mic = true;
        break;
      case permissions::RequestType::kGeolocation:
        perm_type = "geolocation";
        if (req->GetContentSettingsType() ==
            ContentSettingsType::GEOLOCATION_WITH_OPTIONS) {
          uses_geo_options = true;
        }
        break;
      case permissions::RequestType::kNotifications:
        perm_type = "notifications";
        break;
      case permissions::RequestType::kClipboard:
        perm_type = "clipboard-read";
        break;
      case permissions::RequestType::kMidiSysex:
        perm_type = "midi";
        break;
      case permissions::RequestType::kSensors:
        perm_type = "sensors";
        break;
      case permissions::RequestType::kWindowManagement:
        perm_type = "window-management";
        break;
      case permissions::RequestType::kIdleDetection:
        perm_type = "idle-detection";
        break;
      case permissions::RequestType::kLocalNetwork:
      case permissions::RequestType::kLoopbackNetwork:
        perm_type = "local-network";
        break;
      default:
        break;
    }
  }

  base::ListValue media_types;
  if (has_cam && has_mic) {
    perm_type = "media";
    media_types.Append("video");
    media_types.Append("audio");
  } else if (has_cam) {
    perm_type = "camera";
    media_types.Append("video");
  } else if (has_mic) {
    perm_type = "microphone";
    media_types.Append("audio");
  }

  if (perm_type.empty()) {
    return nullptr;
  }

  const GURL origin = delegate->GetRequestingOrigin();
  const std::string origin_str =
      origin.is_valid() ? origin.spec() : wc->GetLastCommittedURL().spec();
  const std::string host = NormalizeSiteHostWithPort(origin_str);
  if (host.empty()) return nullptr;

  delegate->SetPromptShown();

  const std::string req_id = VelvyConfigStore::GenerateId("perm");
  PendingPermissionPrompt p;
  p.host = host;
  p.permission = perm_type;
  p.web_contents = wc->GetWeakPtr();
  p.permission_delegate = delegate->GetWeakPtr();
  p.uses_geo_options = uses_geo_options;
  pending_permission_prompts_[req_id] = std::move(p);

  base::DictValue ov;
  ov.Set("type", "permission-prompt");
  ov.Set("requestId", req_id);
  ov.Set("host", host);
  ov.Set("url", origin_str);
  ov.Set("permission", perm_type);
  if (!media_types.empty()) {
    ov.Set("mediaTypes", std::move(media_types));
  }
  ShowOverlayState(std::move(ov));

  return std::make_unique<VelvyPermissionPrompt>(weak_factory_.GetWeakPtr(),
                                                 req_id);
}

void VelvyBrowserHost::OnPermissionPromptDestroyed(const std::string& req_id) {
  if (is_destroying_) return;
  pending_permission_prompts_.erase(req_id);
  if (overlay_state_.has_value()) {
    const std::string* type = overlay_state_->FindString("type");
    const std::string* active_req = overlay_state_->FindString("requestId");
    if (type && *type == "permission-prompt" && active_req &&
        *active_req == req_id) {
      overlay_state_.reset();
      LayoutBrowserView();
      BroadcastSnapshotNow();
    }
  }
}

bool VelvyBrowserHost::HandleMediaPermissionRequest(
    content::WebContents* wc,
    const content::MediaStreamRequest& request,
    content::MediaResponseCallback* cb) {
  if (!wc || !cb || !*cb) return false;
  const bool is_display =
      request.video_type ==
          blink::mojom::MediaStreamType::DISPLAY_VIDEO_CAPTURE ||
      request.video_type ==
          blink::mojom::MediaStreamType::GUM_DESKTOP_VIDEO_CAPTURE ||
      request.video_type ==
          blink::mojom::MediaStreamType::GUM_TAB_VIDEO_CAPTURE;

  // Let Camera / Microphone flow through Chromium's MediaCaptureDevicesDispatcher
  // -> PermissionRequestManager -> CreateVelvyPermissionPrompt so HostContentSettingsMap
  // and `navigator.permissions.query({ name: 'camera' | 'microphone' })` stay in 100% sync.
  if (!is_display) {
    return false;
  }

  const std::string host = NormalizeSiteHostWithPort(request.security_origin.spec());
  if (host.empty()) return false;
  const std::string perm_type = "display-capture";

  // Check saved per-site permission rules first.
  if (auto saved = LookupEffectiveSitePermissionDecision(host, perm_type);
      saved.has_value()) {
    if (*saved == "allow") {
      MediaCaptureDevicesDispatcher::GetInstance()->ProcessMediaAccessRequest(
          wc, request, std::move(*cb), nullptr);
      return true;
    }
    std::move(*cb).Run(
        blink::mojom::StreamDevicesSet(),
        blink::mojom::MediaStreamRequestResult::PERMISSION_DENIED, nullptr);
    return true;
  }

  const std::string req_id = VelvyConfigStore::GenerateId("perm");
  PendingPermissionPrompt p;
  p.host = host;
  p.permission = perm_type;
  p.web_contents = wc->GetWeakPtr();
  p.media_request = request;
  p.media_callback = std::move(*cb);
  pending_permission_prompts_[req_id] = std::move(p);

  base::ListValue media_types;
  if (request.audio_type != blink::mojom::MediaStreamType::NO_SERVICE) {
    media_types.Append("audio");
  }
  if (request.video_type != blink::mojom::MediaStreamType::NO_SERVICE) {
    media_types.Append("video");
  }

  base::DictValue ov;
  ov.Set("type", "permission-prompt");
  ov.Set("requestId", req_id);
  ov.Set("host", host);
  ov.Set("url", request.security_origin.spec());
  ov.Set("permission", perm_type);
  ov.Set("mediaTypes", std::move(media_types));
  ShowOverlayState(std::move(ov));
  return true;
}

void VelvyBrowserHost::OnLinkHoverTargetUrl(content::WebContents* wc,
                                            const GURL& url) {
  if (!wc || !wc->GetPrimaryMainFrame()) return;
  const std::string text = url.is_valid() ? url.spec() : "";
  if (text == last_hover_url_) return;
  last_hover_url_ = text;

  const std::string js =
      "(() => {"
      "  const url = " + JsonStringLiteral(text) + ";"
      "  const ID = '__velvy_link_preview_host__';"
      "  let host = document.getElementById(ID);"
      "  if (!url) { if (host) host.remove(); return; }"
      "  if (!host) {"
      "    host = document.createElement('div');"
      "    host.id = ID;"
      "    host.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:2147483647;pointer-events:none;';"
      "    const sh = host.attachShadow({ mode: 'closed' });"
      "    const pill = document.createElement('div');"
      "    pill.id = 'pill';"
      "    pill.style.cssText = 'max-width:460px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:4px 9px;border-radius:7px;font:500 11px/1.3 -apple-system,BlinkMacSystemFont,sans-serif;background:rgba(18,18,24,0.92);color:rgba(244,244,248,0.92);border:1px solid rgba(255,255,255,0.12);box-shadow:0 4px 14px rgba(0,0,0,0.35);';"
      "    sh.appendChild(pill);"
      "    host.__velvyPill = pill;"
      "    (document.documentElement || document.body).appendChild(host);"
      "  }"
      "  if (host.__velvyPill) host.__velvyPill.textContent = url;"
      "})();";
  wc->GetPrimaryMainFrame()->ExecuteJavaScriptInIsolatedWorld(
      base::UTF8ToUTF16(js), base::NullCallback(), kVelvyIsolatedWorldId);
}

namespace {

bool FrameHostMatchesRule(const std::string& rule_frame_host,
                          const std::string& actual_frame_host) {
  if (rule_frame_host == "*") return true;
  if (rule_frame_host == actual_frame_host) return true;
  // Support per-session dynamic hash subdomains (e.g. <hash>.usercontent.goog)
  // under the already top-host-scoped pageModifications entry.
  size_t rdot = rule_frame_host.find('.');
  size_t adot = actual_frame_host.find('.');
  if (rdot != std::string::npos && adot != std::string::npos && rdot >= 12 &&
      adot >= 12 &&
      rule_frame_host.substr(rdot) == actual_frame_host.substr(adot)) {
    return true;
  }
  return false;
}

std::string BuildElementPickerScript(bool show_hud) {
  // Closed-Shadow-DOM Element Picker:
  // - Zero innerHTML / zero style.cssText (100% Trusted-Types & strict-CSP safe)
  // - Closed Shadow DOM HUD guard via light-DOM `host` + geometric rect check
  //   so clicking Cancel NEVER falls through to confirm removal
  // - Multi-frame aware (HUD shown only in top main frame; child iframes get
  //   native hover/pick with mouseleave/blur highlight clearing)
  // - Window capture interception of pointerdown/mousedown/mouseup/click/contextmenu
  // - Open Shadow DOM piercing (`host >>> inner`) + Angular/Material class filtering
  // - ArrowUp/ArrowDown parent/child stepping, Enter to confirm, Cancel button, Esc
  return std::string(
      "(() => {"
      "  const SHOW_HUD = ") +
      (show_hud ? "true" : "false") +
      ";"
      "  if (window.__velvyPickerCleanup) window.__velvyPickerCleanup();"
      "  window.__velvyPickerResult = null;"
      "  const HOST_ID = '__velvy_element_picker_host__';"
      "  const prev = document.getElementById(HOST_ID);"
      "  if (prev) prev.remove();"
      "  const host = document.createElement('div');"
      "  host.id = HOST_ID;"
      "  host.style.position = 'fixed';"
      "  host.style.inset = '0';"
      "  host.style.zIndex = '2147483647';"
      "  host.style.pointerEvents = 'none';"
      "  const shadow = host.attachShadow({ mode: 'closed' });"
      "  const cssText = `"
      "    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif; }"
      "    .box { position: fixed; pointer-events: none; background: rgba(244, 63, 94, 0.18); border: 2px solid #f43f5e; border-radius: 4px; transition: all 45ms ease-out; box-shadow: 0 0 0 1px rgba(0,0,0,0.45), 0 4px 20px rgba(244,63,94,0.25); display: none; }"
      "    .box.zero { border-style: dashed; background: rgba(244, 63, 94, 0.28); border-radius: 9999px; }"
      "    .tag { position: fixed; pointer-events: none; background: #0a0b0f; color: #f8fafc; border: 1px solid rgba(244,63,94,0.55); border-radius: 6px; padding: 3px 8px; font-size: 11px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; max-width: 360px; overflow: hidden; text-overflow: ellipsis; box-shadow: 0 8px 24px rgba(0,0,0,0.65); display: none; }"
      "    .tag .dim { color: #94a3b8; margin-left: 6px; }"
      "    .hud { position: fixed; top: 14px; left: 50%; transform: translateX(-50%); pointer-events: auto; display: flex; align-items: center; gap: 10px; padding: 7px 12px; border-radius: 9999px; background: rgba(10,11,15,0.96); border: 1px solid rgba(255,255,255,0.14); color: #f1f5f9; font-size: 12px; box-shadow: 0 12px 40px rgba(0,0,0,0.75); backdrop-filter: blur(8px); }"
      "    .dot { width: 8px; height: 8px; border-radius: 50%; background: #f43f5e; box-shadow: 0 0 8px #f43f5e; }"
      "    .hint { color: rgba(255,255,255,0.55); font-size: 11px; }"
      "    .cancel { appearance: none; border: 1px solid rgba(255,255,255,0.15); background: rgba(255,255,255,0.08); color: #e2e8f0; border-radius: 9999px; padding: 3px 10px; font-size: 11px; cursor: pointer; }"
      "    .cancel:hover { background: rgba(255,255,255,0.16); color: #fff; }"
      "  `;"
      "  let adopted = false;"
      "  try {"
      "    if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in shadow) {"
      "      const sh = new CSSStyleSheet();"
      "      sh.replaceSync(cssText);"
      "      shadow.adoptedStyleSheets = [sh];"
      "      adopted = true;"
      "    }"
      "  } catch {}"
      "  if (!adopted) {"
      "    const st = document.createElement('style');"
      "    st.textContent = cssText;"
      "    shadow.appendChild(st);"
      "  }"
      "  const box = document.createElement('div'); box.className = 'box';"
      "  const tag = document.createElement('div'); tag.className = 'tag';"
      "  shadow.appendChild(box); shadow.appendChild(tag);"
      "  let hud = null;"
      "  let cancelBtn = null;"
      "  if (SHOW_HUD) {"
      "    hud = document.createElement('div'); hud.className = 'hud';"
      "    const dot = document.createElement('span'); dot.className = 'dot';"
      "    const titleEl = document.createElement('strong'); titleEl.textContent = 'Remove an Element';"
      "    const hintEl = document.createElement('span'); hintEl.className = 'hint'; hintEl.textContent = 'Click/Enter \\u2022 \\u2191\\u2193 parent/child \\u2022 \\u2190\\u2192 sibling \\u2022 Esc';"
      "    cancelBtn = document.createElement('button'); cancelBtn.className = 'cancel'; cancelBtn.type = 'button'; cancelBtn.textContent = 'Cancel';"
      "    hud.appendChild(dot); hud.appendChild(titleEl); hud.appendChild(hintEl); hud.appendChild(cancelBtn);"
      "    shadow.appendChild(hud);"
      "  }"
      "  document.documentElement.appendChild(host);"
      "  const prevCursor = document.documentElement.style.cursor;"
      "  document.documentElement.style.cursor = 'crosshair';"
      "  let currentEl = null;"
      "  const childHistory = [];"
      "  let finished = false;"
      "  const isEventOnHud = (e) => {"
      "    if (!hud) return false;"
      "    if (e.target === host) return true;"
      "    if (typeof e.composedPath === 'function' && e.composedPath().includes(host)) return true;"
      "    if (typeof e.clientX === 'number' && typeof e.clientY === 'number') {"
      "      const r = hud.getBoundingClientRect();"
      "      if (r.width > 0 && r.height > 0 && e.clientX >= r.left - 4 && e.clientX <= r.right + 4 && e.clientY >= r.top - 4 && e.clientY <= r.bottom + 4) return true;"
      "    }"
      "    return false;"
      "  };"
      "  const hideHighlight = () => { currentEl = null; box.style.display = 'none'; tag.style.display = 'none'; };"
      "  const isUsable = (el) => Boolean(el && el.nodeType === 1 && el !== host && el !== document.documentElement && el !== document.body);"
      "  const isStableId = (id) => Boolean(id && id.length <= 64 && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id) && !/^:r[0-9a-z]+:$/i.test(id) && !/^(cdk-|mat-|mdc-|ng-)/i.test(id) && !/\\d{5,}/.test(id));"
      "  const getStableClasses = (el) => {"
      "    if (!el.classList || !el.classList.length) return [];"
      "    const out = [];"
      "    for (const c of el.classList) {"
      "      if (!c || c.length > 48) continue;"
      "      if (/^(hover:|focus:|active:|is-|has-|ng-tns-|ng-trigger-|ng-star-inserted|_ngcontent-|_nghost-|cdk-focused|cdk-mouse-focused|cdk-program-focused)/.test(c)) continue;"
      "      out.push(c);"
      "      if (out.length >= 2) break;"
      "    }"
      "    return out;"
      "  };"
      "  const getParentAcrossShadow = (el) => {"
      "    if (!el) return null;"
      "    if (el.parentElement) return el.parentElement;"
      "    const r = el.getRootNode && el.getRootNode();"
      "    return (r && r instanceof ShadowRoot && r.host) ? r.host : null;"
      "  };"
      "  const deepElementFromPoint = (x, y) => {"
      "    const pickFromList = (list) => {"
      "      if (!Array.isArray(list)) return null;"
      "      for (const candidate of list) {"
      "        if (!candidate || candidate === host || host.contains(candidate)) continue;"
      "        return candidate;"
      "      }"
      "      return null;"
      "    };"
      "    let el = typeof document.elementsFromPoint === 'function' ? pickFromList(document.elementsFromPoint(x, y)) : document.elementFromPoint(x, y);"
      "    let guard = 0;"
      "    while (el && el.shadowRoot && guard < 8) {"
      "      guard += 1;"
      "      const inner = typeof el.shadowRoot.elementsFromPoint === 'function' ? pickFromList(el.shadowRoot.elementsFromPoint(x, y)) : el.shadowRoot.elementFromPoint(x, y);"
      "      if (!inner || inner === el) break;"
      "      el = inner;"
      "    }"
      "    return el;"
      "  };"
      "  const buildInRoot = (target, root) => {"
      "    if (!isUsable(target)) return '';"
      "    const isUnique = (s) => { try { return root.querySelectorAll(s).length === 1; } catch { return false; } };"
      "    if (isStableId(target.id)) { const idSel = '#' + CSS.escape(target.id); if (isUnique(idSel)) return idSel; }"
      "    const escAttr = (s) => String(s).replace(/\\\\/g, '\\\\\\\\').replace(/\"/g, '\\\\\"');"
      "    for (const attr of ['data-testid', 'data-test', 'data-qa', 'aria-label', 'name']) {"
      "      const v = target.getAttribute(attr);"
      "      if (v && v.length <= 80) {"
      "        const aSel = target.tagName.toLowerCase() + '[' + attr + '=\"' + escAttr(v) + '\"]';"
      "        if (isUnique(aSel)) return aSel;"
      "      }"
      "    }"
      "    const parts = [];"
      "    let node = target;"
      "    while (node && node.nodeType === 1 && node !== document.documentElement) {"
      "      if (node !== target && isStableId(node.id)) {"
      "        parts.unshift('#' + CSS.escape(node.id));"
      "        if (isUnique(parts.join(' > '))) return parts.join(' > ');"
      "        parts.shift();"
      "      }"
      "      let seg = node.tagName.toLowerCase();"
      "      const cls = getStableClasses(node);"
      "      if (cls.length) seg += '.' + cls.map((c) => CSS.escape(c)).join('.');"
      "      const parent = node.parentElement || (node.parentNode === root ? root : null);"
      "      if (parent && parent.children) {"
      "        const same = Array.from(parent.children).filter((x) => x.tagName === node.tagName);"
      "        if (same.length > 1) {"
      "          const segNth = seg + ':nth-of-type(' + (same.indexOf(node) + 1) + ')';"
      "          const matching = Array.from(parent.children).filter((x) => { try { return x.matches(seg); } catch { return false; } });"
      "          seg = matching.length === 1 ? seg : segNth;"
      "        }"
      "      }"
      "      parts.unshift(seg);"
      "      const cand = parts.join(' > ');"
      "      if (isUnique(cand)) return cand;"
      "      node = node.parentElement;"
      "    }"
      "    return parts.join(' > ');"
      "  };"
      "  const buildSel = (target) => {"
      "    if (!isUsable(target)) return '';"
      "    const chain = [];"
      "    let cur = target;"
      "    let guard = 0;"
      "    while (cur && guard < 8) {"
      "      guard += 1;"
      "      const root = (cur.getRootNode && cur.getRootNode()) || document;"
      "      const part = buildInRoot(cur, root);"
      "      if (!part) return '';"
      "      chain.unshift(part);"
      "      if (root instanceof ShadowRoot && root.host) cur = root.host;"
      "      else break;"
      "    }"
      "    return chain.join(' >>> ');"
      "  };"
      "  const describe = (el) => {"
      "    let lbl = el.tagName.toLowerCase();"
      "    if (el.id) lbl += '#' + el.id;"
      "    else if (el.classList && el.classList.length) lbl += '.' + Array.from(el.classList).slice(0, 2).join('.');"
      "    return lbl;"
      "  };"
      "  const formatSpacing = (el) => {"
      "    try {"
      "      const cs = window.getComputedStyle(el);"
      "      const p = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map((v) => Math.round(parseFloat(v) || 0));"
      "      const m = [cs.marginTop, cs.marginRight, cs.marginBottom, cs.marginLeft].map((v) => Math.round(parseFloat(v) || 0));"
      "      const pMax = Math.max(...p), mMax = Math.max(...m);"
      "      const bits = [];"
      "      if (pMax > 0) bits.push('p:' + (p.every((v) => v === p[0]) ? p[0] : p.join('/')));"
      "      if (mMax > 0) bits.push('m:' + (m.every((v) => v === m[0]) ? m[0] : m.join('/')));"
      "      return bits.join(' ');"
      "    } catch { return ''; }"
      "  };"
      "  const updateHighlight = (el) => {"
      "    if (!isUsable(el)) { hideHighlight(); return; }"
      "    currentEl = el;"
      "    const r = el.getBoundingClientRect();"
      "    const isZero = (r.width <= 0 && r.height <= 0);"
      "    const bw = isZero ? 14 : Math.max(4, r.width);"
      "    const bh = isZero ? 14 : Math.max(4, r.height);"
      "    const bl = isZero ? Math.max(4, Math.min(window.innerWidth - 18, r.left - 7)) : r.left;"
      "    const bt = isZero ? Math.max(4, Math.min(window.innerHeight - 18, r.top - 7)) : r.top;"
      "    box.className = isZero ? 'box zero' : 'box';"
      "    box.style.display = 'block'; box.style.left = bl + 'px'; box.style.top = bt + 'px'; box.style.width = bw + 'px'; box.style.height = bh + 'px';"
      "    tag.style.display = 'block';"
      "    const ns = document.createElement('span'); ns.textContent = describe(el);"
      "    const sp = formatSpacing(el);"
      "    const dimTxt = Math.round(r.width) + ' \\u00d7 ' + Math.round(r.height) + (isZero ? ' (empty)' : '') + (sp ? ' ' + sp : '');"
      "    const ds = document.createElement('span'); ds.className = 'dim'; ds.textContent = dimTxt;"
      "    tag.replaceChildren(ns, ds);"
      "    tag.style.top = (bt >= 32 ? bt - 28 : Math.min(window.innerHeight - 28, bt + bh + 6)) + 'px';"
      "    tag.style.left = Math.max(8, Math.min(window.innerWidth - 320, bl)) + 'px';"
      "  };"
      "  const cleanup = (sel, suppressClick, emitResult = true) => {"
      "    if (finished) return;"
      "    finished = true;"
      "    document.documentElement.style.cursor = prevCursor;"
      "    window.removeEventListener('mousemove', onMove, true);"
      "    window.removeEventListener('pointerdown', onPointerDown, true);"
      "    window.removeEventListener('mousedown', onMouseDown, true);"
      "    window.removeEventListener('mouseup', onMouseUp, true);"
      "    window.removeEventListener('click', onClick, true);"
      "    window.removeEventListener('contextmenu', onContextMenu, true);"
      "    window.removeEventListener('keydown', onKey, true);"
      "    window.removeEventListener('scroll', onScroll, true);"
      "    window.removeEventListener('blur', hideHighlight);"
      "    document.removeEventListener('mouseleave', hideHighlight);"
      "    if (suppressClick) {"
      "      const blk = (ev) => { ev.preventDefault(); ev.stopPropagation(); ev.stopImmediatePropagation(); };"
      "      window.addEventListener('mousedown', blk, true);"
      "      window.addEventListener('mouseup', blk, true);"
      "      window.addEventListener('click', blk, true);"
      "      setTimeout(() => { window.removeEventListener('mousedown', blk, true); window.removeEventListener('mouseup', blk, true); window.removeEventListener('click', blk, true); }, 450);"
      "    }"
      "    host.remove();"
      "    window.__velvyPickerCleanup = null;"
      "    if (emitResult) {"
      "      window.__velvyPickerResult = sel ? { selector: sel } : { cancelled: true };"
      "    }"
      "  };"
      "  if (cancelBtn) {"
      "    const onCancelBtn = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); cleanup('', true, true); };"
      "    cancelBtn.addEventListener('pointerdown', onCancelBtn);"
      "    cancelBtn.addEventListener('mousedown', onCancelBtn);"
      "    cancelBtn.addEventListener('click', onCancelBtn);"
      "  }"
      "  const onMove = (e) => {"
      "    if (isEventOnHud(e)) { hideHighlight(); return; }"
      "    const el = deepElementFromPoint(e.clientX, e.clientY);"
      "    if (!el || el === host || host.contains(el)) { hideHighlight(); return; }"
      "    childHistory.length = 0;"
      "    updateHighlight(el);"
      "  };"
      "  const onScroll = () => { if (currentEl) updateHighlight(currentEl); };"
      "  const handlePick = (e) => {"
      "    if (finished || isEventOnHud(e)) return;"
      "    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();"
      "    if (e.button !== 0) { cleanup('', true, true); return; }"
      "    const picked = currentEl || deepElementFromPoint(e.clientX, e.clientY);"
      "    cleanup(buildSel(picked), true, true);"
      "  };"
      "  const onPointerDown = handlePick;"
      "  const onMouseDown = handlePick;"
      "  const onMouseUp = (e) => { if (isEventOnHud(e)) return; e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };"
      "  const onClick = (e) => { if (isEventOnHud(e)) return; e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };"
      "  const onContextMenu = (e) => { e.preventDefault(); e.stopPropagation(); cleanup('', false, true); };"
      "  const nextUsableSibling = (el, dir) => {"
      "    let cur = el;"
      "    while (cur) {"
      "      cur = dir < 0 ? cur.previousElementSibling : cur.nextElementSibling;"
      "      if (isUsable(cur)) return cur;"
      "    }"
      "    return null;"
      "  };"
      "  const firstUsableChild = (el) => {"
      "    if (!el) return null;"
      "    for (const c of Array.from(el.children || [])) { if (isUsable(c)) return c; }"
      "    if (el.shadowRoot) { for (const c of Array.from(el.shadowRoot.children || [])) { if (isUsable(c)) return c; } }"
      "    return null;"
      "  };"
      "  const onKey = (e) => {"
      "    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cleanup('', false, true); }"
      "    else if (e.key === 'ArrowUp' && currentEl) { const up = getParentAcrossShadow(currentEl); if (isUsable(up)) { e.preventDefault(); e.stopPropagation(); childHistory.push(currentEl); updateHighlight(up); } }"
      "    else if (e.key === 'ArrowDown' && currentEl) { const down = childHistory.length ? childHistory.pop() : firstUsableChild(currentEl); if (isUsable(down)) { e.preventDefault(); e.stopPropagation(); updateHighlight(down); } }"
      "    else if (e.key === 'ArrowLeft' && currentEl) { const prev = nextUsableSibling(currentEl, -1); if (prev) { e.preventDefault(); e.stopPropagation(); childHistory.length = 0; updateHighlight(prev); } }"
      "    else if (e.key === 'ArrowRight' && currentEl) { const next = nextUsableSibling(currentEl, 1); if (next) { e.preventDefault(); e.stopPropagation(); childHistory.length = 0; updateHighlight(next); } }"
      "    else if (e.key === 'Enter' && currentEl) { e.preventDefault(); e.stopPropagation(); cleanup(buildSel(currentEl), false, true); }"
      "  };"
      "  window.__velvyPickerCleanup = () => cleanup('', false, false);"
      "  window.addEventListener('mousemove', onMove, true);"
      "  window.addEventListener('pointerdown', onPointerDown, true);"
      "  window.addEventListener('mousedown', onMouseDown, true);"
      "  window.addEventListener('mouseup', onMouseUp, true);"
      "  window.addEventListener('click', onClick, true);"
      "  window.addEventListener('contextmenu', onContextMenu, true);"
      "  window.addEventListener('keydown', onKey, true);"
      "  window.addEventListener('scroll', onScroll, true);"
      "  window.addEventListener('blur', hideHighlight);"
      "  document.addEventListener('mouseleave', hideHighlight);"
      "})();";
}

bool IsValidPageModSelector(const std::string& raw) {
  if (raw.empty() || raw.size() > 4096) return false;
  if (raw.find_first_of("{};") != std::string::npos ||
      raw.find("/*") != std::string::npos ||
      raw.find("*/") != std::string::npos ||
      raw.find("</") != std::string::npos) {
    return false;
  }
  for (size_t i = 0; i < raw.size(); ++i) {
    if (raw[i] == '@') {
      size_t backslashes = 0;
      size_t j = i;
      while (j > 0 && raw[j - 1] == '\\') {
        ++backslashes;
        --j;
      }
      if (backslashes % 2 == 0) {
        return false;
      }
    }
  }
  return true;
}

}  // namespace

void VelvyBrowserHost::ApplyPageModificationsToFrame(
    content::WebContents* wc,
    content::RenderFrameHost* rfh,
    const std::string& top_url) const {
  if (!wc || !rfh || !rfh->IsRenderFrameLive()) return;
  const bool is_main = (rfh == wc->GetPrimaryMainFrame());
  const std::string effective_top =
      !top_url.empty() ? top_url : wc->GetLastCommittedURL().spec();
  const std::string top_host = NormalizeHost(effective_top);
  const std::string rfh_host =
      NormalizeHost(rfh->GetLastCommittedURL().spec());
  std::string light_css;
  base::ListValue shadow_chains;
  if (!top_host.empty()) {
    if (const auto* mods = VelvyConfigStore::GetInstance()->config().FindList(
            "pageModifications")) {
      for (const auto& m : *mods) {
        if (!m.is_dict()) continue;
        const auto* mh = m.GetDict().FindString("host");
        if (!mh || *mh != top_host) continue;
        if (const auto* sels = m.GetDict().FindList("selectors")) {
          for (const auto& s : *sels) {
            if (!s.is_string() || s.GetString().empty()) continue;
            std::string sel = s.GetString();
            const bool is_frame_rule =
                base::StartsWith(sel, "frame[", base::CompareCase::SENSITIVE);
            if (is_main) {
              if (is_frame_rule) continue;
            } else {
              if (!is_frame_rule) continue;
              const size_t sep = sel.find("]::");
              if (sep == std::string::npos) continue;
              const std::string rule_host = sel.substr(6, sep - 6);
              if (!FrameHostMatchesRule(rule_host, rfh_host)) continue;
              sel = sel.substr(sep + 3);
              if (sel.empty()) continue;
            }
            if (!IsValidPageModSelector(sel)) continue;
            if (sel.find(">>>") != std::string::npos) {
              base::ListValue chain;
              size_t pos = 0;
              while (pos < sel.size()) {
                size_t sep = sel.find(">>>", pos);
                std::string part = (sep == std::string::npos)
                                       ? sel.substr(pos)
                                       : sel.substr(pos, sep - pos);
                base::TrimWhitespaceASCII(part, base::TRIM_ALL, &part);
                if (!part.empty()) chain.Append(std::move(part));
                if (sep == std::string::npos) break;
                pos = sep + 3;
              }
              if (chain.size() >= 2) {
                shadow_chains.Append(std::move(chain));
              }
            } else {
              light_css +=
                  sel +
                  " { display: none !important; visibility: hidden !important; "
                  "pointer-events: none !important; }\n";
            }
          }
        }
      }
    }
  }
  std::string chains_json;
  base::JSONWriter::Write(shadow_chains, &chains_json);
  const std::string js =
      "(() => {"
      "  const css = " + JsonStringLiteral(light_css) + ";"
      "  const chains = " + chains_json + ";"
      "  if (window.__velvyModSheet && Array.isArray(document.adoptedStyleSheets)) {"
      "    try { document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== window.__velvyModSheet); } catch {}"
      "    window.__velvyModSheet = null;"
      "  }"
      "  const prevEl = document.getElementById('__velvy_page_mods__');"
      "  if (prevEl) prevEl.remove();"
      "  if (css) {"
      "    let appliedViaSheet = false;"
      "    try {"
      "      if (typeof CSSStyleSheet === 'function' && Array.isArray(document.adoptedStyleSheets)) {"
      "        const sheet = new CSSStyleSheet();"
      "        sheet.replaceSync(css);"
      "        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];"
      "        window.__velvyModSheet = sheet;"
      "        appliedViaSheet = true;"
      "      }"
      "    } catch {}"
      "    if (!appliedViaSheet) {"
      "      const el = document.createElement('style');"
      "      el.id = '__velvy_page_mods__';"
      "      el.textContent = css;"
      "      (document.head || document.documentElement).appendChild(el);"
      "    }"
      "  }"
      "  const prevShadow = window.__velvyShadowModSheets || [];"
      "  for (const item of prevShadow) {"
      "    try {"
      "      if (item.root && Array.isArray(item.root.adoptedStyleSheets)) {"
      "        item.root.adoptedStyleSheets = item.root.adoptedStyleSheets.filter((s) => s !== item.sheet);"
      "      }"
      "    } catch {}"
      "  }"
      "  window.__velvyShadowModSheets = [];"
      "  if (window.__velvyShadowModObserver) {"
      "    try { window.__velvyShadowModObserver.disconnect(); } catch {}"
      "    window.__velvyShadowModObserver = null;"
      "  }"
      "  if (!chains.length) return;"
      "  const applyShadow = () => {"
      "    const applied = window.__velvyShadowModSheets || [];"
      "    for (const chain of chains) {"
      "      let roots = [document];"
      "      for (let i = 0; i < chain.length - 1; i++) {"
      "        const next = [];"
      "        for (const r of roots) {"
      "          try {"
      "            r.querySelectorAll(chain[i]).forEach((el) => {"
      "              if (el && el.shadowRoot) next.push(el.shadowRoot);"
      "            });"
      "          } catch {}"
      "        }"
      "        roots = next;"
      "        if (!roots.length) break;"
      "      }"
      "      const leaf = chain[chain.length - 1];"
      "      const sc = leaf + ' { display: none !important; visibility: hidden !important; pointer-events: none !important; }';"
      "      for (const sr of roots) {"
      "        if (applied.some((x) => x.root === sr && x.css === sc)) continue;"
      "        try {"
      "          const sh = new CSSStyleSheet();"
      "          sh.replaceSync(sc);"
      "          sr.adoptedStyleSheets = [...sr.adoptedStyleSheets, sh];"
      "          applied.push({ root: sr, sheet: sh, css: sc });"
      "        } catch {}"
      "      }"
      "    }"
      "    window.__velvyShadowModSheets = applied;"
      "  };"
      "  applyShadow();"
      "  let timer = null;"
      "  const obs = new MutationObserver(() => {"
      "    if (timer) return;"
      "    timer = setTimeout(() => { timer = null; applyShadow(); }, 180);"
      "  });"
      "  obs.observe(document.documentElement || document, { childList: true, subtree: true });"
      "  window.__velvyShadowModObserver = obs;"
      "})();";
  rfh->ExecuteJavaScriptInIsolatedWorld(
      base::UTF8ToUTF16(js), base::NullCallback(), kVelvyIsolatedWorldId);
}

void VelvyBrowserHost::ApplyPageModificationsToWebContents(
    content::WebContents* wc,
    const std::string& url) const {
  if (!wc || !wc->GetPrimaryMainFrame()) return;
  const std::string effective_url =
      !url.empty() ? url : wc->GetVisibleURL().spec();
  wc->GetPrimaryMainFrame()->ForEachRenderFrameHost(
      [this, wc, &effective_url](content::RenderFrameHost* rfh) {
        if (rfh && rfh->IsRenderFrameLive()) {
          ApplyPageModificationsToFrame(wc, rfh, effective_url);
        }
      });
}

void VelvyBrowserHost::ApplyPageModificationsToAllTabs() {
  for (VelvyBrowserHost* h : GetAllHosts()) {
    if (!h || h->is_destroying_) continue;
    for (const auto& t : h->tabs_) {
      if (t->web_contents && !t->is_sleeping) {
        const std::string live_url = t->web_contents->GetLastCommittedURL().spec();
        h->ApplyPageModificationsToWebContents(
            t->web_contents, !live_url.empty() ? live_url : t->url);
      }
    }
    if (h->glance_contents_) {
      const std::string live_url = h->glance_contents_->GetLastCommittedURL().spec();
      h->ApplyPageModificationsToWebContents(
          h->glance_contents_.get(),
          !live_url.empty() ? live_url : h->glance_url_);
    }
  }
}

void VelvyBrowserHost::UndoLastPageSelector(const std::string& raw_host) {
  const std::string host = NormalizeHost(raw_host);
  if (host.empty() || is_private_window_) return;
  auto* store = VelvyConfigStore::GetInstance();
  auto* mods = store->mutable_config().FindList("pageModifications");
  if (!mods) return;
  bool changed = false;
  for (auto& m : *mods) {
    if (m.is_dict() && m.GetDict().FindString("host") &&
        *m.GetDict().FindString("host") == host) {
      if (auto* sels = m.GetDict().FindList("selectors");
          sels && !sels->empty()) {
        sels->erase(sels->end() - 1);
        m.GetDict().Set("updatedAt", VelvyConfigStore::CurrentIsoTimestamp());
        changed = true;
      }
    }
  }
  if (!changed) return;
  mods->EraseIf([](const base::Value& v) {
    return v.is_dict() && (!v.GetDict().FindList("selectors") ||
                           v.GetDict().FindList("selectors")->empty());
  });
  store->Save();
  ApplyPageModificationsToAllTabs();
  VelvyBrowserHost::BroadcastAllHosts();
}

void VelvyBrowserHost::ClearPageModificationsForHost(
    const std::string& raw_host) {
  const std::string host = NormalizeHost(raw_host);
  if (host.empty()) return;
  auto* store = VelvyConfigStore::GetInstance();
  if (auto* mods = store->mutable_config().FindList("pageModifications")) {
    mods->EraseIf([&host](const base::Value& v) {
      return v.is_dict() && v.GetDict().FindString("host") &&
             *v.GetDict().FindString("host") == host;
    });
    store->Save();
    ApplyPageModificationsToAllTabs();
    VelvyBrowserHost::BroadcastAllHosts();
  }
}

std::vector<VelvyHooks::ContextMenuItem>
VelvyBrowserHost::GetPageContextMenuItems(content::WebContents* wc) const {
  std::vector<VelvyHooks::ContextMenuItem> items;
  if (!wc || is_private_window_) return items;
  const GURL url = wc->GetVisibleURL();
  if (!url.is_valid() || (!url.SchemeIs("http") && !url.SchemeIs("https"))) {
    return items;
  }
  items.push_back(
      {VelvyHooks::kContextMenuRemoveElement, u"Remove an Element\u2026"});

  const std::string host = NormalizeHost(url.spec());
  size_t mod_count = 0;
  if (!host.empty()) {
    if (const auto* mods = VelvyConfigStore::GetInstance()->config().FindList(
            "pageModifications")) {
      for (const auto& m : *mods) {
        if (!m.is_dict()) continue;
        const auto* mh = m.GetDict().FindString("host");
        if (!mh || *mh != host) continue;
        if (const auto* sels = m.GetDict().FindList("selectors")) {
          mod_count = sels->size();
        }
        break;
      }
    }
  }
  if (mod_count > 0) {
    items.push_back({VelvyHooks::kContextMenuUndoRemovedElement,
                     u"Undo Last Removed Element"});
    items.push_back(
        {VelvyHooks::kContextMenuRestoreRemovedElements,
         base::UTF8ToUTF16("Restore All Removed Elements (" +
                           base::NumberToString(mod_count) + ")")});
  }
  return items;
}

std::vector<VelvyHooks::ContextMenuItem>
VelvyBrowserHost::GetPostInspectPageContextMenuItems(
    content::WebContents* wc) const {
  std::vector<VelvyHooks::ContextMenuItem> items;
  if (!wc) return items;
  items.push_back({VelvyHooks::kContextMenuInspectApi, u"Inspect API"});
  return items;
}

void VelvyBrowserHost::ExecutePageContextMenuCommand(content::WebContents* wc,
                                                     int command_id) {
  if (!wc) return;
  if (command_id == VelvyHooks::kContextMenuInspectApi) {
    OpenApiInspectorForWebContents(wc);
    return;
  }
  if (is_private_window_) return;
  if (command_id == VelvyHooks::kContextMenuRemoveElement) {
    StartElementPickerForWebContents(wc);
    return;
  }
  const std::string host = NormalizeHost(wc->GetVisibleURL().spec());
  if (host.empty()) return;
  if (command_id == VelvyHooks::kContextMenuUndoRemovedElement) {
    UndoLastPageSelector(host);
  } else if (command_id == VelvyHooks::kContextMenuRestoreRemovedElements) {
    ClearPageModificationsForHost(host);
  }
}

void VelvyBrowserHost::EnsureDockedApiInspectorView() {
  if (api_inspector_web_view_ || !browser_view_) return;
  Profile* profile = browser_view_->GetProfile();
  auto view = std::make_unique<views::WebView>(profile);
  view->SetPaintToLayer();
  content::WebContents* wc = view->GetWebContents();
  api_inspector_delegate_ = std::make_unique<UiWebContentsDelegate>(this, false);
  wc->SetDelegate(api_inspector_delegate_.get());
  GetUiWebContentsRegistry()[wc] = this;
  view->LoadInitialURL(GURL("chrome://velvy/api-inspector/index.html"));
  view->SetVisible(false);
  api_inspector_web_view_ = browser_view_->AddChildView(std::move(view));
}

void VelvyBrowserHost::OpenDetachedApiInspectorWindow() {
  if (api_inspector_detached_widget_) {
    api_inspector_detached_widget_->Show();
    api_inspector_detached_widget_->Activate();
    return;
  }
  if (!browser_view_) return;
  Profile* profile = browser_view_->GetProfile();

  auto delegate = std::make_unique<views::WidgetDelegate>();
  delegate->SetTitle(u"Inspect API \x2014 Velvy");
  delegate->SetShowTitle(true);
  delegate->SetShowCloseButton(true);
  delegate->SetHasWindowSizeControls(true);
  delegate->SetCanFullscreen(false);

  auto web_view = std::make_unique<views::WebView>(profile);
  content::WebContents* wc = web_view->GetWebContents();
  api_inspector_detached_delegate_ = std::make_unique<UiWebContentsDelegate>(
      this, /*capture_drag=*/false, /*is_detached_window=*/true);
  wc->SetDelegate(api_inspector_detached_delegate_.get());
  GetUiWebContentsRegistry()[wc] = this;
  web_view->LoadInitialURL(GURL("chrome://velvy/api-inspector/index.html"));
  api_inspector_detached_web_view_ =
      delegate->SetContentsView(std::move(web_view));
  api_inspector_detached_widget_delegate_ = std::move(delegate);

  gfx::Rect bounds(160, 120, 960, 680);
  if (browser_view_->GetWidget()) {
    gfx::Rect parent_bounds = browser_view_->GetWidget()->GetWindowBoundsInScreen();
    bounds = gfx::Rect(parent_bounds.x() + 80, parent_bounds.y() + 60, 960, 680);
  }

  auto widget = std::make_unique<views::Widget>();
  views::Widget::InitParams params(
      views::Widget::InitParams::CLIENT_OWNS_WIDGET,
      views::Widget::InitParams::TYPE_WINDOW);
  params.delegate = api_inspector_detached_widget_delegate_.get();
  params.bounds = bounds;
  params.name = "VelvyApiInspectorWindow";
  if (browser_view_->GetWidget()) {
    params.context = browser_view_->GetWidget()->GetNativeWindow();
  }
  widget->Init(std::move(params));
  widget->MakeCloseSynchronous(base::BindOnce(
      [](base::WeakPtr<VelvyBrowserHost> self, views::Widget::ClosedReason) {
        if (self) {
          self->OnDetachedApiInspectorWindowClosed();
        }
      },
      weak_factory_.GetWeakPtr()));
  api_inspector_detached_widget_ = std::move(widget);
  api_inspector_detached_widget_->Show();
}

void VelvyBrowserHost::DestroyDetachedApiInspectorWindow() {
  if (!api_inspector_detached_widget_ &&
      !api_inspector_detached_widget_delegate_) {
    return;
  }
  closing_detached_api_inspector_ = true;
  if (api_inspector_detached_web_view_) {
    if (content::WebContents* wc =
            api_inspector_detached_web_view_->web_contents()) {
      wc->SetDelegate(nullptr);
      GetUiWebContentsRegistry().erase(wc);
    }
    api_inspector_detached_web_view_ = nullptr;
  }
  api_inspector_detached_widget_.reset();
  api_inspector_detached_widget_delegate_.reset();
  api_inspector_detached_delegate_.reset();
  closing_detached_api_inspector_ = false;
}

void VelvyBrowserHost::OnDetachedApiInspectorWindowClosed() {
  if (closing_detached_api_inspector_) return;
  CloseApiInspector();
}

void VelvyBrowserHost::OpenApiInspectorForWebContents(
    content::WebContents* wc) {
  if (!api_inspector_ || !wc) return;
  std::string tab_id;
  std::string title;
  std::string url = wc->GetVisibleURL().spec();
  if (TabRecord* tab = FindTabByWebContents(wc)) {
    tab_id = tab->id;
    title = !tab->custom_title.empty()
                ? tab->custom_title
                : (!tab->title.empty() ? tab->title : tab->url);
    if (!tab->url.empty()) url = tab->url;
  } else if (glance_contents_.get() == wc) {
    tab_id = "glance";
    title = !glance_title_.empty() ? glance_title_ : glance_url_;
    if (!glance_url_.empty()) url = glance_url_;
  } else {
    return;
  }

  api_inspector_->AttachToTab(tab_id, wc, title, url);
  if (api_inspector_->dock_side() == "detached") {
    OpenDetachedApiInspectorWindow();
  } else {
    DestroyDetachedApiInspectorWindow();
    EnsureDockedApiInspectorView();
  }
  LayoutBrowserView();
  BroadcastApiInspectorState(api_inspector_->BuildStateDict());
}

void VelvyBrowserHost::OpenApiInspectorForTabId(const std::string& tab_id) {
  if (!api_inspector_) return;
  content::WebContents* target_wc = nullptr;
  if (!tab_id.empty()) {
    if (tab_id == "glance") {
      target_wc = glance_contents_.get();
    } else if (TabRecord* tab = FindTabById(tab_id)) {
      target_wc = tab->web_contents;
    }
  } else {
    target_wc = GetFocusedTabWebContents();
  }
  if (target_wc) {
    OpenApiInspectorForWebContents(target_wc);
  }
}

void VelvyBrowserHost::CloseApiInspector() {
  const bool had_open =
      (api_inspector_ && api_inspector_->is_open()) ||
      api_inspector_detached_widget_ != nullptr ||
      api_inspector_detached_widget_delegate_ != nullptr;
  if (api_inspector_) {
    api_inspector_->Close();
  }
  DestroyDetachedApiInspectorWindow();
  if (!is_destroying_ && had_open) {
    LayoutBrowserView();
  }
}

void VelvyBrowserHost::SetApiInspectorDock(const std::string& side) {
  if (!api_inspector_) return;
  if (side != "right" && side != "bottom" && side != "left" &&
      side != "detached") {
    return;
  }
  api_inspector_->SetDockSide(side);
  if (!api_inspector_->is_open()) return;
  if (side == "detached") {
    OpenDetachedApiInspectorWindow();
  } else {
    DestroyDetachedApiInspectorWindow();
    EnsureDockedApiInspectorView();
  }
  LayoutBrowserView();
  BroadcastApiInspectorState(api_inspector_->BuildStateDict());
}

void VelvyBrowserHost::SetApiInspectorSizeRatio(double ratio) {
  if (!api_inspector_) return;
  api_inspector_->SetSizeRatio(ratio);
  if (api_inspector_->is_open() && api_inspector_->dock_side() != "detached") {
    LayoutBrowserView();
  }
}

void VelvyBrowserHost::BroadcastApiInspectorState(
    const base::DictValue& state) {
  if (is_destroying_) return;
  content::WebContents* docked_wc =
      api_inspector_web_view_ ? api_inspector_web_view_->web_contents()
                              : nullptr;
  content::WebContents* detached_wc =
      api_inspector_detached_web_view_
          ? api_inspector_detached_web_view_->web_contents()
          : nullptr;
  for (VelvyWebUIHandler* h : ui_handlers_) {
    content::WebContents* wc = h->GetWebContents();
    if (wc && (wc == docked_wc || wc == detached_wc)) {
      h->EmitApiInspectorState(state);
    }
  }
}

void VelvyBrowserHost::StartElementPickerOnFocusedTab() {
  content::WebContents* wc =
      glance_active_ ? glance_contents_.get() : GetFocusedTabWebContents();
  StartElementPickerForWebContents(wc);
}

void VelvyBrowserHost::CancelElementPickerInAllFrames(
    content::WebContents* wc) {
  if (!wc || !wc->GetPrimaryMainFrame()) return;
  wc->GetPrimaryMainFrame()->ForEachRenderFrameHost(
      [](content::RenderFrameHost* rfh) {
        if (rfh && rfh->IsRenderFrameLive()) {
          rfh->ExecuteJavaScriptInIsolatedWorld(
              u"(() => { if (window.__velvyPickerCleanup) window.__velvyPickerCleanup(); window.__velvyPickerResult = null; })()",
              base::NullCallback(), kVelvyIsolatedWorldId);
        }
      });
}

void VelvyBrowserHost::CancelActiveElementPicker() {
  if (!element_picker_active_) return;
  element_picker_active_ = false;
  element_picker_generation_ += 1;
  element_picker_poll_timer_.Stop();
  if (element_picker_wc_) {
    CancelElementPickerInAllFrames(element_picker_wc_.get());
    element_picker_wc_.reset();
  }
}

void VelvyBrowserHost::StartElementPickerForWebContents(
    content::WebContents* wc) {
  if (!wc || !wc->GetPrimaryMainFrame()) return;

  if (element_picker_wc_ && element_picker_wc_.get() != wc) {
    CancelElementPickerInAllFrames(element_picker_wc_.get());
  }

  wc->Focus();
  element_picker_active_ = true;
  element_picker_generation_ += 1;
  element_picker_wc_ = wc->GetWeakPtr();

  const std::u16string main_js =
      base::UTF8ToUTF16(BuildElementPickerScript(/*show_hud=*/true));
  const std::u16string sub_js =
      base::UTF8ToUTF16(BuildElementPickerScript(/*show_hud=*/false));
  content::RenderFrameHost* primary = wc->GetPrimaryMainFrame();
  primary->ForEachRenderFrameHost([&](content::RenderFrameHost* rfh) {
    if (!rfh || !rfh->IsRenderFrameLive()) return;
    rfh->ExecuteJavaScriptInIsolatedWorld(
        rfh == primary ? main_js : sub_js, base::NullCallback(),
        kVelvyIsolatedWorldId);
  });

  element_picker_poll_timer_.Start(
      FROM_HERE, base::Milliseconds(120),
      base::BindRepeating(&VelvyBrowserHost::PollElementPickerResult,
                          base::Unretained(this)));
}

void VelvyBrowserHost::OnElementPickerFrameResult(uint64_t generation,
                                                  std::string top_url,
                                                  bool is_main_frame,
                                                  std::string frame_url,
                                                  base::Value result) {
  if (!element_picker_active_ || generation != element_picker_generation_ ||
      !result.is_dict()) {
    return;
  }
  element_picker_active_ = false;
  element_picker_generation_ += 1;
  element_picker_poll_timer_.Stop();
  if (element_picker_wc_) {
    CancelElementPickerInAllFrames(element_picker_wc_.get());
  }
  element_picker_wc_.reset();

  const std::string* raw_sel = result.GetDict().FindString("selector");
  if (!raw_sel || raw_sel->empty()) {
    return;
  }
  AddPageModificationSelector(top_url, is_main_frame, frame_url, *raw_sel);
}

bool VelvyBrowserHost::AddPageModificationSelector(
    const std::string& top_url,
    bool is_main_frame,
    const std::string& frame_url,
    const std::string& raw_selector) {
  std::string trimmed =
      std::string(base::TrimWhitespaceASCII(raw_selector, base::TRIM_ALL));
  if (is_private_window_ || !IsValidPageModSelector(trimmed)) {
    return false;
  }
  const std::string top_host = NormalizeHost(top_url);
  if (top_host.empty()) return false;

  std::string stored_sel = trimmed;
  if (!is_main_frame) {
    std::string frame_host = NormalizeHost(frame_url);
    if (frame_host.empty()) frame_host = "*";
    stored_sel = "frame[" + frame_host + "]::" + trimmed;
  }

  auto* store = VelvyConfigStore::GetInstance();
  auto* mods = store->mutable_config().EnsureList("pageModifications");
  base::DictValue* entry = nullptr;
  for (auto& m : *mods) {
    if (m.is_dict() && m.GetDict().FindString("host") &&
        *m.GetDict().FindString("host") == top_host) {
      entry = &m.GetDict();
      break;
    }
  }
  if (!entry) {
    base::DictValue created;
    created.Set("host", top_host);
    created.Set("selectors", base::ListValue());
    created.Set("updatedAt", VelvyConfigStore::CurrentIsoTimestamp());
    mods->Append(std::move(created));
    entry = &mods->back().GetDict();
  }
  ListAddUniqueString(*entry->FindList("selectors"), stored_sel);
  entry->Set("updatedAt", VelvyConfigStore::CurrentIsoTimestamp());
  store->Save();
  ApplyPageModificationsToAllTabs();
  VelvyBrowserHost::BroadcastAllHosts();
  return true;
}

void VelvyBrowserHost::PollElementPickerResult() {
  if (!element_picker_active_ || !element_picker_wc_ ||
      !element_picker_wc_->GetPrimaryMainFrame()) {
    element_picker_active_ = false;
    element_picker_wc_.reset();
    element_picker_poll_timer_.Stop();
    return;
  }

  content::WebContents* target_wc = element_picker_wc_.get();
  content::RenderFrameHost* primary = target_wc->GetPrimaryMainFrame();
  const std::string top_url = target_wc->GetVisibleURL().spec();
  const uint64_t gen = element_picker_generation_;

  primary->ForEachRenderFrameHost([&](content::RenderFrameHost* rfh) {
    if (!rfh || !rfh->IsRenderFrameLive()) return;
    const bool is_main = (rfh == primary);
    const std::string frame_url = rfh->GetLastCommittedURL().spec();
    rfh->ExecuteJavaScriptInIsolatedWorld(
        u"(() => { const r = window.__velvyPickerResult; if (r) window.__velvyPickerResult = null; return r; })()",
        base::BindOnce(&VelvyBrowserHost::OnElementPickerFrameResult,
                       weak_factory_.GetWeakPtr(), gen, top_url, is_main,
                       frame_url),
        kVelvyIsolatedWorldId);
  });
}

void VelvyBrowserHost::InjectInlinePasswordHelper(content::WebContents* wc,
                                                  const std::string& url) {
  if (!wc) return;
  content::RenderFrameHost* rfh = wc->GetPrimaryMainFrame();
  if (!rfh || rfh->GetLastCommittedOrigin().opaque()) return;
  const GURL parsed = rfh->GetLastCommittedURL();
  if (!parsed.is_valid() ||
      (!parsed.SchemeIs("http") && !parsed.SchemeIs("https"))) {
    return;
  }
  const std::string committed_url = parsed.spec();
  (void)url;

  auto* vault = VelvyPasswordStore::GetInstance();
  const bool locked = vault->IsLocked();
  base::ListValue creds_json;
  if (!locked) {
    for (const auto& entry : vault->FindForPageUrl(committed_url)) {
      base::DictValue d;
      d.Set("id", entry.id);
      d.Set("username", entry.username);
      d.Set("password", entry.password);
      d.Set("host", entry.host);
      d.Set("requireHttps",
            base::StartsWith(entry.origin, "https://",
                             base::CompareCase::INSENSITIVE_ASCII));
      creds_json.Append(std::move(d));
    }
  }
  std::string creds_serialized;
  base::JSONWriter::Write(creds_json, &creds_serialized);

  const std::string js =
      "(() => {"
      "  const HOST = window.location.host.toLowerCase();"
      "  const ORIGIN = window.location.origin.toLowerCase();"
      "  window.__velvyPwState = { creds: " + creds_serialized + ", locked: " +
      std::string(locked ? "true" : "false") + ", host: HOST, origin: ORIGIN };"
      "  const findPwInputs = () => Array.from(document.querySelectorAll('input[type=\"password\"]')).filter((i) => !i.disabled && !i.readOnly);"
      "  const setVal = (el, v) => {"
      "    if (!el) return;"
      "    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');"
      "    if (desc && desc.set) desc.set.call(el, v); else el.value = v;"
      "    el.dispatchEvent(new Event('input', { bubbles: true }));"
      "    el.dispatchEvent(new Event('change', { bubbles: true }));"
      "  };"
      "  const findUserInput = (pw) => {"
      "    const scope = pw.form || document;"
      "    const all = Array.from(scope.querySelectorAll('input'));"
      "    const idx = all.indexOf(pw);"
      "    for (let i = idx - 1; i >= 0; i--) {"
      "      const t = (all[i].type || 'text').toLowerCase();"
      "      if ((t === 'text' || t === 'email' || t === 'tel') && !all[i].disabled && !all[i].readOnly) return all[i];"
      "    }"
      "    return null;"
      "  };"
      "  const POP_ID = '__velvy_pw_popover__';"
      "  const removePop = () => { const old = document.getElementById(POP_ID); if (old) old.remove(); };"
      "  const showPop = (pw) => {"
      "    removePop();"
      "    const st = window.__velvyPwState || { creds: [], locked: false };"
      "    if (!st.locked && (!st.creds || st.creds.length === 0)) return;"
      "    const r = pw.getBoundingClientRect();"
      "    if (r.width === 0 || r.height === 0) return;"
      "    const host = document.createElement('div');"
      "    host.id = POP_ID;"
      "    host.style.cssText = 'position:fixed;z-index:2147483647;left:' + Math.max(8, r.left) + 'px;top:' + (r.bottom + 6) + 'px;';"
      "    const sh = host.attachShadow({ mode: 'closed' });"
      "    const card = document.createElement('div');"
      "    card.style.cssText = 'min-width:240px;max-width:340px;padding:6px;border-radius:12px;background:rgba(20,21,28,0.97);border:1px solid rgba(255,255,255,0.12);box-shadow:0 12px 32px rgba(0,0,0,0.45);font-family:-apple-system,BlinkMacSystemFont,sans-serif;color:#f4f4f8;';"
      "    const hdr = document.createElement('div');"
      "    hdr.style.cssText = 'font-size:10px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:rgba(165,180,252,0.85);padding:4px 8px 6px;';"
      "    hdr.textContent = 'Velvy Passwords';"
      "    card.appendChild(hdr);"
      "    if (st.locked) {"
      "      const btn = document.createElement('button');"
      "      btn.type = 'button';"
      "      btn.style.cssText = 'width:100%;text-align:left;padding:8px 10px;border:none;border-radius:8px;background:rgba(16,185,129,0.16);color:#6ee7b7;font-size:12px;font-weight:500;cursor:pointer;';"
      "      btn.textContent = 'Unlock Velvy Password Vault…';"
      "      btn.onmousedown = (e) => { e.preventDefault(); window.__velvyUnlockRequested = true; removePop(); };"
      "      card.appendChild(btn);"
      "    } else {"
      "      for (const c of st.creds) {"
      "        if (!c.host || window.location.host.toLowerCase() !== String(c.host).toLowerCase()) continue;"
      "        if (c.requireHttps && window.location.protocol !== 'https:') continue;"
      "        const btn = document.createElement('button');"
      "        btn.type = 'button';"
      "        btn.style.cssText = 'width:100%;display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left;padding:7px 9px;border:none;border-radius:8px;background:transparent;color:#f4f4f8;font-size:12px;cursor:pointer;';"
      "        btn.onmouseenter = () => { btn.style.background = 'rgba(255,255,255,0.08)'; };"
      "        btn.onmouseleave = () => { btn.style.background = 'transparent'; };"
      "        const left = document.createElement('span');"
      "        left.textContent = c.username || '(Password only)';"
      "        const right = document.createElement('span');"
      "        right.style.cssText = 'font-size:11px;color:rgba(129,140,248,0.95);font-weight:600;';"
      "        right.textContent = 'Fill';"
      "        btn.appendChild(left); btn.appendChild(right);"
      "        btn.onmousedown = (e) => {"
      "          e.preventDefault();"
      "          if (window.location.host.toLowerCase() !== String(c.host).toLowerCase()) { removePop(); return; }"
      "          if (c.requireHttps && window.location.protocol !== 'https:') { removePop(); return; }"
      "          const u = findUserInput(pw);"
      "          if (u && c.username) setVal(u, c.username);"
      "          setVal(pw, c.password);"
      "          removePop();"
      "        };"
      "        card.appendChild(btn);"
      "      }"
      "    }"
      "    sh.appendChild(card);"
      "    (document.documentElement || document.body).appendChild(host);"
      "  };"
      "  const captureFromPw = (pw) => {"
      "    if (!pw || !pw.value || pw.value.length < 1) return;"
      "    const u = findUserInput(pw);"
      "    window.__velvyCapturedLogin = { host: window.location.host.toLowerCase(), origin: window.location.origin.toLowerCase(), username: u ? (u.value || '').trim() : '', password: pw.value };"
      "  };"
      "  const bindInputs = () => {"
      "    const list = findPwInputs();"
      "    window.__velvyHasPasswordForm = list.length > 0;"
      "    for (const pw of list) {"
      "      if (pw.dataset.velvyBound) continue;"
      "      pw.dataset.velvyBound = '1';"
      "      pw.addEventListener('focus', () => showPop(pw));"
      "      pw.addEventListener('blur', () => setTimeout(removePop, 180));"
      "      pw.addEventListener('keydown', (e) => { if (e.key === 'Enter') captureFromPw(pw); });"
      "      if (pw.form && !pw.form.dataset.velvySubmitBound) {"
      "        pw.form.dataset.velvySubmitBound = '1';"
      "        pw.form.addEventListener('submit', () => captureFromPw(pw), true);"
      "      }"
      "    }"
      "    return list;"
      "  };"
      "  const pwInputs = bindInputs();"
      "  if (!window.__velvyPwObserver && document.documentElement) {"
      "    window.__velvyPwObserver = new MutationObserver(() => { bindInputs(); });"
      "    window.__velvyPwObserver.observe(document.documentElement, { childList: true, subtree: true });"
      "  }"
      "  if (document.activeElement && pwInputs.includes(document.activeElement)) { showPop(document.activeElement); }"
      "  return window.__velvyHasPasswordForm;"
      "})();";

  rfh->ExecuteJavaScriptInIsolatedWorld(
      base::UTF8ToUTF16(js),
      base::BindOnce(
          [](base::WeakPtr<VelvyBrowserHost> self, content::WebContents* target,
             base::Value res) {
            if (!self) return;
            if (auto* tab = self->FindTabByWebContents(target)) {
              bool has_form = res.is_bool() && res.GetBool();
              if (tab->has_password_form != has_form) {
                tab->has_password_form = has_form;
                self->ScheduleSnapshotBroadcast();
              }
            }
          },
          weak_factory_.GetWeakPtr(), wc),
      kVelvyIsolatedWorldId);
}

void VelvyBrowserHost::RefreshInlinePasswordHelpers() {
  for (VelvyBrowserHost* h : GetAllHosts()) {
    if (!h || h->is_destroying_) continue;
    for (const auto& t : h->tabs_) {
      if (t->web_contents && !t->is_sleeping &&
          t->web_contents->GetPrimaryMainFrame()) {
        const GURL committed =
            t->web_contents->GetPrimaryMainFrame()->GetLastCommittedURL();
        if (committed.is_valid()) {
          h->InjectInlinePasswordHelper(t->web_contents, committed.spec());
        }
      }
    }
  }
}

void VelvyBrowserHost::PollPasswordCaptureOnActiveTab() {
  if (is_private_window_ || overlay_state_.has_value()) return;
  TabRecord* tab = GetFocusedTab();
  if (!tab || tab->is_sleeping || !tab->web_contents ||
      !tab->web_contents->GetPrimaryMainFrame()) {
    return;
  }
  content::RenderFrameHost* rfh = tab->web_contents->GetPrimaryMainFrame();
  if (rfh->GetLastCommittedOrigin().opaque()) return;
  const GURL committed = rfh->GetLastCommittedURL();
  if (!committed.is_valid() ||
      (!committed.SchemeIs("http") && !committed.SchemeIs("https"))) {
    return;
  }
  const std::string tab_id = tab->id;
  const std::string committed_url = committed.spec();

  rfh->ExecuteJavaScriptInIsolatedWorld(
      u"(() => {"
      u"  const out = { hasForm: !!window.__velvyHasPasswordForm };"
      u"  if (window.__velvyUnlockRequested) { out.unlock = true; window.__velvyUnlockRequested = false; }"
      u"  if (window.__velvyCapturedLogin) { out.captured = window.__velvyCapturedLogin; window.__velvyCapturedLogin = null; }"
      u"  return out;"
      u"})()",
      base::BindOnce(
          [](base::WeakPtr<VelvyBrowserHost> self, std::string tid,
             std::string committed_spec, base::Value res) {
            if (!self || !res.is_dict()) return;
            const auto& d = res.GetDict();
            const bool has_form = d.FindBool("hasForm").value_or(false);
            if (auto* t = self->FindTabById(tid);
                t && t->has_password_form != has_form) {
              t->has_password_form = has_form;
              self->ScheduleSnapshotBroadcast();
            }
            if (d.FindBool("unlock").value_or(false)) {
              base::DictValue ov;
              ov.Set("type", "settings");
              ov.Set("initialTab", "passwords");
              self->ShowOverlayState(std::move(ov));
              return;
            }
            const auto* cap = d.FindDict("captured");
            if (!cap) return;
            const std::string* password = cap->FindString("password");
            const std::string username =
                cap->FindString("username") ? *cap->FindString("username") : "";
            if (!password || password->empty()) return;

            // Derive authoritative host & origin from the browser's committed
            // primary main frame URL rather than trusting renderer strings.
            auto trusted_target =
                VelvyPasswordStore::NormalizeCredentialTarget(committed_spec);
            if (!trusted_target.has_value()) return;
            const std::string& host = trusted_target->host;
            const std::string& origin = trusted_target->origin;
            if (const std::string* cap_origin = cap->FindString("origin");
                cap_origin && !cap_origin->empty() &&
                base::ToLowerASCII(*cap_origin) != origin) {
              return;
            }

            auto* store = VelvyConfigStore::GetInstance();
            if (ListContainsString(
                    store->config().FindList("ignoredPasswordHosts"), host)) {
              return;
            }

            auto* vault = VelvyPasswordStore::GetInstance();
            std::string existing_id;
            if (!vault->IsLocked()) {
              for (const auto& e : vault->FindForPageUrl(origin)) {
                if (base::ToLowerASCII(e.username) ==
                    base::ToLowerASCII(username)) {
                  if (e.password == *password) {
                    return;  // Already saved with identical password!
                  }
                  existing_id = e.id;
                  break;
                }
              }
            }

            const std::string req_id = VelvyConfigStore::GenerateId("pwsave");
            PendingPasswordSave p;
            p.host = host;
            p.origin = origin;
            p.username = username;
            p.password = *password;
            p.existing_id = existing_id;
            self->pending_password_saves_[req_id] = std::move(p);

            base::DictValue ov;
            ov.Set("type", "password-save-prompt");
            ov.Set("requestId", req_id);
            ov.Set("host", host);
            ov.Set("origin", origin);
            ov.Set("username", username);
            ov.Set("passwordLength", static_cast<int>(password->size()));
            ov.Set("isUpdate", !existing_id.empty());
            if (!existing_id.empty()) ov.Set("existingId", existing_id);
            self->ShowOverlayState(std::move(ov));
          },
          weak_factory_.GetWeakPtr(), tab_id, committed_url),
      kVelvyIsolatedWorldId);
}

void VelvyBrowserHost::FetchSearchSuggestions(VelvyWebUIHandler* handler,
                                              int call_id,
                                              const std::string& raw_query) {
  // Always resolve any superseded in-flight suggestion request cleanly so the
  // renderer never accumulates leaked unsettled Promises.
  if (pending_suggestions_cancel_) {
    std::move(pending_suggestions_cancel_).Run();
  }
  suggestions_loader_.reset();

  auto reply_empty = [&]() {
    if (ui_handlers_.count(handler)) {
      handler->ResolveCall(call_id, true, base::Value(base::ListValue()));
    }
  };

  const auto& cfg = VelvyConfigStore::GetInstance()->config();
  if (is_private_window_ ||
      !cfg.FindBool("searchSuggestionsEnabled").value_or(true)) {
    reply_empty();
    return;
  }

  std::string q(base::TrimWhitespaceASCII(raw_query, base::TRIM_ALL));
  if (q.size() < 2 || q.size() > 200 || q.find("://") != std::string::npos ||
      q.find("//") != std::string::npos || q.find(':') != std::string::npos ||
      q.find('\\') != std::string::npos || q.find('@') != std::string::npos ||
      q.front() == '>' ||
      (q.find(' ') == std::string::npos &&
       (q.find('.') != std::string::npos ||
        base::StartsWith(q, "localhost", base::CompareCase::INSENSITIVE_ASCII)))) {
    reply_empty();
    return;
  }

  const std::string* eng_ptr = cfg.FindString("searchEngine");
  const std::string eng = eng_ptr ? *eng_ptr : "google";
  if (eng == "custom" || eng == "perplexity") {
    reply_empty();
    return;
  }
  const std::string enc = base::EscapeQueryParamValue(q, true);
  std::string endpoint;
  if (eng == "duckduckgo") {
    endpoint = "https://duckduckgo.com/ac/?q=" + enc + "&type=list";
  } else if (eng == "brave") {
    endpoint = "https://search.brave.com/api/suggest?q=" + enc;
  } else if (eng == "bing") {
    endpoint = "https://api.bing.com/osjson.aspx?query=" + enc;
  } else if (eng == "kagi") {
    endpoint = "https://kagi.com/api/autosuggest?q=" + enc;
  } else {
    endpoint =
        "https://suggestqueries.google.com/complete/search?client=chrome&q=" +
        enc;
  }

  auto* factory = browser_view_->GetProfile()
                      ->GetDefaultStoragePartition()
                      ->GetURLLoaderFactoryForBrowserProcess()
                      .get();
  if (!factory) {
    reply_empty();
    return;
  }

  auto req = std::make_unique<network::ResourceRequest>();
  req->url = GURL(endpoint);
  req->method = "GET";
  req->credentials_mode = network::mojom::CredentialsMode::kOmit;

  pending_suggestions_cancel_ = base::BindOnce(
      [](base::WeakPtr<VelvyBrowserHost> self, VelvyWebUIHandler* h, int cid) {
        if (self && self->ui_handlers_.count(h)) {
          h->ResolveCall(cid, true, base::Value(base::ListValue()));
        }
      },
      weak_factory_.GetWeakPtr(), handler, call_id);

  suggestions_loader_ = network::SimpleURLLoader::Create(
      std::move(req), MISSING_TRAFFIC_ANNOTATION);
  suggestions_loader_->SetTimeoutDuration(base::Milliseconds(2500));
  suggestions_loader_->DownloadToString(
      factory,
      base::BindOnce(
          [](base::WeakPtr<VelvyBrowserHost> self, VelvyWebUIHandler* h,
             int cid, std::optional<std::string> body) {
            if (self) {
              self->pending_suggestions_cancel_.Reset();
            }
            base::ListValue out;
            if (body.has_value() && !body->empty()) {
              if (auto parsed = base::JSONReader::Read(
                      *body, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
                  parsed.has_value() && parsed->is_list()) {
                const auto& arr = parsed->GetList();
                if (arr.size() >= 2 && arr[1].is_list()) {
                  std::set<std::string> seen;
                  for (const auto& item : arr[1].GetList()) {
                    if (item.is_string() && !item.GetString().empty() &&
                        seen.insert(item.GetString()).second) {
                      out.Append(item.GetString());
                      if (out.size() >= 6) break;
                    }
                  }
                }
              }
            }
            if (self && self->ui_handlers_.count(h)) {
              h->ResolveCall(cid, true, base::Value(std::move(out)));
            }
          },
          weak_factory_.GetWeakPtr(), handler, call_id),
      64 * 1024);
}

void VelvyBrowserHost::ClearSiteBrowsingData(const std::string& url_or_host,
                                             const std::string& space_id) {
  const std::string host = NormalizeHost(url_or_host);
  Profile* profile = browser_view_->GetProfile();
  if (host.empty() || !profile || !profile->GetBrowsingDataRemover()) return;

  const std::string target_space =
      space_id.empty() ? active_space_id_ : space_id;
  auto filter = content::BrowsingDataFilterBuilder::Create(
      content::BrowsingDataFilterBuilder::Mode::kDelete);
  // BrowsingDataFilterBuilder::AddRegisterableDomain requires an eTLD+1
  // registerable domain, IP address, or intranet hostname (passing a subdomain
  // violates Chromium's DCHECK and silently matches zero data).
  std::string registerable_domain =
      net::registry_controlled_domains::GetDomainAndRegistry(
          host, net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES);
  if (registerable_domain.empty()) registerable_domain = host;
  filter->AddRegisterableDomain(registerable_domain);
  filter->SetStoragePartitionConfig(
      GetStoragePartitionConfigForSpace(target_space));
  profile->GetBrowsingDataRemover()->RemoveWithFilter(
      base::Time(), base::Time::Max(),
      content::BrowsingDataRemover::DATA_TYPE_CACHE |
          content::BrowsingDataRemover::DATA_TYPE_COOKIES |
          content::BrowsingDataRemover::DATA_TYPE_DOM_STORAGE |
          content::BrowsingDataRemover::DATA_TYPE_DEVICE_BOUND_SESSIONS,
      content::BrowsingDataRemover::ORIGIN_TYPE_UNPROTECTED_WEB,
      std::move(filter));
}

void VelvyBrowserHost::ClearSpaceBrowsingData(const std::string& scope) {
  ClearStoragePartitionForSpace(active_space_id_, scope);
}

void VelvyBrowserHost::ClearStoragePartitionForSpace(
    const std::string& space_id,
    const std::string& scope) {
  Profile* profile = browser_view_->GetProfile();
  if (!profile || !profile->GetBrowsingDataRemover()) return;
  uint64_t mask = content::BrowsingDataRemover::DATA_TYPE_CACHE;
  if (scope == "all") {
    mask |= content::BrowsingDataRemover::DATA_TYPE_COOKIES |
            content::BrowsingDataRemover::DATA_TYPE_DOM_STORAGE |
            content::BrowsingDataRemover::DATA_TYPE_DEVICE_BOUND_SESSIONS |
            content::BrowsingDataRemover::DATA_TYPE_PRIVACY_SANDBOX;
  }
  // Mode::kPreserve with no preserved origins deletes ALL data strictly within
  // this Space's StoragePartition, leaving every other Space untouched.
  auto filter = content::BrowsingDataFilterBuilder::Create(
      content::BrowsingDataFilterBuilder::Mode::kPreserve);
  filter->SetStoragePartitionConfig(
      GetStoragePartitionConfigForSpace(space_id));
  profile->GetBrowsingDataRemover()->RemoveWithFilter(
      base::Time(), base::Time::Max(), mask,
      content::BrowsingDataRemover::ORIGIN_TYPE_UNPROTECTED_WEB,
      std::move(filter));
}

void VelvyBrowserHost::RefreshTabFaviconDataUrl(TabRecord* tab,
                                                content::WebContents* wc) {
  if (!tab || !wc) return;
  if (auto* driver = favicon::ContentFaviconDriver::FromWebContents(wc)) {
    gfx::Image img = driver->GetFavicon();
    if (!img.IsEmpty()) {
      auto png = gfx::PNGCodec::FastEncodeBGRASkBitmap(img.AsBitmap(), false);
      if (png.has_value() && !png->empty()) {
        tab->favicon = "data:image/png;base64," + base::Base64Encode(*png);
        return;
      }
    }
  }
  if (const auto& favs = wc->GetFaviconURLs(); !favs.empty()) {
    tab->favicon = favs[0]->icon_url.spec();
  }
}

}  // namespace velvy
