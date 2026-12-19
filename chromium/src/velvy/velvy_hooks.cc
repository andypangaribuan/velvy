// Copyright (c) 2026 Velvy Browser. All rights reserved.

#include "velvy/host/velvy_hooks.h"

#include <utility>

#include "base/no_destructor.h"

namespace velvy {

namespace {

struct HookStorage {
  VelvyHooks::ThrottleFactory throttle_factory;
  VelvyHooks::SubresourceProxyHandler subresource_proxy_handler;
  VelvyHooks::CertErrorHandler cert_error_handler;
  VelvyHooks::LoginDelegateFactory login_delegate_factory;
  VelvyHooks::TargetUrlHandler target_url_handler;
  VelvyHooks::MediaPermissionHandler media_permission_handler;
  VelvyHooks::PermissionPromptFactory permission_prompt_factory;
  VelvyHooks::ContextMenuProvider context_menu_provider;
  VelvyHooks::ContextMenuProvider post_inspect_context_menu_provider;
  VelvyHooks::ContextMenuExecutor context_menu_executor;
  VelvyHooks::DevToolsRemoveElementHandler devtools_remove_element_handler;
  VelvyHooks::TargetSpacePartitionResolver target_space_partition_resolver;
};

HookStorage& Storage() {
  static base::NoDestructor<HookStorage> instance;
  return *instance;
}

}  // namespace

// static
void VelvyHooks::SetThrottleFactory(ThrottleFactory factory) {
  Storage().throttle_factory = std::move(factory);
}

// static
std::unique_ptr<blink::URLLoaderThrottle>
VelvyHooks::MaybeCreateAdBlockThrottle(
    const network::ResourceRequest& request,
    const base::RepeatingCallback<content::WebContents*()>& wc_getter) {
  if (!Storage().throttle_factory) {
    return nullptr;
  }
  return Storage().throttle_factory.Run(request, wc_getter);
}

// static
void VelvyHooks::SetSubresourceProxyHandler(SubresourceProxyHandler handler) {
  Storage().subresource_proxy_handler = std::move(handler);
}

// static
void VelvyHooks::MaybeProxySubresourceFactory(
    content::RenderFrameHost* frame,
    const url::Origin& request_initiator,
    network::URLLoaderFactoryBuilder& factory_builder) {
  if (Storage().subresource_proxy_handler) {
    Storage().subresource_proxy_handler.Run(frame, request_initiator,
                                            factory_builder);
  }
}

// static
void VelvyHooks::SetCertErrorHandler(CertErrorHandler handler) {
  Storage().cert_error_handler = std::move(handler);
}

// static
bool VelvyHooks::MaybeHandleCertError(
    content::WebContents* web_contents,
    int cert_error,
    const net::SSLInfo& ssl_info,
    const GURL& request_url,
    base::OnceCallback<void(content::CertificateRequestResultType)>* callback) {
  if (!Storage().cert_error_handler) {
    return false;
  }
  return Storage().cert_error_handler.Run(web_contents, cert_error, ssl_info,
                                          request_url, callback);
}

// static
void VelvyHooks::SetLoginDelegateFactory(LoginDelegateFactory factory) {
  Storage().login_delegate_factory = std::move(factory);
}

// static
std::unique_ptr<content::LoginDelegate> VelvyHooks::MaybeCreateLoginDelegate(
    const net::AuthChallengeInfo& auth_info,
    content::WebContents* web_contents,
    const GURL& url,
    content::LoginDelegate::LoginAuthRequiredCallback* callback) {
  if (!Storage().login_delegate_factory) {
    return nullptr;
  }
  return Storage().login_delegate_factory.Run(auth_info, web_contents, url,
                                              callback);
}

// static
void VelvyHooks::SetTargetUrlHandler(TargetUrlHandler handler) {
  Storage().target_url_handler = std::move(handler);
}

// static
void VelvyHooks::NotifyTargetUrl(content::WebContents* source,
                                 const GURL& url) {
  if (Storage().target_url_handler) {
    Storage().target_url_handler.Run(source, url);
  }
}

// static
void VelvyHooks::SetMediaPermissionHandler(MediaPermissionHandler handler) {
  Storage().media_permission_handler = std::move(handler);
}

// static
bool VelvyHooks::MaybeHandleMediaPermission(
    content::WebContents* web_contents,
    const content::MediaStreamRequest& request,
    content::MediaResponseCallback* callback) {
  if (!Storage().media_permission_handler) {
    return false;
  }
  return Storage().media_permission_handler.Run(web_contents, request,
                                                callback);
}

// static
void VelvyHooks::SetPermissionPromptFactory(PermissionPromptFactory factory) {
  Storage().permission_prompt_factory = std::move(factory);
}

// static
std::unique_ptr<permissions::PermissionPrompt>
VelvyHooks::MaybeCreatePermissionPrompt(
    content::WebContents* web_contents,
    permissions::PermissionPrompt::Delegate* delegate) {
  if (!Storage().permission_prompt_factory) {
    return nullptr;
  }
  return Storage().permission_prompt_factory.Run(web_contents, delegate);
}

// static
void VelvyHooks::SetContextMenuProvider(ContextMenuProvider provider) {
  Storage().context_menu_provider = std::move(provider);
}

// static
std::vector<VelvyHooks::ContextMenuItem> VelvyHooks::GetContextMenuItems(
    content::WebContents* web_contents) {
  if (!Storage().context_menu_provider) {
    return {};
  }
  return Storage().context_menu_provider.Run(web_contents);
}

// static
void VelvyHooks::SetPostInspectContextMenuProvider(
    ContextMenuProvider provider) {
  Storage().post_inspect_context_menu_provider = std::move(provider);
}

// static
std::vector<VelvyHooks::ContextMenuItem>
VelvyHooks::GetPostInspectContextMenuItems(content::WebContents* web_contents) {
  if (!Storage().post_inspect_context_menu_provider) {
    return {};
  }
  return Storage().post_inspect_context_menu_provider.Run(web_contents);
}

// static
void VelvyHooks::SetContextMenuExecutor(ContextMenuExecutor executor) {
  Storage().context_menu_executor = std::move(executor);
}

// static
void VelvyHooks::ExecuteContextMenuCommand(content::WebContents* web_contents,
                                           int command_id) {
  if (Storage().context_menu_executor) {
    Storage().context_menu_executor.Run(web_contents, command_id);
  }
}

// static
void VelvyHooks::SetDevToolsRemoveElementHandler(
    DevToolsRemoveElementHandler handler) {
  Storage().devtools_remove_element_handler = std::move(handler);
}

// static
void VelvyHooks::RemoveElementFromDevTools(
    content::WebContents* inspected_web_contents,
    const std::string& selector,
    const std::string& frame_url) {
  if (Storage().devtools_remove_element_handler) {
    Storage().devtools_remove_element_handler.Run(inspected_web_contents,
                                                  selector, frame_url);
  }
}

// static
void VelvyHooks::SetTargetSpacePartitionResolver(
    TargetSpacePartitionResolver resolver) {
  Storage().target_space_partition_resolver = std::move(resolver);
}

// static
std::string VelvyHooks::ResolveTargetSpacePartition(const void* browser_ptr,
                                                    const GURL& url) {
  if (!Storage().target_space_partition_resolver) {
    return "";
  }
  return Storage().target_space_partition_resolver.Run(browser_ptr, url);
}

}  // namespace velvy
