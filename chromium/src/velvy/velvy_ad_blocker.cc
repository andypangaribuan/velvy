// Copyright (c) 2026 Velvy Browser. All rights reserved.

#include "velvy/host/velvy_ad_blocker.h"

#include <utility>

#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/memory/self_deleting.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "net/base/net_errors.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/self_deleting_url_loader_factory.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/cpp/url_loader_completion_status.h"
#include "services/network/public/mojom/fetch_api.mojom.h"
#include "services/network/public/mojom/url_loader.mojom.h"
#include "services/network/public/mojom/url_loader_factory.mojom.h"
#include "velvy/host/velvy_config_store.h"

namespace velvy {

namespace {

constexpr char kFilterListUrl[] =
    "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=hosts&showintro=0&mimetype=plaintext";

constexpr int32_t kCosmeticWorldId = ISOLATED_WORLD_ID_CHROME_INTERNAL;

bool IsInternalOrBypassedHost(const std::string& raw_host) {
  std::string h = base::ToLowerASCII(raw_host);
  if (h.empty()) return true;
  if (h == "localhost" || h == "127.0.0.1" || h == "::1" ||
      base::StartsWith(h, "127.") || base::StartsWith(h, "10.") ||
      base::StartsWith(h, "192.168.") || base::EndsWith(h, ".local") ||
      base::EndsWith(h, ".internal") || base::EndsWith(h, ".lan") ||
      base::EndsWith(h, ".home.arpa")) {
    return true;
  }
  // Always bypass Google Auth & Chrome Web Store so sign-in/extensions never break.
  if (h == "accounts.google.com" || h == "accounts.youtube.com" ||
      h == "chromewebstore.google.com" ||
      base::EndsWith(h, ".accounts.google.com")) {
    return true;
  }
  return false;
}

class VelvyAdBlockerThrottle : public blink::URLLoaderThrottle {
 public:
  VelvyAdBlockerThrottle(
      VelvyAdBlocker* blocker,
      const base::RepeatingCallback<content::WebContents*()>& wc_getter,
      VelvyAdBlocker::BlockedNotifier notifier)
      : blocker_(blocker),
        wc_getter_(wc_getter),
        notifier_(std::move(notifier)) {}

  void WillStartRequest(network::ResourceRequest* request,
                        bool* defer) override {
    if (!request || !blocker_->IsEnabled()) return;
    if (request->destination == network::mojom::RequestDestination::kDocument) {
      return;  // Never block top-level document navigations.
    }
    content::WebContents* wc = wc_getter_ ? wc_getter_.Run() : nullptr;
    GURL page_url = wc ? wc->GetLastCommittedURL() : GURL();
    if (blocker_->ShouldBlockRequest(request->url, page_url, false)) {
      if (wc && notifier_) {
        notifier_.Run(wc);
      }
      delegate_->CancelWithError(net::ERR_BLOCKED_BY_CLIENT, "VelvyAdBlocker");
    }
  }

  void WillRedirectRequest(
      net::RedirectInfo* redirect_info,
      const network::mojom::URLResponseHead& response_head,
      bool* defer,
      network::HttpRequestHeadersUpdateParams* headers_update_params) override {
    if (!redirect_info || !blocker_->IsEnabled()) return;
    content::WebContents* wc = wc_getter_ ? wc_getter_.Run() : nullptr;
    GURL page_url = wc ? wc->GetLastCommittedURL() : GURL();
    if (blocker_->ShouldBlockRequest(redirect_info->new_url, page_url, false)) {
      if (wc && notifier_) {
        notifier_.Run(wc);
      }
      delegate_->CancelWithError(net::ERR_BLOCKED_BY_CLIENT, "VelvyAdBlocker");
    }
  }

