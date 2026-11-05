import en from './en.json';

export type Messages = Record<string, string>;

const catalogs: Record<string, Messages> = { en };
let current = 'en';

export function setLanguage(lang: string): void {
  if (!(lang in catalogs)) throw new Error(`Unknown language: ${lang}`);
  current = lang;
}

export function registerLanguage(lang: string, messages: Messages): void {
  catalogs[lang] = messages;
}

/** Look up a UI string. Falls back to English, then to the key itself. */
export function t(key: string, params?: Record<string, string | number>): string {
  const raw = catalogs[current]?.[key] ?? catalogs.en[key] ?? key;
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
    name in params ? String(params[name]) : m,
  );
}
