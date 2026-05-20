import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'

import { TopBar } from '../../app/components/dashboard/TopBar'

describe('TopBar', () => {
  test('renders a neutral seller account avatar', () => {
    const markup = renderToStaticMarkup(createElement(TopBar, { title: 'Selling', balance: '$24.68', mode: 'seller' }))

    expect(markup).toContain('title="Seller account"')
    expect(markup).toContain('>S</div>')
    expect(markup).not.toContain('Lin Wei')
    expect(markup).not.toContain('LW')
  })

  test('renders a neutral buyer account avatar', () => {
    const markup = renderToStaticMarkup(createElement(TopBar, { title: 'Browse', balance: '$123.45', mode: 'buyer' }))

    expect(markup).toContain('title="Buyer account"')
    expect(markup).toContain('>B</div>')
    expect(markup).not.toContain('Lin Wei')
    expect(markup).not.toContain('LW')
  })
})
