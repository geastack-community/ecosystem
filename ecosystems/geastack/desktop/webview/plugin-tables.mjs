// The host tables of the WebView plugin as plain data (no compiler import), so
// they can be tested without the compiler installed.

import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const webviewHeader = 'geastack/webview/webview.h'
export const carrier = 'gea::webview::GeaWebView'
const ns = 'gea::webview'

export const nativeTypes = new Map([['GeaWebView', carrier]])

// Windows adds native/include to the include path through gea-native.json. The
// macOS build exposes the app root, so express the package header relative to
// that root. Select this layout from the configured target, never the build host:
// cross-compilation must produce the same include path as a native build.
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

// `new GeaWebView(parent)`: the thunk returns the handle-table entry as a double.
export const hostConstructors = new Map([
  [carrier, { emit: `${carrier}(static_cast<double>(${ns}::GeaWebView_create({arg0})))`, arity: 1 }],
])

const method = (name, arity) => [
  `${carrier}.${name}`,
  { kind: 'method', emit: `${ns}::GeaWebView_${name}({receiver}${Array.from({ length: arity }, (_, index) => `, {arg${index}}`).join('')})`, arity },
]

export const hostMembers = new Map([method('navigate', 1), method('setFrame', 4), method('destroy', 0)])
export const declarationModules = new Set(['@geastack-community/webview'])
