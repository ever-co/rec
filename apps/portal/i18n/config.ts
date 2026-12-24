import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

// Import translations
import arTranslation from './locales/ar.json';
import bgTranslation from './locales/bg.json';
import deTranslation from './locales/de.json';
import enTranslation from './locales/en.json';
import esTranslation from './locales/es.json';
import frTranslation from './locales/fr.json';
import heTranslation from './locales/he.json';
import itTranslation from './locales/it.json';
import nlTranslation from './locales/nl.json';
import plTranslation from './locales/pl.json';
import ptTranslation from './locales/pt.json';
import ruTranslation from './locales/ru.json';
import zhTranslation from './locales/zh.json';
import { languageDetection } from './constants';

let hydrated = false;

/**
 * The server has no reader's language, so its HTML is English. The browser starts in English too:
 * in any other language hydration finds different text and React drops the server's HTML. Until
 * `showReaderLanguage()` runs, the saved choice is neither read nor overwritten.
 */
class ReaderLanguageDetector extends LanguageDetector {
  detect(...args: Parameters<LanguageDetector['detect']>) {
    return hydrated ? super.detect(...args) : 'en';
  }

  cacheUserLanguage(
    ...args: Parameters<LanguageDetector['cacheUserLanguage']>
  ) {
    if (hydrated) super.cacheUserLanguage(...args);
  }
}

// Initialize i18next
i18n
  // Detect user language
  .use(ReaderLanguageDetector)
  // Pass the i18n instance to react-i18next
  .use(initReactI18next)
  // Initialize i18next
  .init({
    resources: {
      en: {
        translation: enTranslation,
      },
      es: {
        translation: esTranslation,
      },
      ar: {
        translation: arTranslation,
      },
      bg: {
        translation: bgTranslation,
      },
      de: {
        translation: deTranslation,
      },
      fr: {
        translation: frTranslation,
      },
      he: {
        translation: heTranslation,
      },
      it: {
        translation: itTranslation,
      },
      nl: {
        translation: nlTranslation,
      },
      pl: {
        translation: plTranslation,
      },
      pt: {
        translation: ptTranslation,
      },
      ru: {
        translation: ruTranslation,
      },
      zh: {
        translation: zhTranslation,
      },
    },
    fallbackLng: 'en',
    detection: languageDetection,
    debug: process.env.NODE_ENV === 'development',
    interpolation: {
      escapeValue: false, // React already safes from XSS
    },
  });

/** Switches to the reader's language, once the page is hydrated. */
export function showReaderLanguage() {
  hydrated = true;
  return i18n.changeLanguage();
}

export default i18n;
