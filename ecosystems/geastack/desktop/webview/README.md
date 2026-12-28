# @geastack-community/webview

A web view for GeaStack desktop apps, lowered by a geatsc compiler plugin. Status:
**alpha.** Windows (WebView2) and macOS (WKWebView) are verified by their CI
end-to-end workflows, including a bidirectional message round trip, a
negative probe from a different loopback origin, and simultaneous messaging
between two independent WebView instances.

## Supported targets

| GeaStack target | Status | Backend |
| --- | --- | --- |
| Windows desktop | Supported | WebView2 |
| macOS desktop | Supported | WKWebView |
| Linux desktop | Unsupported | — |
| Web | Unsupported | — |
| iOS / Android | Unsupported | — |
| ESP32 / RP2350 | Unsupported | — |

The compiler plugin checks the selected build target during plugin
instantiation, before exposing the package's native declarations and
capabilities. Core forwards the CLI-selected target as `gea.target`; for
compatibility with older Core releases, the plugin can also read the CLI's
generated `GEA_BUILD_CONFIG_JSON` handoff. Only Windows and macOS desktop
targets are accepted; unsupported targets, conflicting target metadata and a
missing target are rejected. This is intentionally based on the configured
build target, not the machine running the build, so an iOS cross-build from
macOS is rejected. The public C++ header retains a second compile-time guard
as defense in depth. Do not add the package to cross-platform code that is
compiled for unsupported targets.

The plugin also selects its native header include path from that same target:
Windows uses the include directory supplied by `gea-native.json`, while macOS
uses a package-header path relative to the app root. This mapping is independent
of `process.platform`, so a cross-build uses the destination platform's include
layout rather than the build machine's layout.

```ts
import { mainWindowHandle } from '@geastack/windows/Controls'
import { GeaWebView } from '@geastack-community/webview'

const view = new GeaWebView(mainWindowHandle())
view.setFrame(0, 40, 800, 560)
view.navigate('https://example.com')
// ...
view.destroy()
```

The package advertises its plugin through `geatsc.plugin` metadata. The E2E
apps currently declare the same entry through `gea.compilerPlugins` because the
compiler's dependency discovery does not yet collect this declaration-only
community package automatically. This uses the template's supported explicit
app-level loading mechanism and avoids the environment-variable override.

