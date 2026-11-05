// Asset coverage / gap report (ticket 27). Run: npm run asset-coverage
// Reads content/coverage.json and every content/*/manifest.json, prints the report and writes docs/asset-coverage.md.
// Imports TypeScript directly, which needs Node's built-in type stripping (Node 22.18+; developed on 24).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseManifest } from '../src/assets/manifest.ts';
import {
  computeCoverage,
  formatCoverageReport,
  parseCoverageConfig,
} from '../src/assets/coverage.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const contentDir = join(root, 'content');

const config = parseCoverageConfig(readFileSync(join(contentDir, 'coverage.json'), 'utf8'));
const library = [];
for (const d of readdirSync(contentDir, { withFileTypes: true })) {
  const manifest = join(contentDir, d.name, 'manifest.json');
  if (!d.isDirectory() || !existsSync(manifest)) continue;
  const { entries } = parseManifest(readFileSync(manifest, 'utf8'), `${d.name}/manifest.json`);
  for (const entry of entries) library.push({ pack: d.name, entry });
}

const report = formatCoverageReport(computeCoverage(config, library));
writeFileSync(join(root, 'docs', 'asset-coverage.md'), report + '\n');
console.log(report);
