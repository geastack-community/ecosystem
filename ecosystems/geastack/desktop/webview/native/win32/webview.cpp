// WebView2 backend of @geastack-community/webview. Every function must be
// called on the UI thread that owns the parent window (WebView2 is STA).

#include "geastack/webview/webview.h"
#include "geastack/webview/bridge.h"

#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <shlobj.h>
#include <wrl.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Data.Json.h>

#include <cmath>
#include <cstdint>
#include <cwchar>
#include <memory>
#include <stdexcept>
#include <set>
#include <functional>
#include <string>
#include <utility>

#include "WebView2.h"

#pragma comment(lib, "windowsapp.lib")

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

namespace gea_community::webview {
namespace {

enum class State { Creating, Ready, Failed, Closed };

struct Instance {
  HWND parent = nullptr;
  ComPtr<ICoreWebView2Controller> controller;
  ComPtr<ICoreWebView2> webview;
  State state = State::Creating;
  HWND host = nullptr;  // the "Chrome_WidgetWin_0" window WebView2 created inside `parent`
  RECT bounds{0, 0, 0, 0};
  bool visible = true;
  double zoomFactor = 1.0;
  std::wstring pendingUrl;  // a copy: the caller's string is gone by the time we are ready
  bool hasPendingUrl = false;
  bool bridgeReady = false;
  EventRegistrationToken messageToken{};
  bool hasMessageToken = false;
  std::set<std::string> allowedOrigins;
  std::function<void(std::string)> messageHandler;
  std::function<void(std::string, bool, bool)> navigationStartedHandler;
  std::function<void(std::string)> navigationCompletedHandler;
  std::function<void(std::string, int, bool)> navigationFailedHandler;
  std::function<void(std::string)> urlChangedHandler;
  std::function<void(bool)> loadingChangedHandler;
  bool isLoading = false;
  bool stopRequested = false;
  EventRegistrationToken navigationStartingToken{};
  EventRegistrationToken navigationCompletedToken{};
  EventRegistrationToken sourceChangedToken{};
  bool hasNavigationStartingToken = false;
  bool hasNavigationCompletedToken = false;
  bool hasSourceChangedToken = false;
};

using InstancePtr = std::shared_ptr<Instance>;

// The handle table owns one heap-allocated shared_ptr per control; asynchronous
// callbacks hold their own copy, so a control closed while it is still being
// created is never touched after it is freed.
InstancePtr lookup(GeaWebView self) {
  auto *slot = static_cast<InstancePtr *>(gea::windows::handles::object(self.handle));
  return slot ? *slot : nullptr;
}

void destroySlot(void *slot) { delete static_cast<InstancePtr *>(slot); }

// WebView2 hosts each control in a child window of the parent. Remember which
// ones belong to a control so several controls in one parent are told apart.
std::set<HWND> &claimedHosts() {
  static std::set<HWND> hosts;
  return hosts;
}

HWND findHostWindow(HWND parent) {
  for (HWND child = GetWindow(parent, GW_CHILD); child; child = GetWindow(child, GW_HWNDNEXT)) {
    wchar_t name[64] = {};
    GetClassNameW(child, name, 64);
    if (std::wcscmp(name, L"Chrome_WidgetWin_0") == 0 && !claimedHosts().count(child)) return child;
  }
  return nullptr;
}

// The engine's own views are child windows of the same parent and can end up in
// front of the control, so the control is raised above its siblings.
void raise(const Instance &instance) {
  if (instance.host) SetWindowPos(instance.host, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
}


std::string toUtf8(const wchar_t *value) {
  if (!value) return {};
  const int size = WideCharToMultiByte(CP_UTF8, 0, value, -1, nullptr, 0, nullptr, nullptr);
  if (size <= 1) return {};
  std::string result(static_cast<std::size_t>(size), '\0');
  WideCharToMultiByte(CP_UTF8, 0, value, -1, result.data(), size, nullptr, nullptr);
  result.pop_back();
  return result;
}

std::wstring bridgeScriptWide() {
  const int size = MultiByteToWideChar(CP_UTF8, 0, bridge::injectedScript, -1, nullptr, 0);
  if (size <= 1) return {};
  std::wstring result(static_cast<std::size_t>(size), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, bridge::injectedScript, -1, result.data(), size);
  result.pop_back();
  return result;
}

bool originAllowed(const Instance &instance, const std::wstring &url) {
  const std::string origin = bridge::originOf(toUtf8(url.c_str()));
  return !origin.empty() && instance.allowedOrigins.count(origin) != 0;
}

std::string safeNavigationUrl(const std::string &value) {
  std::string result = value;
  const std::size_t scheme = result.find("://");
  if (scheme != std::string::npos) {
    const std::size_t authority = scheme + 3;
    const std::size_t authorityEnd = result.find_first_of("/?#", authority);
    const std::size_t userInfo = result.find('@', authority);
    if (userInfo != std::string::npos && (authorityEnd == std::string::npos || userInfo < authorityEnd)) {
      result.erase(authority, userInfo - authority + 1);
    }
  }
  const std::size_t privateSuffix = result.find_first_of("?#");
  if (privateSuffix != std::string::npos) result.erase(privateSuffix);
  return result;
}

std::string currentUrl(const Instance &instance) {
  if (!instance.webview) return {};
  LPWSTR source = nullptr;
  if (FAILED(instance.webview->get_Source(&source)) || !source) return {};
  std::string result = toUtf8(source);
  CoTaskMemFree(source);
  return result;
}

void setLoading(const InstancePtr &instance, bool loading) {
  if (instance->isLoading == loading) return;
  instance->isLoading = loading;
  auto callback = instance->loadingChangedHandler;
  if (callback) callback(loading);
}

void removeEventHandlers(const InstancePtr &instance) {
  if (!instance || !instance->webview) return;
  if (instance->hasMessageToken) instance->webview->remove_WebMessageReceived(instance->messageToken);
  if (instance->hasNavigationStartingToken) instance->webview->remove_NavigationStarting(instance->navigationStartingToken);
  if (instance->hasNavigationCompletedToken) instance->webview->remove_NavigationCompleted(instance->navigationCompletedToken);
  if (instance->hasSourceChangedToken) instance->webview->remove_SourceChanged(instance->sourceChangedToken);
  instance->hasMessageToken = false;
  instance->hasNavigationStartingToken = false;
  instance->hasNavigationCompletedToken = false;
  instance->hasSourceChangedToken = false;
}

void failInstance(const InstancePtr &instance) {
  if (!instance || instance->state == State::Closed || instance->state == State::Failed) return;
  removeEventHandlers(instance);
  if (instance->controller) instance->controller->Close();
  if (instance->host) claimedHosts().erase(instance->host);
  instance->host = nullptr;
  instance->webview.Reset();
  instance->controller.Reset();
  instance->state = State::Failed;
  setLoading(instance, false);
}

LONG toPixel(double value) { return static_cast<LONG>(std::lround(value)); }

std::wstring userDataFolder() {
  wchar_t base[MAX_PATH] = {};
  DWORD length = GetEnvironmentVariableW(L"LOCALAPPDATA", base, MAX_PATH);
  std::wstring folder = (length > 0 && length < MAX_PATH) ? std::wstring(base) : std::wstring(L".");
  wchar_t module[MAX_PATH] = {};
  GetModuleFileNameW(nullptr, module, MAX_PATH);
  std::wstring exe(module);
  const std::size_t slash = exe.find_last_of(L"\\/");
  if (slash != std::wstring::npos) exe = exe.substr(slash + 1);
  const std::size_t dot = exe.find_last_of(L'.');
  if (dot != std::wstring::npos) exe = exe.substr(0, dot);
  folder += L"\\GeaStack\\WebView2\\" + exe;
  SHCreateDirectoryExW(nullptr, folder.c_str(), nullptr);
  return folder;
}

}  // namespace

double GeaWebView_create(double parentHandle) {
  HWND parent = reinterpret_cast<HWND>(static_cast<std::uintptr_t>(parentHandle));
  if (!parent || !IsWindow(parent)) return 0;

  auto instance = std::make_shared<Instance>();
  instance->parent = parent;
  GetClientRect(parent, &instance->bounds);

  const std::wstring dataFolder = userDataFolder();
  HRESULT started = CreateCoreWebView2EnvironmentWithOptions(
      nullptr, dataFolder.c_str(), nullptr,
      Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
          [instance](HRESULT result, ICoreWebView2Environment *environment) -> HRESULT {
            if (instance->state == State::Closed) return S_OK;
            if (FAILED(result) || !environment) {
              instance->state = State::Failed;
              return S_OK;
            }
            HRESULT requested = environment->CreateCoreWebView2Controller(
                instance->parent,
                Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                    [instance](HRESULT result, ICoreWebView2Controller *controller) -> HRESULT {
                      if (instance->state == State::Closed) {
                        if (controller) controller->Close();
                        return S_OK;
                      }
                      if (FAILED(result) || !controller) {
                        instance->state = State::Failed;
                        return S_OK;
                      }
                      if (!IsWindow(instance->parent)) {
                        controller->Close();
                        instance->state = State::Failed;
                        return S_OK;
                      }

                      instance->controller = controller;
                      const HRESULT webviewResult = controller->get_CoreWebView2(&instance->webview);
                      if (FAILED(webviewResult) || !instance->webview) {
                        controller->Close();
                        instance->controller.Reset();
                        instance->state = State::Failed;
                        return S_OK;
                      }

                      instance->host = findHostWindow(instance->parent);
                      if (instance->host) claimedHosts().insert(instance->host);
                      // The parent may not have had its final size when the control was
                      // requested; without an explicit setFrame, fill what it has now.
                      if (instance->bounds.right <= instance->bounds.left || instance->bounds.bottom <= instance->bounds.top) {
                        GetClientRect(instance->parent, &instance->bounds);
                      }
                      const HRESULT boundsResult = controller->put_Bounds(instance->bounds);
                      const HRESULT visibilityResult = controller->put_IsVisible(instance->visible ? TRUE : FALSE);
                      const HRESULT zoomResult = controller->put_ZoomFactor(instance->zoomFactor);
                      if (FAILED(boundsResult) || FAILED(visibilityResult) || FAILED(zoomResult)) {
                        controller->Close();
                        instance->webview.Reset();
                        instance->controller.Reset();
                        if (instance->host) claimedHosts().erase(instance->host);
                        instance->host = nullptr;
                        instance->state = State::Failed;
                        return S_OK;
                      }

                      raise(*instance);
                      const HRESULT messageResult = instance->webview->add_WebMessageReceived(
                          Callback<ICoreWebView2WebMessageReceivedEventHandler>(
                              [instance](ICoreWebView2 *, ICoreWebView2WebMessageReceivedEventArgs *args) -> HRESULT {
                                if (instance->state != State::Ready || !args) return S_OK;
                                auto messageHandler = instance->messageHandler;
                                if (!messageHandler) return S_OK;
                                LPWSTR source = nullptr;
                                LPWSTR json = nullptr;
                                args->get_Source(&source);
                                args->get_WebMessageAsJson(&json);
                                const bool allowed = source && originAllowed(*instance, source);
                                if (allowed && json) {
                                  const std::wstring wire(json);
                                  const std::wstring envelopePrefix = L"{\"version\":1,\"payload\":";
                                  if (wire.compare(0, envelopePrefix.size(), envelopePrefix) == 0 &&
                                      !wire.empty() && wire.back() == L'}') {
                                    const std::string encoded = toUtf8(json);
                                    if (encoded.size() <= 1024 * 1024) messageHandler(encoded);
                                  }
                                }
                                CoTaskMemFree(source);
                                CoTaskMemFree(json);
                                return S_OK;
                              }).Get(), &instance->messageToken);
                      if (FAILED(messageResult)) {
                        controller->Close();
                        instance->webview.Reset();
                        instance->controller.Reset();
                        instance->state = State::Failed;
                        return S_OK;
                      }
                      instance->hasMessageToken = true;
                      const HRESULT startingResult = instance->webview->add_NavigationStarting(
                          Callback<ICoreWebView2NavigationStartingEventHandler>(
                              [instance](ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs *args) -> HRESULT {
                                if (instance->state != State::Ready || !args) return S_OK;
                                LPWSTR uri = nullptr;
                                BOOL redirected = FALSE;
                                BOOL userInitiated = FALSE;
                                args->get_Uri(&uri);
                                args->get_IsRedirected(&redirected);
                                args->get_IsUserInitiated(&userInitiated);
                                const std::string url = safeNavigationUrl(toUtf8(uri));
                                CoTaskMemFree(uri);
                                auto callback = instance->navigationStartedHandler;
                                if (callback) callback(url, redirected != FALSE, userInitiated != FALSE);
                                if (instance->state != State::Ready) return S_OK;
                                setLoading(instance, true);
                                return S_OK;
                              }).Get(), &instance->navigationStartingToken);
                      if (FAILED(startingResult)) {
                        removeEventHandlers(instance);
                        controller->Close();
                        instance->state = State::Failed;
                        return S_OK;
                      }
                      instance->hasNavigationStartingToken = true;
                      const HRESULT completedResult = instance->webview->add_NavigationCompleted(
                          Callback<ICoreWebView2NavigationCompletedEventHandler>(
                              [instance](ICoreWebView2 *, ICoreWebView2NavigationCompletedEventArgs *args) -> HRESULT {
                                if (instance->state != State::Ready || !args) return S_OK;
                                BOOL success = FALSE;
                                COREWEBVIEW2_WEB_ERROR_STATUS error = COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN;
                                args->get_IsSuccess(&success);
                                args->get_WebErrorStatus(&error);
                                const std::string url = safeNavigationUrl(currentUrl(*instance));
                                if (success) {
                                  auto callback = instance->navigationCompletedHandler;
                                  if (callback) callback(url);
                                } else {
                                  const bool cancelled = instance->stopRequested ||
                                      error == COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED;
                                  auto callback = instance->navigationFailedHandler;
                                  if (callback) callback(url, static_cast<int>(error), cancelled);
                                }
                                instance->stopRequested = false;
                                setLoading(instance, false);
                                return S_OK;
                              }).Get(), &instance->navigationCompletedToken);
                      if (FAILED(completedResult)) {
                        removeEventHandlers(instance);
                        controller->Close();
                        instance->state = State::Failed;
                        return S_OK;
                      }
                      instance->hasNavigationCompletedToken = true;
                      const HRESULT sourceResult = instance->webview->add_SourceChanged(
                          Callback<ICoreWebView2SourceChangedEventHandler>(
                              [instance](ICoreWebView2 *, ICoreWebView2SourceChangedEventArgs *) -> HRESULT {
                                if (instance->state != State::Ready) return S_OK;
                                auto callback = instance->urlChangedHandler;
                                if (callback) callback(safeNavigationUrl(currentUrl(*instance)));
                                return S_OK;
                              }).Get(), &instance->sourceChangedToken);
                      if (FAILED(sourceResult)) {
                        removeEventHandlers(instance);
                        controller->Close();
                        instance->state = State::Failed;
                        return S_OK;
                      }
                      instance->hasSourceChangedToken = true;
                      instance->state = State::Ready;
                      const std::wstring script = bridgeScriptWide();
                      const HRESULT scriptResult = instance->webview->AddScriptToExecuteOnDocumentCreated(
                          script.c_str(),
                          Callback<ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler>(
                              [instance](HRESULT result, LPCWSTR) -> HRESULT {
                                if (instance->state != State::Ready) return S_OK;
                                if (FAILED(result)) {
                                  removeEventHandlers(instance);
                                  if (instance->controller) instance->controller->Close();
                                  instance->webview.Reset();
                                  instance->controller.Reset();
                                  instance->state = State::Failed;
                                  return S_OK;
                                }
                                instance->bridgeReady = true;
                                if (instance->hasPendingUrl) {
                                  const HRESULT navigationResult = instance->webview->Navigate(instance->pendingUrl.c_str());
                                  instance->hasPendingUrl = false;
                                  if (FAILED(navigationResult)) {
                                    removeEventHandlers(instance);
                                    if (instance->controller) instance->controller->Close();
                                    instance->webview.Reset();
                                    instance->controller.Reset();
                                    instance->state = State::Failed;
                                  }
                                }
                                return S_OK;
                              }).Get());
                      if (FAILED(scriptResult)) {
                        removeEventHandlers(instance);
                        controller->Close();
                        instance->webview.Reset();
                        instance->controller.Reset();
                        instance->state = State::Failed;
                      }
                      return S_OK;
                    })
                    .Get());
            if (FAILED(requested)) instance->state = State::Failed;
            return S_OK;
          })
          .Get());
  if (FAILED(started)) return 0;

