import { ReactiveComponent, mount } from '@geastack/core'
import { mainWindowHandle } from '@geastack/windows/Controls'
import { GeaWebView } from '@geastack-community/webview'
import './styles.css'

const BASE_URL = 'http://127.0.0.1:43127'
const UNTRUSTED_URL = 'http://127.0.0.1:43128/untrusted'
const TRUSTED_ORIGIN = BASE_URL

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
          first.postMessage(JSON.stringify({ type: 'instance-ack-a' }))
          return
        }
        first.postMessage(JSON.stringify({ type: 'instance-error', detail: 'first WebView received an unexpected message' }))
      } catch (error) {
        console.error('Invalid WebView bridge message: ' + String(error))
      }
    })
    first.navigate(UNTRUSTED_URL)

    const second = new GeaWebView(mainWindowHandle())
    second.setFrame(400, 0, 400, 600)
    second.allowOrigin(TRUSTED_ORIGIN)
    second.onMessage((json) => {
      try {
        const envelope = JSON.parse(json)
        if (envelope.version !== 1) return
        const payload = envelope.payload
        if (payload?.type === 'instance-ready' && payload.id === 'b') {
          second.postMessage(JSON.stringify({ type: 'instance-ack-b' }))
          return
        }
        second.postMessage(JSON.stringify({ type: 'instance-error', detail: 'second WebView received an unexpected message' }))
      } catch (error) {
        console.error('Invalid WebView bridge message: ' + String(error))
      }
    })
    second.navigate(BASE_URL + '/instance-b')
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
