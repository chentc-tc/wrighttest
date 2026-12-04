import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import englishMessages from '../../../shared/locales/en.json';
import chineseMessages from '../../../shared/locales/zh-CN.json';
import russianMessages from '../../../shared/locales/ru-RU.json';
import { BACKEND_URL } from '../utils/runtimeConfig';

export type PublicLocale = {
  activeLocale: string;
  messages: Record<string, string>;
};

let activeLocaleRequest: Promise<PublicLocale> | null = null;
const LOCALE_CACHE_KEY = `wt_public_locale:${BACKEND_URL}`;
const builtInMessages: Record<string, Record<string, string>> = { en: englishMessages, 'zh-CN': chineseMessages, 'ru-RU': russianMessages };

function isPublicLocale(value: unknown): value is PublicLocale {
  if (!value || typeof value !== 'object') return false;
  const { activeLocale, messages } = value as Partial<PublicLocale>;
  if (typeof activeLocale !== 'string') return false;
  try {
    if (Intl.getCanonicalLocales(activeLocale)[0] !== activeLocale) return false;
  } catch {
    return false;
  }
  return !!messages && typeof messages === 'object' && !Array.isArray(messages) &&
    Object.entries(messages).every(([key, message]) =>
      !['__proto__', 'prototype', 'constructor'].includes(key) && typeof message === 'string');
}

function readCachedLocale() {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(LOCALE_CACHE_KEY) ?? 'null');
    if (isPublicLocale(value)) return value;
  } catch {
    // The public cache is optional; a failed read must not block startup.
  }
}

function localeBundle(locale: PublicLocale) {
  return { ...builtInMessages[locale.activeLocale], ...locale.messages };
}

const cachedLocale = readCachedLocale();
i18n.on('languageChanged', (locale) => {
  document.documentElement.lang = locale;
});

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: englishMessages },
    'ru-RU': { translation: russianMessages },
    'zh-CN': { translation: chineseMessages },
    ...(cachedLocale ? { [cachedLocale.activeLocale]: { translation: localeBundle(cachedLocale) } } : {})
  },
  lng: cachedLocale?.activeLocale ?? 'zh-CN',
  fallbackLng: 'en',
  load: 'currentOnly',
  keySeparator: false,
  react: { useSuspense: false },
  interpolation: { escapeValue: false },
  returnNull: false
});

export function loadInstanceLocale() {
  if (activeLocaleRequest) return activeLocaleRequest;

  const request = (async () => {
    const response = await fetch(`${BACKEND_URL}/localization/public`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error('Could not load the active interface language');
    const locale: unknown = await response.json();
    if (!isPublicLocale(locale)) throw new Error('Invalid interface language response');

    // Rebuild the active bundle so deleted overrides do not linger in this tab.
    i18n.removeResourceBundle(locale.activeLocale, 'translation');
    i18n.addResourceBundle(locale.activeLocale, 'translation', localeBundle(locale));
    await i18n.changeLanguage(locale.activeLocale);
    try {
      window.localStorage.setItem(LOCALE_CACHE_KEY, JSON.stringify(locale));
    } catch {
      // A failed write must not discard a language that was already loaded.
    }
    return locale;
  })();

  activeLocaleRequest = request;
  void request.then(
    () => { if (activeLocaleRequest === request) activeLocaleRequest = null; },
    () => { if (activeLocaleRequest === request) activeLocaleRequest = null; }
  );
  return request;
}

export default i18n;
