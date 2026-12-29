import { ReactiveComponent, mount } from '@geastack/core'
import { mainWindowHandle } from '@geastack/windows/Controls'
import { GeaWebView } from '@geastack-community/webview'
import './styles.css'

const BASE_URL = 'http://127.0.0.1:43127'
const UNTRUSTED_URL = 'http://127.0.0.1:43128/untrusted'
const TRUSTED_ORIGIN = BASE_URL

let firstInstanceReady = false
let secondInstanceReady = false
let secondView: GeaWebView | undefined
const maybeStartNavigationTest = () => {
  if (firstInstanceReady && secondInstanceReady && secondView) {
    secondInstanceReady = false
    setTimeout(() => secondView?.navigate(BASE_URL + '/navigation-one'), 100)
  }
}

async function evaluationRejects(view: GeaWebView, source: string): Promise<boolean> {
  try {
    await view.evaluateJavaScript(source)
    return false
  } catch {
    return true
  }
}

function verifyVisibilityAndZoom(view: GeaWebView, peer: GeaWebView): boolean {
  const bothReadyInitially = view.getState() === 'ready' && peer.getState() === 'ready'
  const initialZoomMatches = Math.abs(view.getZoomFactor() - 1.25) < 0.001
  if (!bothReadyInitially || view.isVisible()) return false
  peer.setVisible(false)
  const peerHiddenBeforeShow = !peer.isVisible() && peer.getState() === 'ready'
  view.setVisible(true)
  const visibleUpdateKeptReady = view.getState() === 'ready' && view.isVisible()
  view.setZoomFactor(0)
  view.setZoomFactor(Number.NaN)
  view.setZoomFactor(Number.POSITIVE_INFINITY)
  const invalidZoomIgnored = Math.abs(view.getZoomFactor() - 1.25) < 0.001
  const invalidZoomKeptReady = view.getState() === 'ready'
  const peerRemainedHidden = !peer.isVisible() && peer.getState() === 'ready' && peerHiddenBeforeShow &&
    Math.abs(peer.getZoomFactor() - 1.0) < 0.001
  peer.setVisible(true)
  const peerRestoreKeptReady = peer.getState() === 'ready' && peer.isVisible()
  return initialZoomMatches && invalidZoomIgnored && visibleUpdateKeptReady &&
    invalidZoomKeptReady && peerRemainedHidden && peerRestoreKeptReady
}

async function verifyEvaluation(view: GeaWebView): Promise<boolean> {
  const value = await view.evaluateJavaScript('const number = 42; ({ number })')
  return JSON.parse(value).number === 42 &&
    (await view.evaluateJavaScript('null')) === 'null' &&
    (await view.evaluateJavaScript('undefined')) === 'null' &&
    (await evaluationRejects(view, 'throw new Error("evaluation failed")')) &&
    (await evaluationRejects(view, 'const cycle = {}; cycle.self = cycle; cycle')) &&
    (await evaluationRejects(view, '1n'))
}

