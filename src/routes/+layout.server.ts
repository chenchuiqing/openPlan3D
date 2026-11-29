import type { LayoutServerLoad } from './$types';
import { isLocale, LOCALE_COOKIE } from '$lib/i18n/negotiation';

export const load: LayoutServerLoad = ({ cookies, locals, setHeaders }) => {
  // The HTML differs per language, so shared caches must key on both headers.
  setHeaders({ vary: 'Accept-Language, Cookie' });
  const saved = cookies.get(LOCALE_COOKIE);
  return { locale: isLocale(saved) ? saved : locals.locale };
};
