import i18n, { type BackendModule } from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './locales/en.json'
import zh from './locales/zh.json'
const localeFiles = import.meta.glob<{ default: Record<string, unknown> }>([
  './locales/*.json',
  '!./locales/en.json',
  '!./locales/zh.json',
])

const localeBackend: BackendModule = {
  type: 'backend',
  init() {},
  read(language, _namespace, callback) {
    const load = localeFiles[`./locales/${language}.json`]
    if (!load) {
      callback(new Error(`Unsupported language: ${language}`), false)
      return
    }
    void load().then(({ default: messages }) => callback(null, messages), (error) => callback(error, false))
  },
}

const savedLang =
  typeof localStorage !== 'undefined' ? localStorage.getItem('ui_language') || 'en' : 'en'

i18n.use(localeBackend).use(initReactI18next).init({
  resources: {
    en: { translation: en },
    zh: { translation: zh },
  },
  partialBundledLanguages: true,
  lng: savedLang,
  fallbackLng: 'en',
  supportedLngs: ['en', 'zh', 'ja', 'ko', 'fr', 'de', 'es', 'pt', 'ru', 'it'],
  interpolation: { escapeValue: false },
})

export default i18n
