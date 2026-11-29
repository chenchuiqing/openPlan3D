export type Locale = 'en' | 'pt' | 'zh';

/** Cookie holding an explicit language choice, so the server can render it too. */
export const LOCALE_COOKIE = 'o3d_locale';

export function isLocale(value: unknown): value is Locale {
  return value === 'en' || value === 'pt' || value === 'zh';
}

/** Picks the best supported language from an Accept-Language header, defaulting to English. */
export function negotiateLocale(header: string | null | undefined): Locale {
  if (!header) return 'en';
  const preferences = header.split(',').map((entry) => {
    const [tag = '', ...parameters] = entry.trim().split(';');
    const quality = parameters.map((part) => part.trim()).find((part) => part.startsWith('q='));
    return { base: tag.trim().toLowerCase().split('-')[0], quality: quality ? Number(quality.slice(2)) : 1 };
  });
  // Highest quality first; q=0 means "not acceptable".
  preferences.sort((a, b) => b.quality - a.quality);
  for (const { base, quality } of preferences) {
    if (quality > 0 && isLocale(base)) return base;
  }
  return 'en';
}
