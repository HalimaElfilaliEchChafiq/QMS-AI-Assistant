import tailwindcss from '@tailwindcss/vite';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
// The workspace packages (packages/ui) do not depend on React themselves, so
// React and its JSX runtime resolve from this app, as in the Next.js build.
const fromApp = createRequire(here('../package.json'));

/**
 * The same aliases as apps/web/tsconfig.json, and the app's Tailwind v4
 * tokens through the Vite plugin. next/link has no meaning outside Next.js,
 * so stories get a plain anchor.
 */
export default {
  plugins: [tailwindcss()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: [
      {
        find: /^react\/jsx-runtime$/,
        replacement: fromApp.resolve('react/jsx-runtime'),
      },
      {
        find: /^react\/jsx-dev-runtime$/,
        replacement: fromApp.resolve('react/jsx-dev-runtime'),
      },
      { find: 'next/link', replacement: here('./next-link.tsx') },
      { find: /^~\/config\/(.*)$/, replacement: here('../config/$1') },
      { find: /^~\/components\/(.*)$/, replacement: here('../components/$1') },
      { find: /^~\/lib\/(.*)$/, replacement: here('../lib/$1') },
      { find: /^~\/(.*)$/, replacement: here('../app/$1') },
    ],
  },
};
