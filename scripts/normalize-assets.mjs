// Rescales a content/ pack's images to one px-per-cell. Run: npm run normalize-assets -- <pack> [--px 70] [--dry-run]
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { resolveConfig, format } from 'prettier';
import { readFileSync, writeFileSync } from 'node:fs';
import { DEFAULT_PX_PER_CELL, normalizePack } from './normalize-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const pxIdx = args.indexOf('--px');
const px = pxIdx >= 0 ? Number(args[pxIdx + 1]) : DEFAULT_PX_PER_CELL;
const pack = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--px');
if (!pack || !(px > 0)) {
  console.error('usage: npm run normalize-assets -- <pack> [--px 70] [--dry-run]');
  process.exit(2);
}
const dir = join(root, 'content', pack);
try {
  const s = normalizePack(dir, px, { dryRun });
  if (!dryRun) {
    const mp = join(dir, 'manifest.json');
    const cfg = (await resolveConfig(mp)) ?? {};
    writeFileSync(mp, await format(readFileSync(mp, 'utf8'), { ...cfg, filepath: mp }));
  }
  console.log(
    `normalize-assets: ${pack} -> ${px} px/cell${dryRun ? ' (dry run)' : ''}: ${s.resized} resized, ${s.unchanged} already at target, ${s.skipped.length} skipped`,
  );
} catch (e) {
  console.error(`normalize-assets: ${e.message}`);
  process.exit(1);
}
