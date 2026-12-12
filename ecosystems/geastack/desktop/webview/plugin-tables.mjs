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
  method('allowOrigin', 1),
  method('clearAllowedOrigins', 0),
  method('onMessage', 1, `${ns}::GeaWebView_onMessage({receiver}, std::function<void(std::string)>({arg0}))`),
  method('removeMessageHandler', 0),
  method('postMessage', 1),
  method('destroy', 0),
])
export const declarationModules = new Set(['@geastack-community/webview'])