  return gea::windows::handles::retainRaw(new InstancePtr(instance), destroySlot);
}

void GeaWebView_navigate(GeaWebView self, std::string url) {
  InstancePtr instance = lookup(self);
  if (!instance) return;
  const std::wstring wide = gea::windows::text::toWide(url);
  if (instance->state == State::Ready && instance->webview && instance->bridgeReady) {
    if (FAILED(instance->webview->Navigate(wide.c_str()))) instance->state = State::Failed;
  } else if (instance->state == State::Creating || (instance->state == State::Ready && !instance->bridgeReady)) {
    instance->pendingUrl = wide;
    instance->hasPendingUrl = true;
  }
}

void GeaWebView_setFrame(GeaWebView self, double x, double y, double width, double height) {
  InstancePtr instance = lookup(self);
  if (!instance || instance->state == State::Closed) return;
  if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(width) || !std::isfinite(height) ||
      width < 0 || height < 0) return;
  instance->bounds = RECT{toPixel(x), toPixel(y), toPixel(x + width), toPixel(y + height)};
  if (instance->state == State::Ready && instance->controller) {
    instance->controller->put_Bounds(instance->bounds);
    raise(*instance);
  }
}


void GeaWebView_setVisible(GeaWebView self, bool visible) {
  InstancePtr instance = lookup(self);
  if (!instance || instance->state == State::Closed || instance->state == State::Failed) return;
  if (instance->state == State::Ready && instance->controller) {
    if (FAILED(instance->controller->put_IsVisible(visible ? TRUE : FALSE))) {
      failInstance(instance);
      return;
    }
  }
  instance->visible = visible;
}

