// Renders the link-preview image (public/img/og.jpg, 1200×630) from scripts/og/og.html
// with headless Chrome, so it uses the site's real fonts and painting images.
// Run from opus-website/: node scripts/render-og.mjs
// Puppeteer isn't a dependency of this repo; it's borrowed from the sibling opus/ project
// (the same one the trailer renders use). Set PUPPETEER_FROM to point elsewhere.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const root = resolve(import.meta.dirname, '..');
const from = process.env.PUPPETEER_FROM ?? resolve(root, '../opus/node_modules/');
const puppeteer = createRequire(resolve(from, 'x.js'))('puppeteer');

const file = (p) => pathToFileURL(resolve(root, p)).href;
const top10 = JSON.parse(readFileSync(resolve(root, 'src/data/top10.json'), 'utf8'));
// The best-known works first: the top few of each museum, interleaved. Nudes are left out:
// some chat apps blur or flag link previews that show them.
const NUDE = /venus|olympia|maja|odalisque|bather|nude|danaë|danae|susanna|bathsheba|grande odalisque|origin of the world|déjeuner|dejeuner|leda|eve\b|adam and eve|three graces|sleeping/i;
const ids = [0, 1, 2, 3, 4, 5, 6, 7]
  .flatMap((i) => top10.museums.map((m) => m.works[i]))
  .filter((w) => w && !NUDE.test(w[1]))
  .slice(0, 40)
  .map((w) => w[0]);
const mosaic = ids.map((id) => `<img src="${file(`public/img/top10/${id}.webp`)}" alt="" />`).join('');

const html = readFileSync(resolve(root, 'scripts/og/og.html'), 'utf8')
  .replace('{{MOSAIC}}', mosaic)
  .replace('{{ICON}}', file('public/img/icon-512.png'))
  .replace('{{BODONI}}', file('node_modules/@fontsource/bodoni-moda/files/bodoni-moda-latin-500-normal.woff2'))
  .replace('{{BALOO}}', file('node_modules/@fontsource/baloo-2/files/baloo-2-latin-800-normal.woff2'))
  .replace('{{INTER}}', file('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'));
const tmp = resolve(root, 'scripts/og/.rendered.html');
writeFileSync(tmp, html);

const browser = await puppeteer.launch({ args: ['--allow-file-access-from-files'] });
const page = await browser.newPage();
await page.setViewport({ width: 1200, height: 630, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(tmp).href, { waitUntil: 'networkidle0' });
await page.evaluate(() => document.fonts.ready);
const png = await page.screenshot({ type: 'png' });
await browser.close();
// JPEG, well under WhatsApp's ~300 KB limit for preview images (the PNG was ~900 KB).
await sharp(png).jpeg({ quality: 82, mozjpeg: true }).toFile(resolve(root, 'public/img/og.jpg'));
console.log('wrote public/img/og.jpg');
