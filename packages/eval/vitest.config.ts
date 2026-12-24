import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Integration tests need the eval database; vitest.int.config.ts runs them.
    exclude: ['src/**/*.int.test.ts', '**/node_modules/**'],
    // CLI files only parse arguments and call the tested modules.
    coverage: {
      include: ['src/**/*.ts'],
      exclude: ['src/cli/**', 'src/**/__tests__/**'],
    },
  },
});
