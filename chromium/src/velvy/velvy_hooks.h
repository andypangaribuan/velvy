// Copyright (c) 2026 Velvy Browser. All rights reserved.

#ifndef VELVY_HOST_VELVY_HOOKS_H_
#define VELVY_HOST_VELVY_HOOKS_H_

#include <memory>
#include <string>
#include <vector>

#include "base/functional/callback.h"
#include "components/permissions/permission_prompt.h"
#include "content/public/browser/certificate_request_result_type.h"
#include "content/public/browser/login_delegate.h"
#include "content/public/browser/media_stream_request.h"
#include "net/base/auth.h"
#include "net/ssl/ssl_info.h"
#include "services/network/public/cpp/url_loader_factory_builder.h"
#include "third_party/blink/public/common/loader/url_loader_throttle.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace content {
class RenderFrameHost;
class WebContents;
}  // namespace content

namespace network {
struct ResourceRequest;
}  // namespace network

namespace velvy {

// Lightweight leaf hook registry bridging upstream Chromium browser hooks
// (`ChromeContentBrowserClient`, `BrowserWebContentsDelegate`) to
// `VelvyBrowserHost` & `VelvyAdBlocker` without circular GN dependencies.
class VelvyHooks {
 public:
  using ThrottleFactory =
      base::RepeatingCallback<std::unique_ptr<blink::URLLoaderThrottle>(
          const network::ResourceRequest& request,
          const base::RepeatingCallback<content::WebContents*()>& wc_getter)>;

  using SubresourceProxyHandler = base::RepeatingCallback<void(
      content::RenderFrameHost* frame,
      const url::Origin& request_initiator,
      network::URLLoaderFactoryBuilder& factory_builder)>;

  using CertErrorHandler = base::RepeatingCallback<bool(
      content::WebContents* web_contents,
      int cert_error,
      const net::SSLInfo& ssl_info,
      const GURL& request_url,
      base::OnceCallback<void(content::CertificateRequestResultType)>*
          callback)>;

  using LoginDelegateFactory =
      base::RepeatingCallback<std::unique_ptr<content::LoginDelegate>(
          const net::AuthChallengeInfo& auth_info,
          content::WebContents* web_contents,
          const GURL& url,
          content::LoginDelegate::LoginAuthRequiredCallback* callback)>;

  using TargetUrlHandler =
      base::RepeatingCallback<void(content::WebContents* source,
                                   const GURL& url)>;

  using MediaPermissionHandler = base::RepeatingCallback<bool(
      content::WebContents* web_contents,
      const content::MediaStreamRequest& request,
      content::MediaResponseCallback* callback)>;

  static constexpr int kContextMenuCommandFirst = 58000;
  static constexpr int kContextMenuRemoveElement = 58000;
  static constexpr int kContextMenuUndoRemovedElement = 58001;
  static constexpr int kContextMenuRestoreRemovedElements = 58002;
  static constexpr int kContextMenuInspectApi = 58003;
  static constexpr int kContextMenuCommandLast = 58099;

  struct ContextMenuItem {
    int command_id = 0;
    std::u16string label;
  };

  static bool IsVelvyContextMenuCommand(int command_id) {
    return command_id >= kContextMenuCommandFirst &&
           command_id <= kContextMenuCommandLast;
  }

  using ContextMenuProvider = base::RepeatingCallback<std::vector<ContextMenuItem>(
      content::WebContents* web_contents)>;

  using ContextMenuExecutor =
      base::RepeatingCallback<void(content::WebContents* web_contents,
                                   int command_id)>;

  using DevToolsRemoveElementHandler =
      base::RepeatingCallback<void(content::WebContents* inspected_web_contents,
                                   const std::string& selector,
                                   const std::string& frame_url)>;

  using TargetSpacePartitionResolver =
      base::RepeatingCallback<std::string(const void* browser_ptr,
                                          const GURL& url)>;

  using PermissionPromptFactory =
      base::RepeatingCallback<std::unique_ptr<permissions::PermissionPrompt>(
          content::WebContents* web_contents,
          permissions::PermissionPrompt::Delegate* delegate)>;

  static void SetThrottleFactory(ThrottleFactory factory);
  static std::unique_ptr<blink::URLLoaderThrottle> MaybeCreateAdBlockThrottle(
      const network::ResourceRequest& request,
      const base::RepeatingCallback<content::WebContents*()>& wc_getter);

  static void SetSubresourceProxyHandler(SubresourceProxyHandler handler);
  static void MaybeProxySubresourceFactory(
      content::RenderFrameHost* frame,
      const url::Origin& request_initiator,
      network::URLLoaderFactoryBuilder& factory_builder);

  static void SetCertErrorHandler(CertErrorHandler handler);
  static bool MaybeHandleCertError(
      content::WebContents* web_contents,
      int cert_error,
      const net::SSLInfo& ssl_info,
      const GURL& request_url,
      base::OnceCallback<void(content::CertificateRequestResultType)>*
          callback);

  static void SetLoginDelegateFactory(LoginDelegateFactory factory);
  static std::unique_ptr<content::LoginDelegate> MaybeCreateLoginDelegate(
      const net::AuthChallengeInfo& auth_info,
      content::WebContents* web_contents,
      const GURL& url,
      content::LoginDelegate::LoginAuthRequiredCallback* callback);

  static void SetTargetUrlHandler(TargetUrlHandler handler);
  static void NotifyTargetUrl(content::WebContents* source, const GURL& url);

  static void SetMediaPermissionHandler(MediaPermissionHandler handler);
  static bool MaybeHandleMediaPermission(
      content::WebContents* web_contents,
      const content::MediaStreamRequest& request,
      content::MediaResponseCallback* callback);

  static void SetPermissionPromptFactory(PermissionPromptFactory factory);
  static std::unique_ptr<permissions::PermissionPrompt>
  MaybeCreatePermissionPrompt(
      content::WebContents* web_contents,
      permissions::PermissionPrompt::Delegate* delegate);

  static void SetContextMenuProvider(ContextMenuProvider provider);
  static std::vector<ContextMenuItem> GetContextMenuItems(
      content::WebContents* web_contents);

  static void SetPostInspectContextMenuProvider(ContextMenuProvider provider);
  static std::vector<ContextMenuItem> GetPostInspectContextMenuItems(
      content::WebContents* web_contents);

  static void SetContextMenuExecutor(ContextMenuExecutor executor);
  static void ExecuteContextMenuCommand(content::WebContents* web_contents,
                                        int command_id);

  static void SetDevToolsRemoveElementHandler(
      DevToolsRemoveElementHandler handler);
  static void RemoveElementFromDevTools(
      content::WebContents* inspected_web_contents,
      const std::string& selector,
      const std::string& frame_url);

  // Resolves the isolated Velvy Space partition name (e.g. "space-personal")
  // for tabs opened via Navigate() from non-web sources (extension popups,
  // chrome:// pages, macOS external links) in a given Browser window. Returns
  // empty string for default "space-work" or Private (OTR) windows.
  static void SetTargetSpacePartitionResolver(
      TargetSpacePartitionResolver resolver);
  static std::string ResolveTargetSpacePartition(const void* browser_ptr,
                                                 const GURL& url);
};

}  // namespace velvy

#endif  // VELVY_HOST_VELVY_HOOKS_H_