 private:
  raw_ptr<VelvyAdBlocker> blocker_;
  base::RepeatingCallback<content::WebContents*()> wc_getter_;
  VelvyAdBlocker::BlockedNotifier notifier_;
};

class VelvyAdBlockSubresourceFactory
    : public network::SelfDeletingURLLoaderFactory {
 public:
  VelvyAdBlockSubresourceFactory(
      mojo::PendingReceiver<network::mojom::URLLoaderFactory> loader_receiver,
      mojo::PendingRemote<network::mojom::URLLoaderFactory>
          target_factory_remote,
      base::WeakPtr<content::WebContents> wc,
      GURL initiator_url,
      base::SelfDeletingPassKey pass_key)
      : network::SelfDeletingURLLoaderFactory(std::move(loader_receiver),
                                              pass_key),
        wc_(std::move(wc)),
        initiator_url_(std::move(initiator_url)) {
    target_factory_.Bind(std::move(target_factory_remote));
    target_factory_.set_disconnect_handler(
        base::BindOnce(&VelvyAdBlockSubresourceFactory::OnTargetFactoryError,
                       base::Unretained(this)));
  }

  void CreateLoaderAndStart(
      mojo::PendingReceiver<network::mojom::URLLoader> loader_receiver,
      int32_t request_id,
      uint32_t options,
      const network::ResourceRequest& request,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client,
      const net::MutableNetworkTrafficAnnotationTag& traffic_annotation)
      override {
    auto* blocker = VelvyAdBlocker::GetInstance();
    GURL page_url = (wc_ && wc_->GetVisibleURL().is_valid())
                        ? wc_->GetVisibleURL()
                        : initiator_url_;
    if (blocker->ShouldBlockRequest(request.url, page_url,
                                    /*is_main_frame=*/false)) {
      mojo::Remote<network::mojom::URLLoaderClient> client_remote(
          std::move(client));
      client_remote->OnComplete(
          network::URLLoaderCompletionStatus(net::ERR_BLOCKED_BY_CLIENT));
      if (wc_) {
        blocker->NotifyBlocked(wc_.get());
      }
      return;
    }
    target_factory_->CreateLoaderAndStart(
        std::move(loader_receiver), request_id, options, request,
        std::move(client), traffic_annotation);
  }

 private:
  ~VelvyAdBlockSubresourceFactory() override = default;
  void OnTargetFactoryError() { DisconnectReceiversAndDestroy(); }

  base::WeakPtr<content::WebContents> wc_;
  GURL initiator_url_;
  mojo::Remote<network::mojom::URLLoaderFactory> target_factory_;
};

}  // namespace

// static
VelvyAdBlocker* VelvyAdBlocker::GetInstance() {
  static base::NoDestructor<VelvyAdBlocker> instance;
  return instance.get();
}

VelvyAdBlocker::VelvyAdBlocker() {
  rules_cache_path_ = VelvyConfigStore::GetInstance()->config_dir().Append(
      "adblocker-rules-chromium.txt");
  SeedBuiltinDomains();
  LoadCachedRulesFromDisk();
}

VelvyAdBlocker::~VelvyAdBlocker() = default;

void VelvyAdBlocker::SetBlockedNotifier(BlockedNotifier notifier) {
  blocked_notifier_ = std::move(notifier);
}

void VelvyAdBlocker::NotifyBlocked(content::WebContents* wc) {
  if (wc && blocked_notifier_) {
    blocked_notifier_.Run(wc);
  }
}

void VelvyAdBlocker::MaybeProxySubresourceFactory(
    content::RenderFrameHost* frame,
    const url::Origin& request_initiator,
    network::URLLoaderFactoryBuilder& factory_builder) {
  if (!IsEnabled() || !frame) return;
  content::WebContents* wc = content::WebContents::FromRenderFrameHost(frame);
  if (!wc) return;
  const GURL init_url = request_initiator.GetURL();
  if (init_url.SchemeIs("chrome") || init_url.SchemeIs("chrome-extension")) {
    return;
  }
  auto [receiver, remote] = factory_builder.Append();
  base::MakeSelfDeleting<VelvyAdBlockSubresourceFactory>(
      std::move(receiver), std::move(remote), wc->GetWeakPtr(), init_url);
}

void VelvyAdBlocker::SeedBuiltinDomains() {
  // High-signal ad networks (always active in both ads-only & ads-and-trackers).
  static constexpr const char* kAds[] = {
      "doubleclick.net",        "googlesyndication.com",
      "googleadservices.com",   "adservice.google.com",
      "pagead2.googlesyndication.com", "adnxs.com",
      "adsrvr.org",             "advertising.com",
      "amazon-adsystem.com",    "criteo.com",
      "criteo.net",             "outbrain.com",
      "taboola.com",            "pubmatic.com",
      "rubiconproject.com",     "openx.net",
      "casalemedia.com",        "popads.net",
      "popcash.net",            "propellerads.com",
      "adsterra.com",           "mgid.com",
      "revcontent.com",         "bidswitch.net",
      "smartadserver.com",      "yieldmo.com",
      "sharethrough.com",       "media.net",
      "moatads.com",            "adsafeprotected.com",
      "doubleverify.com",       "exoclick.com",
      "juicyads.com",           "trafficjunky.net",
      "adcash.com",             "hilltopads.net",
      "clickadu.com",           "zeroredirect.com",
  };
  for (const char* d : kAds) {
    ad_domains_.insert(d);
  }

  // Trackers & analytics (active in ads-and-trackers mode).
  static constexpr const char* kTrackers[] = {
      "google-analytics.com",   "googletagmanager.com",
      "connect.facebook.net",   "analytics.tiktok.com",
      "bat.bing.com",           "clarity.ms",
      "hotjar.com",             "hotjar.io",
      "mixpanel.com",           "segment.io",
      "segment.com",            "amplitude.com",
      "fullstory.com",          "mouseflow.com",
      "crazyegg.com",           "quantserve.com",
      "scorecardresearch.com",  "newrelic.com",
      "nr-data.net",            "omtrdc.net",
      "demdex.net",             "krxd.net",
      "bluekai.com",            "ads.twitter.com",
      "analytics.twitter.com",  "ads.linkedin.com",
      "px.ads.linkedin.com",    "tr.snapchat.com",
      "sc-static.net",          "branch.io",
      "app.link",               "onesignal.com",
  };
  for (const char* d : kTrackers) {
    tracker_domains_.insert(d);
  }
}

void VelvyAdBlocker::LoadCachedRulesFromDisk() {
  std::string raw;
  if (base::ReadFileToString(rules_cache_path_, &raw)) {
    ParseAndMergeHostList(raw);
    base::File::Info info;
    if (base::GetFileInfo(rules_cache_path_, &info)) {
      last_updated_at_ = VelvyConfigStore::CurrentIsoTimestamp();
    }
  }
}

void VelvyAdBlocker::ParseAndMergeHostList(const std::string& raw) {
  for (std::string_view line : base::SplitStringPiece(
           raw, "\n", base::TRIM_WHITESPACE, base::SPLIT_WANT_NONEMPTY)) {
    if (line.empty() || line[0] == '#' || line[0] == '!') continue;
    auto parts = base::SplitStringPiece(line, " \t", base::TRIM_WHITESPACE,
                                        base::SPLIT_WANT_NONEMPTY);
    std::string_view host;
    if (parts.size() >= 2 && (parts[0] == "127.0.0.1" || parts[0] == "0.0.0.0")) {
      host = parts[1];
    } else if (parts.size() == 1 && parts[0].find('.') != std::string_view::npos) {
      host = parts[0];
    }
    if (host.empty() || host.size() > 180) continue;
    std::string lower = base::ToLowerASCII(host);
    if (!IsInternalOrBypassedHost(lower)) {
      ad_domains_.insert(std::move(lower));
    }
  }
}

bool VelvyAdBlocker::IsEnabled() const {
  const auto* ab = VelvyConfigStore::GetInstance()->config().FindDict("adBlocker");
  return ab ? ab->FindBool("enabled").value_or(true) : true;
}

bool VelvyAdBlocker::IsCosmeticFilteringEnabled() const {
  const auto* ab = VelvyConfigStore::GetInstance()->config().FindDict("adBlocker");
  return ab ? ab->FindBool("cosmeticFiltering").value_or(true) : true;
}

bool VelvyAdBlocker::IsHostDisabled(const std::string& host) const {
  const auto* ab = VelvyConfigStore::GetInstance()->config().FindDict("adBlocker");
  if (!ab) return false;
  const auto* disabled = ab->FindList("disabledHosts");
  if (!disabled) return false;
  const std::string lower = base::ToLowerASCII(host);
  for (const auto& item : *disabled) {
    if (item.is_string() && base::ToLowerASCII(item.GetString()) == lower) {
      return true;
    }
  }
  return false;
}

bool VelvyAdBlocker::ShouldBypassPageUrl(const GURL& page_url) const {
  if (!page_url.is_valid()) return false;
  if (!page_url.SchemeIs("http") && !page_url.SchemeIs("https")) return true;
  std::string host = base::ToLowerASCII(page_url.host());
  return IsInternalOrBypassedHost(host) || IsHostDisabled(host);
}

bool VelvyAdBlocker::MatchesBlockedDomain(const std::string& host) const {
  const auto* ab = VelvyConfigStore::GetInstance()->config().FindDict("adBlocker");
  const bool block_trackers =
      !ab || !ab->FindString("mode") || *ab->FindString("mode") != "ads-only";

  std::string_view cur = host;
  while (!cur.empty()) {
    std::string key(cur);
    if (ad_domains_.count(key)) return true;
    if (block_trackers && tracker_domains_.count(key)) return true;
    size_t dot = cur.find('.');
    if (dot == std::string_view::npos) break;
    cur.remove_prefix(dot + 1);
  }
  return false;
}

bool VelvyAdBlocker::ShouldBlockRequest(const GURL& request_url,
                                        const GURL& page_url,
                                        bool is_main_frame) const {
  if (is_main_frame || !IsEnabled()) return false;
  if (!request_url.is_valid() ||
      (!request_url.SchemeIs("http") && !request_url.SchemeIs("https"))) {
    return false;
  }
  if (ShouldBypassPageUrl(page_url)) return false;

  const std::string req_host = base::ToLowerASCII(request_url.host());
  if (IsInternalOrBypassedHost(req_host)) return false;
  // Never block first-party host requests on their own domain.
  if (page_url.is_valid() &&
      base::ToLowerASCII(page_url.host()) == req_host) {
    return false;
  }
  return MatchesBlockedDomain(req_host);
}

std::unique_ptr<blink::URLLoaderThrottle> VelvyAdBlocker::CreateThrottle(
    const network::ResourceRequest& request,
    const base::RepeatingCallback<content::WebContents*()>& wc_getter) {
  if (!IsEnabled()) {
    return nullptr;
  }
  if (request.destination == network::mojom::RequestDestination::kDocument) {
    return nullptr;
  }
  return std::make_unique<VelvyAdBlockerThrottle>(this, wc_getter,
                                                  blocked_notifier_);
}

void VelvyAdBlocker::ApplyCosmetics(content::WebContents* wc,
                                    const GURL& page_url) const {
  if (!wc || !wc->GetPrimaryMainFrame()) return;
  if (!IsEnabled() || !IsCosmeticFilteringEnabled() ||
      ShouldBypassPageUrl(page_url)) {
    ClearCosmetics(wc);
    return;
  }
  static constexpr char16_t kCosmeticJs[] =
      u"(() => {"
      u"  if (document.getElementById('__velvy_adblock_cosmetic__')) return;"
      u"  const s = document.createElement('style');"
      u"  s.id = '__velvy_adblock_cosmetic__';"
      u"  s.textContent = '"
      u"    ins.adsbygoogle, [id^=\"google_ads_iframe\"], [id^=\"div-gpt-ad\"], "
      u"    .adsbygoogle, iframe[src*=\"doubleclick.net\"], iframe[src*=\"googlesyndication.com\"], "
      u"    [data-ad-slot], [data-google-query-id], .taboola-widget, #taboola-below-article-thumbnails, "
      u"    .OUTBRAIN, [class*=\"sponsored-ad\"], [aria-label=\"Advertisement\"] "
      u"    { display: none !important; }"
      u"  ';"
      u"  (document.head || document.documentElement).appendChild(s);"
      u"})();";
  wc->GetPrimaryMainFrame()->ExecuteJavaScriptInIsolatedWorld(
      kCosmeticJs, base::NullCallback(), kCosmeticWorldId);
}

void VelvyAdBlocker::ClearCosmetics(content::WebContents* wc) const {
  if (!wc || !wc->GetPrimaryMainFrame()) return;
  static constexpr char16_t kClearJs[] =
      u"(() => { const el = document.getElementById('__velvy_adblock_cosmetic__'); if (el) el.remove(); })();";
  wc->GetPrimaryMainFrame()->ExecuteJavaScriptInIsolatedWorld(
      kClearJs, base::NullCallback(), kCosmeticWorldId);
}

void VelvyAdBlocker::UpdateFilterLists(
    network::mojom::URLLoaderFactory* loader_factory,
    base::OnceClosure on_done) {
  if (updating_ || !loader_factory) {
    if (on_done) std::move(on_done).Run();
    return;
  }
  updating_ = true;
  last_error_.clear();

  auto req = std::make_unique<network::ResourceRequest>();
  req->url = GURL(kFilterListUrl);
  req->method = "GET";
  req->credentials_mode = network::mojom::CredentialsMode::kOmit;

  active_loader_ = network::SimpleURLLoader::Create(
      std::move(req), MISSING_TRAFFIC_ANNOTATION);
  active_loader_->SetTimeoutDuration(base::Seconds(12));
  active_loader_->DownloadToString(
      loader_factory,
      base::BindOnce(&VelvyAdBlocker::OnFilterListDownloaded,
                     base::Unretained(this), std::move(on_done)),
      2 * 1024 * 1024);
}

void VelvyAdBlocker::OnFilterListDownloaded(
    base::OnceClosure on_done,
    std::optional<std::string> response_body) {
  active_loader_.reset();
  updating_ = false;
  if (response_body.has_value() && !response_body->empty()) {
    ParseAndMergeHostList(*response_body);
    base::WriteFile(rules_cache_path_, *response_body);
    last_updated_at_ = VelvyConfigStore::CurrentIsoTimestamp();
    last_error_.clear();
  } else {
    last_error_ = "Unable to fetch filter list update.";
  }
  if (on_done) std::move(on_done).Run();
}

base::DictValue VelvyAdBlocker::BuildStatusDict() const {
  const auto* ab = VelvyConfigStore::GetInstance()->config().FindDict("adBlocker");
  base::DictValue d;
  d.Set("ready", ready_);
  d.Set("updating", updating_);
  d.Set("mode", ab && ab->FindString("mode") ? *ab->FindString("mode")
                                             : "ads-and-trackers");
  if (!last_updated_at_.empty()) d.Set("lastUpdatedAt", last_updated_at_);
  else d.Set("lastUpdatedAt", base::Value());
  if (!last_error_.empty()) d.Set("error", last_error_);
  else d.Set("error", base::Value());
  return d;
}

}  // namespace velvy
