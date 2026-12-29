import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'
import { carrier, declarationModules, hostConstructors, hostMembers, nativeIncludesForTarget, nativeTypes, webviewHeader } from '../plugin-tables.mjs'
import { assertSupportedTarget } from '../target.mjs'

const root = new URL('..', import.meta.url)
const declaration = readFileSync(new URL('types/index.d.ts', root), 'utf8')
const packageJson = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const pluginSource = readFileSync(new URL('geatsc-plugin.mjs', root), 'utf8')
const header = readFileSync(new URL('native/include/geastack/webview/webview.h', root), 'utf8')
const sources = {
  'native/win32/webview.cpp': readFileSync(new URL('native/win32/webview.cpp', root), 'utf8'),
  'native/macos/webview.mm': readFileSync(new URL('native/macos/webview.mm', root), 'utf8'),
}

function countParameters(parameters) {
  let depth = 0
  let commas = 0
  for (const character of parameters) {
    if (character === '(') depth++
    else if (character === ')') depth--
    else if (character === ',' && depth === 0) commas++
  }
  return parameters.trim() === '' ? 0 : commas + 1
}

function extractFunctionBody(source, signature) {
  const start = source.indexOf(signature)
  assert.notEqual(start, -1, `missing function: ${signature}`)
  const open = source.indexOf('{', start)
  assert.notEqual(open, -1, `missing function body: ${signature}`)
  let depth = 0
  for (let index = open; index < source.length; index++) {
    if (source[index] === '{') depth++
    else if (source[index] === '}') {
      depth--
      if (depth === 0) return source.slice(open + 1, index)
    }
  }
  assert.fail(`unterminated function body: ${signature}`)
}

const declaredMethods = [...declaration.matchAll(/^\s{2}(\w+)\((.*)\): (?:void|boolean|string|number|WebViewState|Promise<string>)$/gm)]
  .map(([, name, parameters]) => [name, countParameters(parameters)])

test('registration accepts only Windows and macOS desktop targets', () => {
  assert.equal(assertSupportedTarget(new Map([['gea.target', 'windows']])), 'windows')
  assert.equal(assertSupportedTarget(new Map([['gea.target', 'macos']])), 'macos')
  for (const target of ['ios', 'android', 'linux', 'web', 'esp32', 'rp2350', undefined]) {
    const options = new Map()
    if (target !== undefined) options.set('gea.target', target)
    assert.throws(() => assertSupportedTarget(options), /supports only Windows and macOS desktop/)
  }
})

