import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Mirrors the "paths" of tsconfig.json: ~/lib, ~/components and ~/config are
    // top-level folders; every other ~/ import is under app/.
    alias: [
      ...['lib', 'components', 'config'].map((dir) => ({
        find: new RegExp(`^~/${dir}/`),
        replacement: `${fileURLToPath(new URL(`./${dir}`, import.meta.url))}/`,
      })),
      { find: /^~\//, replacement: `${fileURLToPath(new URL('./app', import.meta.url))}/` },
    ],
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
