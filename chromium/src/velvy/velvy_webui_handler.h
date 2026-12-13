// Copyright (c) 2026 Velvy Browser. All rights reserved.

#ifndef VELVY_HOST_VELVY_WEBUI_HANDLER_H_
#define VELVY_HOST_VELVY_WEBUI_HANDLER_H_

#include <string>

#include "base/memory/raw_ptr.h"
#include "base/values.h"
#include "content/public/browser/web_ui_message_handler.h"

namespace content {
class WebContents;
}

namespace velvy {

class VelvyBrowserHost;

// Bridges Chromium WebUI (`chrome://velvy/shell/index.html`,
// `chrome://velvy/overlay/index.html`, and
// `chrome://velvy/api-inspector/index.html`) with the owning `VelvyBrowserHost`
// over `chrome.send('velvy.invoke', [callId, channel, args])`.
class VelvyWebUIHandler : public content::WebUIMessageHandler {
 public:
  VelvyWebUIHandler();
  ~VelvyWebUIHandler() override;

  VelvyWebUIHandler(const VelvyWebUIHandler&) = delete;
  VelvyWebUIHandler& operator=(const VelvyWebUIHandler&) = delete;

  // content::WebUIMessageHandler:
  void RegisterMessages() override;
  void OnJavascriptDisallowed() override;

  content::WebContents* GetWebContents();

  // Push events to the shared React UI (`window.__velvyEmit`).
  void EmitSnapshot(const base::DictValue& snapshot);
  void EmitStartInlineRename(const base::DictValue& payload);
  void EmitApiInspectorState(const base::DictValue& payload);
  void ResolveCall(int call_id, bool ok, const base::Value& payload);

  // Called by VelvyBrowserHost::~VelvyBrowserHost() before teardown so this
  // handler never dereferences a destroyed host during WebContents shutdown.
  void ClearHost() { host_ = nullptr; }

 private:
  void HandleVelvyInvoke(const base::ListValue& args);
  VelvyBrowserHost* EnsureHostRegistered();
  void DetachFromHost();

  raw_ptr<VelvyBrowserHost> host_ = nullptr;
};

}  // namespace velvy

#endif  // VELVY_HOST_VELVY_WEBUI_HANDLER_H_
