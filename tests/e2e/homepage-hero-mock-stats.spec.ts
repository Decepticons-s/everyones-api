import { expect, test } from '@playwright/test'

test('homepage hero illustration does not show unsupported fixed earnings metrics', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'en'))

  await page.goto('/')

  const heroIllustration = page.locator('.lp-hero-illus')
  await expect(heroIllustration).toBeVisible()
  await expect(heroIllustration.locator('.lp-illus-value')).toContainText('Live usage based')
  await expect(heroIllustration).not.toContainText('¥ 84.20')
  await expect(heroIllustration).not.toContainText('+ 12.4%')
})

test('homepage hero illustration does not show fixed sample account or chart data', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'en'))

  await page.goto('/')

  const heroIllustration = page.locator('.lp-hero-illus')
  const howItWorks = page.getByTestId('homepage-how-it-works')
  await expect(heroIllustration.getByTestId('homepage-hero-usage-status')).toHaveText('Usage appears after sessions run')
  await expect(heroIllustration).toContainText('Connected account')
  await expect(heroIllustration.locator('.lp-illus-usage-placeholder')).toHaveCount(0)
  await expect(heroIllustration).not.toContainText('claude-pro-a8f1')
  await expect(howItWorks).not.toContainText('claude-pro-a8f1')
  await expect(heroIllustration.locator('.lp-illus-bar')).toHaveCount(0)
  await expect(heroIllustration.locator('.lp-illus-bar-labels')).toHaveCount(0)
})

test('homepage seller card does not show unsupported typical earnings ranges', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'en'))

  await page.goto('/')

  const sellerCard = page.getByTestId('homepage-seller-card')
  await expect(sellerCard.locator('.lp-earnings-value')).toHaveText(/\S/)
  await expect(sellerCard).not.toContainText('Typical earnings')
  await expect(sellerCard).not.toContainText(/¥\s*38\s*–\s*84/)
})

test('homepage Chinese seller card does not show unsupported typical earnings ranges', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'zh'))

  await page.goto('/')

  const sellerCard = page.getByTestId('homepage-seller-card')
  await expect(sellerCard.locator('.lp-earnings-value')).toHaveText(/\S/)
  await expect(sellerCard).not.toContainText('典型收益')
  await expect(sellerCard).not.toContainText(/¥\s*38\s*–\s*84/)
})

test('homepage buyer card does not show unsupported fixed average pricing claims', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'en'))

  await page.goto('/')

  const buyerCard = page.getByTestId('homepage-buyer-card')
  await expect(buyerCard).toBeVisible()
  await expect(buyerCard).toContainText('Tier-based pool pricing is shown before each request.')
  await expect(buyerCard).not.toContainText(/¥\s*0\.19\s*\/\s*1k/)
  await expect(buyerCard).not.toContainText('half the cost of a monthly plan')
})

test('homepage Chinese buyer card does not show unsupported fixed average pricing claims', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'zh'))

  await page.goto('/')

  const buyerCard = page.getByTestId('homepage-buyer-card')
  await expect(buyerCard).toBeVisible()
  await expect(buyerCard).toContainText('号池价格按档位展示，请求前可见。')
  await expect(buyerCard).not.toContainText(/¥\s*0\.19\s*\/\s*千\s*Token/)
  await expect(buyerCard).not.toContainText('轻度用户成本不及月费一半')
})

test('homepage seller and CTA copy avoids fixed promo claims', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'en'))

  await page.goto('/')

  const sellerCard = page.getByTestId('homepage-seller-card')
  const ctaBand = page.locator('.lp-cta-band')
  await expect(sellerCard).toContainText('Your subscription can work harder.')
  await expect(sellerCard).not.toContainText('$20/month')
  await expect(ctaBand).toContainText('Wallet and settlement terms stay visible before you connect.')
  await expect(ctaBand).not.toContainText('No credit card to start')
  await expect(ctaBand).not.toContainText('First ¥20 of earnings are fee-free')
})

test('homepage Chinese seller and CTA copy avoids fixed promo claims', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'zh'))

  await page.goto('/')

  const sellerCard = page.getByTestId('homepage-seller-card')
  const ctaBand = page.locator('.lp-cta-band')
  await expect(sellerCard).toContainText('你的 AI 订阅，可以更努力地工作。')
  await expect(sellerCard).not.toContainText('¥20/月')
  await expect(ctaBand).toContainText('连接前即可查看钱包与结算规则。')
  await expect(ctaBand).not.toContainText('无需信用卡')
  await expect(ctaBand).not.toContainText('前 ¥20 收益免手续费')
})

test('homepage settlement receipt does not show unsupported fixed settlement metrics', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'en'))

  await page.goto('/')

  const receipt = page.getByTestId('homepage-settlement-receipt')
  await expect(receipt).toBeVisible()
  await expect(receipt).toHaveAttribute('aria-label', 'Usage settlement receipt')
  await expect(page.getByLabel('Sample receipt')).toHaveCount(0)
  await expect(receipt).toContainText('Measured after each request')
  await expect(receipt).toContainText('Settled to seller wallet')
  await expect(receipt).not.toContainText('12,480')
  await expect(receipt).not.toContainText(/¥\s*6\.93/)
  await expect(receipt).not.toContainText(/¥\s*0\.69/)
  await expect(receipt).not.toContainText(/¥\s*6\.24/)
})

