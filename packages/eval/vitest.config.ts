import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // CLI files only parse arguments and call the tested modules.
    coverage: {
      include: ['src/**/*.ts'],
      exclude: ['src/cli/**', 'src/**/__tests__/**'],
    },
  },
});
