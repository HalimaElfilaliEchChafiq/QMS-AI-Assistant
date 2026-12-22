import { Inter, JetBrains_Mono } from 'next/font/google';

/**
 * Interface typeface (docs/DESIGN.md, "Type"). Self-hosted by next/font with a
 * size-adjusted fallback, so swapping fonts causes no layout shift. The CSS
 * variable is mapped to Tailwind's font-sans and font-heading in theme.css.
 */
const sans = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  fallback: ['system-ui', 'Helvetica Neue', 'Helvetica', 'Arial'],
  preload: true,
});

/** Clause numbers, ratings, ids and code; mapped to font-mono in theme.css. */
const mono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-jetbrains-mono',
  fallback: ['ui-monospace', 'SFMono-Regular', 'Consolas', 'monospace'],
  preload: false,
});

const heading = sans;

export { sans, heading, mono };
