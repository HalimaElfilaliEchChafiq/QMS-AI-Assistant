import { defineConfig } from 'vitest/config';

/**
 * Unit and integration tests together, for the coverage gate. The integration
 * tests run the evaluation runners against the eval database
 * (`pnpm eval:db start`) and are skipped when it is not running.
 */
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // The runners share one database and refuse to start on a non-empty one.
    fileParallelism: false,
    coverage: {
      include: ['src/**/*.ts'],
      exclude: ['src/cli/**', 'src/**/__tests__/**'],
    },
  },
});
