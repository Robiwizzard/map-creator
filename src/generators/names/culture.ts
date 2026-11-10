/** A naming culture: base lists of real-style names the generators learn from. Identified by `id`. */
export interface NameCulture {
  id: string;
  name: string;
  /** How the lists were made (recorded honestly; also in docs/licenses/names.md). */
  method: string;
  license: string;
  person: string[];
  place: string[];
  river: string[];
}

const LIST_KEYS = ['person', 'place', 'river'] as const;
const WORD = /^[\p{L}][\p{L}'-]*$/u;

/** Validate parsed JSON (a shipped file or a user list, ticket 55) into a culture. Throws a readable error. */
export function parseCulture(data: unknown, where = 'culture'): NameCulture {
  if (typeof data !== 'object' || data === null) throw new Error(`${where}: not an object`);
  const o = data as Record<string, unknown>;
  const str = (k: string): string => {
    const v = o[k];
    if (typeof v !== 'string' || !v.trim())
      throw new Error(`${where}: "${k}" must be a non-empty string`);
    return v.trim();
  };
  const lists = {} as Record<(typeof LIST_KEYS)[number], string[]>;
  for (const k of LIST_KEYS) {
    const v = o[k];
    if (!Array.isArray(v) || v.length < 5)
      throw new Error(`${where}: "${k}" needs at least 5 names`);
    const seen = new Set<string>();
    for (const item of v) {
      if (typeof item !== 'string' || !WORD.test(item.trim()))
        throw new Error(`${where}: "${k}" has an invalid name ${JSON.stringify(item)}`);
      seen.add(item.trim());
    }
    lists[k] = [...seen];
  }
  const id = str('id');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id))
    throw new Error(`${where}: id "${id}" must be lowercase letters, digits or hyphens`);
  return { id, name: str('name'), method: str('method'), license: str('license'), ...lists };
}

const shipped = import.meta.glob('../../../content/names/*.json', {
  eager: true,
  import: 'default',
}) as Record<string, unknown>;

const registry = new Map<string, NameCulture>();
for (const [path, data] of Object.entries(shipped)) {
  const c = parseCulture(data, path);
  registry.set(c.id, c);
}

/** Add or replace a culture (custom lists, ticket 55). */
export function registerCulture(culture: NameCulture): void {
  registry.set(culture.id, culture);
}

export function getCulture(id: string): NameCulture {
  const c = registry.get(id);
  if (!c) throw new Error(`Unknown name culture "${id}"`);
  return c;
}

export function listCultureIds(): string[] {
  return [...registry.keys()].sort();
}
