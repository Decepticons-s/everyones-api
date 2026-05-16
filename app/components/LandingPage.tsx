'use client'

import Link from 'next/link'
import type { CSSProperties } from 'react'

import { useLanguage } from '../contexts/LanguageContext'
import { LanguagePicker } from './LanguagePicker'

export function LandingPage() {
  const { t, lang, setLang } = useLanguage()

  return (
    <>
      <LanguagePicker />

      <main className="lp-main">
        {/* ── Nav ──────────────────────────────────────── */}
        <nav className="lp-nav">
          <span className="lp-nav-brand">Everyone&apos;s <em>API</em></span>
          <div className="lp-nav-actions">
            <button
              className="lp-lang-toggle"
              onClick={() => setLang(lang === 'en' ? 'zh' : 'en')}
              aria-label="Switch language"
            >
              {t.nav.langSwitch}
            </button>
            <Link href="/login" className="lp-nav-login">{t.nav.login}</Link>
            <Link href="/register" className="lp-nav-cta">{t.nav.signup}</Link>
          </div>
        </nav>

        {/* ── Hero ─────────────────────────────────────── */}
        <section className="lp-hero">
          <span className="lp-hero-watermark" aria-hidden>QUOTA</span>
          <div className="lp-hero-inner">
            <p className="lp-eyebrow">{t.hero.eyebrow}</p>
            <h1 className="lp-headline">
              {t.hero.headline1}<br />
              <span className="lp-headline-em">{t.hero.headline2}</span>
            </h1>
            <p className="lp-hero-sub">{t.hero.sub}</p>
            <div className="lp-hero-actions">
              <Link href="/register" className="lp-btn-primary">{t.hero.ctaBuyer}</Link>
              <Link href="/register" className="lp-btn-ghost">{t.hero.ctaSupplier}</Link>
            </div>
            <div className="lp-hero-code" aria-label="API code preview">
              <span className="lp-code-comment">{t.hero.codeComment}</span>
              <span className="lp-code-line">
                <span className="lp-code-key">base_url</span>
                <span className="lp-code-op"> = </span>
                <span className="lp-code-str">&quot;https://api.everyones.ai/v1&quot;</span>
              </span>
              <span className="lp-code-line">
                <span className="lp-code-key">client</span>
                <span className="lp-code-op"> = </span>
                <span className="lp-code-fn">OpenAI</span>
                <span className="lp-code-punc">(base_url=base_url, api_key=</span>
                <span className="lp-code-str">YOUR_KEY</span>
                <span className="lp-code-punc">)</span>
              </span>
            </div>
          </div>
        </section>

        {/* ── Stats ────────────────────────────────────── */}
        <div className="lp-stats" role="list" aria-label="Platform highlights">
          {t.stats.map(({ value, label }) => (
            <div key={label} className="lp-stat" role="listitem">
              <span className="lp-stat-value">{value}</span>
              <span className="lp-stat-label">{label}</span>
            </div>
          ))}
        </div>

        {/* ── How It Works ─────────────────────────────── */}
        <section className="lp-how">
          <div className="lp-section-inner">
            <div className="lp-section-header">
              <p className="lp-eyebrow">{t.how.eyebrow}</p>
              <h2 className="lp-section-title">{t.how.title}</h2>
            </div>
            <div className="lp-how-grid">
              <div className="lp-how-col">
                <div className="lp-how-col-header" style={{ '--col-accent': '#3a7abf' } as CSSProperties}>
                  <span className="lp-how-role-badge">{t.how.buyer.badge}</span>
                  <p className="lp-how-col-tagline">{t.how.buyer.tagline}</p>
                </div>
                <ol className="lp-steps" aria-label="Buyer steps">
                  {t.stepsBuyer.map((s) => (
                    <li key={s.n} className="lp-step">
                      <span className="lp-step-n" style={{ '--col-accent': '#3a7abf' } as CSSProperties}>{s.n}</span>
                      <div>
                        <p className="lp-step-title">{s.title}</p>
                        <p className="lp-step-body">{s.body}</p>
                      </div>
                    </li>
                  ))}
                </ol>
                <Link href="/register" className="lp-btn-primary lp-btn-block">{t.how.buyer.cta}</Link>
              </div>

              <div className="lp-how-divider" aria-hidden>
                <span className="lp-how-divider-symbol">⇄</span>
              </div>

              <div className="lp-how-col">
                <div className="lp-how-col-header" style={{ '--col-accent': '#c8a96e' } as CSSProperties}>
                  <span className="lp-how-role-badge">{t.how.supplier.badge}</span>
                  <p className="lp-how-col-tagline">{t.how.supplier.tagline}</p>
                </div>
                <ol className="lp-steps" aria-label="Supplier steps">
                  {t.stepsSupplier.map((s) => (
                    <li key={s.n} className="lp-step">
                      <span className="lp-step-n" style={{ '--col-accent': '#c8a96e' } as CSSProperties}>{s.n}</span>
                      <div>
                        <p className="lp-step-title">{s.title}</p>
                        <p className="lp-step-body">{s.body}</p>
                      </div>
                    </li>
                  ))}
                </ol>
                <Link href="/register" className="lp-btn-gold lp-btn-block">{t.how.supplier.cta}</Link>
              </div>
            </div>
          </div>
        </section>

        {/* ── Features ─────────────────────────────────── */}
        <section className="lp-features">
          <div className="lp-section-inner">
            <div className="lp-section-header">
              <p className="lp-eyebrow">{t.features.eyebrow}</p>
              <h2 className="lp-section-title">{t.features.title}</h2>
            </div>
            <div className="lp-features-grid">
              {t.features.items.map((f) => (
                <div
                  key={f.title}
                  className="lp-feature-card"
                  style={{ '--feat-accent': f.accent } as CSSProperties}
                >
                  <span className="lp-feature-icon" aria-hidden>{f.icon}</span>
                  <h3 className="lp-feature-title">{f.title}</h3>
                  <p className="lp-feature-body">{f.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── Value Proposition ────────────────────────── */}
        <section className="lp-value">
          <div className="lp-section-inner">
            <div className="lp-value-grid">
              {([t.value.buyer, t.value.supplier] as const).map((col) => (
                <div key={col.eyebrow} className="lp-value-col">
                  <p className="lp-eyebrow">{col.eyebrow}</p>
                  <h2 className="lp-value-headline">{col.headline}</h2>
                  <p className="lp-value-body">{col.body}</p>
                  <ul className="lp-value-list">
                    {col.list.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── Role Workspaces ──────────────────────────── */}
        <section className="lp-workspaces">
          <div className="lp-section-inner">
            <div className="lp-section-header">
              <p className="lp-eyebrow">{t.workspaces.eyebrow}</p>
              <h2 className="lp-section-title">{t.workspaces.title}</h2>
            </div>
            <nav className="lp-roles-grid" aria-label="Role workspaces">
              {t.workspaces.roles.map((role) => (
                <Link
                  key={role.id}
                  href={role.href}
                  className="lp-role-card"
                  data-role-char={role.char}
                  style={{ '--role-accent': role.accent } as CSSProperties}
                >
                  <div className="lp-role-mark" aria-hidden>{role.icon}</div>
                  <div className="lp-role-body">
                    <p className="lp-role-tagline">{role.tagline}</p>
                    <h3 className="lp-role-name">{role.label}</h3>
                    <p className="lp-role-desc">{role.description}</p>
                  </div>
                  <span className="lp-role-cta" aria-hidden>{t.workspaces.cta}</span>
                </Link>
              ))}
            </nav>
          </div>
        </section>

        {/* ── Final CTA ────────────────────────────────── */}
        <section className="lp-cta-band">
          <div className="lp-cta-inner">
            <h2 className="lp-cta-headline">{t.ctaBand.headline}</h2>
            <p className="lp-cta-sub">{t.ctaBand.sub}</p>
            <div className="lp-cta-actions">
              <Link href="/register" className="lp-btn-primary lp-btn-lg">{t.ctaBand.primary}</Link>
              <Link href="/login" className="lp-btn-ghost lp-btn-lg">{t.ctaBand.ghost}</Link>
            </div>
          </div>
        </section>

        {/* ── Footer ───────────────────────────────────── */}
        <footer className="lp-footer">
          <span className="lp-footer-brand">Everyone&apos;s <em>API</em></span>
          <span className="lp-footer-copy">{t.footer.copy}</span>
          <div className="lp-footer-links">
            <Link href="/login">{t.footer.login}</Link>
            <Link href="/register">{t.footer.signup}</Link>
          </div>
        </footer>
      </main>
    </>
  )
}
