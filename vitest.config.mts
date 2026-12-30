import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: 'ecosystems',
    include: ['ecosystems/**/*.test.ts'],
    exclude: [
      ...configDefaults.exclude,
      '**/*.type.test.ts',
      '**/*.node.test.ts',
    ],
    environment: 'happy-dom',
  },
})