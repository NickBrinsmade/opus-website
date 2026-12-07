// Downloads the homepage Top 10 images from Wikimedia Commons once and stores them as
// small WebPs in public/img/top10/<work id>.webp, so the live site never hotlinks.
// Run after editing src/data/top10.json:  node scripts/fetch-top10-images.mjs
// Existing files are skipped; pass --force to refetch everything.
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import sharp from 'sharp';

const root = new URL('..', import.meta.url);
const data = JSON.parse(await readFile(new URL('src/data/top10.json', root), 'utf8'));
const outDir = new URL('public/img/top10/', root);
await mkdir(outDir, { recursive: true });
const force = process.argv.includes('--force');
const UA = 'OpusSiteBuild/1.0 (https://opus-mobile.com)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function exists(u) { try { await access(u); return true; } catch { return false; } }

// Commons only serves certain thumbnail widths; some huge originals fail at some widths.
async function fetchThumb(path) {
  const name = path.split('/').pop();
  for (const w of [500, 960, 330, 250]) {
    const url = `https://upload.wikimedia.org/wikipedia/commons/thumb/${path}/${w}px-${name}`;
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    await sleep(300);
  }
  // Last resort: the original file.
  const res = await fetch(`https://upload.wikimedia.org/wikipedia/commons/${path}`, { headers: { 'User-Agent': UA } });
  if (res.ok) return Buffer.from(await res.arrayBuffer());
  throw new Error(`no thumbnail for ${path}`);
}

let made = 0, skipped = 0;
const failed = [];
for (const m of data.museums) {
  for (const [id, title, , path] of m.works) {
    const out = new URL(`${id}.webp`, outDir);
    if (!force && (await exists(out))) { skipped++; continue; }
    try {
      const buf = await fetchThumb(path);
      // Keep each work's real proportions (never crop art); 420px tall = 2x the 210px tile.
      await sharp(buf).resize({ height: 420, withoutEnlargement: true }).webp({ quality: 78 }).toFile(out.pathname);
      made++;
      process.stdout.write('.');
    } catch (e) {
      failed.push(`${m.name}: ${title} (${e.message})`);
    }
    await sleep(1200);
  }
}
// Record sizes so the page can reserve each tile's width (no layout shift).
const sizes = {};
for (const m of data.museums) for (const [id] of m.works) {
  const f = new URL(`${id}.webp`, outDir);
  if (await exists(f)) { const { width, height } = await sharp(f.pathname).metadata(); sizes[id] = [width, height]; }
}
await writeFile(new URL('src/data/top10-sizes.json', root), JSON.stringify(sizes, null, 0) + '\n');
console.log(`\n${made} written, ${skipped} already there, ${failed.length} failed`);
if (failed.length) { console.log(failed.join('\n')); process.exitCode = 1; }
