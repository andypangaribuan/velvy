// Copyright (c) 2026 Velvy Browser. All rights reserved.

#ifndef VELVY_HOST_VELVY_BROWSER_HOST_H_
#define VELVY_HOST_VELVY_BROWSER_HOST_H_

#include <cstdint>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "chrome/browser/extensions/extension_action_dispatcher.h"
#include "chrome/browser/ui/tabs/tab_strip_model_observer.h"
#include "components/find_in_page/find_result_observer.h"
#include "components/permissions/permission_prompt.h"
#include "content/public/browser/certificate_request_result_type.h"
#include "content/public/browser/keyboard_event_processing_result.h"
#include "content/public/browser/login_delegate.h"
#include "content/public/browser/media_stream_request.h"
#include "content/public/browser/storage_partition_config.h"
#include "content/public/browser/web_contents_delegate.h"
#include "content/public/browser/web_contents_observer.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/browser/extension_registry_observer.h"
#include "net/base/auth.h"
#include "net/ssl/ssl_info.h"
#include "third_party/blink/public/mojom/page/draggable_region.mojom.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/views/widget/widget_observer.h"
#include "url/gurl.h"
#include "velvy/host/velvy_hooks.h"

class BrowserView;

namespace content {
class WebContents;
}

namespace extensions {
class Extension;
class ExtensionAction;
class ExtensionHost;
}

namespace find_in_page {
class FindTabHelper;
}

namespace input {
struct NativeWebKeyboardEvent;
}

namespace network {
class SimpleURLLoader;
}

namespace views {
class View;
class WebView;
class Widget;
class WidgetDelegate;
}

