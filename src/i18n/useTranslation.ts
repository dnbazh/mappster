import { useCallback } from 'react';
import type { Locale } from '../types/mapart';
import { useMapartStore } from '../store/useMapartStore';
import { en, type TranslationDict, type TranslationKey } from './en';
import { ru } from './ru';

export type { TranslationDict, TranslationKey };

export type TranslationVars = Record<string, string | number>;

const DICTIONARIES: Record<Locale, TranslationDict> = {
  en,
  ru,
};

/**
 * Translate a strongly typed i18n key with optional `{var}` placeholder interpolation.
 */
export function translate(
  locale: Locale,
  key: TranslationKey,
  vars?: TranslationVars,
): string {
  const dict = DICTIONARIES[locale] ?? en;
  const template = dict[key] ?? en[key] ?? key;
  if (!vars) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (match, token: string) => {
    const value = vars[token];
    return value !== undefined ? String(value) : match;
  });
}

export function useTranslation(): {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: TranslationKey, vars?: TranslationVars) => string;
} {
  const locale = useMapartStore((s) => s.locale);
  const setLocale = useMapartStore((s) => s.setLocale);

  const t = useCallback(
    (key: TranslationKey, vars?: TranslationVars) => translate(locale, key, vars),
    [locale],
  );

  return { locale, setLocale, t };
}
