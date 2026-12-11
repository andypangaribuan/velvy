// Copyright (c) 2026 Velvy Browser. All rights reserved.

#ifndef VELVY_HOST_VELVY_WEBUI_H_
#define VELVY_HOST_VELVY_WEBUI_H_

#include "content/public/browser/web_ui_controller.h"
#include "content/public/browser/webui_config.h"

namespace velvy {

class VelvyWebUI;

// Registers `chrome://velvy/` (serving Velvy's shared React shell & overlay UI).
class VelvyWebUIConfig : public content::DefaultWebUIConfig<VelvyWebUI> {
 public:
  VelvyWebUIConfig();
  ~VelvyWebUIConfig() override = default;
};

class VelvyWebUI : public content::WebUIController {
 public:
  explicit VelvyWebUI(content::WebUI* web_ui);
  ~VelvyWebUI() override;

  VelvyWebUI(const VelvyWebUI&) = delete;
  VelvyWebUI& operator=(const VelvyWebUI&) = delete;
};

}  // namespace velvy

#endif  // VELVY_HOST_VELVY_WEBUI_H_
