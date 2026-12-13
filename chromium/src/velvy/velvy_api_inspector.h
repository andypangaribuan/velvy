// Copyright (c) 2026 Velvy Browser. All rights reserved.

#ifndef VELVY_HOST_VELVY_API_INSPECTOR_H_
#define VELVY_HOST_VELVY_API_INSPECTOR_H_

#include <cstdint>
#include <deque>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "base/containers/span.h"
#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/scoped_refptr.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "content/public/browser/devtools_agent_host.h"
#include "content/public/browser/devtools_agent_host_client.h"

namespace content {
class WebContents;
}

namespace velvy {

// Per-window CDP Network API Inspector (Chromium Host).
//
// Attaches as a lightweight `content::DevToolsAgentHostClient` (multi-client
// safe alongside stock Chrome DevTools) and captures ONLY HTTP API traffic
// (`Fetch`/`XHR`/JSON/GraphQL/gRPC-web), WebSocket frames, and Server-Sent
// Events (SSE). Zero page JS injection and zero idle overhead when closed.
class VelvyApiInspector : public content::DevToolsAgentHostClient {
 public:
  using StateChangedCallback =
      base::RepeatingCallback<void(const base::DictValue& state)>;
  using ResponseBodyCallback = base::OnceCallback<void(base::DictValue result)>;

  explicit VelvyApiInspector(StateChangedCallback on_state_changed);
  ~VelvyApiInspector() override;

  VelvyApiInspector(const VelvyApiInspector&) = delete;
  VelvyApiInspector& operator=(const VelvyApiInspector&) = delete;

  bool is_open() const { return open_; }
  const std::string& inspected_tab_id() const { return tab_id_; }
  const std::string& dock_side() const { return dock_side_; }
  const std::string& last_docked_side() const { return last_docked_side_; }
  double size_ratio() const { return size_ratio_; }

  base::DictValue BuildStateDict() const;

  void AttachToTab(const std::string& tab_id,
                   content::WebContents* web_contents,
                   const std::string& title,
                   const std::string& url);
  void UpdateTabMetadata(const std::string& tab_id,
                         const std::string& title,
                         const std::string& url);
  void OnTabNavigated(const std::string& tab_id, const std::string& url);
  void Close();

  void SetDockSide(const std::string& side);
  void SetSizeRatio(double ratio);
  void SetPaused(bool paused);
  void SetPreserveLog(bool preserve);
  void Clear();
  void GetResponseBody(const std::string& request_id,
                       ResponseBodyCallback callback);

  // content::DevToolsAgentHostClient:
  void DispatchProtocolMessage(content::DevToolsAgentHost* agent_host,
                               base::span<const uint8_t> message) override;
  void AgentHostClosed(content::DevToolsAgentHost* agent_host) override;

 private:
  struct PendingMeta {
    std::string method;
    std::string url;
    std::map<std::string, std::string> request_headers;
    std::optional<std::string> request_body;
    double started_at = 0.0;
    double monotonic_ts = 0.0;
    std::string resource_type;
  };

  struct MessageItem {
    std::string id;
    std::string direction;  // "sent" | "received"
    double timestamp = 0.0;
    std::string data;
    std::optional<std::string> event_name;
    std::optional<std::string> event_id;
    std::optional<int> opcode;
  };

  struct Entry {
    std::string id;
    std::string kind;  // "http" | "websocket" | "sse"
    std::string method;
    std::string url;
    std::optional<int> status;
    std::string status_text;
    std::string mime_type;
    std::string resource_type;
    double started_at = 0.0;
    std::optional<int> duration_ms;
    int64_t encoded_data_length = 0;
    std::map<std::string, std::string> request_headers;
    std::map<std::string, std::string> response_headers;
    std::optional<std::string> request_body;
    std::optional<std::string> error_text;
    std::string state;  // "pending" | "open" | "complete" | "error"
    std::deque<MessageItem> messages;
  };

  void DetachClient();
  int SendCdpCommand(const std::string& method, base::DictValue params);
  void ClearEntriesInternal();
  Entry* FindEntry(const std::string& id);
  Entry* PushEntry(Entry entry, double monotonic_ts);
  void AppendMessage(Entry* entry, MessageItem msg);
  void ScheduleEmit();
  void EmitNow();
  void FailAllPendingBodyCallbacks(const std::string& error_msg);
  void HandleCdpEvent(const std::string& method, const base::DictValue& params);

  StateChangedCallback on_state_changed_;

  bool open_ = false;
  std::string tab_id_;
  std::string tab_title_;
  std::string tab_url_;
  std::string dock_side_ = "right";
  std::string last_docked_side_ = "right";
  double size_ratio_ = 0.42;
  bool paused_ = false;
  bool preserve_log_ = false;

  scoped_refptr<content::DevToolsAgentHost> agent_host_;
  int next_cdp_id_ = 1;
  uint64_t next_msg_seq_ = 1;

  std::deque<std::unique_ptr<Entry>> entries_;
  std::map<std::string, raw_ptr<Entry>> entry_by_id_;
  std::map<std::string, double> entry_start_monotonic_;
  std::map<std::string, PendingMeta> pending_meta_;
  std::deque<std::string> pending_meta_order_;
  std::map<int, ResponseBodyCallback> pending_body_callbacks_;

  base::OneShotTimer emit_timer_;
};

}  // namespace velvy

#endif  // VELVY_HOST_VELVY_API_INSPECTOR_H_
