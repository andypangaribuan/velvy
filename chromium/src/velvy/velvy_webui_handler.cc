// Copyright (c) 2026 Velvy Browser. All rights reserved.

#include "velvy/host/velvy_webui_handler.h"

#include <utility>

#include "base/functional/bind.h"
#include "base/logging.h"
#include "content/public/browser/web_ui.h"
#include "velvy/host/velvy_browser_host.h"

namespace velvy {

VelvyWebUIHandler::VelvyWebUIHandler() = default;

VelvyWebUIHandler::~VelvyWebUIHandler() {
  DetachFromHost();
}

void VelvyWebUIHandler::RegisterMessages() {
  web_ui()->RegisterMessageCallback(
      "velvy.invoke",
      base::BindRepeating(&VelvyWebUIHandler::HandleVelvyInvoke,
                          base::Unretained(this)));
}

void VelvyWebUIHandler::OnJavascriptDisallowed() {
  DetachFromHost();
}

content::WebContents* VelvyWebUIHandler::GetWebContents() {
  return web_ui() ? web_ui()->GetWebContents() : nullptr;
}

VelvyBrowserHost* VelvyWebUIHandler::EnsureHostRegistered() {
  if (host_) {
    return host_;
  }
  if (!web_ui() || !web_ui()->GetWebContents()) {
    return nullptr;
  }
  VelvyBrowserHost* found =
      VelvyBrowserHost::FromUIWebContents(web_ui()->GetWebContents());
  if (found) {
    host_ = found;
    host_->RegisterUIHandler(this);
  }
  return host_;
}

void VelvyWebUIHandler::DetachFromHost() {
  if (host_) {
    host_->UnregisterUIHandler(this);
    host_ = nullptr;
  }
}

void VelvyWebUIHandler::EmitSnapshot(const base::DictValue& snapshot) {
  if (!IsJavascriptAllowed()) {
    return;
  }
  CallJavascriptFunction("window.__velvyEmit",
                         base::Value("velvy:snapshot-updated"),
                         base::Value(snapshot.Clone()));
}

void VelvyWebUIHandler::EmitStartInlineRename(const base::DictValue& payload) {
  if (!IsJavascriptAllowed()) {
    return;
  }
  CallJavascriptFunction("window.__velvyEmit",
                         base::Value("velvy:start-inline-rename"),
                         base::Value(payload.Clone()));
}

void VelvyWebUIHandler::EmitApiInspectorState(const base::DictValue& payload) {
  if (!IsJavascriptAllowed()) {
    return;
  }
  CallJavascriptFunction("window.__velvyEmit",
                         base::Value("velvy:api-inspector-updated"),
                         base::Value(payload.Clone()));
}

void VelvyWebUIHandler::HandleVelvyInvoke(const base::ListValue& args) {
  AllowJavascript();
  if (args.size() < 2 || !args[0].is_int() || !args[1].is_string()) {
    LOG(WARNING) << "[velvy-chromium] Malformed velvy.invoke payload";
    return;
  }

  const int call_id = args[0].GetInt();
  const std::string& channel = args[1].GetString();
  base::ListValue empty_params;
  const base::ListValue& params =
      (args.size() >= 3 && args[2].is_list()) ? args[2].GetList()
                                              : empty_params;

  VelvyBrowserHost* host = EnsureHostRegistered();
  if (!host) {
    ResolveCall(call_id, false,
                base::Value("Unauthorized or detached Velvy UI WebContents"));
    return;
  }

  host->HandleInvoke(this, call_id, channel, params);
}

void VelvyWebUIHandler::ResolveCall(int call_id,
                                    bool ok,
                                    const base::Value& payload) {
  if (!IsJavascriptAllowed()) {
    return;
  }
  CallJavascriptFunction("window.__velvyResolve", base::Value(call_id),
                         base::Value(ok), payload);
}

}  // namespace velvy
