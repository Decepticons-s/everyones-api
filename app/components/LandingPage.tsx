'use client'

import Link from 'next/link'

import { useLanguage } from '../contexts/LanguageContext'
import { LanguagePicker } from './LanguagePicker'

const BAR_HEIGHTS = [0.30, 0.50, 0.40, 0.70, 0.55, 0.85, 1.00] as const
const BAR_DAYS    = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const

const PROVIDER_DOTS: Record<string, string> = {
  'Claude Pro':  'var(--void-300)',
  'GPT Plus':    'var(--sage-500)',
  'Gemini':      'var(--tide-500)',
  'Perplexity':  'var(--ember-300)',
}

function HeroIllustration() {
  return (
    <div className="lp-hero-illus" aria-hidden>
      {/* Crescent watermark — bottom-right, behind content */}
      <div className="lp-hero-illus-crescent">
        <svg width="280" height="280" viewBox="0 0 400 400" fill="none">
          <circle cx="180" cy="200" r="160" fill="currentColor" />
          <circle cx="250" cy="160" r="150" fill="var(--surface-base-dark)" />
        </svg>
      </div>

      <div className="lp-hero-illus-content">
        {/* Window chrome dots */}
        <div className="lp-illus-window-dots">
          <div className="lp-illus-dot" />
          <div className="lp-illus-dot" />
          <div className="lp-illus-dot" />
        </div>

        <div className="lp-illus-label">Seller earnings</div>
        <div className="lp-illus-value">
          <span>Live usage based</span>
        </div>

        {/* Mini bar chart */}
        <div className="lp-illus-bars">
          {BAR_HEIGHTS.map((h, i) => (
            <div
              key={i}
              className={`lp-illus-bar${i === BAR_HEIGHTS.length - 1 ? ' lp-illus-bar-active' : ''}`}
              style={{ height: `${h * 100}%` }}
            />
          ))}
        </div>
        <div className="lp-illus-bar-labels">
          {BAR_DAYS.map((d) => <span key={d}>{d}</span>)}
        </div>

        {/* Connected account row */}
        <div className="lp-illus-account">
          <div className="lp-illus-account-avatar" />
          <div>
            <div className="lp-illus-account-name">Claude Pro</div>
            <div className="lp-illus-account-id">claude-pro-a8f1</div>
          </div>
          <div className="lp-illus-account-pill">
            <div className="lp-illus-pill-dot" />
            active
          </div>
        </div>
      </div>
    </div>
  )
}

