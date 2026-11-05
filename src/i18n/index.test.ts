import { describe, expect, it } from 'vitest';
import { registerLanguage, setLanguage, t } from './index';

describe('t()', () => {
  it('returns the English string for a known key', () => {
    expect(t('app.title')).toBe('Map Creator');
  });

  it('falls back to the key itself when missing', () => {
    expect(t('does.not.exist')).toBe('does.not.exist');
  });

  it('interpolates params and falls back to English in other languages', () => {
    registerLanguage('xx', { 'only.xx': 'Hi {name}' });
    setLanguage('xx');
    expect(t('only.xx', { name: 'Ann' })).toBe('Hi Ann');
    expect(t('app.title')).toBe('Map Creator');
    setLanguage('en');
  });
});
