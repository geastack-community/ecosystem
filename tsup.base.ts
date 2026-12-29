import { resolve } from 'node:path'
import { defineConfig, type Options } from 'tsup'

const defaultOptions: Options = {
  entry: ['src/index.ts'],
  format: ['cjs', 'esm'],
  dts: true,
  clean: true,
  minify: true,
  // Resolve against the package's working directory, not the shared config file.
  outDir: resolve(process.cwd(), 'dist'),
}

export function tsupConfig(options: Options = {}) {
  return defineConfig({
    ...defaultOptions,
    ...options,
  })
}
