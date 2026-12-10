const supportedTargets = new Set(['windows', 'macos'])

export function assertSupportedTarget(options) {
  const target = options?.get?.('gea.target')
  if (!supportedTargets.has(target)) {
    throw new Error(
      `@geastack-community/webview supports only Windows and macOS desktop targets; received ${target || 'no gea.target'}`,
    )
  }
  return target
}
