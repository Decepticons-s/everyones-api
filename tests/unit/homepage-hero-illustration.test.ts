import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'

import { LandingPage } from '../../app/components/LandingPage'

describe('LandingPage public copy', () => {
  test('renders generic account and usage placeholders instead of fixed sample data', () => {
    const markup = renderToStaticMarkup(createElement(LandingPage))

    expect(markup).toContain('Usage appears after sessions run')
    expect(markup).toContain('Connected account')
    expect(markup).not.toContain('claude-pro-a8f1')
    expect(markup).not.toContain('lp-illus-bar')
    expect(markup).not.toContain('MON')
    expect(markup).not.toContain('SUN')
  })

  test('renders neutral seller and CTA copy instead of fixed promo claims', () => {
    const markup = renderToStaticMarkup(createElement(LandingPage))

    expect(markup).toContain('Your subscription can work harder.')
    expect(markup).toContain('Wallet and settlement terms stay visible before you connect.')
    expect(markup).not.toContain('$20/month')
    expect(markup).not.toContain('No credit card to start')
    expect(markup).not.toContain('First ¥20 of earnings are fee-free')
  })

  test('renders Hangzhou footer copy instead of outdated geography', () => {
    const markup = renderToStaticMarkup(createElement(LandingPage))

    expect(markup).toContain('Built in Hangzhou')
    expect(markup).not.toContain('Built in Shenzhen and Berlin')
  })
})
