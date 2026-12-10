import { readFileSync } from 'node:fs'

const supportedTargets = new Set(['windows', 'macos'])

export function assertSupportedTarget(options, env = process.env) {
  const pluginTarget = options?.get?.('gea.target') || ''
  const buildConfigPath = env.GEA_BUILD_CONFIG_JSON
  let configuredTarget = ''

  if (buildConfigPath) {
    const buildConfig = JSON.parse(readFileSync(buildConfigPath, 'utf8'))
    configuredTarget = typeof buildConfig.platform === 'string' ? buildConfig.platform : ''
  }

  if (pluginTarget && configuredTarget && pluginTarget !== configuredTarget) {
    throw new Error(
      `Compiler plugin target "${pluginTarget}" does not match configured build target "${configuredTarget}"`,
    )
  }

  const target = pluginTarget || configuredTarget
  if (!supportedTargets.has(target)) {
    throw new Error(
      `@geastack-community/webview supports only Windows and macOS desktop targets; received ${target || 'no build target'}`,
    )
  }
  return target
}