bool GeaWebView_isVisible(GeaWebView self) {
  InstancePtr instance = lookup(self);
  return instance && instance->state != State::Closed && instance->state != State::Failed && instance->visible;
}

void GeaWebView_setZoomFactor(GeaWebView self, double zoomFactor) {
  InstancePtr instance = lookup(self);
  if (!instance || instance->state == State::Closed || instance->state == State::Failed || !std::isfinite(zoomFactor) || zoomFactor <= 0) return;
  if (instance->state == State::Ready && instance->controller) {
    if (FAILED(instance->controller->put_ZoomFactor(zoomFactor))) {
      failInstance(instance);
      return;
    }
  }
  instance->zoomFactor = zoomFactor;
}

double GeaWebView_getZoomFactor(GeaWebView self) {
  InstancePtr instance = lookup(self);
  if (!instance || instance->state == State::Closed || instance->state == State::Failed) return 1.0;
  if (instance->state == State::Ready && instance->controller) {
    double value = 1.0;
    if (SUCCEEDED(instance->controller->get_ZoomFactor(&value))) return value;
  }
  return instance->zoomFactor;
}

std::string GeaWebView_getState(GeaWebView self) {
  if (self.handle == 0) return "failed";
  InstancePtr instance = lookup(self);
  if (!instance) return "destroyed";
  switch (instance->state) {
    case State::Creating: return "creating";
    case State::Ready: return "ready";
    case State::Failed: return "failed";
    case State::Closed: return "destroyed";
  }
  return "failed";
}

