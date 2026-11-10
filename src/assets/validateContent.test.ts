import { describe, expect, it } from 'vitest';
import { formatReport, validateContent, type ContentIssueCode } from './validateContent';
import { parseManifest } from './manifest';

type Entry = Record<string, unknown>;
const entry = (over: Entry = {}): Entry => ({
  id: 'test/a',
  file: 'a.png',
  category: 'object',
  pxPerCell: 70,
  license: 'CC0-1.0',
  author: 'Test Author',
  source: 'self-made test asset',
  ...over,
});

/** In-memory content/ tree: path -> text. */
function run(tree: Record<string, string>, permissions: string[] = []): ContentIssueCode[] {
  return validateContent({
    files: Object.keys(tree),
    readText: (p) => tree[p],
    permissionExists: (r) => permissions.includes(r),
  }).map((i) => i.code);
}
const pack = (entries: Entry[], extra: Record<string, string> = {}): Record<string, string> => ({
  'p/manifest.json': JSON.stringify({ assets: entries }),
  'p/LICENSE.txt': 'CC0',
  'p/a.png': '',
  ...extra,
});

describe('validateContent', () => {
  it('accepts a valid pack, including variants and an NC license', () => {
    expect(run(pack([entry()]))).toEqual([]);
    expect(
      run(pack([entry({ license: 'CC-BY-NC-4.0', variants: ['b.png'] })], { 'p/b.png': '' })),
    ).toEqual([]);
  });

  it('flags an unreferenced image and a doubly referenced one', () => {
    expect(run(pack([entry()], { 'p/extra.png': '' }))).toEqual(['unreferencedFile']);
    expect(run(pack([entry(), entry({ id: 'test/b' })]))).toEqual(['multiplyReferenced']);
  });

  it('flags a missing author, license, source and file', () => {
    expect(run(pack([entry({ author: '' })]))).toContain('badManifestEntry');
    expect(run(pack([entry({ license: undefined })]))).toContain('badManifestEntry');
    expect(run(pack([entry({ source: '' })]))).toEqual(['missingSource']);
    expect(run(pack([entry({ file: 'gone.png' })]))).toContain('missingFile');
  });

  it('rejects denied sources and licenses outside the allow-list', () => {
    expect(run(pack([entry({ source: 'Pack by Forgotten Adventures' })]))).toEqual([
      'deniedSource',
    ]);
    expect(run(pack([entry({ author: 'inkarnate' })]))).toEqual(['deniedSource']);
    expect(run(pack([entry({ license: 'CC-BY-SA-4.0' })]))).toEqual(['forbiddenLicense']);
  });

  it('requires a real permissionRef for written-permission', () => {
    const e = entry({ license: 'written-permission' });
    expect(run(pack([e]))).toEqual(['missingPermissionRef']);
    expect(run(pack([{ ...e, permissionRef: 'x.md' }]))).toEqual(['permissionRefNotFound']);
    expect(run(pack([{ ...e, permissionRef: 'x.md', commercialUse: false }]), ['x.md'])).toEqual(
      [],
    );
  });

  it('requires a manifest and a license file per pack', () => {
    expect(run({ 'p/a.png': '' })).toContain('noManifest');
    expect(run({ 'p/a.png': '' })).toContain('noLicenseFile');
    expect(run(pack([entry()], { 'p/license.md': '' }))).toEqual([]);
    const t = pack([entry()]);
    delete t['p/LICENSE.txt'];
    expect(run(t)).toEqual(['noLicenseFile']);
  });

  it('reports readably', () => {
    const issues = validateContent({
      files: ['p/a.png'],
      readText: () => '',
      permissionExists: () => false,
    });
    expect(formatReport(issues)).toMatch(/problem\(s\)/);
    expect(formatReport([])).toMatch(/valid/);
  });
});

describe('data folders', () => {
  it('content/names is not treated as an asset pack, other folders still are', () => {
    const ok = validateContent({
      files: ['names/nordic.json'],
      readText: () => '{}',
      permissionExists: () => false,
    });
    expect(ok).toEqual([]);
    const bad = validateContent({
      files: ['other/nordic.json'],
      readText: () => '{}',
      permissionExists: () => false,
    });
    expect(bad.map((i) => i.code)).toContain('noManifest');
  });
});

describe('manifest optional fields', () => {
  it('parses commercialUse, permissionRef and notes', () => {
    const r = parseManifest(
      JSON.stringify([entry({ commercialUse: true, permissionRef: 'x.md', notes: 'n' })]),
      'm',
    );
    expect(r.entries[0]).toMatchObject({ commercialUse: true, permissionRef: 'x.md', notes: 'n' });
  });
});

describe('shipped content/', () => {
  it('is valid', () => {
    const files = import.meta.glob('../../content/**/*', { query: '?url', import: 'default' });
    const texts = import.meta.glob('../../content/**/*.{json,txt,md}', {
      eager: true,
      query: '?raw',
      import: 'default',
    }) as Record<string, string>;
    const rel = (k: string): string => k.replace('../../content/', '');
    const byRel = Object.fromEntries(Object.entries(texts).map(([k, v]) => [rel(k), v]));
    const issues = validateContent({
      files: Object.keys(files).map(rel),
      readText: (p) => byRel[p] ?? '',
      permissionExists: () => false,
    });
    expect(formatReport(issues)).toMatch(/valid/);
  });
});
