import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'

import { LandingPage } from '../../app/components/LandingPage'

describe('LandingPage hero illustration', () => {
  test('renders generic account and usage placeholders instead of fixed sample data', () => {
    const markup = renderToStaticMarkup(createElement(LandingPage))

    expect(markup).toContain('Usage appears after sessions run')
    expect(markup).toContain('Connected account')
    expect(markup).not.toContain('claude-pro-a8f1')
    expect(markup).not.toContain('lp-illus-bar')
    expect(markup).not.toContain('MON')
    expect(markup).not.toContain('SUN')
  })
})
