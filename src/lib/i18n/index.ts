import { derived, writable } from 'svelte/store';
import { en } from './locales/en';
import { pt } from './locales/pt';
import { zh } from './locales/zh';
import { isLocale, LOCALE_COOKIE, type Locale } from './negotiation';

export type { Locale } from './negotiation';
export { isLocale } from './negotiation';

export type TranslationKey = keyof typeof en;
const dictionaries: Record<Locale, Record<TranslationKey, string>> = { en, pt, zh };
const preference = writable<Locale>('en');

/** BCP 47 tag for locale-sensitive date and number formatting. */
export function dateLocaleTag(language: Locale): string {
  return language === 'pt' ? 'pt-BR' : language === 'zh' ? 'zh-CN' : 'en';
}

export function translate(language: Locale, key: TranslationKey, variables: Record<string, string | number> = {}): string {
  // Single-pass substitution preserves literal braces in user-provided values.
  return dictionaries[language][key].replace(/\{(\w+)\}/g, (token, name) =>
    Object.hasOwn(variables, name) ? String(variables[name]) : token);
}

/** Activates a locale in the running app without recording it as the user's choice. */
function activate(value: Locale) {
  preference.set(value);
  if (typeof document !== 'undefined') document.documentElement.lang = value;
}

/** Records an explicit choice where both the client and the server can read it. */
function remember(value: Locale) {
  if (typeof document !== 'undefined') document.cookie = `${LOCALE_COOKIE}=${value}; path=/; max-age=31536000; SameSite=Lax`;
  try { localStorage.setItem(LOCALE_COOKIE, value); } catch { /* In-memory choice still works. */ }
}

export const locale = {
  subscribe: preference.subscribe,
  set(value: Locale) {
    if (!isLocale(value)) return;
    activate(value);
    remember(value);
  },
};

/** Applies the locale the server negotiated for this request. Runs during SSR and hydration. */
export function initializeLocale(serverLocale: Locale) {
  if (isLocale(serverLocale)) activate(serverLocale);
}

/** Restores an explicit choice saved by an earlier visit, then makes it readable by SSR. */
export function restoreLocalePreference() {
  let saved: unknown;
  try { saved = localStorage.getItem(LOCALE_COOKIE); } catch { /* Storage can be disabled. */ }
  if (!isLocale(saved)) return;
  activate(saved);
  remember(saved);
}

/** Svelte's $t subscription updates labels without remounting dialogs or inputs. */
export const t = derived(preference, (language) =>
  (key: TranslationKey, variables?: Record<string, string | number>) => translate(language, key, variables));
