// The host tables of the WebView plugin as plain data (no compiler import), so
// they can be tested without the compiler installed.

import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const webviewHeader = 'geastack/webview/webview.h'
export const carrier = 'gea_community::webview::GeaWebView'
const ns = 'gea_community::webview'

export const nativeTypes = new Map([['GeaWebView', carrier]])

export function nativeIncludesForTarget(target) {
  if (target === 'windows') return new Map([[carrier, webviewHeader]])
  if (target === 'macos') {
    const includedHeader = path.relative(
      process.cwd(),
      fileURLToPath(new URL('./native/include/geastack/webview/webview.h', import.meta.url)),
    ).split(path.sep).join('/')
    return new Map([[carrier, includedHeader]])
  }
  throw new Error(`Unsupported WebView target for native includes: ${target || 'missing'}`)
}

export const hostConstructors = new Map([
  [carrier, { emit: `${carrier}(static_cast<double>(${ns}::GeaWebView_create({arg0})))`, arity: 1 }],
])

const method = (name, arity, emit = null) => [
  `${carrier}.${name}`,
  {
    kind: 'method',
    emit: emit ?? `${ns}::GeaWebView_${name}({receiver}${Array.from({ length: arity }, (_, index) => `, {arg${index}}`).join('')})`,
    arity,
  },
]

export const hostMembers = new Map([
  method('navigate', 1),
  method('setFrame', 4),
  method('setVisible', 1),
  method('isVisible', 0),
  method('setZoomFactor', 1),
  method('getZoomFactor', 0),
  method('getState', 0),
  method('allowOrigin', 1),
  method('clearAllowedOrigins', 0),
  method('onMessage', 1, `${ns}::GeaWebView_onMessage({receiver}, std::function<void(std::string)>({arg0}))`),
  method('removeMessageHandler', 0),
  method('postMessage', 1),
  method('onNavigationStarted', 1, `${ns}::GeaWebView_onNavigationStarted({receiver}, std::function<void(std::string, bool, bool)>({arg0}))`),
  method('onNavigationCompleted', 1, `${ns}::GeaWebView_onNavigationCompleted({receiver}, std::function<void(std::string)>({arg0}))`),
  method('onNavigationFailed', 1, `${ns}::GeaWebView_onNavigationFailed({receiver}, std::function<void(std::string, int, bool)>({arg0}))`),
  method('onUrlChanged', 1, `${ns}::GeaWebView_onUrlChanged({receiver}, std::function<void(std::string)>({arg0}))`),
  method('onLoadingChanged', 1, `${ns}::GeaWebView_onLoadingChanged({receiver}, std::function<void(bool)>({arg0}))`),
  method('removeNavigationStartedHandler', 0),
  method('removeNavigationCompletedHandler', 0),
  method('removeNavigationFailedHandler', 0),
  method('removeUrlChangedHandler', 0),
  method('removeLoadingChangedHandler', 0),
  method('getUrl', 0),
  method('isLoading', 0),
  method('canGoBack', 0),
  method('goBack', 0),
  method('canGoForward', 0),
  method('goForward', 0),
  method('reload', 0),
  method('stopLoading', 0),
  method('evaluateJavaScript', 1),
  method('destroy', 0),
])
export const declarationModules = new Set(['@geastack-community/webview'])
