import { test } from '@playwright/test';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Renders the title, architecture, proof and end cards of the demo video:
 * every <name>.html that scripts/record_demo.py wrote to DEMO_OUT/cards
 * becomes <name>.png at the size given in its file name suffix (default
 * 1920x1080; "thumbnail" is 1280x720).
 */
const DIR = resolve(
  process.env.DEMO_OUT ?? resolve(__dirname, '../test-results/demo'),
  'cards',
);

test.use({ video: 'off' });

test('render cards', async ({ browser }) => {
  for (const file of readdirSync(DIR).filter((f) => f.endsWith('.html'))) {
    const thumbnail = file.startsWith('thumbnail');
    const page = await browser.newPage({
      viewport: thumbnail
        ? { width: 1280, height: 720 }
        : { width: 1920, height: 1080 },
    });
    await page.goto(pathToFileURL(resolve(DIR, file)).href);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: resolve(DIR, file.replace(/\.html$/, '.png')),
    });
    await page.close();
  }
});
