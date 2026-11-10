import { parseManifest } from './manifest.ts';

/** Licenses allowed for shipped content (spec §4.1). */
export const ALLOWED_LICENSES = [
  'CC0-1.0',
  'CC-BY-3.0',
  'CC-BY-4.0',
  'CC-BY-NC-4.0',
  'public-domain',
  'written-permission',
] as const;

/** Authors/sources that must never ship (spec §4.1): BYO only. Matched case-insensitively. */
export const DENIED_SOURCES = [
  'Forgotten Adventures',
  'ProFantasy',
  'Campaign Cartographer',
  'Inkarnate',
] as const;

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif'] as const;

export type ContentIssueCode =
  | 'noManifest'
  | 'noLicenseFile'
  | 'badManifestEntry'
  | 'missingSource'
  | 'forbiddenLicense'
  | 'missingPermissionRef'
  | 'permissionRefNotFound'
  | 'deniedSource'
  | 'unreferencedFile'
  | 'multiplyReferenced'
  | 'missingFile';

export interface ContentIssue {
  code: ContentIssueCode;
  /** Path relative to content/ (pack folder, manifest or file). */
  path: string;
  message: string;
}

export interface ContentSource {
  /** All files under content/, as forward-slash paths relative to it ("pack/manifest.json"). */
  files: string[];
  readText(path: string): string;
  /** Does `docs/licenses/permissions/<ref>` exist? */
  permissionExists(ref: string): boolean;
}

/** Folders under content/ that hold data, not asset packs (no manifest or license file needed). */
export const NON_PACK_DIRS: readonly string[] = ['names'];
const LICENSE_FILE = /^licen[sc]e(\.(txt|md))?$/i;
const isImage = (f: string): boolean =>
  (IMAGE_EXTENSIONS as readonly string[]).includes(f.slice(f.lastIndexOf('.') + 1).toLowerCase());

/** Validate everything under content/. Returns a list of problems (empty = ok). */
export function validateContent(src: ContentSource): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const add = (code: ContentIssueCode, path: string, message: string): void => {
    issues.push({ code, path, message });
  };
  const fileSet = new Set(src.files);
  const packs = new Set(
    src.files
      .filter((f) => f.includes('/'))
      .map((f) => f.split('/')[0])
      .filter((d) => !NON_PACK_DIRS.includes(d)),
  );
  const refs = new Map<string, number>();

  for (const pack of [...packs].sort()) {
    const inPack = src.files.filter((f) => f.startsWith(`${pack}/`));
    if (!inPack.some((f) => LICENSE_FILE.test(f.slice(pack.length + 1)))) {
      add('noLicenseFile', pack, `pack "${pack}" has no license file (LICENSE.txt or license.md)`);
    }
    const manifestPath = `${pack}/manifest.json`;
    if (!fileSet.has(manifestPath)) {
      add('noManifest', pack, `pack "${pack}" has no manifest.json`);
      continue;
    }
    const parsed = parseManifest(src.readText(manifestPath), manifestPath);
    for (const w of parsed.warnings) {
      const what = w.field ? ` (field ${w.field})` : '';
      add(
        'badManifestEntry',
        manifestPath,
        `entry ${w.id ?? '?'}: ${w.code}${what}. Every entry needs id, file, category, pxPerCell, license and author`,
      );
    }
    for (const e of parsed.entries) {
      const where = `${manifestPath} entry ${e.id}`;
      if (!e.source.trim()) add('missingSource', manifestPath, `${where}: missing source`);
      if (!(ALLOWED_LICENSES as readonly string[]).includes(e.license)) {
        add('forbiddenLicense', manifestPath, `${where}: license "${e.license}" is not allowed`);
      }
      if (e.license === 'written-permission') {
        if (!e.permissionRef) {
          add(
            'missingPermissionRef',
            manifestPath,
            `${where}: written-permission requires permissionRef`,
          );
        } else if (
          e.permissionRef.includes('..') ||
          /[\\/]/.test(e.permissionRef) ||
          !src.permissionExists(e.permissionRef)
        ) {
          add(
            'permissionRefNotFound',
            manifestPath,
            `${where}: permissionRef "${e.permissionRef}" not found in docs/licenses/permissions/`,
          );
        }
      }
      const hay = `${e.author}\n${e.source}`.toLowerCase();
      for (const denied of DENIED_SOURCES) {
        if (hay.includes(denied.toLowerCase())) {
          add('deniedSource', manifestPath, `${where}: author/source mentions denied "${denied}"`);
        }
      }
      for (const f of [e.file, ...e.variants]) {
        const full = `${pack}/${f}`;
        refs.set(full, (refs.get(full) ?? 0) + 1);
        if (!fileSet.has(full)) add('missingFile', manifestPath, `${where}: file "${f}" not found`);
      }
    }
  }

  for (const f of src.files.filter(isImage).sort()) {
    const n = refs.get(f) ?? 0;
    if (n === 0) add('unreferencedFile', f, `image "${f}" is not referenced by any manifest entry`);
    else if (n > 1) add('multiplyReferenced', f, `image "${f}" is referenced ${n} times`);
  }
  return issues;
}

/** Readable multi-line report. */
export function formatReport(issues: ContentIssue[]): string {
  if (issues.length === 0) return 'validate-assets: content/ is valid.';
  const lines = issues.map((i) => `  [${i.code}] ${i.message}`);
  return `validate-assets: ${issues.length} problem(s) in content/\n${lines.join('\n')}`;
}
