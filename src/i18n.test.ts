import { describe, expect, it } from 'vitest';
import { GENERATED_LANGUAGES, GENERATED_TRANSLATIONS } from './i18n.generated';

describe('generated translations', () => {
  it('ships 100+ languages including Chinese and other major locales', () => {
    expect(GENERATED_LANGUAGES.length).toBeGreaterThanOrEqual(100);
    const codes = new Set(GENERATED_LANGUAGES.map((l) => l.code));
    for (const code of ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'ru', 'de', 'fr', 'es', 'bn', 'ar', 'hi']) {
      expect(codes.has(code)).toBe(true);
    }
  });

  it('has the same complete key set for every translated language', () => {
    const codes = GENERATED_LANGUAGES.map((l) => l.code).filter((code) => code !== 'en');
    const referenceKeys = Object.keys(GENERATED_TRANSLATIONS[codes[0]]).sort();
    expect(referenceKeys.length).toBeGreaterThan(250);
    for (const code of codes) {
      const keys = Object.keys(GENERATED_TRANSLATIONS[code] || {}).sort();
      expect(keys.length, code).toBe(referenceKeys.length);
      expect(keys, code).toEqual(referenceKeys);
    }
  });

  it('preserves every {placeholder} in translated strings', () => {
    const codes = GENERATED_LANGUAGES.map((l) => l.code).filter((code) => code !== 'en');
    const placeholderRegex = /\{[a-zA-Z0-9_]+\}/g;
    for (const code of codes) {
      const dict = GENERATED_TRANSLATIONS[code] || {};
      for (const [key, value] of Object.entries(dict)) {
        const expected = key.match(placeholderRegex) || [];
        for (const token of expected) {
          expect(value.includes(token), `${code}: ${key} missing ${token}`).toBe(true);
        }
      }
    }
  });

  it('contains real localized text, not untranslated fallback copies, for core labels', () => {
    for (const code of ['zh-CN', 'ru', 'bn', 'de', 'fr', 'es', 'ja', 'ar']) {
      const dict = GENERATED_TRANSLATIONS[code];
      expect(dict['Lock Vault'], code).not.toBe('Lock Vault');
      expect(dict['Settings'], code).not.toBe('Settings');
      expect(dict['Add authenticator account'], code).not.toBe('Add authenticator account');
    }
  });
});