void GeaWebView_allowOrigin(GeaWebView self, std::string origin) {
  InstancePtr instance = lookup(self);
  if (!instance) return;
  const std::string normalized = bridge::configuredOrigin(origin);
  if (!normalized.empty()) instance->allowedOrigins.insert(normalized);
}

void GeaWebView_clearAllowedOrigins(GeaWebView self) {
  InstancePtr instance = lookup(self);
  if (instance) instance->allowedOrigins.clear();
}

void GeaWebView_onMessage(GeaWebView self, std::function<void(std::string)> callback) {
  InstancePtr instance = lookup(self);
  if (instance && instance->state != State::Closed && instance->state != State::Failed) instance->messageHandler = std::move(callback);
}

void GeaWebView_removeMessageHandler(GeaWebView self) {
  InstancePtr instance = lookup(self);
  if (instance) instance->messageHandler = nullptr;
}

void GeaWebView_postMessage(GeaWebView self, std::string json) {
  InstancePtr instance = lookup(self);
  if (!instance || instance->state != State::Ready || !instance->bridgeReady || !instance->webview || json.empty() || json.size() > 1024 * 1024) return;
  LPWSTR source = nullptr;
  if (FAILED(instance->webview->get_Source(&source)) || !source) return;
  const bool allowed = originAllowed(*instance, source);
  CoTaskMemFree(source);
  if (!allowed) return;
    const std::wstring wide = L"{\"version\":1,\"payload\":" + gea::windows::text::toWide(json) + L"}";
  const std::string encoded = toUtf8(wide.c_str());
  if (encoded.empty() || encoded.size() > 1024 * 1024) return;
  if (FAILED(instance->webview->PostWebMessageAsJson(wide.c_str()))) return;
}