export function LandingPage() {
  const { t, lang, setLang } = useLanguage()

  return (
    <>
      <LanguagePicker />

      <div className="lp-main">
        {/* ── Navigation ──────────────────────────────────── */}
        <nav className="lp-nav">
          <div className="lp-nav-inner">
            <Link href="/" className="lp-nav-brand">
              <div className="lp-nav-brand-mark">M</div>
              <span className="lp-nav-brand-name">MoonDock</span>
            </Link>

            <div className="lp-nav-spacer" />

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
          </div>
        </nav>

        {/* ── Hero ────────────────────────────────────────── */}
        <section className="lp-hero">
          <div className="lp-hero-bg" />
          <div className="lp-hero-starfield" />

          <div className="lp-shell-wide" style={{ position: 'relative' }}>
            <div className="lp-hero-grid">
              {/* Left: copy */}
              <div>
                <div className="lp-eyebrow">{t.hero.eyebrow}</div>
                <h1 className="lp-headline">
                  {t.hero.headline1}<br />
                  <span className="lp-headline-em">{t.hero.headline2}</span>
                </h1>
                <p className="lp-hero-sub">{t.hero.sub}</p>

                <div className="lp-hero-actions">
                  <Link href="/register" className="lp-btn lp-btn-primary lp-btn-lg">
                    {t.hero.ctaBuyer}
                  </Link>
                  <Link href="/register" className="lp-btn lp-btn-ghost lp-btn-lg">
                    {t.hero.ctaSupplier}
                  </Link>
                </div>

                <div className="lp-hero-trust">
                  <div className="lp-hero-trust-dot" />
                  {t.hero.trustLine}
                </div>
              </div>

              {/* Right: illustration card */}
              <HeroIllustration />
            </div>

            {/* Stat strip */}
            <div className="lp-stats" role="list" aria-label="Platform highlights" data-testid="homepage-stat-strip">
              {t.stats.map(({ value, label }) => (
                <div key={label} className="lp-stat" role="listitem">
                  <div className="lp-stat-value" data-testid="homepage-stat-value">{value}</div>
                  <div className="lp-stat-label">{label}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── Dual Path ───────────────────────────────────── */}
        <section className="lp-section">
          <div className="lp-shell">
            <div className="lp-section-header" style={{ textAlign: 'center' }}>
              <div className="lp-eyebrow" style={{ justifyContent: 'center' }}>
                {t.dualPath.eyebrow}
              </div>
              <h2 className="lp-section-title">{t.dualPath.title}</h2>
              <p className="lp-section-lead" style={{ margin: '16px auto 0' }}>
                {t.dualPath.lead}
              </p>
            </div>

            <div className="lp-dual-grid">
              {/* Seller card — light */}
              <div className="lp-path-card" data-testid="homepage-seller-card">
                <div className="lp-role-tag lp-role-tag-seller">{t.dualPath.seller.tag}</div>
                <h3>{t.dualPath.seller.headline}</h3>
                <p className="lp-path-card-desc">{t.dualPath.seller.desc}</p>
                <ul className="lp-path-card-list">
                  {t.dualPath.seller.items.map((item) => (
                    <li key={item}>
                      <div className="lp-path-check" aria-hidden />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
                <Link href="/register" className="lp-btn lp-btn-dark">
                  {t.dualPath.seller.cta}
                </Link>

                <div className="lp-earnings-box">
                  <div className="lp-earnings-label">{t.dualPath.seller.earningsLabel}</div>
                  <div className="lp-earnings-value">
                    {t.dualPath.seller.earningsValue}
                    <span className="lp-earnings-per">{t.dualPath.seller.earningsPer}</span>
                  </div>
                </div>
              </div>

              {/* Buyer card — dark */}
              <div className="lp-path-card lp-path-card-dark" data-testid="homepage-buyer-card">
                <div className="lp-path-card-crescent" aria-hidden>
                  <svg width="200" height="200" viewBox="0 0 400 400" fill="none">
                    <circle cx="180" cy="200" r="160" fill="currentColor" />
                    <circle cx="250" cy="160" r="150" fill="var(--surface-base-dark)" />
                  </svg>
                </div>
                <div className="lp-path-card-inner">
                  <div className="lp-role-tag lp-role-tag-buyer">{t.dualPath.buyer.tag}</div>
                  <h3>{t.dualPath.buyer.headline}</h3>
                  <p className="lp-path-card-desc">{t.dualPath.buyer.desc}</p>
                  <ul className="lp-path-card-list">
                    {t.dualPath.buyer.items.map((item) => (
                      <li key={item}>
                        <div className="lp-path-check" aria-hidden />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                  <Link href="/register" className="lp-btn lp-btn-primary">
                    {t.dualPath.buyer.cta}
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── How It Works ────────────────────────────────── */}
        <section className="lp-how" data-testid="homepage-how-it-works">
          <div className="lp-shell">
            <div className="lp-how-lead-row">
              <div>
                <div className="lp-eyebrow">{t.howItWorks.eyebrow}</div>
                <h2 className="lp-section-title">{t.howItWorks.title}</h2>
              </div>
              <p className="lp-how-note">{t.howItWorks.note}</p>
            </div>

            <div className="lp-steps-grid">
              {/* Step 1 */}
              <div className="lp-step">
                <div className="lp-step-num">01 · {t.howItWorks.s1.tag}</div>
                <h4>{t.howItWorks.s1.title}</h4>
                <p className="lp-step-body">{t.howItWorks.s1.body}</p>
                <div className="lp-step-callout" aria-label="CLI example">
                  <span style={{ color: 'var(--fg-3)' }}>$ </span>
                  moondock connect --provider claude-pro<br />
                  <span style={{ color: 'var(--sage-500)' }}>✓</span>
                  {' '}account <strong>claude-pro-a8f1</strong> active
                </div>
              </div>

              {/* Step 2 */}
              <div className="lp-step">
                <div className="lp-step-num">02 · {t.howItWorks.s2.tag}</div>
                <h4>{t.howItWorks.s2.title}</h4>
                <p className="lp-step-body">{t.howItWorks.s2.body}</p>
                <div className="lp-step-providers" aria-label="Supported providers">
                  {Object.entries(PROVIDER_DOTS).map(([name, color]) => (
                    <span key={name} className="lp-provider-chip">
                      <span className="lp-provider-dot" style={{ background: color }} />
                      {name}
                    </span>
                  ))}
                </div>
              </div>

              {/* Step 3 */}
              <div className="lp-step">
                <div className="lp-step-num">03 · {t.howItWorks.s3.tag}</div>
                <h4>{t.howItWorks.s3.title}</h4>
                <p className="lp-step-body">{t.howItWorks.s3.body}</p>
                <div className="lp-step-receipt" aria-label="Sample receipt" data-testid="homepage-sample-receipt">
                  <div className="lp-step-receipt-row">
                    <span className="lp-step-receipt-label">{t.howItWorks.receipt.tokens}</span>
                    <span className="lp-step-receipt-val">{t.howItWorks.receipt.tokensValue}</span>
                  </div>
                  <div className="lp-step-receipt-row">
                    <span className="lp-step-receipt-label">{t.howItWorks.receipt.buyerPaid}</span>
                    <span className="lp-step-receipt-val">{t.howItWorks.receipt.buyerPaidValue}</span>
                  </div>
                  <div className="lp-step-receipt-row">
                    <span className="lp-step-receipt-label">{t.howItWorks.receipt.fee}</span>
                    <span className="lp-step-receipt-val-dim">{t.howItWorks.receipt.feeValue}</span>
                  </div>
                  <hr className="lp-step-receipt-hr" />
                  <div className="lp-step-receipt-row">
                    <span style={{ fontWeight: 600, color: 'var(--fg-1)' }}>
                      {t.howItWorks.receipt.youEarn}
                    </span>
                    <span className="lp-step-receipt-val-pos">{t.howItWorks.receipt.youEarnValue}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Features ────────────────────────────────────── */}
        <section className="lp-features">
          <div className="lp-shell">
            <div className="lp-section-header">
              <div className="lp-eyebrow">{t.features.eyebrow}</div>
              <h2 className="lp-section-title">{t.features.title}</h2>
            </div>
            <div className="lp-features-grid">
              {t.features.items.map(({ icon, title, body }) => (
                <div key={title} className="lp-feature-card">
                  <div className="lp-feature-icon" aria-hidden>{icon}</div>
                  <h3 className="lp-feature-title">{title}</h3>
                  <p className="lp-feature-body">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── CTA Band ────────────────────────────────────── */}
        <section className="lp-cta-band">
          <div className="lp-shell lp-cta-inner">
            <div className="lp-cta-eyebrow">{t.ctaBand.eyebrow}</div>
            <h2 className="lp-cta-headline">{t.ctaBand.headline}</h2>
            <p className="lp-cta-sub">{t.ctaBand.sub}</p>
            <div className="lp-cta-actions">
              <Link href="/register" className="lp-btn lp-btn-primary lp-btn-lg">
                {t.ctaBand.primary}
              </Link>
              <Link href="/login" className="lp-btn-outline-light">
                {t.ctaBand.ghost}
              </Link>
            </div>
          </div>
        </section>

        {/* ── Footer ──────────────────────────────────────── */}
        <footer className="lp-footer">
          <div className="lp-shell">
            <div className="lp-footer-inner">
              {/* Brand col */}
              <div>
                <div className="lp-footer-brand-name">
                  <div className="lp-footer-brand-mark">M</div>
                  MoonDock
                </div>
                <p className="lp-footer-tagline">{t.footer.tagline}</p>
              </div>

              {/* Product col */}
              <div>
                <div className="lp-footer-col-title">{t.footer.cols.product.title}</div>
                {t.footer.cols.product.links.map((link) => (
                  <Link key={link.label} href={link.href} className="lp-footer-link">
                    {link.label}
                  </Link>
                ))}
              </div>

              {/* Develop col */}
              <div>
                <div className="lp-footer-col-title">{t.footer.cols.develop.title}</div>
                {t.footer.cols.develop.links.map((link) => (
                  <Link key={link.label} href={link.href} className="lp-footer-link">
                    {link.label}
                  </Link>
                ))}
              </div>

              {/* Company col */}
              <div>
                <div className="lp-footer-col-title">{t.footer.cols.company.title}</div>
                {t.footer.cols.company.links.map((link) => (
                  <Link key={link.label} href={link.href} className="lp-footer-link">
                    {link.label}
                  </Link>
                ))}
              </div>
            </div>

            <div className="lp-footer-bottom">
              <span>{t.footer.copy}</span>
              <span>{t.footer.built}</span>
            </div>
          </div>
        </footer>
      </div>
    </>
  )
}
