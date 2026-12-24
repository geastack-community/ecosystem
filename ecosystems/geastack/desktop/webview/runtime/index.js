import { nativeOnly } from '@geastack-community/ecosystem-shared-geastac/native-only';

export class GeaWebView {
  constructor() {
    nativeOnly('new GeaWebView')
  }
  navigate() {
    return nativeOnly('GeaWebView.navigate')
  }
  setFrame() {
    return nativeOnly('GeaWebView.setFrame')
  }
  destroy() {
    return nativeOnly('GeaWebView.destroy')
  }
}
