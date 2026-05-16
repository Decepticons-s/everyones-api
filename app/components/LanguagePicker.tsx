'use client'

import { useState } from 'react'

import { useLanguage } from '../contexts/LanguageContext'
import { type Lang } from '../i18n/translations'

export function LanguagePicker() {
  const { hasStoredPreference, setLang, t } = useLanguage()
  const [leaving, setLeaving] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  // Show when: mounted on client (hasStoredPreference is false on server snapshot),
  // no preference stored yet, and user hasn't dismissed during this session.
  const visible = !hasStoredPreference && !dismissed

  const pick = (lang: Lang) => {
    setLeaving(true)
    setTimeout(() => {
      setLang(lang)
      setDismissed(true)
      setLeaving(false)
    }, 260)
  }

  if (!visible) return null

  return (
    <div
      className={`lp-picker-overlay${leaving ? ' lp-picker-leaving' : ''}`}
      role="dialog"
      aria-modal
      aria-label={t.picker.title}
    >
      <div className="lp-picker-modal">
        <div className="lp-picker-brand">
          Everyone&apos;s <em>API</em>
        </div>
        <h2 className="lp-picker-title">{t.picker.title}</h2>
        <p className="lp-picker-subtitle">{t.picker.subtitle}</p>
        <div className="lp-picker-options">
          <button className="lp-picker-option" onClick={() => pick('en')}>
            <span className="lp-picker-flag" aria-hidden>🇺🇸</span>
            <span className="lp-picker-lang">{t.picker.en}</span>
            <span className="lp-picker-sub">{t.picker.enSub}</span>
          </button>
          <button className="lp-picker-option" onClick={() => pick('zh')}>
            <span className="lp-picker-flag" aria-hidden>🇨🇳</span>
            <span className="lp-picker-lang">{t.picker.zh}</span>
            <span className="lp-picker-sub">{t.picker.zhSub}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
