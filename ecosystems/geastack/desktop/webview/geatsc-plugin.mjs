// @geastack-community/webview as a geatsc compiler plugin.
//
// Pure data: it tells the compiler that `GeaWebView` is a native handle and
// what each member renders to. The thunks are defined in native/ and compiled
// by the target-specific native source registration.

import { cpSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { inertPluginInstance } from '@geastack/compiler/plugin'
import { declarationModules, hostConstructors, hostMembers, nativeIncludesForTarget, nativeTypes } from './plugin-tables.mjs'
import { assertSupportedTarget } from './target.mjs'

const relativeHeader = 'geastack/webview/webview.h'
const headers = fileURLToPath(new URL('./native/include/', import.meta.url))

export const webviewPlugin = {
  name: 'geastack-community-webview',
  instantiate: (options) => {
    // Reject unsupported or unknown targets before exposing native capabilities
    // to registration/resolution and code generation.
    const target = assertSupportedTarget(options)
    return {
      ...inertPluginInstance,
      // Keep generated includes relocatable: the compiler writes units first,
      // then copies this package's public C++ headers into the same output tree.
      writeArtifacts: (outDir) => cpSync(headers, outDir, { recursive: true }),
      capabilities: {
        ...inertPluginInstance.capabilities,
        nativeTypes,
        nativeIncludes: nativeIncludesForTarget(target),
        hostMembers,
        hostConstructors,
        declarationModules,
        generatedSupportIncludes: [relativeHeader],
      },
    }
  },
}

export default webviewPlugin