void GeaWebView_onNavigationStarted(GeaWebView self, std::function<void(std::string, bool, bool)> callback) {
  InstancePtr instance = lookup(self);
  if (instance && instance->state != State::Closed && instance->state != State::Failed) instance->navigationStartedHandler = std::move(callback);
}

void GeaWebView_onNavigationCompleted(GeaWebView self, std::function<void(std::string)> callback) {
  InstancePtr instance = lookup(self);
  if (instance && instance->state != State::Closed && instance->state != State::Failed) instance->navigationCompletedHandler = std::move(callback);
}

void GeaWebView_onNavigationFailed(GeaWebView self, std::function<void(std::string, int, bool)> callback) {
  InstancePtr instance = lookup(self);
  if (instance && instance->state != State::Closed && instance->state != State::Failed) instance->navigationFailedHandler = std::move(callback);
}

void GeaWebView_onUrlChanged(GeaWebView self, std::function<void(std::string)> callback) {
  InstancePtr instance = lookup(self);
  if (instance && instance->state != State::Closed && instance->state != State::Failed) instance->urlChangedHandler = std::move(callback);
}

void GeaWebView_onLoadingChanged(GeaWebView self, std::function<void(bool)> callback) {
  InstancePtr instance = lookup(self);
  if (instance && instance->state != State::Closed && instance->state != State::Failed) instance->loadingChangedHandler = std::move(callback);
}

