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
// that root. The plugin copies the header into the generated output directory;
// never embed the build machine's absolute node_modules path in generated C++.
export const includedHeader =
  process.platform === 'darwin'
    ? path.relative(
        process.cwd(),
        fileURLToPath(new URL('./native/include/geastack/webview/webview.h', import.meta.url)),
      ).split(path.sep).join('/')
    : webviewHeader

export const nativeIncludes = new Map([[carrier, includedHeader]])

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
