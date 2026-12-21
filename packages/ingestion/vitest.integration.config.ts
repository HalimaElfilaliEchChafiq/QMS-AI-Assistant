import { defineConfig } from 'vitest/config';

// Integration tests against the local Supabase stack (`supabase start`).
export default defineConfig({
  test: {
    include: ['src/**/*.int.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