void GeaWebView_removeNavigationStartedHandler(GeaWebView self) {
  InstancePtr instance = lookup(self);
  if (instance) instance->navigationStartedHandler = nullptr;
}
void GeaWebView_removeNavigationCompletedHandler(GeaWebView self) {
  InstancePtr instance = lookup(self);
  if (instance) instance->navigationCompletedHandler = nullptr;
}
void GeaWebView_removeNavigationFailedHandler(GeaWebView self) {
  InstancePtr instance = lookup(self);
  if (instance) instance->navigationFailedHandler = nullptr;
}
void GeaWebView_removeUrlChangedHandler(GeaWebView self) {
  InstancePtr instance = lookup(self);
  if (instance) instance->urlChangedHandler = nullptr;
}
void GeaWebView_removeLoadingChangedHandler(GeaWebView self) {
  InstancePtr instance = lookup(self);
  if (instance) instance->loadingChangedHandler = nullptr;
}

std::string GeaWebView_getUrl(GeaWebView self) {
  InstancePtr instance = lookup(self);
  return instance ? currentUrl(*instance) : std::string{};
}

bool GeaWebView_isLoading(GeaWebView self) {
  InstancePtr instance = lookup(self);
  return instance && instance->isLoading;
}

bool GeaWebView_canGoBack(GeaWebView self) {
  InstancePtr instance = lookup(self);
  if (!instance || !instance->webview) return false;
  BOOL value = FALSE;
  return SUCCEEDED(instance->webview->get_CanGoBack(&value)) && value != FALSE;
}
void GeaWebView_goBack(GeaWebView self) {
  InstancePtr instance = lookup(self);
  if (!instance || !instance->webview || !GeaWebView_canGoBack(self)) return;
  instance->webview->GoBack();
}
bool GeaWebView_canGoForward(GeaWebView self) {
  InstancePtr instance = lookup(self);
  if (!instance || !instance->webview) return false;
  BOOL value = FALSE;
  return SUCCEEDED(instance->webview->get_CanGoForward(&value)) && value != FALSE;
}
void GeaWebView_goForward(GeaWebView self) {
  InstancePtr instance = lookup(self);
  if (!instance || !instance->webview || !GeaWebView_canGoForward(self)) return;
  instance->webview->GoForward();
}
void GeaWebView_reload(GeaWebView self) {
  InstancePtr instance = lookup(self);
  if (instance && instance->webview) instance->webview->Reload();
}
void GeaWebView_stopLoading(GeaWebView self) {
  InstancePtr instance = lookup(self);
  if (instance && instance->webview && instance->isLoading) {
    instance->stopRequested = true;
    instance->webview->Stop();
  }
}

