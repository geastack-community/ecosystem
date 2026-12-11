import { ReactiveComponent, mount } from '@geastack/core'
import { mainWindowHandle } from '@geastack/windows/Controls'
import { GeaWebView } from '@geastack-community/webview'
import './styles.css'

const BRIDGE_TEST_URL = 'http://127.0.0.1:43127/'
const BRIDGE_TEST_ORIGIN = 'http://127.0.0.1:43127'

export class App extends ReactiveComponent {
  onAfterRender() {
    const webview = new GeaWebView(mainWindowHandle())
    webview.setFrame(0, 0, 800, 600)
    webview.allowOrigin(BRIDGE_TEST_ORIGIN)
    webview.onMessage((json) => {
      try {
        const envelope = JSON.parse(json)
        if (envelope.version !== 1 || envelope.payload?.type !== 'page-ready') return
        webview.postMessage(JSON.stringify({ type: 'host-ack' }))
      } catch (error) {
        console.error('Invalid WebView bridge message: ' + String(error))
      }
    })
    webview.navigate(BRIDGE_TEST_URL)
  }

  template() {
    return (
      <div class="app">
        <div class="panel">
          <span class="eyebrow">GEASTACK</span>
          <span class="title">WebView Bridge E2E</span>
          <span class="copy">Waiting for the JavaScript ↔ native round trip.</span>
        </div>
      </div>
    )
  }
}

mount(App)
