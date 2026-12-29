import { defineConfig, type Options } from 'tsup'

const defaultOptions: Options = {
  entry: ['src/index.ts'],
  format: ['cjs', 'esm'],
  dts: true,
  clean: true,
  minify: true,
  outDir: 'dist',
}

export function tsupConfig(options: Options = {}) {
  return defineConfig({
    ...defaultOptions,
    ...options,
  })
}