test('homepage Chinese settlement receipt does not show unsupported fixed settlement metrics', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'zh'))

  await page.goto('/')

  const receipt = page.getByTestId('homepage-settlement-receipt')
  await expect(receipt).toBeVisible()
  await expect(receipt).toHaveAttribute('aria-label', 'Usage settlement receipt')
  await expect(page.getByLabel('Sample receipt')).toHaveCount(0)
  await expect(receipt).toContainText('每次请求后统计')
  await expect(receipt).toContainText('结算至卖家钱包')
  await expect(receipt).not.toContainText('12,480')
  await expect(receipt).not.toContainText(/¥\s*6\.93/)
  await expect(receipt).not.toContainText(/¥\s*0\.69/)
  await expect(receipt).not.toContainText(/¥\s*6\.24/)
})

test('homepage English local copy avoids outdated location claims', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'en'))

  await page.goto('/')

  await expect(page.locator('.lp-footer-tagline')).toContainText('Built in Hangzhou')
  await expect(page.locator('.lp-footer-tagline')).not.toContainText('Built in Shenzhen and Berlin')
})

test('homepage Chinese local copy avoids outdated location and fee claims', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'zh'))

  await page.goto('/')

  await expect(page.locator('.lp-hero-trust')).toContainText('Token 加密存储 · 随时提现')
  await expect(page.locator('.lp-hero-trust')).not.toContainText('平台抽成 10%')
  await expect(page.locator('.lp-footer-tagline')).toContainText('产品来自杭州')
  await expect(page.locator('.lp-footer-tagline')).not.toContainText('产品来自深圳与柏林')
})

test('homepage does not show unsupported fixed platform fee claims', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'en'))

  await page.goto('/')

  const howItWorks = page.getByTestId('homepage-how-it-works')
  const receipt = page.getByTestId('homepage-settlement-receipt')
  await expect(page.locator('.lp-hero-trust')).toContainText('Tokens stored encrypted · Withdraw any time')
  await expect(page.locator('.lp-hero-trust')).not.toContainText('10% platform fee')
  await expect(howItWorks).toContainText('Platform fees are shown before settlement.')
  await expect(howItWorks).not.toContainText('We take a flat 10% fee, nothing else.')
  await expect(receipt).toContainText('Platform fee')
  await expect(receipt).not.toContainText('Fee (10%)')
})

test('homepage default copy does not show unsupported fixed platform fee claims', async ({ page }) => {
  await page.goto('/')

  const howItWorks = page.getByTestId('homepage-how-it-works')
  const receipt = page.getByTestId('homepage-settlement-receipt')
  await expect(page.locator('.lp-hero-trust')).not.toContainText('10% platform fee')
  await expect(howItWorks).not.toContainText('We take a flat 10% fee, nothing else.')
  await expect(receipt).not.toContainText('Fee (10%)')
})

test('homepage footer does not render inert placeholder links', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'en'))

  await page.goto('/')

  await expect(page.locator('.lp-footer a[href="#"]')).toHaveCount(0)
})

test('homepage Chinese footer does not render inert placeholder links', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'zh'))

  await page.goto('/')

  await expect(page.locator('.lp-footer a[href="#"]')).toHaveCount(0)
})

test('homepage Chinese copy does not show unsupported fixed platform fee claims', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'zh'))

  await page.goto('/')

  const howItWorks = page.getByTestId('homepage-how-it-works')
  const receipt = page.getByTestId('homepage-settlement-receipt')
  await expect(howItWorks).toContainText('平台费用会在结算前展示。')
  await expect(howItWorks).not.toContainText('平台收取固定 10% 手续费，别无其他。')
  await expect(receipt).toContainText('平台手续费')
  await expect(receipt).not.toContainText('手续费（10%）')
})

test('homepage stat strip does not show unsupported fixed platform aggregates', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'en'))

  await page.goto('/')

  const statStrip = page.getByTestId('homepage-stat-strip')
  await expect(statStrip).toBeVisible()
  const statValues = await statStrip.getByTestId('homepage-stat-value').allTextContents()
  expect(statValues.length).toBeGreaterThan(0)
  expect(statValues.every((value) => value.trim().length > 0)).toBe(true)
  await expect(statStrip).not.toContainText('4,820')
  await expect(statStrip).not.toContainText('¥ 1.2M')
  await expect(statStrip).not.toContainText('42k')
  await expect(statStrip).not.toContainText('¥ 0.19')
})

test('homepage Chinese stat strip does not show unsupported fixed platform aggregates', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'zh'))

  await page.goto('/')

  const statStrip = page.getByTestId('homepage-stat-strip')
  await expect(statStrip).toBeVisible()
  const statValues = await statStrip.getByTestId('homepage-stat-value').allTextContents()
  expect(statValues.length).toBeGreaterThan(0)
  expect(statValues.every((value) => value.trim().length > 0)).toBe(true)
  await expect(statStrip).not.toContainText('4,820')
  await expect(statStrip).not.toContainText('¥ 1.2M')
  await expect(statStrip).not.toContainText('42k')
  await expect(statStrip).not.toContainText('¥ 0.19')
})