test('falls back to the CLI build config when Core does not forward gea.target yet', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'webview-target-'))
  const configPath = path.join(directory, 'gea-build-config.json')
  try {
    writeFileSync(configPath, JSON.stringify({ platform: 'windows' }))
    assert.equal(assertSupportedTarget(new Map(), { GEA_BUILD_CONFIG_JSON: configPath }), 'windows')
    writeFileSync(configPath, JSON.stringify({ platform: 'ios' }))
    assert.throws(
      () => assertSupportedTarget(new Map(), { GEA_BUILD_CONFIG_JSON: configPath }),
      /supports only Windows and macOS desktop/,
    )
    writeFileSync(configPath, JSON.stringify({ platform: 'macos' }))
    assert.throws(
      () => assertSupportedTarget(new Map([['gea.target', 'ios']]), { GEA_BUILD_CONFIG_JSON: configPath }),
      /does not match configured build target/,
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('every declared method has a host member with the same arity', () => {
  assert.deepEqual(
    declaredMethods.map(([name]) => name).sort(),
    [...hostMembers.keys()].map((key) => key.slice(carrier.length + 1)).sort(),
  )
  for (const [name, arity] of declaredMethods) assert.equal(hostMembers.get(`${carrier}.${name}`).arity, arity, name)
})

test('visibility, zoom, and lifecycle APIs are declared and implemented on both backends', () => {
  const names = ['setVisible', 'isVisible', 'setZoomFactor', 'getZoomFactor', 'getState']
  for (const name of names) {
    assert.ok(hostMembers.has(`${carrier}.${name}`), `missing host member: ${name}`)
    assert.match(header, new RegExp(`GeaWebView_${name}\\(`))
    for (const source of Object.values(sources)) {
      assert.match(source, new RegExp(`GeaWebView_${name}\\(`))
    }
  }
  assert.match(declaration, /export type WebViewState = 'creating' \| 'ready' \| 'failed' \| 'destroyed'/)
  assert.match(declaration, /getState\(\): WebViewState/)
  assert.match(sources['native/win32/webview.cpp'], /put_IsVisible\(instance->visible/)
  assert.match(sources['native/win32/webview.cpp'], /put_ZoomFactor\(instance->zoomFactor/)
  assert.match(sources['native/win32/webview.cpp'], /case State::Creating: return "creating"/)
  assert.match(sources['native/win32/webview.cpp'], /case State::Failed: return "failed"/)
  assert.match(sources['native/win32/webview.cpp'], /case State::Closed: return "destroyed"/)
  assert.match(sources['native/win32/webview.cpp'], /if \(self\.handle == 0\) return "failed"/)
  assert.match(sources['native/macos/webview.mm'], /if \(self\.handle == 0\) return "failed"/)
  assert.match(sources['native/macos/webview.mm'], /instance->view.hidden = !visible/)
  assert.match(sources['native/macos/webview.mm'], /instance->view.pageZoom = zoomFactor/)
  assert.match(sources['native/macos/webview.mm'], /result = instance && instance->view && instance->visible/)
  assert.match(sources['native/win32/webview.cpp'], /void failInstance\(const InstancePtr &instance\)/)
  const windows = sources['native/win32/webview.cpp']
  const failBody = extractFunctionBody(windows, 'void failInstance(const InstancePtr &instance)')
  assert.match(failBody, /instance->state = State::Failed;/)
  assert.match(failBody, /setLoading\(instance, false\);/)
  for (const signature of ['void GeaWebView_setVisible(', 'void GeaWebView_setZoomFactor(']) {
    assert.match(extractFunctionBody(windows, signature), /failInstance\(instance\);/)
  }
  const navigationStarting = extractFunctionBody(windows, 'Callback<ICoreWebView2NavigationStartingEventHandler>')
  assert.ok(navigationStarting.indexOf('if (callback) callback(url') < navigationStarting.indexOf('if (instance->state != State::Ready) return S_OK;'))
  assert.ok(navigationStarting.includes('if (instance->state != State::Ready) return S_OK;'))
  for (const signature of [
    'void GeaWebView_onMessage(', 'void GeaWebView_onNavigationStarted(',
    'void GeaWebView_onNavigationCompleted(', 'void GeaWebView_onNavigationFailed(',
    'void GeaWebView_onUrlChanged(', 'void GeaWebView_onLoadingChanged(',
  ]) {
    assert.match(extractFunctionBody(windows, signature), /state != State::Failed/)
  }
})

test('JavaScript evaluation has a Promise<string> declaration and native thunk', () => {
  assert.match(declaration, /evaluateJavaScript\(source: string\): Promise<string>/)
  assert.match(header, /gea::Promise<std::string> GeaWebView_evaluateJavaScript/)
  assert.match(sources['native/win32/webview.cpp'], /L"Runtime\.evaluate"/)
  assert.match(sources['native/macos/webview.mm'], /evaluateJavaScript:script completionHandler/)
  assert.match(sources['native/macos/webview.mm'], /value \?\: \[NSNull null\]/)
})

test('the constructor takes exactly the declared parameter', () => {
  assert.match(declaration, /constructor\(parentHandle: number\)/)
  assert.equal(hostConstructors.get(carrier).arity, 1)
})

test('every rendered thunk is declared in the header and defined in every backend', () => {
  const rendered = [hostConstructors.get(carrier).emit, ...[...hostMembers.values()].map((member) => member.emit)]
  for (const text of rendered) {
    const name = text.match(/gea_community::webview::(GeaWebView_\w+)/)[1]
    assert.match(header, new RegExp(`\\b${name}\\(`), `${name} is not declared in webview.h`)
    for (const [file, source] of Object.entries(sources)) {
      assert.match(source, new RegExp(`\\b${name}\\(`), `${name} is not defined in ${file}`)
    }
  }
})

test('native include paths follow the configured target, not the build host', () => {
  const windowsIncludes = nativeIncludesForTarget('windows')
  const macosIncludes = nativeIncludesForTarget('macos')
  assert.equal(windowsIncludes.get(carrier), webviewHeader)
  assert.ok(macosIncludes.get(carrier).endsWith(webviewHeader))
  assert.equal(path.isAbsolute(windowsIncludes.get(carrier)), false)
  assert.equal(path.isAbsolute(macosIncludes.get(carrier)), false)
  assert.throws(() => nativeIncludesForTarget('ios'), /Unsupported WebView target/)
  assert.throws(() => nativeIncludesForTarget(''), /Unsupported WebView target/)
})

test('the claim tables agree with each other', () => {
  assert.equal(nativeTypes.get('GeaWebView'), carrier)
  assert.ok(declarationModules.has('@geastack-community/webview'))
})

test('the public native header rejects targets without a backend', () => {
  assert.match(header, /#if !defined\(_WIN32\) && !defined\(__ENVIRONMENT_MAC_OS_X_VERSION_MIN_REQUIRED__\)/)
  assert.match(header, /#error ["']@geastack-community\/webview supports only Windows and macOS targets["']/)
})

test('Windows host declarations precede the generated runtime header', () => {
  const bridgeInclude = header.indexOf('#include "gea/windows/native_bridge.h"')
  const runtimeInclude = header.indexOf('#include <gea_runtime.h>')
  assert.ok(bridgeInclude >= 0)
  assert.ok(runtimeInclude > bridgeInclude)
  assert.match(header, /define GEA_HOST_DECLARED/)
})

test('macOS navigation diagnostics never log the caller-provided URL', () => {
  const logs = [...sources['native/macos/webview.mm'].matchAll(/NSLog\(([\s\S]*?)\);/g)]
  assert.ok(logs.length > 0)
  for (const [, statement] of logs) assert.doesNotMatch(statement, /url\.c_str\(\)/)
})

test('gea-native.json names files the package ships or fetches', () => {
  const manifest = JSON.parse(readFileSync(new URL('gea-native.json', root), 'utf8'))
  assert.deepEqual(manifest.windows.sources, ['native/win32/webview.cpp'])
  assert.ok(manifest.windows.includeDirs.includes('native/include'))
})

test('the package advertises its compiler plugin for automatic discovery', () => {
  assert.equal(packageJson.geatsc?.plugin, './geatsc-plugin.mjs')
  assert.ok(packageJson.files.includes('target.mjs'))
  assert.equal(packageJson.exports['./plugin']?.import, './geatsc-plugin.mjs')
  assert.equal(packageJson.peerDependenciesMeta?.['@geastack/compiler']?.optional, true)
  assert.match(pluginSource, /instantiate:\s*\(options\)\s*=>/)
  assert.match(pluginSource, /const target = assertSupportedTarget\(options\)/)
  assert.match(pluginSource, /nativeIncludes:\s*nativeIncludesForTarget\(target\)/)
  assert.match(pluginSource, /generatedSupportIncludes:\s*\[relativeHeader\]/)
  assert.match(pluginSource, /writeArtifacts:\s*\(outDir\)\s*=>\s*cpSync\(headers, outDir/)
})

test('generated native includes never contain an absolute build-machine path', () => {
  const includes = [
    ...nativeIncludesForTarget('windows').values(),
    ...nativeIncludesForTarget('macos').values(),
  ]
  for (const include of includes) {
    assert.equal(path.isAbsolute(include), false)
    assert.ok(include.endsWith(webviewHeader))
  }
})

test('navigation lifecycle declarations are backed by native thunks on both platforms', () => {
  const names = [
    'onNavigationStarted', 'onNavigationCompleted', 'onNavigationFailed',
    'onUrlChanged', 'onLoadingChanged', 'removeNavigationStartedHandler',
    'removeNavigationCompletedHandler', 'removeNavigationFailedHandler',
    'removeUrlChangedHandler', 'removeLoadingChangedHandler', 'getUrl',
    'isLoading', 'canGoBack', 'goBack', 'canGoForward', 'goForward',
    'reload', 'stopLoading',
  ]
  for (const name of names) {
    assert.ok(hostMembers.has(`${carrier}.${name}`), `missing navigation member: ${name}`)
    assert.match(header, new RegExp(`GeaWebView_${name}\\(`), `missing header thunk: ${name}`)
    for (const [file, source] of Object.entries(sources)) {
      assert.match(source, new RegExp(`GeaWebView_${name}\\(`), `missing backend thunk in ${file}: ${name}`)
    }
  }
  assert.match(declaration, /onNavigationStarted\(callback: \(url: string, isRedirected: boolean, isUserInitiated: boolean\) => void\)/)
  assert.match(declaration, /onNavigationFailed\(callback: \(url: string, errorCode: number, isCancelled: boolean\) => void\)/)
  assert.match(sources['native/win32/webview.cpp'], /COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED/)
  assert.match(sources['native/macos/webview.mm'], /NSURLErrorCancelled/)
  assert.match(sources['native/win32/webview.cpp'], /remove_NavigationStarting/)
  assert.match(sources['native/win32/webview.cpp'], /remove_NavigationCompleted/)
  assert.match(sources['native/win32/webview.cpp'], /remove_SourceChanged/)
  assert.match(sources['native/macos/webview.mm'], /view.navigationDelegate = nil/)
  assert.match(sources['native/macos/webview.mm'], /removeObserver:instance->scriptHandler forKeyPath:@"URL"/)
  assert.match(sources['native/macos/webview.mm'], /removeObserver:instance->scriptHandler forKeyPath:@"loading"/)
  assert.match(sources['native/win32/webview.cpp'], /safeNavigationUrl/)
  assert.match(sources['native/macos/webview.mm'], /components\.query = nil/)
  assert.match(sources['native/macos/webview.mm'], /components\.password = nil/)
  for (const source of Object.values(sources)) {
    assert.match(source, /navigationStartedHandler = nullptr/)
    assert.match(source, /navigationCompletedHandler = nullptr/)
    assert.match(source, /navigationFailedHandler = nullptr/)
    assert.match(source, /urlChangedHandler = nullptr/)
    assert.match(source, /loadingChangedHandler = nullptr/)
  }
})

test('the public messaging API is registered in the native host table', () => {
  const bridge = readFileSync(new URL('native/include/geastack/webview/bridge.h', root), 'utf8')
  for (const name of ['allowOrigin', 'clearAllowedOrigins', 'onMessage', 'removeMessageHandler', 'postMessage']) {
    assert.ok(hostMembers.has(`${carrier}.${name}`), `missing host member: ${name}`)
  }
  assert.match(declaration, /onMessage\(callback: \(json: string\) => void\): void/)
  assert.match(header, /std::function<void\(std::string\)> callback/)
  assert.match(header, /GeaWebView_postMessage\(GeaWebView self, std::string json\)/)
  assert.match(sources['native/win32/webview.cpp'], /add_WebMessageReceived/)
  assert.match(sources['native/win32/webview.cpp'], /PostWebMessageAsJson/)
  assert.match(sources['native/macos/webview.mm'], /WKScriptMessageHandler/)
  assert.match(bridge, /geastack-message/)
})

test('bridge origins are deny-by-default and message handlers are removed on destroy', () => {
  const bridge = readFileSync(new URL('native/include/geastack/webview/bridge.h', root), 'utf8')
  assert.match(bridge, /configuredOrigin/)
  assert.match(bridge, /http/)
  assert.match(bridge, /"version":1/)
  assert.match(bridge, /1048576/)
  assert.match(sources['native/win32/webview.cpp'], /envelopePrefix/)
  assert.ok(sources['native/win32/webview.cpp'].includes('encoded.size() <= 1024 * 1024'))
  assert.ok(sources['native/win32/webview.cpp'].includes('const std::string encoded = toUtf8(wide.c_str())'))
  assert.ok(sources['native/win32/webview.cpp'].includes('encoded.size() > 1024 * 1024'))
  assert.match(sources['native/macos/webview.mm'], /bool isVersionOne\(id value\)/)
  assert.match(sources['native/macos/webview.mm'], /CFGetTypeID\(number\) == CFBooleanGetTypeID\(\)/)
  assert.match(sources['native/macos/webview.mm'], /doubleValue\] == 1\.0/)
  assert.doesNotMatch(sources['native/macos/webview.mm'], /CFNumberIsFloatType/)
  assert.ok(sources['native/macos/webview.mm'].includes('!envelope[@"payload"]'))
  assert.ok(sources['native/macos/webview.mm'].includes('json.size() <= 1024 * 1024'))
  assert.match(sources['native/win32/webview.cpp'], /allowedOrigins\.count\(origin\) != 0/)
  assert.match(sources['native/macos/webview.mm'], /allowedOrigins\.count\(origin\) != 0/)
  assert.match(sources['native/win32/webview.cpp'], /remove_WebMessageReceived/)
  assert.match(sources['native/macos/webview.mm'], /removeScriptMessageHandlerForName/)
})


test('Windows and macOS normalize IPv6 origins to the same bracketed authority form', () => {
  const bridge = readFileSync(new URL('native/include/geastack/webview/bridge.h', root), 'utf8')
  const macos = sources['native/macos/webview.mm']

  // The shared Windows parser keeps IPv6 URL brackets in its authority.
  assert.match(bridge, /authority = url\.substr\(start/)
  // NSURL.host may omit those brackets; the macOS backend restores them
  // before constructing the origin used by the same exact-match allowlist.
  assert.match(macos, /\[host containsString:@":"\]/)
  assert.match(macos, /\[host hasPrefix:@"\["\]/)
  assert.match(macos, /\[NSString stringWithFormat:@"\[%@\]", host\]/)
})

test('bridge installation and delivery are isolated per WebView and respect lifecycle', () => {
  const bridge = readFileSync(new URL('native/include/geastack/webview/bridge.h', root), 'utf8')
  const windows = sources['native/win32/webview.cpp']
  const macos = sources['native/macos/webview.mm']

  assert.match(windows, /\[instance\]\(ICoreWebView2 \*, ICoreWebView2WebMessageReceivedEventArgs \*args\)/)
  assert.match(windows, /auto messageHandler = instance->messageHandler/)
  assert.match(windows, /if \(!messageHandler\) return S_OK/)
  assert.match(windows, /messageHandler\(encoded\)/)
  assert.match(windows, /instance->state = State::Closed/)
  assert.match(windows, /instance->webview->remove_WebMessageReceived\(instance->messageToken\)/)
  assert.ok(windows.indexOf('AddScriptToExecuteOnDocumentCreated') < windows.indexOf('instance->webview->Navigate(instance->pendingUrl.c_str())'))

  assert.match(macos, /dispatchScriptMessage\(unsigned long long handle, WKScriptMessage \*message\)/)
  assert.match(macos, /views\(\)\.find\(static_cast<std::uint64_t>\(handle\)\)/)
  assert.match(macos, /WKUserScriptInjectionTimeAtDocumentStart/)
  assert.match(macos, /forMainFrameOnly:NO/)
  assert.match(macos, /removeScriptMessageHandlerForName:@\"geastack\"/)
  assert.match(macos, /auto messageHandler = instance->messageHandler/)
  assert.match(macos, /if \(!messageHandler\) return/)
  assert.match(macos, /messageHandler\(json\)/)
  assert.match(macos, /instance->messageHandler = nullptr/)
  const dispatch = macos.slice(macos.indexOf('void dispatchScriptMessage'), macos.indexOf('double GeaWebView_create'))
  assert.match(dispatch, /if \(found == views\(\)\.end\(\)\) return/)
  assert.match(macos, /views\(\)\.erase\(found\)/)

  assert.match(bridge, /Object\.defineProperty\(window, '__geaReceiveMessage'/)
  assert.match(bridge, /Object\.freeze\(\{ postMessage: send \}\)/)
})

test('the page bridge sends versioned messages and dispatches host payloads', () => {
  const bridge = readFileSync(new URL('native/include/geastack/webview/bridge.h', root), 'utf8')
  const script = bridge.match(/R"GEA\(([\s\S]*?)\)GEA"/)?.[1]
  assert.ok(script, 'shared bridge script must be present')
  const sent = []
  const listeners = new Map()
  const dispatched = []
  const window = {
    chrome: {
      webview: {
        postMessage: (value) => sent.push(value),
        addEventListener: (name, callback) => listeners.set(name, callback),
      },
    },
    dispatchEvent: (event) => dispatched.push(event),
  }
  class TestCustomEvent {
    constructor(type, options) { this.type = type; this.detail = options.detail }
  }
  runInNewContext(script, { window, CustomEvent: TestCustomEvent, TextEncoder })
  window.geastack.postMessage({ type: 'ping' })
  assert.equal(JSON.stringify(sent[0]), JSON.stringify({ version: 1, payload: { type: 'ping' } }))
  listeners.get('message')({ data: { version: 1, payload: { type: 'pong' } } })
  assert.equal(dispatched.length, 1)
  assert.equal(dispatched[0].type, 'geastack-message')
  assert.equal(JSON.stringify(dispatched[0].detail), JSON.stringify({ type: 'pong' }))
  listeners.get('message')({ data: { version: 2, payload: { type: 'ignored' } } })
  assert.equal(dispatched.length, 1)
  assert.throws(() => window.geastack.postMessage('x'.repeat(1048576)), /1 MiB/)
  assert.throws(() => window.geastack.postMessage(undefined), /JSON serializable/)
  const circular = {}
  circular.self = circular
  assert.throws(() => window.geastack.postMessage(circular), /circular/i)
})
