/**
 * A web view (WebView2 on Windows, WKWebView on macOS) hosted inside a window of a Gea app.
 *
 * Declaration only: the compiler lowers every use through
 * `@geastack-community/webview/geatsc-plugin`.
 */
export type WebViewState = 'creating' | 'ready' | 'failed' | 'destroyed'

export declare class GeaWebView {
  /**
   * @param parentHandle Windows: the HWND of the window that hosts the control,
   * for example `mainWindowHandle()` or a `WinView`'s `handle` (both from
   * `@geastack/windows/Controls`). macOS: `0`, the app's own window.
   */
  constructor(parentHandle: number)
  /** Navigates to `url`. A call made while the control is still being created is applied once it is ready. */
  navigate(url: string): void
  /**
   * Shows or hides the WebView. The default is visible. A value set while the
   * native control is being created is applied when initialization completes.
   */
  setVisible(visible: boolean): void
  /** Returns the requested/current visibility; false for an unavailable instance. */
  isVisible(): boolean
  /**
   * Sets the page zoom factor. The default is 1.0. Values must be finite and
   * greater than zero; invalid values are ignored.
   */
  setZoomFactor(zoomFactor: number): void
  /** Returns the current zoom factor, or 1.0 when the native view is unavailable. */
  getZoomFactor(): number
  /** Returns the native lifecycle state. A zero handle reports 'failed'; a destroyed handle reports 'destroyed'. */
  getState(): WebViewState
  /** Positions the control inside its parent's client area, in the parent's pixels. */
  setFrame(x: number, y: number, width: number, height: number): void
  /**
   * Allow the exact HTTP(S) origin to use the bridge. The default allowlist is
   * empty. Pass an origin such as `https://example.com`, not a page URL.
   */
  allowOrigin(origin: string): void
  /** Remove every origin previously allowed for this WebView. */
  clearAllowedOrigins(): void
  /**
   * Register the Web-to-host message handler. The callback receives the
   * message as JSON text. Calling this again replaces the previous handler.
   */
  onMessage(callback: (json: string) => void): void
  /** Remove the currently registered message handler. */
  removeMessageHandler(): void
  /**
   * Send JSON text to the currently loaded page. The page receives a
   * `geastack-message` CustomEvent whose `detail` is the parsed JSON value.
   */
  postMessage(json: string): void
  /**
   * Called when a navigation starts. isRedirected identifies server redirects;
   * isUserInitiated is true for explicit user link/form navigation where the
   * platform exposes that information.
   */
  onNavigationStarted(callback: (url: string, isRedirected: boolean, isUserInitiated: boolean) => void): void
  /** Called after the WebView reports a successful load; HTTP error responses may still complete successfully. */
  onNavigationCompleted(callback: (url: string) => void): void
  /** Called after a navigation fails; errorCode is platform-specific and isCancelled marks platform-reported cancellation. */
  onNavigationFailed(callback: (url: string, errorCode: number, isCancelled: boolean) => void): void
  /** Called when the committed/current URL changes. */
  onUrlChanged(callback: (url: string) => void): void
  /** Called when the loading state changes. */
  onLoadingChanged(callback: (isLoading: boolean) => void): void
  removeNavigationStartedHandler(): void
  removeNavigationCompletedHandler(): void
  removeNavigationFailedHandler(): void
  removeUrlChangedHandler(): void
  removeLoadingChangedHandler(): void
  /** Returns the current URL, or an empty string when no URL is available. */
  getUrl(): string
  /** Returns whether the WebView is currently loading. */
  isLoading(): boolean
  canGoBack(): boolean
  goBack(): void
  canGoForward(): boolean
  goForward(): void
  reload(): void
  stopLoading(): void

  /** Evaluates trusted JavaScript in the current page and resolves with JSON text. */
  evaluateJavaScript(source: string): Promise<string>

  /** Closes the control. Safe to call more than once. */
  destroy(): void
}
