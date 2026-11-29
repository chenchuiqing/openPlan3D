import type { Handle } from '@sveltejs/kit/hooks';
import { isLocale, LOCALE_COOKIE, negotiateLocale } from '$lib/i18n/negotiation';

export const handle: Handle = ({ event, resolve }) => {
  const saved = event.cookies.get(LOCALE_COOKIE);
  event.locals.locale = isLocale(saved) ? saved : negotiateLocale(event.request.headers.get('accept-language'));
  return resolve(event, {
    // Declare the rendered language from the first byte instead of correcting it after hydration.
    transformPageChunk: ({ html }) => html.replace('<html lang="en"', `<html lang="${event.locals.locale}"`),
  });
};
