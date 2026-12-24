import { nativeOnly } from '@geastack-community/ecosystem-shared-geastac/native-only';

const PACKAGE_NAME = 'webview';

export class GeaWebView {
  constructor() {
    nativeOnly(PACKAGE_NAME, 'new GeaWebView')
  }
  navigate() {
    return nativeOnly(PACKAGE_NAME, 'GeaWebView.navigate')
  }
  setFrame() {
    return nativeOnly(PACKAGE_NAME, 'GeaWebView.setFrame')
  }
  destroy() {
    return nativeOnly(PACKAGE_NAME, 'GeaWebView.destroy')
  }
}
