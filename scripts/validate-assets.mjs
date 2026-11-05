// Validates shipped content/ (ticket 21). Run: npm run validate-assets
// Imports TypeScript directly, which needs Node's built-in type stripping (Node 22.18+; developed on 24).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { formatReport, validateContent } from '../src/assets/validateContent.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const contentDir = join(root, 'content');
const permissionsDir = join(root, 'docs', 'licenses', 'permissions');

function walk(dir, prefix = '') {
  const out = [];
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${d.name}` : d.name;
    if (d.isDirectory()) out.push(...walk(join(dir, d.name), rel));
    else out.push(rel);
  }
  return out;
}

const issues = validateContent({
  files: existsSync(contentDir) ? walk(contentDir) : [],
  readText: (p) => readFileSync(join(contentDir, p), 'utf8'),
  permissionExists: (ref) => existsSync(join(permissionsDir, ref)),
});

const report = formatReport(issues);
if (issues.length) {
  console.error(report);
  process.exit(1);
}
console.log(report);