gea::Promise<std::string> GeaWebView_evaluateJavaScript(GeaWebView self, std::string source) {
  gea::Promise<std::string> promise;
  auto instance = lookup(self);
  if (!instance || instance->state != State::Ready || !instance->webview) {
    promise.reject(std::make_exception_ptr(std::runtime_error("WebView is not ready")));
    return promise;
  }
  // ExecuteScript collapses exceptions and serialization failures into JSON null.
  // Evaluate the original source in the page and read the typed DevTools result.
  using winrt::Windows::Data::Json::JsonObject;
  using winrt::Windows::Data::Json::JsonValue;
  try {
    JsonObject parameters;
    parameters.Insert(L"expression", JsonValue::CreateStringValue(gea::windows::text::toWide(source)));
    parameters.Insert(L"returnByValue", JsonValue::CreateBooleanValue(true));
    parameters.Insert(L"allowUnsafeEvalBlockedByCSP", JsonValue::CreateBooleanValue(false));
    const HRESULT status = instance->webview->CallDevToolsProtocolMethod(
        L"Runtime.evaluate", parameters.Stringify().c_str(),
        Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>(
            [promise](HRESULT status, LPCWSTR json) mutable -> HRESULT {
              try {
                if (FAILED(status) || !json) throw std::runtime_error("JavaScript evaluation failed");
                const auto response = JsonObject::Parse(json);
                if (response.HasKey(L"exceptionDetails")) throw std::runtime_error("JavaScript evaluation failed");
                const auto result = response.GetNamedObject(L"result");
                const auto type = result.GetNamedString(L"type");
                if (type == L"undefined") {
                  promise.resolve("null");
                } else if (type == L"number" && result.HasKey(L"unserializableValue")) {
                  // DevTools reports -0 and non-finite numbers separately from JSON values.
                  const auto number = result.GetNamedString(L"unserializableValue");
                  promise.resolve(number == L"-0" ? "0" : "null");
                } else if (type == L"function" || !result.HasKey(L"value")) {
                  throw std::runtime_error("JavaScript result is not JSON-serializable");
                } else {
                  promise.resolve(toUtf8(result.GetNamedValue(L"value").Stringify().c_str()));
                }
              } catch (const winrt::hresult_error &) {
                promise.reject(std::make_exception_ptr(std::runtime_error("Invalid JavaScript evaluation response")));
              } catch (const std::runtime_error &) {
                promise.reject(std::current_exception());
              }
              return S_OK;
            }).Get());
    if (FAILED(status)) promise.reject(std::make_exception_ptr(std::runtime_error("Could not start JavaScript evaluation")));
  } catch (const winrt::hresult_error &) {
    promise.reject(std::make_exception_ptr(std::runtime_error("Could not start JavaScript evaluation")));
  }
  return promise;
}

void GeaWebView_destroy(GeaWebView self) {
  InstancePtr instance = lookup(self);
  if (!instance) return;
  instance->state = State::Closed;
  if (instance->host) claimedHosts().erase(instance->host);
  instance->messageHandler = nullptr;
  instance->navigationStartedHandler = nullptr;
  instance->navigationCompletedHandler = nullptr;
  instance->navigationFailedHandler = nullptr;
  instance->urlChangedHandler = nullptr;
  instance->loadingChangedHandler = nullptr;
  removeEventHandlers(instance);
  if (instance->controller) instance->controller->Close();
  instance->webview.Reset();
  instance->controller.Reset();
  gea::windows::handles::release(self.handle);
}

}  // namespace gea_community::webview
