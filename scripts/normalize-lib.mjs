// Core of `npm run normalize-assets` (ticket 24): rescale a pack's PNGs to one px-per-cell.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, encodePng, resizeImage } from './png.mjs';

export const DEFAULT_PX_PER_CELL = 70;

/** Footprint in cells from pixel size: nearest half cell, at least half a cell. */
export const footprintFor = (px, pxPerCell) => Math.max(0.5, Math.round((px / pxPerCell) * 2) / 2);

/**
 * Normalise one pack folder in place. Returns a summary.
 * Each entry's images (file + variants) are scaled by target / entry.pxPerCell;
 * the entry's pxPerCell and footprint are then updated. SVGs are resolution independent
 * and are left alone (their pxPerCell is only updated, footprint kept).
 */
export function normalizePack(packDir, target = DEFAULT_PX_PER_CELL, { dryRun = false } = {}) {
  const manifestPath = join(packDir, 'manifest.json');
  if (!existsSync(manifestPath)) throw new Error(`no manifest.json in ${packDir}`);
  if (!(target > 0)) throw new Error(`invalid pxPerCell ${target}`);
  const json = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const list = Array.isArray(json) ? json : json.assets;
  if (!Array.isArray(list)) throw new Error('manifest.json has no assets list');
  const summary = { resized: 0, unchanged: 0, skipped: [] };
  for (const entry of list) {
    const scale = target / entry.pxPerCell;
    const files = [entry.file, ...(entry.variants ?? [])];
    if (files.every((f) => f.toLowerCase().endsWith('.svg'))) {
      entry.pxPerCell = target;
      summary.skipped.push(entry.id);
      continue;
    }
    if (scale === 1) {
      summary.unchanged += files.length;
      continue;
    }
    files.forEach((f, i) => {
      if (!f.toLowerCase().endsWith('.png')) {
        summary.skipped.push(`${entry.id}:${f}`);
        return;
      }
      const img = decodePng(readFileSync(join(packDir, f)));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      if (i === 0) entry.footprint = [footprintFor(w, target), footprintFor(h, target)];
      if (!dryRun) writeFileSync(join(packDir, f), encodePng(resizeImage(img, w, h)));
      summary.resized++;
    });
    entry.pxPerCell = target;
  }
  if (!dryRun) writeFileSync(manifestPath, JSON.stringify(json, null, 2) + '\n');
  return summary;
}