namespace velvy {

struct NativeKeyEventInfo;
class VelvyApiInspector;
class VelvyWebUIHandler;

// Owns Velvy's 3+1 Layer WebUI chrome (`shell_web_view_`, native tab
// `multi_contents_view_` + optional `split_right_web_view_`, transparent
// `overlay_web_view_`, floating `glance_web_view_`) attached to a Chromium
// `BrowserView`.
class VelvyBrowserHost
    : public TabStripModelObserver,
      public find_in_page::FindResultObserver,
      public extensions::ExtensionRegistryObserver,
      public extensions::ExtensionActionDispatcher::Observer,
      public views::WidgetObserver {
 public:
  static bool IsVelvyModeEnabled();
  static VelvyBrowserHost* FromUIWebContents(content::WebContents* contents);

  explicit VelvyBrowserHost(BrowserView* browser_view);
  ~VelvyBrowserHost() override;

  VelvyBrowserHost(const VelvyBrowserHost&) = delete;
  VelvyBrowserHost& operator=(const VelvyBrowserHost&) = delete;

  // Called by BrowserView::Layout() to hide stock Chrome chrome and lay out
  // Velvy's 3+1 layer hierarchy with concentric bezel geometry.
  void LayoutBrowserView();

  // Called by BrowserView::NonClientHitTest() so `.app-drag` regions in the
  // top bezel and sidebar header drag the macOS window natively.
  int NonClientHitTest(const gfx::Point& point) const;

  // Called by BrowserView::PreHandleKeyboardEvent() to route Velvy shortcuts
  // while respecting per-tab IDE Mode (`code-server`) passthrough.
  content::KeyboardEventProcessingResult PreHandleKeyboardEvent(
      const input::NativeWebKeyboardEvent& event,
      bool from_shell_or_overlay = false);

  // Called by BrowserView::HandleKeyboardEvent() so unhandled shortcuts bounced
  // back from a focused IDE Mode tab never trigger Chrome/NSMenu commands
  // (except Cmd+Q to quit and standard macOS Edit chords Cmd+C/V/X/A/Z).
  bool ShouldAbsorbUnhandledKeyboardEvent(
      const input::NativeWebKeyboardEvent& event) const;

  // Called by BrowserCommandController::IsReservedCommandOrKey() so macOS
  // shortcut recording & `code-server` IDE Mode passthrough work cleanly.
  std::optional<bool> OverrideReservedCommand(int command_id) const;

  // Called by BrowserCommandController::HandleCommandWithDisposition() to
  // intercept macOS NSMenu accelerators (`Ctrl+Tab`, `Cmd+T`, `Cmd+L`,
  // `Cmd+W`, `Cmd+F`, `Cmd+,`, `Cmd+.`, `Cmd+Y`, etc.) before stock Chrome.
  bool CanHandleChromeCommand(int command_id) const;
  bool HandleChromeCommand(int command_id);

  // Returns true if automatic web-initiated new tabs/popups should be blocked
  // for `opener_url` (respecting global + per-site allow/block overrides).
  bool ShouldBlockWebPopup(const std::string& opener_url);

  // Called by VelvyWebUIHandler for `chrome.send('velvy.invoke', ...)`.
  void RegisterUIHandler(VelvyWebUIHandler* handler);
  void UnregisterUIHandler(VelvyWebUIHandler* handler);
  void HandleInvoke(VelvyWebUIHandler* handler,
                    int call_id,
                    const std::string& channel,
                    const base::ListValue& args);

  // Builds the exact `BrowserSnapshot` dict consumed by `src/renderer/`.
  base::DictValue BuildSnapshot() const;

  // TabStripModelObserver:
  void OnTabStripModelChanged(TabStripModel* tab_strip_model,
                              const TabStripModelChange& change,
                              const TabStripSelectionChange& selection) override;

  // find_in_page::FindResultObserver:
  void OnFindResultAvailable(content::WebContents* web_contents) override;
  void OnFindEmptyText(content::WebContents* web_contents) override;
  void OnFindTabHelperDestroyed(find_in_page::FindTabHelper* helper) override;

 private:
  class TabObserver;
  class UiWebContentsDelegate;
  class GlanceWebContentsDelegate;
  class VelvyPermissionPrompt;

  struct TabRecord {
    std::string id;
    std::string space_id;
    std::string kind = "today";  // "favorite" | "pinned" | "today"
    std::string favorite_id;
    std::string pinned_id;
    std::string pinned_url;
    std::string title;
    std::string custom_title;
    std::string url;
    std::string favicon;
    bool is_sleeping = false;
    bool app_mode = false;
    bool keep_alive = false;
    bool prevent_auto_sleep = false;
    bool has_password_form = false;
    int blocked_count = 0;
    int blocked_popups_count = 0;
    base::TimeTicks last_activated_at;
    raw_ptr<content::WebContents> web_contents = nullptr;
    std::unique_ptr<TabObserver> observer;
  };

  struct PendingCertPrompt {
    std::string host;
    std::string fingerprint;
    std::string issuer_name;
    std::string subject_name;
    double valid_expiry = 0;
    base::OnceCallback<void(content::CertificateRequestResultType)> callback;
  };

  struct PendingAuthPrompt {
    std::string host;
    std::string url;
    content::LoginDelegate::LoginAuthRequiredCallback callback;
  };

  struct PendingPermissionPrompt {
    PendingPermissionPrompt();
    ~PendingPermissionPrompt();
    PendingPermissionPrompt(PendingPermissionPrompt&&);
    PendingPermissionPrompt& operator=(PendingPermissionPrompt&&);

    std::string host;
    std::string permission;
    base::WeakPtr<content::WebContents> web_contents;
    base::WeakPtr<permissions::PermissionPrompt::Delegate> permission_delegate;
    bool uses_geo_options = false;
    std::optional<content::MediaStreamRequest> media_request;
    content::MediaResponseCallback media_callback;
  };

  struct PendingPasswordSave {
    std::string host;
    std::string origin;
    std::string username;
    std::string password;
    std::string existing_id;
  };

  struct ClosedTabRecord {
    std::string space_id;
    std::string url;
    std::string title;
    std::string custom_title;
    bool app_mode = false;
  };

  // Layout & appearance helpers
  bool IsWindowFullscreen() const;
  void ApplyThemeAndWindowAppearance();
  void ApplyScrollbarsToWebContents(content::WebContents* wc) const;
  void ApplyScrollbarsToAllTabs();
  gfx::Rect ComputeContentAreaBounds(const gfx::Rect& total_bounds) const;
  void UpdateDraggableRegions(
      const std::vector<blink::mojom::DraggableRegionPtr>& regions);
  void SyncActiveWebContentsToTabStrip();
  void ScheduleSnapshotBroadcast();
  void BroadcastSnapshotNow();
  static void BroadcastAllHosts();

  // Focus, Shortcut, Hover-Peek & Overlay helpers
  bool IsIdeModeActive() const;
  bool IsIdeFullPassthroughActive() const;
  void FocusTabWebContents(content::WebContents* wc);
  bool IsBlockingModalOpen() const;
  bool IsTransientBarOpen() const;
  bool IsTabSwitcherOpen() const;
  bool IsShellOrOverlayFocused() const;
  bool IsOverlayFocused() const;
  bool HandleNativeKeyEvent(const NativeKeyEventInfo& event,
                            bool force_shell_or_overlay = false);
  bool HandleUnhandledKeyboardEvent(
      content::WebContents* source,
      const input::NativeWebKeyboardEvent& event);
  std::string ResolveShortcutCombo(const std::string& action_id) const;
  void OpenCommandBar(const std::string& target);
  void OpenFindBar();
  void ToggleSidebar();
  void ToggleSplitView();
  void EnsureValidActiveTabForSpace(const std::string& space_id);
  void CleanupTransientUiForSpaceChange(
      content::WebContents** out_old_right_wc = nullptr);
  void SwitchToSpace(const std::string& space_id, bool broadcast_all = false);
  void CycleSpace(int delta);
  void CloseFocusedTabOrPane();
  void ReloadFocusedTab(bool bypass_cache);
  void OpenFavoriteByIndex(size_t index);
  void BookmarkFocusedPage();
  void AdjustFocusedTabZoom(int direction);
  void SetSidebarPeek(bool peeking);
  void SyncHoverPeekWatcher();
  void CheckHoverPeek();
  void CleanupPlaceholderTabs();
  void SetObservedFindHelper(find_in_page::FindTabHelper* helper);
  void ShowOverlayState(base::DictValue ov);
  void DismissOverlay();
  void EmitInlineRename(const std::string& target_type,
                        const std::string& id,
                        const std::string& space_id);

  // Tab & Space helpers
  std::string ResolveUrlOrSearch(const std::string& raw_input) const;
  bool MatchesAppModePattern(const std::string& url) const;
  TabRecord* FindTabById(const std::string& tab_id);
  const TabRecord* FindTabById(const std::string& tab_id) const;
  TabRecord* FindTabByWebContents(content::WebContents* wc);
  TabRecord* GetFocusedTab();
  const TabRecord* GetFocusedTab() const;
  content::WebContents* GetActiveTabWebContents() const;
  content::WebContents* GetSplitRightTabWebContents() const;
  content::WebContents* GetFocusedTabWebContents() const;
  std::string FindClosestAwakeTabId(const std::string& space_id,
                                    const std::string& closing_tab_id) const;
  std::string CreateOrNavigateTab(const std::string& url,
                                  const std::string& kind,
                                  const std::string& favorite_id,
                                  const std::string& pinned_id,
                                  const std::string& title,
                                  bool app_mode,
                                  bool keep_alive,
                                  bool activate,
                                  const std::string& space_id_override = "",
                                  const std::string& custom_title = "");
  void WakeTab(TabRecord& tab, bool activate);
  void SleepTab(const std::string& tab_id);
  void CloseTabById(const std::string& tab_id, bool record_closed = true);
  void MoveTabToSpace(const std::string& tab_id, const std::string& dest_sp);
  void RehomeTabToSpacePartition(const std::string& tab_id,
                                 const std::string& target_url);
  void ReopenClosedTab(const std::string& space_id);
  void AdoptWebContents(content::WebContents* wc, bool activate);
  void OnTabContentsUpdated(content::WebContents* wc);
  void OnTabDidStartNavigation(content::WebContents* wc,
                               content::NavigationHandle* handle);
  void OnTabDidFinishNavigation(content::WebContents* wc,
                                const std::string& url);

  // Split View helpers
  struct SavedSplitPair {
    std::string left_tab_id;
    std::string right_tab_id;
    std::string focused_pane;  // "left" or "right"
  };
  const SavedSplitPair* GetValidSavedSplitPair(const std::string& space_id) const;
  void ParkActiveSplitPairIfNeeded(const std::string& space_id,
                                   const std::string& incoming_tab_id);
  void ClearSavedSplitPairIfContains(const std::string& space_id,
                                     const std::string& tab_id);
  bool TryRestoreSavedSplitPair(const std::string& space_id,
                                const std::string& tab_id);
  std::string GetOpenInSplitViewMenuLabel(const std::string& space_id,
                                          const std::string& target_tab_id) const;
  void OpenSplitView(const std::string& tab_id_or_url,
                     const std::string& custom_title = "");
  void CloseSplitView(const std::string& pane);
  void SwapSplitPanes();
  void OpenFavoriteItem(const std::string& space_id,
                        const std::string& fav_id,
                        bool in_split);
  void OpenPinnedItem(const std::string& space_id,
                      const std::string& pin_id,
                      bool in_split);
  void ToggleFavoritePreventAutoSleep(const std::string& space_id,
                                      const std::string& fav_id);
  void TogglePinnedPreventAutoSleep(const std::string& space_id,
                                    const std::string& pin_id);

  // Context menus (native macOS NSMenu)
  void ShowTabContextMenu(const base::DictValue& payload);
  void ShowBookmarkContextMenu(const std::string& space_id,
                               const std::string& bookmark_id);
  void ShowBlockNewTabsMenu();
  void ShowAdBlockerMenu();
  void ShowPasswordMenu();
  void ShowExtensionContextMenu(const std::string& ext_id);

  // Chrome Extension Toolbar Actions, Icons & Native Popups
  void OnExtensionLoaded(content::BrowserContext* browser_context,
                         const extensions::Extension* extension) override;
  void OnExtensionReady(content::BrowserContext* browser_context,
                        const extensions::Extension* extension) override;
  void OnExtensionUnloaded(content::BrowserContext* browser_context,
                           const extensions::Extension* extension,
                           extensions::UnloadedExtensionReason reason) override;
  void OnExtensionInstalled(content::BrowserContext* browser_context,
                            const extensions::Extension* extension,
                            bool is_update) override;
  void OnExtensionUninstalled(content::BrowserContext* browser_context,
                              const extensions::Extension* extension,
                              extensions::UninstallReason reason) override;
  void OnShutdown(extensions::ExtensionRegistry* registry) override;
  void OnExtensionActionUpdated(
      extensions::ExtensionAction* extension_action,
      content::WebContents* web_contents,
      content::BrowserContext* browser_context) override;
  void OnShuttingDown() override;
  void OnWidgetClosing(views::Widget* widget) override;
  void OnWidgetDestroying(views::Widget* widget) override;

  std::string ResolveExtensionIconDataUrl(
      const extensions::Extension* ext,
      const extensions::ExtensionAction* action,
      int tab_id) const;
  bool IsExtensionPinned(const std::string& ext_id) const;
  void ToggleExtensionPin(const std::string& ext_id);
  base::DictValue TriggerExtensionAction(
      const std::string& ext_id,
      std::optional<gfx::Rect> anchor_rect,
      bool inspect);
  void OnExtensionPopupShown(const std::string& ext_id,
                             extensions::ExtensionHost* popup_host);
  void CloseActiveExtensionPopup();

  // Password Vault helpers
  void StartTouchIdUnlock(VelvyWebUIHandler* handler, int call_id);
  void OnTouchIdUnlockFinished(VelvyWebUIHandler* handler,
                               int call_id,
                               uint64_t generation,
                               bool ok,
                               bool cancelled,
                               std::string error);
  bool AutofillPasswordOnActivePage(const std::string& password_id);

  // Overlay / Switcher / Glance helpers
  void OpenTabSwitcher(bool reverse);
  void CommitTabSwitcher(std::optional<int> explicit_index, bool in_split);
  void OpenGlance(const std::string& url);
  void CloseGlance();
  base::DictValue BuildGlanceInfo() const;
  base::ListValue BuildExtensionsList() const;
  base::ListValue BuildDownloadsList() const;
  base::DictValue BuildRuntimeVersions() const;
  base::DictValue BuildAppUpdateState() const;
  base::ListValue BuildTechStackItems() const;

  // Auto-sleep & session restore
  void RunAutoSleepSweep();
  void SchedulePersistSession();
  void PersistSessionNow();
  void RestoreSessionFromConfig();

  // Space routing, Ad Blocker, Page Zapper, Link Preview & Inline Autofill
  static void EnsureGlobalHooksRegistered();
  static VelvyBrowserHost* FindHostForWebContents(content::WebContents* wc);
  std::string MatchSpaceRoutingRule(const std::string& url) const;
  void OnAdBlockedInWebContents(content::WebContents* wc);
  bool HandleCertError(
      content::WebContents* wc,
      int cert_error,
      const net::SSLInfo& ssl_info,
      const GURL& request_url,
      base::OnceCallback<void(content::CertificateRequestResultType)>* cb);
  std::unique_ptr<content::LoginDelegate> HandleHttpAuthRequest(
      const net::AuthChallengeInfo& auth_info,
      content::WebContents* wc,
      const GURL& url,
      content::LoginDelegate::LoginAuthRequiredCallback* cb);
  bool HandleMediaPermissionRequest(content::WebContents* wc,
                                    const content::MediaStreamRequest& request,
                                    content::MediaResponseCallback* cb);
  std::unique_ptr<permissions::PermissionPrompt> CreateVelvyPermissionPrompt(
      content::WebContents* wc,
      permissions::PermissionPrompt::Delegate* delegate);
  void OnPermissionPromptDestroyed(const std::string& req_id);
  void SyncSavedPermissionsToHostContentSettingsMap();
  void ApplySitePermissionToHostContentSettingsMap(
      const std::string& host,
      const std::string& permission,
      const std::optional<std::string>& decision);
  void SetSitePermissionRule(const std::string& raw_host,
                             const std::string& permission,
                             const std::string& decision);
  void RevokeSitePermissionRule(const std::string& raw_host,
                                const std::string& permission);
  void ResetSitePermissionRules(const std::string& raw_host);
  std::optional<std::string> LookupEffectiveSitePermissionDecision(
      const std::string& host,
      const std::string& permission) const;
  base::ListValue BuildPrivateSessionSitePermissions() const;
  void OnLinkHoverTargetUrl(content::WebContents* wc, const GURL& url);
  void ApplyPageModificationsToFrame(content::WebContents* wc,
                                     content::RenderFrameHost* rfh,
                                     const std::string& top_url) const;
  void ApplyPageModificationsToWebContents(content::WebContents* wc,
                                           const std::string& url) const;
  void ApplyPageModificationsToAllTabs();
  void StartElementPickerOnFocusedTab();
  void StartElementPickerForWebContents(content::WebContents* wc);
  void CancelElementPickerInAllFrames(content::WebContents* wc);
  void CancelActiveElementPicker();
  void OnElementPickerFrameResult(uint64_t generation,
                                  std::string top_url,
                                  bool is_main_frame,
                                  std::string frame_url,
                                  base::Value result);
  bool AddPageModificationSelector(const std::string& top_url,
                                   bool is_main_frame,
                                   const std::string& frame_url,
                                   const std::string& raw_selector);
  void UndoLastPageSelector(const std::string& host);
  void ClearPageModificationsForHost(const std::string& host);
  std::vector<VelvyHooks::ContextMenuItem> GetPageContextMenuItems(
      content::WebContents* wc) const;
  std::vector<VelvyHooks::ContextMenuItem> GetPostInspectPageContextMenuItems(
      content::WebContents* wc) const;
  void ExecutePageContextMenuCommand(content::WebContents* wc, int command_id);

  // Inspect API (dockable Right/Bottom/Left + detachable window)
  void OpenApiInspectorForWebContents(content::WebContents* wc);
  void OpenApiInspectorForTabId(const std::string& tab_id);
  void CloseApiInspector();
  void SetApiInspectorDock(const std::string& side);
  void SetApiInspectorSizeRatio(double ratio);
  void EnsureDockedApiInspectorView();
  void OpenDetachedApiInspectorWindow();
  void DestroyDetachedApiInspectorWindow();
  void OnDetachedApiInspectorWindowClosed();
  void BroadcastApiInspectorState(const base::DictValue& state);
  void PollElementPickerResult();
  void InjectInlinePasswordHelper(content::WebContents* wc,
                                  const std::string& url);
  void RefreshInlinePasswordHelpers();
  void PollPasswordCaptureOnActiveTab();
  void FetchSearchSuggestions(VelvyWebUIHandler* handler,
                              int call_id,
                              const std::string& query);
  void ClearSiteBrowsingData(const std::string& url_or_host,
                             const std::string& space_id = "");
  void ClearSpaceBrowsingData(const std::string& scope);
  void ClearStoragePartitionForSpace(const std::string& space_id,
                                     const std::string& scope);
  content::StoragePartitionConfig GetStoragePartitionConfigForSpace(
      const std::string& space_id) const;
  content::WebContents* AddTabInSpace(const GURL& url,
                                      const std::string& space_id,
                                      bool activate);
  void RefreshTabFaviconDataUrl(TabRecord* tab, content::WebContents* wc);

  // Blocking helpers
  bool IsHostBlockedForNewTabs(const std::string& host) const;
  void ToggleHostBlockNewTabs(const std::string& host);

  raw_ptr<BrowserView> browser_view_;
  bool is_destroying_ = false;
  std::string window_id_;
  bool is_private_window_ = false;
  std::string active_space_id_;

  // Layer 1, 2-right, 2-inspector, 3, 4 WebViews (owned by BrowserView's view hierarchy)
  raw_ptr<views::WebView> shell_web_view_ = nullptr;
  raw_ptr<views::WebView> split_right_web_view_ = nullptr;
  raw_ptr<views::WebView> api_inspector_web_view_ = nullptr;
  raw_ptr<views::WebView> overlay_web_view_ = nullptr;
  raw_ptr<views::WebView> glance_web_view_ = nullptr;
  raw_ptr<views::View> extension_popup_anchor_view_ = nullptr;

  // Native Chrome Extension Popup & Live Action State
  base::WeakPtr<views::Widget> active_extension_popup_widget_;
  base::WeakPtr<content::WebContents> active_extension_popup_contents_;
  std::string active_extension_popup_id_;
  std::string last_extension_popup_closed_id_;
  base::TimeTicks last_extension_popup_closed_at_;
  mutable std::map<std::string, std::string> extension_icon_cache_;
  base::ScopedObservation<extensions::ExtensionRegistry,
                          extensions::ExtensionRegistryObserver>
      extension_registry_observation_{this};
  base::ScopedObservation<extensions::ExtensionActionDispatcher,
                          extensions::ExtensionActionDispatcher::Observer>
      extension_action_observation_{this};
  base::ScopedObservation<views::Widget, views::WidgetObserver>
      extension_popup_widget_observation_{this};

  std::unique_ptr<UiWebContentsDelegate> shell_delegate_;
  std::unique_ptr<UiWebContentsDelegate> overlay_delegate_;
  std::unique_ptr<UiWebContentsDelegate> api_inspector_delegate_;
  std::unique_ptr<GlanceWebContentsDelegate> glance_delegate_;

  // Native CDP Network API Inspector (docked or detached window)
  std::unique_ptr<VelvyApiInspector> api_inspector_;
  std::unique_ptr<views::Widget> api_inspector_detached_widget_;
  std::unique_ptr<views::WidgetDelegate> api_inspector_detached_widget_delegate_;
  raw_ptr<views::WebView> api_inspector_detached_web_view_ = nullptr;
  std::unique_ptr<UiWebContentsDelegate> api_inspector_detached_delegate_;
  bool closing_detached_api_inspector_ = false;

  // Draggable regions reported by shell_web_view_
  struct DragRegionRect {
    gfx::Rect bounds;
    bool draggable = false;
  };
  std::vector<DragRegionRect> drag_regions_;

  // Active UI & Split View state per space
  std::vector<std::unique_ptr<TabRecord>> tabs_;
  std::map<std::string, std::string> space_active_tab_id_;
  std::map<std::string, std::string> space_split_right_tab_id_;
  std::map<std::string, SavedSplitPair> space_saved_split_pair_;
  std::map<std::string, double> space_split_ratio_;
  std::map<std::string, std::string> space_focused_pane_;
  std::vector<ClosedTabRecord> closed_tabs_;

  std::optional<base::DictValue> overlay_state_;
  std::string dragging_resize_;  // "", "sidebar", or "split"
  bool sidebar_peeking_ = false;
  bool sidebar_peek_closing_ = false;
  bool shortcut_recording_ = false;
  std::string secure_dns_error_;

  // Glance state
  bool glance_active_ = false;
  std::string glance_space_id_;
  std::string glance_url_;
  std::string glance_title_;
  std::string glance_favicon_;
  bool glance_loading_ = false;
  int glance_blocked_count_ = 0;
  std::unique_ptr<content::WebContents> glance_contents_;

  // Security / Permission / Auth / Password-Save interactive prompt queues
  std::map<std::string, PendingCertPrompt> pending_cert_prompts_;
  std::map<std::string, PendingAuthPrompt> pending_auth_prompts_;
  std::map<std::string, PendingPermissionPrompt> pending_permission_prompts_;
  std::map<std::string, PendingPasswordSave> pending_password_saves_;
  std::set<std::string> session_trusted_certs_;  // "host|fingerprint"

  // Visual element picker, inline password watcher & Command Bar suggestions
  bool element_picker_active_ = false;
  uint64_t element_picker_generation_ = 0;
  base::WeakPtr<content::WebContents> element_picker_wc_;
  base::RepeatingTimer element_picker_poll_timer_;
  base::RepeatingTimer password_capture_poll_timer_;
  std::unique_ptr<network::SimpleURLLoader> suggestions_loader_;
  base::OnceClosure pending_suggestions_cancel_;
  std::string last_hover_url_;

  // Private-window memory-only popup-blocker & site permission overrides
  std::set<std::string> private_block_new_tabs_hosts_;
  std::set<std::string> private_allow_new_tabs_hosts_;
  std::map<std::string, base::DictValue> private_site_permissions_;
  std::set<std::string> private_revoked_permissions_;

  // Connected WebUI handlers (shell + overlay)
  std::set<raw_ptr<VelvyWebUIHandler>> ui_handlers_;
  bool snapshot_broadcast_scheduled_ = false;
  bool session_persist_scheduled_ = false;

  // Timers & native macOS monitors (auto-sleep, hover-peek, concealed clipboard,
  // per-window AppKit shortcut monitor, Find-in-Page match observer)
  uint64_t native_key_monitor_id_ = 0;
  base::RepeatingTimer hover_peek_timer_;
  base::OneShotTimer peek_close_timer_;
  std::optional<base::TimeTicks> hover_leave_since_;
  uint64_t overlay_open_nonce_ = 0;
  raw_ptr<find_in_page::FindTabHelper> observed_find_helper_ = nullptr;
  bool inserting_placeholder_tab_ = false;
  std::string pending_space_tab_id_;
  std::set<raw_ptr<content::WebContents>> placeholder_tabs_;
  base::RepeatingTimer auto_sleep_timer_;
  base::OneShotTimer clipboard_clear_timer_;
  std::string last_copied_secret_;

  // Cached macOS window frame states to avoid redundant Cocoa / CALayer work
  // on every 120Hz resize frame.
  std::optional<bool> last_traffic_lights_visible_;
  float last_inner_radius_ = -1.0f;
  float last_split_inner_radius_ = -1.0f;
  float last_api_inspector_inner_radius_ = -1.0f;

  base::WeakPtrFactory<VelvyBrowserHost> weak_factory_{this};
};

}  // namespace velvy

#endif  // VELVY_HOST_VELVY_BROWSER_HOST_H_
