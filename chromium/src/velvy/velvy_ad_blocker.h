// Copyright (c) 2026 Velvy Browser. All rights reserved.

#ifndef VELVY_HOST_VELVY_AD_BLOCKER_H_
#define VELVY_HOST_VELVY_AD_BLOCKER_H_

#include <memory>
#include <set>
#include <string>
#include <unordered_set>

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/no_destructor.h"
#include "base/values.h"
#include "services/network/public/cpp/url_loader_factory_builder.h"
#include "third_party/blink/public/common/loader/url_loader_throttle.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace content {
class RenderFrameHost;
class WebContents;
}

namespace network {
struct ResourceRequest;
class SimpleURLLoader;
namespace mojom {
class URLLoaderFactory;
}
}  // namespace network

namespace velvy {

// Built-in native Chromium network + cosmetic Ad & Tracker Blocker.
// - Automatically bypasses localhost, LAN/internal hosts, accounts.google.com,
//   chrome://, chrome-extension://, and per-host disabledHosts.
// - Completely bypassed with zero overhead when `config.adBlocker.enabled == false`
//   so Chrome Web Store blockers (e.g., uBlock Origin Lite) have full control.
class VelvyAdBlocker {
 public:
  using BlockedNotifier = base::RepeatingCallback<void(content::WebContents*)>;

  static VelvyAdBlocker* GetInstance();

  VelvyAdBlocker(const VelvyAdBlocker&) = delete;
  VelvyAdBlocker& operator=(const VelvyAdBlocker&) = delete;

  void SetBlockedNotifier(BlockedNotifier notifier);

  bool IsEnabled() const;
  bool IsCosmeticFilteringEnabled() const;
  bool IsHostDisabled(const std::string& host) const;
  bool ShouldBypassPageUrl(const GURL& page_url) const;

  // Checks if `request_url` should be blocked on `page_url`.
  bool ShouldBlockRequest(const GURL& request_url,
                          const GURL& page_url,
                          bool is_main_frame) const;

  // Creates a Chromium `URLLoaderThrottle` when blocking is active.
  std::unique_ptr<blink::URLLoaderThrottle> CreateThrottle(
      const network::ResourceRequest& request,
      const base::RepeatingCallback<content::WebContents*()>& wc_getter);

  // Proxies renderer subresource URLLoaderFactory when built-in ad blocker is
  // enabled (zero overhead when disabled).
  void MaybeProxySubresourceFactory(
      content::RenderFrameHost* frame,
      const url::Origin& request_initiator,
      network::URLLoaderFactoryBuilder& factory_builder);

  void NotifyBlocked(content::WebContents* wc);

  // Injects or clears cosmetic ad-hiding stylesheet in the isolated world.
  void ApplyCosmetics(content::WebContents* wc, const GURL& page_url) const;
  void ClearCosmetics(content::WebContents* wc) const;

  // Downloads fresh EasyList/Peter Lowe adserver host rules via SimpleURLLoader.
  void UpdateFilterLists(network::mojom::URLLoaderFactory* loader_factory,
                         base::OnceClosure on_done);

  base::DictValue BuildStatusDict() const;

 private:
  friend class base::NoDestructor<VelvyAdBlocker>;

  VelvyAdBlocker();
  ~VelvyAdBlocker();

  void SeedBuiltinDomains();
  void LoadCachedRulesFromDisk();
  void ParseAndMergeHostList(const std::string& raw);
  void OnFilterListDownloaded(base::OnceClosure on_done,
                              std::optional<std::string> response_body);
  bool MatchesBlockedDomain(const std::string& host) const;

  base::FilePath rules_cache_path_;
  std::unordered_set<std::string> ad_domains_;
  std::unordered_set<std::string> tracker_domains_;
  BlockedNotifier blocked_notifier_;

  bool ready_ = true;
  bool updating_ = false;
  std::string last_updated_at_;
  std::string last_error_;
  std::unique_ptr<network::SimpleURLLoader> active_loader_;
};

}  // namespace velvy

#endif  // VELVY_HOST_VELVY_AD_BLOCKER_H_
