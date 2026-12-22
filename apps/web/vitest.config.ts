import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The same JSX runtime as Next.js, so modules with icons (navigation.config.tsx) load in tests.
  esbuild: { jsx: 'automatic' },
  resolve: {
    // Mirrors the "paths" of tsconfig.json: ~/lib, ~/components and ~/config are
    // top-level folders; every other ~/ import is under app/.
    alias: [
      {
        find: /^server-only$/,
        replacement: fileURLToPath(
          new URL('./tests/unit/server-only-stub.ts', import.meta.url),
        ),
      },
      ...['lib', 'components', 'config'].map((dir) => ({
        find: new RegExp(`^~/${dir}/`),
        replacement: `${fileURLToPath(new URL(`./${dir}`, import.meta.url))}/`,
      })),
      {
        find: /^~\//,
        replacement: `${fileURLToPath(new URL('./app', import.meta.url))}/`,
      },
    ],
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
