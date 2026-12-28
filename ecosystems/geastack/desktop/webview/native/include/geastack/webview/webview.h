#pragma once
// The C++ contract between generated programs and the platform backends.

#if !defined(_WIN32) && !defined(__ENVIRONMENT_MAC_OS_X_VERSION_MIN_REQUIRED__)
#error "@geastack-community/webview supports only Windows and macOS targets"
#endif

#include <functional>
#include <string>

#ifdef _WIN32
// Include the Windows host declarations first. They define GEA_HOST_DECLARED
// and include the real embedded host types before gea_runtime.h can emit
// stand-in NativeHandle aliases with the same names.
#include "gea/windows/native_bridge.h"
#endif

#include <gea_runtime.h>

#ifndef _WIN32
struct gea_cpp_value;
#endif

namespace gea_community::webview {

struct GeaWebView {
  double handle = 0;
  GeaWebView() = default;
  explicit GeaWebView(double rawHandle) : handle(rawHandle) {}
  template <typename __GeaValue = gea_cpp_value> __GeaValue __gea_to_value() const { return __GeaValue(static_cast<double>(handle)); }
  explicit operator bool() const { return handle != 0; }
};

double GeaWebView_create(double parentHandle);
void GeaWebView_navigate(GeaWebView self, std::string url);
void GeaWebView_setFrame(GeaWebView self, double x, double y, double width, double height);
void GeaWebView_setVisible(GeaWebView self, bool visible);
bool GeaWebView_isVisible(GeaWebView self);
void GeaWebView_setZoomFactor(GeaWebView self, double zoomFactor);
double GeaWebView_getZoomFactor(GeaWebView self);
std::string GeaWebView_getState(GeaWebView self);
void GeaWebView_allowOrigin(GeaWebView self, std::string origin);
void GeaWebView_clearAllowedOrigins(GeaWebView self);
void GeaWebView_onMessage(GeaWebView self, std::function<void(std::string)> callback);
void GeaWebView_removeMessageHandler(GeaWebView self);
void GeaWebView_postMessage(GeaWebView self, std::string json);
void GeaWebView_onNavigationStarted(GeaWebView self, std::function<void(std::string, bool, bool)> callback);
void GeaWebView_onNavigationCompleted(GeaWebView self, std::function<void(std::string)> callback);
void GeaWebView_onNavigationFailed(GeaWebView self, std::function<void(std::string, int, bool)> callback);
void GeaWebView_onUrlChanged(GeaWebView self, std::function<void(std::string)> callback);
void GeaWebView_onLoadingChanged(GeaWebView self, std::function<void(bool)> callback);
void GeaWebView_removeNavigationStartedHandler(GeaWebView self);
void GeaWebView_removeNavigationCompletedHandler(GeaWebView self);
void GeaWebView_removeNavigationFailedHandler(GeaWebView self);
void GeaWebView_removeUrlChangedHandler(GeaWebView self);
void GeaWebView_removeLoadingChangedHandler(GeaWebView self);
std::string GeaWebView_getUrl(GeaWebView self);
bool GeaWebView_isLoading(GeaWebView self);
bool GeaWebView_canGoBack(GeaWebView self);
void GeaWebView_goBack(GeaWebView self);
bool GeaWebView_canGoForward(GeaWebView self);
void GeaWebView_goForward(GeaWebView self);
void GeaWebView_reload(GeaWebView self);
void GeaWebView_stopLoading(GeaWebView self);
gea::Promise<std::string> GeaWebView_evaluateJavaScript(GeaWebView self, std::string source);
void GeaWebView_destroy(GeaWebView self);

}  // namespace gea_community::webview
