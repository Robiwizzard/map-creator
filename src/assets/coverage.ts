import type { AssetEntry } from './manifest.ts';

/** One requirement in content/coverage.json (spec §4.4). */
export interface CoverageCheck {
  label: string;
  /** Entry category must be one of these. */
  categories: string[];
  /** At least one of these tags (when given). */
  tagsAny?: string[];
  /** None of these tags. */
  tagsNone?: string[];
  /** entry.biomes must list this biome ("any" does not count). */
  biome?: string;
  /** Needed count. */
  min: number;
  /** Useful upper bound; informational only. */
  max?: number;
}
export interface CoverageRow {
  id: string;
  label: string;
  checks: CoverageCheck[];
}
export interface CoverageSection {
  id: string;
  title: string;
  rows: CoverageRow[];
}
export interface CoverageConfig {
  /** Pack folders (under content/) holding self-made stand-in art. */
  placeholderPacks: string[];
  sections: CoverageSection[];
}

/** A manifest entry plus the pack folder it came from. */
export interface PackedEntry {
  pack: string;
  entry: AssetEntry;
}

export interface CheckResult {
  label: string;
  min: number;
  max?: number;
  count: number;
  /** Matches from non-placeholder packs. */
  real: number;
  ok: boolean;
}
export type ArtState = 'real' | 'placeholder' | 'none';
export interface RowResult {
  id: string;
  label: string;
  checks: CheckResult[];
  ok: boolean;
  /** real: every check met by real art; placeholder: met only with placeholder art; none: MISSING. */
  art: ArtState;
}
export interface SectionResult {
  id: string;
  title: string;
  rows: RowResult[];
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const strs = (v: unknown): string[] | undefined =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : undefined;

/** Parse coverage.json text. Throws an Error with a readable message when malformed. */
export function parseCoverageConfig(text: string): CoverageConfig {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('coverage.json is not valid JSON');
  }
  if (!isObj(data)) throw new Error('coverage.json must be an object');
  const placeholderPacks = data.placeholderPacks === undefined ? [] : strs(data.placeholderPacks);
  if (!placeholderPacks) throw new Error('coverage.json: placeholderPacks must be a string list');
  if (!Array.isArray(data.sections)) throw new Error('coverage.json: sections must be a list');
  const sections = data.sections.map((s, i): CoverageSection => {
    if (
      !isObj(s) ||
      typeof s.id !== 'string' ||
      typeof s.title !== 'string' ||
      !Array.isArray(s.rows)
    )
      throw new Error(`coverage.json: section ${i} needs id, title and rows`);
    const rows = s.rows.map((r, j): CoverageRow => {
      if (
        !isObj(r) ||
        typeof r.id !== 'string' ||
        typeof r.label !== 'string' ||
        !Array.isArray(r.checks)
      )
        throw new Error(`coverage.json: ${s.id} row ${j} needs id, label and checks`);
      const checks = r.checks.map((c): CoverageCheck => {
        const cats = isObj(c) ? strs(c.categories) : undefined;
        if (!isObj(c) || typeof c.label !== 'string' || !cats || typeof c.min !== 'number')
          throw new Error(`coverage.json: ${r.id} has a check without label, categories or min`);
        const tagsAny = strs(c.tagsAny);
        const tagsNone = strs(c.tagsNone);
        return {
          label: c.label,
          categories: cats,
          ...(tagsAny ? { tagsAny } : {}),
          ...(tagsNone ? { tagsNone } : {}),
          ...(typeof c.biome === 'string' ? { biome: c.biome } : {}),
          min: c.min,
          ...(typeof c.max === 'number' ? { max: c.max } : {}),
        };
      });
      return { id: r.id, label: r.label, checks };
    });
    return { id: s.id, title: s.title, rows };
  });
  return { placeholderPacks, sections };
}

function matches(c: CoverageCheck, e: AssetEntry): boolean {
  if (!c.categories.includes(e.category)) return false;
  if (c.biome && !e.biomes.includes(c.biome)) return false;
  if (c.tagsAny && !c.tagsAny.some((t) => e.tags.includes(t))) return false;
  if (c.tagsNone && c.tagsNone.some((t) => e.tags.includes(t))) return false;
  return true;
}

/** Compare the shipped library with the config. */
export function computeCoverage(config: CoverageConfig, library: PackedEntry[]): SectionResult[] {
  const placeholder = new Set(config.placeholderPacks);
  return config.sections.map((s) => ({
    id: s.id,
    title: s.title,
    rows: s.rows.map((r): RowResult => {
      const checks = r.checks.map((c): CheckResult => {
        const hits = library.filter((p) => matches(c, p.entry));
        const real = hits.filter((p) => !placeholder.has(p.pack)).length;
        return {
          label: c.label,
          min: c.min,
          ...(c.max !== undefined ? { max: c.max } : {}),
          count: hits.length,
          real,
          ok: hits.length >= c.min,
        };
      });
      const ok = checks.every((c) => c.ok);
      const allReal = checks.every((c) => c.real >= c.min);
      return {
        id: r.id,
        label: r.label,
        checks,
        ok,
        art: !ok ? 'none' : allReal ? 'real' : 'placeholder',
      };
    }),
  }));
}

const need = (c: CheckResult): string => (c.max !== undefined ? `${c.min}-${c.max}` : `${c.min}+`);

/** Markdown report: one table per section, OK / MISSING per row. */
export function formatCoverageReport(results: SectionResult[]): string {
  const lines = [
    '# Asset coverage (spec 4.4)',
    '',
    'Generated by `npm run asset-coverage`. Do not edit by hand.',
    '',
    'Each check cell shows `found (real)`: `found` counts all shipped assets that match, `real` excludes',
    'self-made placeholder packs. A trailing `!` marks a check below its minimum. A row is OK when every',
    'check reaches its minimum; its Art column says whether that holds with real art (`real`) or only',
    'with placeholders (`placeholder`).',
    '',
  ];
  const all = results.flatMap((s) => s.rows);
  const count = (f: (r: RowResult) => boolean): number => all.filter(f).length;
  lines.push(
    `Summary: ${count((r) => r.ok)} of ${all.length} rows OK, ${count((r) => r.art === 'real')} with real art, ` +
      `${count((r) => r.art === 'placeholder')} placeholder-only, ${count((r) => !r.ok)} MISSING.`,
    '',
  );
  for (const s of results) {
    lines.push(`## ${s.title}`, '');
    const checks = s.rows.flatMap((r) => r.checks);
    const labels = [...new Set(checks.map((c) => c.label))];
    const head = labels.map((l) => `${l} (need ${need(checks.find((x) => x.label === l)!)})`);
    lines.push(`| Row | ${head.join(' | ')} | Status | Art |`);
    lines.push(`|---|${labels.map(() => '---').join('|')}|---|---|`);
    for (const r of s.rows) {
      const cells = labels.map((l) => {
        const c = r.checks.find((x) => x.label === l);
        return c ? `${c.count} (${c.real})${c.ok ? '' : ' !'}` : 'n/a';
      });
      const art = r.art === 'none' ? '-' : r.art;
      lines.push(`| ${r.label} | ${cells.join(' | ')} | ${r.ok ? 'OK' : 'MISSING'} | ${art} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
