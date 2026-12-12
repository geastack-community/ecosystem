#pragma once
// The C++ contract between generated programs and the platform backends.

#if !defined(_WIN32) && !defined(__ENVIRONMENT_MAC_OS_X_VERSION_MIN_REQUIRED__)
#error "@geastack-community/webview supports only Windows and macOS targets"
#endif

#include <functional>
#include <string>

#ifdef _WIN32
#include "gea/windows/native_bridge.h"
#else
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
void GeaWebView_allowOrigin(GeaWebView self, std::string origin);
void GeaWebView_clearAllowedOrigins(GeaWebView self);
void GeaWebView_onMessage(GeaWebView self, std::function<void(std::string)> callback);
void GeaWebView_removeMessageHandler(GeaWebView self);
void GeaWebView_postMessage(GeaWebView self, std::string json);
void GeaWebView_destroy(GeaWebView self);

}  // namespace gea_community::webview
