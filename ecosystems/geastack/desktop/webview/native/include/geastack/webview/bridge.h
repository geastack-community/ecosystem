#pragma once

#include <set>
#include <string>

namespace gea_community::webview::bridge {

// Return the serialized origin (scheme + authority), or an empty string for
// malformed URLs. Paths, queries and fragments are intentionally excluded.
inline std::string originOf(const std::string &url) {
  const auto separator = url.find("://");
  if (separator == std::string::npos || separator == 0) return {};
  std::string scheme = url.substr(0, separator);
  for (char &character : scheme) {
    if (character >= 'A' && character <= 'Z') character = static_cast<char>(character - 'A' + 'a');
  }
  if (scheme != "http" && scheme != "https") return {};
  const auto start = separator + 3;
  const auto end = url.find_first_of("/?#", start);
  std::string authority = url.substr(start, end == std::string::npos ? std::string::npos : end - start);
  if (authority.empty() || authority.find('@') != std::string::npos) return {};
  for (char &character : authority) {
    if (character >= 'A' && character <= 'Z') character = static_cast<char>(character - 'A' + 'a');
  }
  if (scheme == "http" && authority.size() > 3 && authority.compare(authority.size() - 3, 3, ":80") == 0) {
    authority.resize(authority.size() - 3);
  }
  if (scheme == "https" && authority.size() > 4 && authority.compare(authority.size() - 4, 4, ":443") == 0) {
    authority.resize(authority.size() - 4);
  }
  return authority.empty() ? std::string{} : scheme + "://" + authority;
}

// Configuration accepts an origin, not an arbitrary URL. Requiring no path
// (apart from '/') prevents callers from believing this is a path-level ACL.
inline std::string configuredOrigin(const std::string &value) {
  const auto origin = originOf(value);
  if (origin.empty()) return {};
  const auto separator = value.find("://");
  const auto start = value.find_first_of("/?#", separator + 3);
  if (start == std::string::npos) return origin;
  return value.substr(start) == "/" ? origin : std::string{};
}

inline constexpr char injectedScript[] = R"GEA(
(() => {
  const send = (value) => {
    const payload = JSON.stringify(value);
    if (typeof payload !== 'string') throw new TypeError('WebView messages must be JSON serializable');
    const encoded = `{"version":1,"payload":${payload}}`;
    if (new TextEncoder().encode(encoded).length > 1048576) {
      throw new RangeError('WebView messages are limited to 1 MiB');
    }
    const envelope = JSON.parse(encoded);
    if (window.chrome && window.chrome.webview) {
      window.chrome.webview.postMessage(envelope);
      return;
    }
    const handler = window.webkit && window.webkit.messageHandlers &&
      window.webkit.messageHandlers.geastack;
    if (handler) handler.postMessage(envelope);
  };
  if (!Object.prototype.hasOwnProperty.call(window, 'geastack')) {
    Object.defineProperty(window, 'geastack', {
      configurable: false,
      enumerable: false,
      value: Object.freeze({ postMessage: send })
    });
  }
  const receive = (envelope) => {
    if (!envelope || envelope.version !== 1) return;
    window.dispatchEvent(new CustomEvent('geastack-message', { detail: envelope.payload }));
  };
  Object.defineProperty(window, '__geaReceiveMessage', {
    configurable: false, enumerable: false, value: receive
  });
  if (window.chrome && window.chrome.webview) {
    window.chrome.webview.addEventListener('message', (event) => receive(event.data));
  }
})();
)GEA";

}  // namespace gea_community::webview::bridge
