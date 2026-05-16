'use client'

import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react'

import { type Lang, translations } from '../i18n/translations'

// ── External language store (localStorage-backed) ─────────────
// useSyncExternalStore is the correct React pattern for external stores.
// getServerSnapshot always returns the SSR default ('en') to avoid hydration mismatch.
const listeners = new Set<() => void>()

// Stable reference required by useSyncExternalStore — must not be recreated on each call.
const SERVER_SNAPSHOT: { lang: Lang; hasPref: boolean } = { lang: 'en', hasPref: false }
const NO_PREF_SNAPSHOT: { lang: Lang; hasPref: boolean } = { lang: 'en', hasPref: false }

function notifyListeners() {
  listeners.forEach((cb) => cb())
}

// Cache last snapshot so React can detect equality by reference, not deep comparison.
let lastSnapshot = SERVER_SNAPSHOT

const langStore = {
  subscribe(callback: () => void) {
    listeners.add(callback)
    return () => listeners.delete(callback)
  },
  getSnapshot(): { lang: Lang; hasPref: boolean } {
    const s = localStorage.getItem('lang')
    if (s === 'zh' || s === 'en') {
      if (lastSnapshot.lang !== s || !lastSnapshot.hasPref) {
        lastSnapshot = { lang: s, hasPref: true }
      }
      return lastSnapshot
    }
    return NO_PREF_SNAPSHOT
  },
  getServerSnapshot(): { lang: Lang; hasPref: boolean } {
    return SERVER_SNAPSHOT
  },
  set(lang: Lang) {
    localStorage.setItem('lang', lang)
    notifyListeners()
  },
}

// ── Context ───────────────────────────────────────────────────

interface LanguageContextValue {
  lang: Lang
  t: typeof translations.en
  hasStoredPreference: boolean
  setLang: (lang: Lang) => void
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'en',
  t: translations.en,
  hasStoredPreference: false,
  setLang: () => {},
})

export function LanguageProvider({ children }: { children: ReactNode }) {
  const { lang, hasPref } = useSyncExternalStore(
    langStore.subscribe,
    langStore.getSnapshot,
    langStore.getServerSnapshot,
  )

  return (
    <LanguageContext.Provider
      value={{
        lang,
        t: translations[lang],
        hasStoredPreference: hasPref,
        setLang: langStore.set,
      }}
    >
      {children}
    </LanguageContext.Provider>
  )
}

export function useLanguage() {
  return useContext(LanguageContext)
}