export class App extends ReactiveComponent {
  onAfterRender() {
    const first = new GeaWebView(mainWindowHandle())
    first.setFrame(0, 0, 400, 600)
    first.allowOrigin(TRUSTED_ORIGIN)
    let receivedUntrustedOriginMessage = false
    first.onMessage((json) => {
      try {
        const envelope = JSON.parse(json)
        if (envelope.version !== 1) return
        const payload = envelope.payload
        if (payload?.type === 'untrusted-origin-probe') {
          receivedUntrustedOriginMessage = true
          return
        }
        if (payload?.type === 'page-ready') {
          first.postMessage(JSON.stringify({
            type: receivedUntrustedOriginMessage ? 'unexpected-untrusted-delivery' : 'host-ack',
          }))
          if (!receivedUntrustedOriginMessage) {
            setTimeout(() => first.navigate(BASE_URL + '/instance-a'), 500)
          }
          return
        }
        if (payload?.type === 'instance-ready' && payload.id === 'a') {
          firstInstanceReady = true
          first.postMessage(JSON.stringify({ type: 'instance-ack-a' }))
          createSecond()
          maybeStartNavigationTest()
          return
        }
        first.postMessage(JSON.stringify({ type: 'instance-error', detail: 'first WebView received an unexpected message' }))
      } catch (error) {
        console.error('Invalid WebView bridge message: ' + String(error))
      }
    })
    first.navigate(UNTRUSTED_URL)

    function createSecond() {
      const second = new GeaWebView(mainWindowHandle())
      if (second.getState() !== 'creating') {
        first.postMessage(JSON.stringify({ type: 'instance-error', detail: 'new Windows WebView did not enter creating state: ' + second.getState() }))
        return
      }
      second.setVisible(false)
      second.setZoomFactor(1.25)
      secondView = second
      second.setFrame(400, 0, 400, 600)
      second.allowOrigin(TRUSTED_ORIGIN)
      second.onMessage(async (json) => {
        try {
          const envelope = JSON.parse(json)
          if (envelope.version !== 1) return
          const payload = envelope.payload
          if (payload?.type === 'instance-ready' && payload.id === 'b') {
            if (second.getState() !== 'ready' || !verifyVisibilityAndZoom(second, first)) {
              first.postMessage(JSON.stringify({ type: 'instance-error', detail: 'WebView lifecycle, visibility, or zoom verification failed: ' + second.getState() }))
              return
            }
            if (!(await verifyEvaluation(second))) {
              first.postMessage(JSON.stringify({ type: 'instance-error', detail: 'unexpected JavaScript evaluation result' }))
              return
            }
            secondInstanceReady = true
            second.postMessage(JSON.stringify({ type: 'instance-ack-b' }))
            maybeStartNavigationTest()
            return
          }
          second.postMessage(JSON.stringify({ type: 'instance-error', detail: 'second WebView received an unexpected message' }))
        } catch (error) {
          console.error('Invalid WebView bridge message: ' + String(error))
        }
      })
      let navigationPhase = 0
      let navigationStartedCount = 0
      let urlChangedCount = 0
      let urlListenerRemoved = false
      let loadingStarted = false
      let loadingStopped = false
      let slowLoadingStarted = false
      let slowLoadingStopped = false
      let normalNavigationFailureSeen = false
      let loadingStateMatches = true
      let navigationVerified = false
  
      second.onNavigationStarted((url, isRedirected, isUserInitiated) => {
        navigationStartedCount++
        if (url.endsWith('/navigation-slow')) {
          setTimeout(() => second.stopLoading(), 150)
        }
      })
      second.onNavigationCompleted((url) => {
        if (url.endsWith('/navigation-one') && navigationPhase === 0) {
          navigationPhase = 1
          setTimeout(() => second.navigate(BASE_URL + '/navigation-two'), 100)
        } else if (url.endsWith('/navigation-two') && navigationPhase === 1) {
          if (!second.canGoBack() || second.getUrl() !== url) {
            first.postMessage(JSON.stringify({ type: 'instance-error', detail: 'back history or getUrl failed' }))
            return
          }
          navigationPhase = 2
          setTimeout(() => second.goBack(), 100)
        } else if (url.endsWith('/navigation-one') && navigationPhase === 2) {
          if (!second.canGoForward()) {
            first.postMessage(JSON.stringify({ type: 'instance-error', detail: 'forward history was unavailable after goBack' }))
            return
          }
          navigationPhase = 3
          setTimeout(() => second.goForward(), 100)
        } else if (url.endsWith('/navigation-two') && navigationPhase === 3) {
          navigationPhase = 4
          setTimeout(() => second.reload(), 100)
        } else if (url.endsWith('/navigation-two') && navigationPhase === 4) {
          navigationPhase = 5
          setTimeout(() => second.navigate(BASE_URL + '/navigation-fail'), 100)
        }
      })
      second.onNavigationFailed(async (url: string, errorCode: number, isCancelled: boolean) => {
        if (navigationPhase === 5 && !isCancelled) {
          normalNavigationFailureSeen = true
          navigationPhase = 6
          setTimeout(() => {
            navigationPhase = 7
            second.navigate(BASE_URL + '/navigation-slow')
          }, 100)
          return
        }
        if (navigationPhase !== 7 || !isCancelled) {
          first.postMessage(JSON.stringify({ type: 'instance-error', detail: 'unexpected navigation failure: ' + JSON.stringify({ url, errorCode, isCancelled, phase: navigationPhase }) }))
          return
        }
        navigationPhase = 8
        setTimeout(async () => {
          navigationVerified = navigationStartedCount >= 6 && normalNavigationFailureSeen &&
            urlListenerRemoved && urlChangedCount === 1 && loadingStarted && loadingStopped &&
            slowLoadingStarted && slowLoadingStopped && loadingStateMatches
          second.destroy()
          second.destroy()
          second.setVisible(false)
          second.setZoomFactor(2)
          const evaluationRejectedAfterDestroy = await evaluationRejects(second, '1')
          const destroyedStateMatches = second.getState() === 'destroyed' &&
            !second.isVisible() && Math.abs(second.getZoomFactor() - 1.0) < 0.001 &&
            evaluationRejectedAfterDestroy
          first.postMessage(JSON.stringify({
            type: navigationVerified && destroyedStateMatches ? 'navigation-verified' : 'instance-error',
            detail: 'navigation and destroyed-state getter verification ' + JSON.stringify({ phase: navigationPhase, navigationStartedCount, normalNavigationFailureSeen, urlListenerRemoved, urlChangedCount, loadingStarted, loadingStopped, slowLoadingStarted, slowLoadingStopped, loadingStateMatches, destroyedStateMatches, evaluationRejectedAfterDestroy }),
          }))
        }, 100)
      })
      second.onUrlChanged((url) => {
        urlChangedCount++
        if (urlChangedCount === 1) {
          second.removeUrlChangedHandler()
          urlListenerRemoved = true
        }
      })
      second.onLoadingChanged((isLoading) => {
        if (isLoading) loadingStarted = true
        else loadingStopped = true
        if (navigationPhase === 7 && isLoading) slowLoadingStarted = true
        if (slowLoadingStarted && !isLoading) slowLoadingStopped = true
        if (second.isLoading() !== isLoading) loadingStateMatches = false
      })
      second.navigate(BASE_URL + '/instance-b')
    }
  }

  template() {
    return (
      <div class="app">
        <div class="panel">
          <span class="eyebrow">GEASTACK</span>
          <span class="title">WebView Bridge E2E</span>
          <span class="copy">Verifying isolated messaging across two WebViews.</span>
        </div>
      </div>
    )
  }
}

mount(App)