`parentHandle` is platform-specific: Windows expects the HWND of the hosting
window (`mainWindowHandle()` or a `WinView`'s `handle`); macOS currently
accepts `0` to use the app's own window.

`setFrame` uses physical pixels relative to the parent's client area, with a
top-left origin on both platforms. The macOS backend converts those pixel
coordinates to AppKit points using the hosting window's backing scale factor.

## JavaScript bridge

The bridge is disabled for every origin by default. Before enabling it, allow
each trusted HTTP(S) origin explicitly:

```ts
view.allowOrigin('https://app.example.com')
view.onMessage((json) => {
  const envelope = JSON.parse(json)
  if (envelope.version !== 1) return
  const message = envelope.payload
  // Validate the message type and payload before acting on it.
})
view.postMessage(JSON.stringify({ type: 'app-ready' }))
```

The page can send structured values with
`window.geastack.postMessage({ type: 'selection', id: 42 })`. Messages from
the host arrive as a `geastack-message` CustomEvent, with the parsed value in
`event.detail`:

```js
window.addEventListener('geastack-message', (event) => {
  console.log(event.detail)
})
```

The native callback receives a JSON envelope (`{"version":1,"payload":...}`) as text; parse it and check the version before using its payload. Host-to-page `postMessage` accepts JSON text for the payload, and the page receives the unwrapped payload in `event.detail`. Messages are limited to 1 MiB and must be JSON-serializable. The bridge accepts messages from
documents whose exact HTTP(S) origin is in the allowlist; this includes frames
served from an explicitly trusted origin. `allowOrigin` accepts an origin (for example,
`https://app.example.com`), not a URL with a path. The allowlist is per
WebView and starts empty. The page bridge is injected at document start; on
Windows, initial navigation is deferred until WebView2 confirms that the bridge
script has been registered. Register `onMessage()` before navigating so the
first page message has a handler. Messages are not queued while no native
handler is registered, after `removeMessageHandler()`, or after destruction.
Call `clearAllowedOrigins()` to revoke all origins, and
`removeMessageHandler()` to unregister the native callback. Destroying the
WebView also unregisters the platform message handler. Do not treat the bridge
as a substitute for validating message types and payloads.

## Navigation lifecycle and browser controls

Register one callback per event; registering again replaces the previous
callback. Call the matching `remove*Handler()` method to unsubscribe. Callbacks
run on the WebView's UI thread and should return quickly. The callback payloads
are deliberately small and contain only navigation context:

```ts
view.onNavigationStarted((url, isRedirected, isUserInitiated) => {
  console.log('starting', url, { isRedirected, isUserInitiated })
})
view.onNavigationCompleted((url) => console.log('completed', url))
view.onNavigationFailed((url, errorCode, isCancelled) => {
  console.log('failed', url, { errorCode, isCancelled })
})
view.onUrlChanged((url) => console.log('URL:', url))
view.onLoadingChanged((isLoading) => console.log('loading:', isLoading))
```

`onNavigationCompleted` is emitted when the WebView finishes a navigation;
HTTP 4xx/5xx responses can still complete successfully at the browser level.
Unsuccessful or cancelled navigations use `onNavigationFailed`. Its `errorCode`
is the platform-native WebView2 error-status value on Windows and the
`NSError.code` value on macOS; do not assume the numeric spaces are identical.
Cancellation is reported when the platform identifies it (WebView2's
`COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED` or WebKit's
`NSURLErrorCancelled`) and when the caller explicitly requests
`stopLoading()`. The latter is tracked so a platform-level connection-aborted
status does not get mistaken for an ordinary navigation failure. Redirects are reported as additional start events
where the platform exposes them. Event callback URLs omit credentials, query
strings and fragments to avoid exposing URL-embedded secrets; `getUrl()` returns
the current full URL when the caller explicitly requests it. WKWebView cannot reliably distinguish every user-initiated navigation or
every redirect, so those flags are best-effort on
macOS and may be `false` when WebKit does not expose the distinction.

`getUrl()` returns the current URL or an empty string when unavailable.
`isLoading()`, `canGoBack()`, and `canGoForward()` query the current state.
Use `goBack()`, `goForward()`, `reload()`, and `stopLoading()` for browser
controls. Calling back/forward when no history entry exists is a no-op.
Destroying the WebView clears all callbacks and unregisters native event
handlers.

## Visibility, zoom, and lifecycle

A WebView starts visible with a zoom factor of `1.0` on both supported
platforms. Visibility and zoom are per-instance settings; changing one
WebView does not change another.

| Behavior | Windows (WebView2) | macOS (WKWebView) |
| --- | --- | --- |
| Creation | Asynchronous; `creating` is observable until the controller is ready. | Synchronous on the main thread; `ready` is reported when the constructor returns. |
| Visibility | `ICoreWebView2Controller::IsVisible`; the latest requested value is applied after initialization. | `WKWebView.hidden`; the value is applied synchronously. |
| Zoom | `ICoreWebView2Controller::ZoomFactor`; the latest requested value is applied after initialization. | `WKWebView.pageZoom`; the value is applied synchronously. |
| `creating` state | Observable | Not externally observable |
| `ready`, `failed`, `destroyed` states | Supported | Supported |

`setVisible(visible)` controls native view visibility without destroying
the page. `isVisible()` reports the requested visibility and returns
`false` for an unavailable instance. `setZoomFactor(factor)` accepts finite
positive factors; invalid values are ignored. `getZoomFactor()` returns
the current page zoom, falling back to `1.0` when unavailable.

`getState()` returns one of `creating`, `ready`, `failed`,
or `destroyed`. A zero handle (creation failed) reports `failed`; a previously valid handle that no longer exists reports `destroyed`.
A native initialization or controller configuration failure reports
`failed`. Visibility, zoom, navigation, and event-registration operations
against failed or destroyed instances are no-ops; queries return their
documented fallback values. `destroy()` is idempotent.
`evaluateJavaScript()` rejects its promise when the native view is failed,
not ready, or destroyed. A WebView2 initialization failure remains observable
through `getState()` while its handle is retained.

## JavaScript evaluation

`evaluateJavaScript(source)` runs trusted source in the current page and returns a `Promise<string>` containing JSON text:

```ts
const json = await view.evaluateJavaScript('({ title: document.title })')
const result = JSON.parse(json)
```

JavaScript exceptions and results that cannot be serialized as JSON reject the promise. A JavaScript `undefined` result is normalized to the JSON text `null` on both platforms. Evaluation runs with the page's privileges, so evaluate only code you trust. The API does not await a Promise returned by the evaluated script.

## macOS

The macOS target has no hook for a dependency to add native sources, so the app
lists the implementation file itself:

```json
{
  "gea": {
    "nativeSources": ["node_modules/@geastack-community/webview/native/macos/webview.mm"]
  }
}
```

WebKit is loaded at run time; nothing has to be added to the link line.

## How it works

- `types/index.d.ts` is what the checker types a program against.
- `geatsc-plugin.mjs` states, as data, that `GeaWebView` is a native handle and
  what each member renders to (`gea_community::webview::GeaWebView_*` thunks).
- `native/win32/webview.cpp` defines the thunks on top of WebView2.
- `native/macos/webview.mm` defines the same contract on top of WKWebView.
- `gea-native.json` makes the Windows target compile the Windows source, add
  the WebView2 headers, link `WebView2Loader.dll.lib` and copy
  `WebView2Loader.dll` beside the executable.
- The compiler plugin copies the public C++ header into the generated output
  directory so generated includes remain relative and relocatable.

## Build requirements

Run `npm run fetch` once (it downloads the WebView2 SDK into `third_party/`).
The WebView2 Runtime must be installed on the machine that runs the app.

## Limits

- Windows calls must be made on the UI thread that owns the parent window. The macOS backend dispatches calls to the main thread. Zoom is page zoom, not a device-scale or viewport override.
