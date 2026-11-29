import { afterEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { dateLocaleTag, initializeLocale, locale, restoreLocalePreference, t, translate, type Locale } from '../src/lib/i18n';
import { negotiateLocale } from '../src/lib/i18n/negotiation';
import { en } from '../src/lib/i18n/locales/en';
import { pt } from '../src/lib/i18n/locales/pt';
import { zh } from '../src/lib/i18n/locales/zh';

afterEach(() => { vi.unstubAllGlobals(); locale.set('en'); });

describe('locale preferences', () => {
  it('preserves user content and substitutes numbers without recursively translating values', () => {
    expect(translate('pt', 'floors.elevation', { name: 'My {value} floor' })).toBe('Elevação de My {value} floor (cm)');
    expect(translate('pt', 'floors.default', { value: 125.5 })).toBe('Usar padrão (125.5 cm)');
    expect(translate('en', 'floors.default', { value: 125.5 })).toBe('Use default (125.5 cm)');
    expect(translate('zh', 'floors.elevation', { name: 'My {value} floor' })).toBe('My {value} floor 标高 (cm)');
    expect(translate('zh', 'floors.default', { value: 125.5 })).toBe('使用默认值 (125.5 cm)');
  });
  it('keeps dictionary keys and substitution tokens in agreement', () => {
    expect(Object.keys(pt).sort()).toEqual(Object.keys(en).sort());
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(pt[key].trim()).not.toBe('');
      expect(pt[key].match(/\{\w+\}/g) ?? []).toEqual(en[key].match(/\{\w+\}/g) ?? []);
      expect(zh[key].trim()).not.toBe('');
      expect(zh[key].match(/\{\w+\}/g) ?? []).toEqual(en[key].match(/\{\w+\}/g) ?? []);
    }
  });
  it('updates subscribed text, persists the choice and sets document language', () => {
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { setItem });
    vi.stubGlobal('document', { documentElement: { lang: 'en' } });
    const values: string[] = [];
    const unsubscribe = t.subscribe((translate) => values.push(translate('settings.title')));
    locale.set('pt');
    unsubscribe();
    expect(values).toEqual(['Settings', 'Configurações']);
    expect(setItem).toHaveBeenCalledWith('o3d_locale', 'pt');
    expect(document.cookie).toContain('o3d_locale=pt');
    expect(document.documentElement.lang).toBe('pt');
    locale.set('zh');
    expect(get(t)('settings.title')).toBe('设置');
    expect(document.cookie).toContain('o3d_locale=zh');
    expect(document.documentElement.lang).toBe('zh');
    expect(setItem).toHaveBeenCalledWith('o3d_locale', 'zh');
  });
  it('adopts the locale the server negotiated for the request', () => {
    vi.stubGlobal('localStorage', { setItem: vi.fn() });
    initializeLocale('zh');
    expect(get(locale)).toBe('zh');
    initializeLocale('pt');
    expect(get(locale)).toBe('pt');
    initializeLocale('fr' as Locale);
    expect(get(locale)).toBe('pt');
  });
  it('restores an explicit stored preference and ignores unknown or absent values', () => {
    const setItem = vi.fn();
    const getItem = vi.fn().mockReturnValue('zh');
    vi.stubGlobal('localStorage', { getItem, setItem });
    restoreLocalePreference();
    expect(get(locale)).toBe('zh');
    getItem.mockReturnValue('pt');
    restoreLocalePreference();
    expect(get(locale)).toBe('pt');
    getItem.mockReturnValue('fr');
    restoreLocalePreference();
    expect(get(locale)).toBe('pt');
    getItem.mockReturnValue(null);
    restoreLocalePreference();
    expect(get(locale)).toBe('pt');
    locale.set('fr' as Locale);
    expect(get(locale)).toBe('pt');
  });
  it('works in memory when storage access throws', () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } });
    expect(() => initializeLocale('en')).not.toThrow();
    expect(() => restoreLocalePreference()).not.toThrow();
    expect(() => locale.set('pt')).not.toThrow();
    expect(get(t)('settings.title')).toBe(translate('pt', 'settings.title'));
    expect(() => locale.set('zh')).not.toThrow();
    expect(get(t)('settings.title')).toBe(translate('zh', 'settings.title'));
  });
  it('maps each locale to its BCP 47 date tag', () => {
    expect(dateLocaleTag('en')).toBe('en');
    expect(dateLocaleTag('pt')).toBe('pt-BR');
    expect(dateLocaleTag('zh')).toBe('zh-CN');
  });
});

describe('server language negotiation', () => {
  it('honours Accept-Language quality order and falls back to English', () => {
    expect(negotiateLocale('zh-CN,zh;q=0.9,en;q=0.8')).toBe('zh');
    expect(negotiateLocale('en-US,en;q=0.9,pt;q=0.8')).toBe('en');
    expect(negotiateLocale('fr-FR,fr;q=0.9,pt-BR;q=0.8')).toBe('pt');
    expect(negotiateLocale('de-DE')).toBe('en');
    expect(negotiateLocale('pt-BR')).toBe('pt');
  });
  it('skips unacceptable, wildcard and malformed entries', () => {
    expect(negotiateLocale('zh;q=0, en;q=0.5')).toBe('en');
    expect(negotiateLocale('*')).toBe('en');
    expect(negotiateLocale('')).toBe('en');
    expect(negotiateLocale(null)).toBe('en');
  });
});
