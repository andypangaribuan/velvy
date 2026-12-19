// Copyright (c) 2026 Velvy Browser. All rights reserved.

#include "velvy/host/velvy_api_inspector.h"

#include <algorithm>
#include <cmath>
#include <utility>

#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/string_view_util.h"
#include "base/time/time.h"
#include "content/public/browser/web_contents.h"

namespace velvy {

namespace {

constexpr size_t kMaxEntries = 500;
constexpr size_t kMaxMessagesPerEntry = 500;
constexpr size_t kMaxRequestBodyBytes = 128 * 1024;
constexpr size_t kMaxMessageBytes = 64 * 1024;
constexpr size_t kMaxResponseBodyBytes = 2 * 1024 * 1024;
constexpr size_t kMaxPendingMeta = 600;
constexpr int kEmitDebounceMs = 50;

double NowEpochMs() {
  return std::round(base::Time::Now().InMillisecondsFSinceUnixEpoch());
}

std::string SanitizeAndTruncateUtf8(const std::string& raw, size_t max_bytes) {
  std::string out;
  bool truncated = false;
  size_t remaining = 0;
  if (raw.size() > max_bytes) {
    size_t cut = max_bytes;
    // Step back past any UTF-8 continuation bytes (10xxxxxx) so we never
    // slice in the middle of a multi-byte codepoint.
    while (cut > 0 && (static_cast<unsigned char>(raw[cut]) & 0xC0) == 0x80) {
      --cut;
    }
    out = raw.substr(0, cut);
    remaining = raw.size() - cut;
    truncated = true;
  } else {
    out = raw;
  }

  if (!base::IsStringUTF8(out)) {
    std::string cleaned;
    cleaned.reserve(out.size());
    for (unsigned char c : out) {
      if (c < 0x80) {
        cleaned.push_back(static_cast<char>(c));
      } else {
        cleaned.push_back('?');
      }
    }
    out = std::move(cleaned);
  }

  if (truncated) {
    out += "\n\xE2\x80\xA6 [truncated " + base::NumberToString(remaining) +
           " bytes]";
  }
  return out;
}

bool IsApiResourceType(const std::string& rt) {
  const std::string lower = base::ToLowerASCII(rt);
  return lower == "fetch" || lower == "xhr" || lower == "eventsource";
}

bool IsSseMimeOrHeaders(const std::string& mime_type,
                        const std::map<std::string, std::string>& headers) {
  if (base::ToLowerASCII(mime_type).find("text/event-stream") !=
      std::string::npos) {
    return true;
  }
  for (const auto& [k, v] : headers) {
    if (base::EqualsCaseInsensitiveASCII(k, "content-type") &&
        base::ToLowerASCII(v).find("text/event-stream") != std::string::npos) {
      return true;
    }
  }
  return false;
}

bool ContainsApiMimeSubstring(const std::string& lower) {
  return lower.find("application/json") != std::string::npos ||
         lower.find("+json") != std::string::npos ||
         lower.find("application/graphql") != std::string::npos ||
         lower.find("application/grpc-web") != std::string::npos ||
         lower.find("text/event-stream") != std::string::npos;
}

bool IsApiMimeType(const std::string& mime_type,
                   const std::map<std::string, std::string>& headers) {
  if (ContainsApiMimeSubstring(base::ToLowerASCII(mime_type))) {
    return true;
  }
  for (const auto& [k, v] : headers) {
    if (base::EqualsCaseInsensitiveASCII(k, "content-type") &&
        ContainsApiMimeSubstring(base::ToLowerASCII(v))) {
      return true;
    }
  }
  return false;
}

std::map<std::string, std::string> NormalizeHeaders(
    const base::DictValue* raw) {
  std::map<std::string, std::string> out;
  if (!raw) return out;
  for (const auto [k, v] : *raw) {
    if (v.is_string()) {
      out[k] = v.GetString();
    } else if (v.is_int()) {
      out[k] = base::NumberToString(v.GetInt());
    } else if (v.is_double()) {
      out[k] = base::NumberToString(v.GetDouble());
    } else if (v.is_bool()) {
      out[k] = v.GetBool() ? "true" : "false";
    }
  }
  return out;
}

base::DictValue HeadersToDict(const std::map<std::string, std::string>& headers) {
  base::DictValue d;
  for (const auto& [k, v] : headers) {
    d.Set(k, v);
  }
  return d;
}

}  // namespace

VelvyApiInspector::VelvyApiInspector(StateChangedCallback on_state_changed)
    : on_state_changed_(std::move(on_state_changed)) {}

VelvyApiInspector::~VelvyApiInspector() {
  Close();
}

base::DictValue VelvyApiInspector::BuildStateDict() const {
  base::DictValue out;
  out.Set("open", open_);
  if (tab_id_.empty()) {
    out.Set("tabId", base::Value());
  } else {
    out.Set("tabId", tab_id_);
  }
  out.Set("tabTitle", tab_title_);
  out.Set("tabUrl", tab_url_);
  out.Set("dockSide", dock_side_);
  out.Set("lastDockedSide", last_docked_side_);
  out.Set("sizeRatio", size_ratio_);
  out.Set("paused", paused_);
  out.Set("preserveLog", preserve_log_);

  base::ListValue entries_list;
  for (const auto& e : entries_) {
    base::DictValue ed;
    ed.Set("id", e->id);
    ed.Set("kind", e->kind);
    ed.Set("method", e->method);
    ed.Set("url", e->url);
    if (e->status.has_value()) {
      ed.Set("status", *e->status);
    } else {
      ed.Set("status", base::Value());
    }
    ed.Set("statusText", e->status_text);
    ed.Set("mimeType", e->mime_type);
    ed.Set("resourceType", e->resource_type);
    ed.Set("startedAt", e->started_at);
    if (e->duration_ms.has_value()) {
      ed.Set("durationMs", *e->duration_ms);
    } else {
      ed.Set("durationMs", base::Value());
    }
    ed.Set("encodedDataLength", static_cast<double>(e->encoded_data_length));
    ed.Set("requestHeaders", HeadersToDict(e->request_headers));
    ed.Set("responseHeaders", HeadersToDict(e->response_headers));
    if (e->request_body.has_value()) {
      ed.Set("requestBody", *e->request_body);
    } else {
      ed.Set("requestBody", base::Value());
    }
    if (e->error_text.has_value()) {
      ed.Set("errorText", *e->error_text);
    } else {
      ed.Set("errorText", base::Value());
    }
    ed.Set("state", e->state);

    base::ListValue msgs;
    for (const auto& m : e->messages) {
      base::DictValue md;
      md.Set("id", m.id);
      md.Set("direction", m.direction);
      md.Set("timestamp", m.timestamp);
      md.Set("data", m.data);
      if (m.event_name.has_value()) {
        md.Set("eventName", *m.event_name);
      }
      if (m.event_id.has_value() && !m.event_id->empty()) {
        md.Set("eventId", *m.event_id);
      }
      if (m.opcode.has_value()) {
        md.Set("opcode", *m.opcode);
      }
      msgs.Append(std::move(md));
    }
    ed.Set("messages", std::move(msgs));
    entries_list.Append(std::move(ed));
  }
  out.Set("entries", std::move(entries_list));
  return out;
}

void VelvyApiInspector::AttachToTab(const std::string& tab_id,
                                    content::WebContents* web_contents,
                                    const std::string& title,
                                    const std::string& url) {
  scoped_refptr<content::DevToolsAgentHost> target_host =
      web_contents ? content::DevToolsAgentHost::GetOrCreateFor(web_contents)
                   : nullptr;
  const bool switching = (tab_id_ != tab_id) || (agent_host_ != target_host);
  if (switching) {
    DetachClient();
    ClearEntriesInternal();
  }

  open_ = true;
  tab_id_ = tab_id;
  tab_title_ = title;
  tab_url_ = url;
  paused_ = false;

  if (target_host && agent_host_ != target_host) {
    agent_host_ = std::move(target_host);
    agent_host_->AttachClient(this);
    base::DictValue enable_params;
    enable_params.Set("maxTotalBufferSize", 20000000);
    enable_params.Set("maxResourceBufferSize", 5000000);
    enable_params.Set("maxPostDataSize", 65536);
    SendCdpCommand("Network.enable", std::move(enable_params));
  }

  EmitNow();
}

void VelvyApiInspector::UpdateTabMetadata(const std::string& tab_id,
                                          const std::string& title,
                                          const std::string& url) {
  if (!open_ || tab_id_ != tab_id) return;
  if (tab_title_ == title && tab_url_ == url) return;
  tab_title_ = title;
  tab_url_ = url;
  ScheduleEmit();
}

void VelvyApiInspector::OnTabNavigated(const std::string& tab_id,
                                       const std::string& url) {
  if (!open_ || tab_id_ != tab_id) return;
  tab_url_ = url;
  if (!preserve_log_) {
    ClearEntriesInternal();
  }
  ScheduleEmit();
}

void VelvyApiInspector::Close() {
  emit_timer_.Stop();
  DetachClient();
  open_ = false;
  tab_id_.clear();
  tab_title_.clear();
  tab_url_.clear();
  paused_ = false;
  ClearEntriesInternal();
}

void VelvyApiInspector::SetDockSide(const std::string& side) {
  if (side != "right" && side != "bottom" && side != "left" &&
      side != "detached") {
    return;
  }
  dock_side_ = side;
  if (side != "detached") {
    last_docked_side_ = side;
  }
  EmitNow();
}

void VelvyApiInspector::SetSizeRatio(double ratio) {
  if (!std::isfinite(ratio)) return;
  const double next = std::clamp(ratio, 0.2, 0.78);
  if (std::abs(next - size_ratio_) < 0.001) return;
  size_ratio_ = next;
  ScheduleEmit();
}

void VelvyApiInspector::SetPaused(bool paused) {
  paused_ = paused;
  EmitNow();
}

void VelvyApiInspector::SetPreserveLog(bool preserve) {
  preserve_log_ = preserve;
  EmitNow();
}

void VelvyApiInspector::Clear() {
  ClearEntriesInternal();
  EmitNow();
}

void VelvyApiInspector::GetResponseBody(const std::string& request_id,
                                        ResponseBodyCallback callback) {
  if (!agent_host_ || request_id.empty()) {
    base::DictValue err;
    err.Set("body", "");
    err.Set("base64Encoded", false);
    err.Set("error", "Tab is no longer attached.");
    std::move(callback).Run(std::move(err));
    return;
  }
  // Reserve cmd_id and register the callback BEFORE DispatchProtocolMessage so
  // even a synchronous response delivered inside DispatchProtocolMessage finds
  // its callback cleanly.
  const int cmd_id = next_cdp_id_++;
  base::DictValue params;
  params.Set("requestId", request_id);
  base::DictValue msg;
  msg.Set("id", cmd_id);
  msg.Set("method", "Network.getResponseBody");
  msg.Set("params", std::move(params));
  std::string serialized;
  if (!base::JSONWriter::Write(msg, &serialized)) {
    base::DictValue err;
    err.Set("body", "");
    err.Set("base64Encoded", false);
    err.Set("error", "Failed to dispatch CDP command.");
    std::move(callback).Run(std::move(err));
    return;
  }
  pending_body_callbacks_[cmd_id] = std::move(callback);
  agent_host_->DispatchProtocolMessage(this, base::as_byte_span(serialized));
}

void VelvyApiInspector::DispatchProtocolMessage(
    content::DevToolsAgentHost* agent_host,
    base::span<const uint8_t> message) {
  auto parsed =
      base::JSONReader::ReadDict(base::as_string_view(message), base::JSON_PARSE_RFC);
  if (!parsed.has_value()) return;
  const base::DictValue& dict = *parsed;

  // 1) Command response (has integer `id`)
  if (std::optional<int> id = dict.FindInt("id"); id.has_value()) {
    auto it = pending_body_callbacks_.find(*id);
    if (it == pending_body_callbacks_.end()) return;
    ResponseBodyCallback cb = std::move(it->second);
    pending_body_callbacks_.erase(it);

    base::DictValue out;
    if (const base::DictValue* err = dict.FindDict("error")) {
      const std::string* msg = err->FindString("message");
      out.Set("body", "");
      out.Set("base64Encoded", false);
      out.Set("error", msg ? *msg : "Response body unavailable");
    } else if (const base::DictValue* res = dict.FindDict("result")) {
      const std::string* body = res->FindString("body");
      out.Set("body",
              body ? SanitizeAndTruncateUtf8(*body, kMaxResponseBodyBytes) : "");
      out.Set("base64Encoded", res->FindBool("base64Encoded").value_or(false));
    } else {
      out.Set("body", "");
      out.Set("base64Encoded", false);
    }
    std::move(cb).Run(std::move(out));
    return;
  }

  // 2) Protocol event (has `method` + optional `params`)
  const std::string* method = dict.FindString("method");
  if (!method) return;
  if (const base::DictValue* params = dict.FindDict("params")) {
    HandleCdpEvent(*method, *params);
  }
}

void VelvyApiInspector::AgentHostClosed(content::DevToolsAgentHost* agent_host) {
  if (agent_host_ == agent_host) {
    agent_host_ = nullptr;
  }
  FailAllPendingBodyCallbacks("Tab is no longer attached.");
}

void VelvyApiInspector::DetachClient() {
  FailAllPendingBodyCallbacks("Tab is no longer attached.");
  if (agent_host_) {
    scoped_refptr<content::DevToolsAgentHost> host = std::move(agent_host_);
    host->DetachClient(this);
  }
}

int VelvyApiInspector::SendCdpCommand(const std::string& method,
                                      base::DictValue params) {
  if (!agent_host_) return 0;
  const int cmd_id = next_cdp_id_++;
  base::DictValue msg;
  msg.Set("id", cmd_id);
  msg.Set("method", method);
  msg.Set("params", std::move(params));
  std::string serialized;
  if (!base::JSONWriter::Write(msg, &serialized)) {
    return 0;
  }
  agent_host_->DispatchProtocolMessage(this, base::as_byte_span(serialized));
  return cmd_id;
}

void VelvyApiInspector::ClearEntriesInternal() {
  entry_by_id_.clear();
  entry_start_monotonic_.clear();
  pending_meta_.clear();
  pending_meta_order_.clear();
  entries_.clear();
}

VelvyApiInspector::Entry* VelvyApiInspector::FindEntry(const std::string& id) {
  auto it = entry_by_id_.find(id);
  return it != entry_by_id_.end() ? it->second.get() : nullptr;
}

VelvyApiInspector::Entry* VelvyApiInspector::PushEntry(Entry entry,
                                                       double monotonic_ts) {
  if (Entry* existing = FindEntry(entry.id)) {
    return existing;
  }
  auto ptr = std::make_unique<Entry>(std::move(entry));
  Entry* raw = ptr.get();
  const std::string id = raw->id;
  entries_.push_back(std::move(ptr));
  entry_by_id_[id] = raw;
  if (monotonic_ts > 0.0) {
    entry_start_monotonic_[id] = monotonic_ts;
  }
  while (entries_.size() > kMaxEntries) {
    const std::string old_id = entries_.front()->id;
    entry_by_id_.erase(old_id);
    entry_start_monotonic_.erase(old_id);
    entries_.pop_front();
  }
  return raw;
}

void VelvyApiInspector::AppendMessage(Entry* entry, MessageItem msg) {
  if (!entry) return;
  entry->messages.push_back(std::move(msg));
  while (entry->messages.size() > kMaxMessagesPerEntry) {
    entry->messages.pop_front();
  }
}

void VelvyApiInspector::ScheduleEmit() {
  if (emit_timer_.IsRunning()) return;
  emit_timer_.Start(FROM_HERE, base::Milliseconds(kEmitDebounceMs),
                    base::BindOnce(&VelvyApiInspector::EmitNow,
                                   base::Unretained(this)));
}

void VelvyApiInspector::EmitNow() {
  emit_timer_.Stop();
  if (on_state_changed_) {
    on_state_changed_.Run(BuildStateDict());
  }
}

void VelvyApiInspector::FailAllPendingBodyCallbacks(
    const std::string& error_msg) {
  auto callbacks = std::move(pending_body_callbacks_);
  pending_body_callbacks_.clear();
  for (auto& [id, cb] : callbacks) {
    base::DictValue err;
    err.Set("body", "");
    err.Set("base64Encoded", false);
    err.Set("error", error_msg);
    std::move(cb).Run(std::move(err));
  }
}

void VelvyApiInspector::HandleCdpEvent(const std::string& method,
                                       const base::DictValue& params) {
  if (!open_ || paused_) return;

  if (method == "Network.requestWillBeSent") {
    const std::string* req_id = params.FindString("requestId");
    const base::DictValue* req = params.FindDict("request");
    const std::string* url = req ? req->FindString("url") : nullptr;
    if (!req_id || req_id->empty() || !url || url->empty() ||
        base::StartsWith(*url, "data:", base::CompareCase::INSENSITIVE_ASCII) ||
        base::StartsWith(*url, "chrome-extension://",
                         base::CompareCase::INSENSITIVE_ASCII)) {
      return;
    }

    const std::string* raw_method = req->FindString("method");
    const std::string req_method =
        raw_method ? base::ToUpperASCII(*raw_method) : "GET";
    const std::string* rt_ptr = params.FindString("type");
    const std::string resource_type = rt_ptr ? *rt_ptr : "Other";
    auto req_headers = NormalizeHeaders(req->FindDict("headers"));
    std::optional<std::string> post_data;
    if (const std::string* pd = req->FindString("postData")) {
      post_data = SanitizeAndTruncateUtf8(*pd, kMaxRequestBodyBytes);
    }
    const double wall_sec = params.FindDouble("wallTime").value_or(0.0);
    const double started_at =
        wall_sec > 0.0 ? std::round(wall_sec * 1000.0) : NowEpochMs();
    const double monotonic_ts = params.FindDouble("timestamp").value_or(0.0);

    PendingMeta meta;
    meta.method = req_method;
    meta.url = *url;
    meta.request_headers = req_headers;
    meta.request_body = post_data;
    meta.started_at = started_at;
    meta.monotonic_ts = monotonic_ts;
    meta.resource_type = resource_type;

    if (pending_meta_.find(*req_id) == pending_meta_.end()) {
      pending_meta_order_.push_back(*req_id);
    }
    pending_meta_[*req_id] = std::move(meta);
    while ((pending_meta_.size() > kMaxPendingMeta ||
            pending_meta_order_.size() > kMaxPendingMeta * 2) &&
           !pending_meta_order_.empty()) {
      pending_meta_.erase(pending_meta_order_.front());
      pending_meta_order_.pop_front();
    }

    if (IsApiResourceType(resource_type)) {
      const bool is_event_source =
          base::EqualsCaseInsensitiveASCII(resource_type, "eventsource");
      if (Entry* existing = FindEntry(*req_id)) {
        existing->url = *url;
        existing->method = req_method;
        existing->request_headers = std::move(req_headers);
        existing->request_body = std::move(post_data);
      } else {
        Entry e;
        e.id = *req_id;
        e.kind = is_event_source ? "sse" : "http";
        e.method = req_method;
        e.url = *url;
        e.mime_type = is_event_source ? "text/event-stream" : "";
        e.resource_type = resource_type;
        e.started_at = started_at;
        e.request_headers = std::move(req_headers);
        e.request_body = std::move(post_data);
        e.state = is_event_source ? "open" : "pending";
        PushEntry(std::move(e), monotonic_ts);
      }
      ScheduleEmit();
    }
    return;
  }

  if (method == "Network.responseReceived") {
    const std::string* req_id = params.FindString("requestId");
    const base::DictValue* resp = params.FindDict("response");
    if (!req_id || req_id->empty() || !resp) return;

    const std::string* mime_ptr = resp->FindString("mimeType");
    const std::string mime_type = mime_ptr ? *mime_ptr : "";
    auto resp_headers = NormalizeHeaders(resp->FindDict("headers"));
    std::optional<int> status = resp->FindInt("status");
    const std::string* status_text_ptr = resp->FindString("statusText");
    const std::string status_text = status_text_ptr ? *status_text_ptr : "";
    const std::string* rt_ptr = params.FindString("type");
    const std::string resource_type = rt_ptr ? *rt_ptr : "";

    Entry* entry = FindEntry(*req_id);
    if (!entry) {
      auto meta_it = pending_meta_.find(*req_id);
      if (meta_it != pending_meta_.end() &&
          (IsApiResourceType(resource_type) ||
           IsApiMimeType(mime_type, resp_headers))) {
        const PendingMeta& meta = meta_it->second;
        const bool is_sse = IsSseMimeOrHeaders(mime_type, resp_headers);
        Entry e;
        e.id = *req_id;
        e.kind = is_sse ? "sse" : "http";
        e.method = meta.method;
        const std::string* resp_url = resp->FindString("url");
        e.url = (resp_url && !resp_url->empty()) ? *resp_url : meta.url;
        e.status = status;
        e.status_text = status_text;
        e.mime_type = mime_type;
        e.resource_type =
            !resource_type.empty() ? resource_type : meta.resource_type;
        e.started_at = meta.started_at;
        e.request_headers = meta.request_headers;
        e.response_headers = resp_headers;
        e.request_body = meta.request_body;
        e.state = is_sse ? "open" : "pending";
        entry = PushEntry(std::move(e), meta.monotonic_ts);
      }
    }
    if (!entry) return;

    entry->status = status;
    entry->status_text = status_text;
    if (!mime_type.empty()) entry->mime_type = mime_type;
    entry->response_headers = std::move(resp_headers);
    if (IsSseMimeOrHeaders(mime_type, entry->response_headers)) {
      entry->kind = "sse";
      if (entry->state == "pending") entry->state = "open";
    }
    ScheduleEmit();
    return;
  }

  if (method == "Network.loadingFinished") {
    const std::string* req_id = params.FindString("requestId");
    if (!req_id || req_id->empty()) return;
    pending_meta_.erase(*req_id);
    Entry* entry = FindEntry(*req_id);
    if (!entry) return;
    if (std::optional<double> len = params.FindDouble("encodedDataLength");
        len.has_value()) {
      entry->encoded_data_length = static_cast<int64_t>(*len);
    }
    auto mono_it = entry_start_monotonic_.find(*req_id);
    std::optional<double> ts = params.FindDouble("timestamp");
    if (ts.has_value() && mono_it != entry_start_monotonic_.end() &&
        mono_it->second > 0.0) {
      entry->duration_ms = std::max(
          0, static_cast<int>(std::round((*ts - mono_it->second) * 1000.0)));
    } else {
      entry->duration_ms =
          std::max(0, static_cast<int>(std::round(NowEpochMs() - entry->started_at)));
    }
    entry->state = "complete";
    ScheduleEmit();
    return;
  }

  if (method == "Network.loadingFailed") {
    const std::string* req_id = params.FindString("requestId");
    if (!req_id || req_id->empty()) return;
    pending_meta_.erase(*req_id);
    Entry* entry = FindEntry(*req_id);
    if (!entry) return;
    auto mono_it = entry_start_monotonic_.find(*req_id);
    std::optional<double> ts = params.FindDouble("timestamp");
    if (ts.has_value() && mono_it != entry_start_monotonic_.end() &&
        mono_it->second > 0.0) {
      entry->duration_ms = std::max(
          0, static_cast<int>(std::round((*ts - mono_it->second) * 1000.0)));
    } else {
      entry->duration_ms =
          std::max(0, static_cast<int>(std::round(NowEpochMs() - entry->started_at)));
    }
    const bool canceled = params.FindBool("canceled").value_or(false);
    if (entry->kind == "sse" && canceled && entry->status.has_value() &&
        *entry->status >= 200 && *entry->status < 400) {
      entry->state = "complete";
    } else {
      const std::string* err = params.FindString("errorText");
      entry->error_text = err ? *err : "Network error";
      entry->state = "error";
    }
    ScheduleEmit();
    return;
  }

  if (method == "Network.webSocketCreated") {
    const std::string* req_id = params.FindString("requestId");
    const std::string* url = params.FindString("url");
    if (!req_id || req_id->empty() || !url || url->empty()) return;
    Entry e;
    e.id = *req_id;
    e.kind = "websocket";
    e.method = "WS";
    e.url = *url;
    e.status = 101;
    e.status_text = "Switching Protocols";
    e.mime_type = "websocket";
    e.resource_type = "WebSocket";
    e.started_at = NowEpochMs();
    e.state = "open";
    PushEntry(std::move(e), 0.0);
    ScheduleEmit();
    return;
  }

  if (method == "Network.webSocketWillSendHandshakeRequest") {
    const std::string* req_id = params.FindString("requestId");
    if (!req_id) return;
    Entry* entry = FindEntry(*req_id);
    if (!entry) return;
    if (const base::DictValue* req = params.FindDict("request")) {
      entry->request_headers = NormalizeHeaders(req->FindDict("headers"));
    }
    if (std::optional<double> wall_sec = params.FindDouble("wallTime");
        wall_sec.has_value() && *wall_sec > 0.0) {
      entry->started_at = std::round(*wall_sec * 1000.0);
    }
    if (std::optional<double> ts = params.FindDouble("timestamp");
        ts.has_value() && *ts > 0.0) {
      entry_start_monotonic_[*req_id] = *ts;
    }
    ScheduleEmit();
    return;
  }

  if (method == "Network.webSocketHandshakeResponseReceived") {
    const std::string* req_id = params.FindString("requestId");
    if (!req_id) return;
    Entry* entry = FindEntry(*req_id);
    if (!entry) return;
    if (const base::DictValue* resp = params.FindDict("response")) {
      if (std::optional<int> status = resp->FindInt("status"); status.has_value()) {
        entry->status = *status;
      }
      if (const std::string* st = resp->FindString("statusText")) {
        entry->status_text = *st;
      }
      entry->response_headers = NormalizeHeaders(resp->FindDict("headers"));
    }
    ScheduleEmit();
    return;
  }

  if (method == "Network.webSocketFrameSent" ||
      method == "Network.webSocketFrameReceived") {
    const std::string* req_id = params.FindString("requestId");
    if (!req_id) return;
    Entry* entry = FindEntry(*req_id);
    if (!entry) return;
    const base::DictValue* frame = params.FindDict("response");
    const std::string* payload = frame ? frame->FindString("payloadData") : nullptr;
    const std::string data = payload ? *payload : "";
    const int opcode = frame ? frame->FindInt("opcode").value_or(1) : 1;
    entry->encoded_data_length += static_cast<int64_t>(data.size());

    MessageItem msg;
    msg.id = "m-" + base::NumberToString(next_msg_seq_++);
    msg.direction =
        (method == "Network.webSocketFrameSent") ? "sent" : "received";
    msg.timestamp = NowEpochMs();
    msg.data = SanitizeAndTruncateUtf8(data, kMaxMessageBytes);
    msg.opcode = opcode;
    AppendMessage(entry, std::move(msg));
    ScheduleEmit();
    return;
  }

  if (method == "Network.webSocketFrameError") {
    const std::string* req_id = params.FindString("requestId");
    if (!req_id) return;
    Entry* entry = FindEntry(*req_id);
    if (!entry) return;
    const std::string* err = params.FindString("errorMessage");
    const std::string err_msg = err ? *err : "WebSocket error";
    entry->error_text = err_msg;

    MessageItem msg;
    msg.id = "m-" + base::NumberToString(next_msg_seq_++);
    msg.direction = "received";
    msg.timestamp = NowEpochMs();
    msg.data = "[Error] " + err_msg;
    AppendMessage(entry, std::move(msg));
    ScheduleEmit();
    return;
  }

  if (method == "Network.webSocketClosed") {
    const std::string* req_id = params.FindString("requestId");
    if (!req_id) return;
    Entry* entry = FindEntry(*req_id);
    if (!entry) return;
    auto mono_it = entry_start_monotonic_.find(*req_id);
    std::optional<double> ts = params.FindDouble("timestamp");
    if (ts.has_value() && mono_it != entry_start_monotonic_.end() &&
        mono_it->second > 0.0) {
      entry->duration_ms = std::max(
          0, static_cast<int>(std::round((*ts - mono_it->second) * 1000.0)));
    } else {
      entry->duration_ms =
          std::max(0, static_cast<int>(std::round(NowEpochMs() - entry->started_at)));
    }
    entry->state = "complete";
    ScheduleEmit();
    return;
  }

  if (method == "Network.eventSourceMessageReceived") {
    const std::string* req_id = params.FindString("requestId");
    if (!req_id || req_id->empty()) return;
    Entry* entry = FindEntry(*req_id);
    if (!entry) {
      auto meta_it = pending_meta_.find(*req_id);
      Entry e;
      e.id = *req_id;
      e.kind = "sse";
      e.method =
          (meta_it != pending_meta_.end()) ? meta_it->second.method : "GET";
      e.url = (meta_it != pending_meta_.end()) ? meta_it->second.url
                                               : "(event-stream)";
      e.status = 200;
      e.status_text = "OK";
      e.mime_type = "text/event-stream";
      e.resource_type = "EventSource";
      e.started_at = (meta_it != pending_meta_.end())
                         ? meta_it->second.started_at
                         : NowEpochMs();
      if (meta_it != pending_meta_.end()) {
        e.request_headers = meta_it->second.request_headers;
        e.request_body = meta_it->second.request_body;
      }
      e.state = "open";
      entry = PushEntry(std::move(e), meta_it != pending_meta_.end()
                                          ? meta_it->second.monotonic_ts
                                          : 0.0);
    } else {
      entry->kind = "sse";
    }

    const std::string* data_ptr = params.FindString("data");
    const std::string data = data_ptr ? *data_ptr : "";
    const std::string* ev_name = params.FindString("eventName");
    const std::string* ev_id = params.FindString("eventId");
    entry->encoded_data_length += static_cast<int64_t>(data.size());

    MessageItem msg;
    msg.id = "m-" + base::NumberToString(next_msg_seq_++);
    msg.direction = "received";
    msg.timestamp = NowEpochMs();
    msg.data = SanitizeAndTruncateUtf8(data, kMaxMessageBytes);
    msg.event_name = (ev_name && !ev_name->empty()) ? *ev_name : "message";
    if (ev_id && !ev_id->empty()) {
      msg.event_id = *ev_id;
    }
    AppendMessage(entry, std::move(msg));
    ScheduleEmit();
  }
}

}  // namespace velvy
