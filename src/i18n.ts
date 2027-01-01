import { useEffect, useState } from 'react';
import { GENERATED_LANGUAGES, GENERATED_TRANSLATIONS } from './i18n.generated';

export type Language = string;

export const LANGUAGES: { code: Language; label: string }[] = GENERATED_LANGUAGES;

const RTL_LANGUAGES = new Set(['ar', 'he', 'fa', 'ur', 'yi', 'ps', 'ckb', 'ug']);

const STORAGE_KEY = 'ryz_language_v1';

function loadLanguage(): Language {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && LANGUAGES.some((lang) => lang.code === saved)) return saved;
  } catch {}
  return 'en';
}

export function isRtlLanguage(lang: Language): boolean {
  return RTL_LANGUAGES.has(lang);
}

export function applyDocumentLanguage(lang: Language) {
  try {
    document.documentElement.lang = lang;
    document.documentElement.dir = isRtlLanguage(lang) ? 'rtl' : 'ltr';
  } catch {}
}

let currentLanguage: Language = loadLanguage();
applyDocumentLanguage(currentLanguage);

export function getLanguage(): Language {
  return currentLanguage;
}

export function setLanguage(lang: Language) {
  currentLanguage = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {}
  applyDocumentLanguage(lang);
  window.dispatchEvent(new CustomEvent('ryz-language-change'));
}

export function t(key: string, vars?: Record<string, string | number>): string {
  let text = key;
  if (currentLanguage !== 'en') {
    text = GENERATED_TRANSLATIONS[currentLanguage]?.[key] ?? key;
  }
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replace(new RegExp(`\\{${name}\\}`, 'g'), String(value));
    }
  }
  return text;
}

export function useI18n() {
  const [lang, setLangState] = useState<Language>(currentLanguage);
  useEffect(() => {
    setLangState(currentLanguage);
  }, []);
  useEffect(() => {
    const handler = () => setLangState(currentLanguage);
    window.addEventListener('ryz-language-change', handler);
    return () => window.removeEventListener('ryz-language-change', handler);
  }, []);
  return {
    lang,
    setLanguage: (next: Language) => {
      setLanguage(next);
      setLangState(next);
    },
    t,
  };
}
