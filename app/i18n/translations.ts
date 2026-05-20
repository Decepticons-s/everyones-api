export type Lang = 'en' | 'zh'

const en = {
  nav: {
    login:      'Log in',
    signup:     'Open dashboard',
    langSwitch: '中文',
  },
  hero: {
    eyebrow:    'AI subscription marketplace',
    headline1:  'Connect your AI.',
    headline2:  'Earn while it sleeps.',
    sub:        'MoonDock turns idle Claude Pro, ChatGPT Plus and Gemini quota into passive income — and lets anyone tap in for pay-as-you-go AI without a monthly subscription.',
    ctaBuyer:   'Connect your first account',
    ctaSupplier:'Browse accounts',
    trustLine:  'Tokens stored encrypted · Withdraw any time · 10% platform fee',
  },
  stats: [
    { value: 'Live', label: 'Account availability' },
    { value: 'Usage-based', label: 'Seller payouts' },
    { value: 'Session-backed', label: 'Buyer activity' },
    { value: 'Tier-based', label: 'Pool pricing' },
  ],
  dualPath: {
    eyebrow: 'Two sides, one platform',
    title:   'Pick your role. Or run both.',
    lead:    'Sellers park their subscriptions and earn from idle quota. Buyers tap in for short sessions, no monthly commitment. Most people end up doing both.',
    seller: {
      tag:           'For sellers',
      headline:      'Your $20/month, working harder.',
      desc:          "You're already paying for it. Let your unused quota earn while you sleep — without sharing passwords or losing access.",
      items: [
        'Set your price; or let auto-pricing match demand.',
        'Pause any account in one click. You always come first.',
        'Payouts settle daily. Withdraw via Alipay, WeChat, or USDC.',
      ],
      cta:           'Become a seller',
      earningsLabel: 'Seller earnings',
      earningsValue: 'Usage-based earnings',
      earningsPer:   'after sessions settle',
    },
    buyer: {
      tag:      'For buyers',
      headline: 'AI when you need it.\nNot the month you don\'t.',
      desc:     'Pay only for the tokens you use. No subscription, no auto-renewal, no "you forgot to cancel."',
      items: [
        'Top up once, use across Claude · GPT · Gemini · Perplexity.',
        'Tier-based pool pricing is shown before each request.',
        'Session ends, balance stays. No expiration.',
      ],
      cta: 'Open dashboard',
    },
  },
  howItWorks: {
    eyebrow: 'How it works',
    title:   'Three steps. No password sharing.',
    note:    'We never store your provider password. Accounts connect via revocable API tokens; you stay in control.',
    s1: { tag: 'CONNECT', title: 'Add a subscription', body: 'Add a Claude Pro, ChatGPT Plus, Gemini Adv. or Perplexity account using an API token. Set your price per 1k tokens, or let MoonDock auto-price.' },
    s2: { tag: 'MATCH',   title: 'Buyers find your account', body: 'MoonDock routes requests to your account when it has tokens. Match-making prioritises price, latency, and your seller rating.' },
    s3: { tag: 'EARN',    title: 'Get paid daily', body: 'Every session ends with a transparent receipt. Earnings settle to your wallet every 24 h. We take a flat 10% fee, nothing else.' },
    receipt: {
      tokens:         'Tokens used',
      tokensValue:    'Measured after each request',
      buyerPaid:      'Buyer paid',
      buyerPaidValue: 'Charged from buyer wallet',
      fee:            'Fee (10%)',
      feeValue:       'Platform share applied',
      youEarn:        'You earn',
      youEarnValue:   'Settled to seller wallet',
    },
  },
  features: {
    eyebrow: 'Platform capabilities',
    title:   'Built for reliability at every layer',
    items: [
      { icon: '⬡', title: 'OpenAI-compatible',       body: 'Drop in your existing code. Our gateway speaks /v1/chat/completions, /v1/models, streaming SSE — identical to the OpenAI SDK. Zero migration.' },
      { icon: '◎', title: 'Pay per token',            body: 'No monthly subscriptions. Buyers pay exactly for what they use. Wallet-based prepay keeps spend predictable.' },
      { icon: '▲', title: 'Earn on idle quota',       body: 'Got Claude Pro you\'re not fully using? List your surplus. Earn on every token while your subscription sits idle.' },
      { icon: '◈', title: 'Account pool scheduling',  body: 'The platform load-balances across every connected account, so buyers get high throughput without hitting per-account rate limits.' },
      { icon: '◆', title: 'Real-time billing',        body: 'Every token is counted. Buyers see wallet deductions per request; sellers see earnings per call. No surprises at month-end.' },
      { icon: '◉', title: 'Enterprise-grade guards',  body: 'Rate limiting, strict request validation, sanitised error envelopes, and fail-closed design at every layer. Your secrets never leak.' },
    ],
  },
  ctaBand: {
    eyebrow: 'Ready to connect?',
    headline: 'Your dashboard is waiting.',
    sub:      'Five minutes to set up. No credit card to start. First ¥20 of earnings are fee-free.',
    primary:  'Become a seller',
    ghost:    'Browse accounts',
  },
  footer: {
    tagline: 'Share your AI subscriptions. Pay only for what you use. Built in Shenzhen and Berlin.',
    copy:    '© 2026 MOONDOCK INC.',
    built:   'BUILT LIVE',
    cols: {
      product: {
        title: 'Product',
        links: [
          { label: 'For sellers',  href: '/register' },
          { label: 'For buyers',   href: '/register' },
          { label: 'Pricing',      href: '#' },
          { label: 'Changelog',    href: '#' },
          { label: 'Status',       href: '/api/health' },
        ],
      },
      develop: {
        title: 'Develop',
        links: [
          { label: 'API reference',    href: '#' },
          { label: 'SDK · Python',     href: '#' },
          { label: 'SDK · TypeScript', href: '#' },
          { label: 'Gateway docs',     href: '#' },
          { label: 'Open source',      href: '#' },
        ],
      },
      company: {
        title: 'Company',
        links: [
          { label: 'About',                 href: '#' },
          { label: 'Trust & security',      href: '#' },
          { label: 'Provider compatibility',href: '#' },
          { label: 'Terms',                 href: '#' },
          { label: 'Privacy',              href: '#' },
        ],
      },
    },
  },
  picker: {
    title:    'Choose your language',
    subtitle: '选择语言',
    en:       'English',
    zh:       '中文',
    enSub:    'Continue in English',
    zhSub:    '以中文继续',
  },
}

const zh = {
  nav: {
    login:      '登录',
    signup:     '打开控制台',
    langSwitch: 'EN',
  },
  hero: {
    eyebrow:    'AI 订阅共享市场',
    headline1:  '连接你的 AI。',
    headline2:  '让它在闲置时赚钱。',
    sub:        'MoonDock 将闲置的 Claude Pro、ChatGPT Plus、Gemini 配额转化为被动收入——同时让任何人按需付费使用 AI，无需整月订阅。',
    ctaBuyer:   '连接第一个账号',
    ctaSupplier:'浏览可用账号',
    trustLine:  'Token 加密存储 · 随时提现 · 平台抽成 10%',
  },
  stats: [
    { value: '实时', label: '账号可用性' },
    { value: '按用量', label: '卖家收益' },
    { value: '按会话', label: '买家活动' },
    { value: '按档位', label: '号池定价' },
  ],
  dualPath: {
    eyebrow: '供需两侧，一个平台',
    title:   '选择你的角色，或者两者兼得。',
    lead:    '卖家将订阅账号挂载平台，从闲置配额中赚取收益。买家按需使用，无需月度承诺。大多数人最终两者都做。',
    seller: {
      tag:           '面向卖家',
      headline:      '你的 ¥20/月，可以更努力地工作。',
      desc:          '订阅费每月照扣。让你闲置的配额在睡眠时赚钱——无需分享密码，不影响你自己使用。',
      items: [
        '自定义价格，或让平台自动定价匹配需求。',
        '一键暂停任何账号，你始终优先。',
        '每日结算。通过支付宝、微信或 USDC 提现。',
      ],
      cta:           '成为卖家',
      earningsLabel: '卖家收益',
      earningsValue: '按真实用量计算',
      earningsPer:   '会话结算后显示',
    },
    buyer: {
      tag:      '面向买家',
      headline: '用 AI 时付钱。\n不用时不花一分。',
      desc:     '只为实际使用的 Token 付费。无订阅、不自动续费、不会忘记取消。',
      items: [
        '充值一次，覆盖 Claude · GPT · Gemini · Perplexity。',
        '号池价格按档位展示，请求前可见。',
        '会话结束，余额保留。永不过期。',
      ],
      cta: '打开控制台',
    },
  },
  howItWorks: {
    eyebrow: '使用流程',
    title:   '三步完成，无需共享密码。',
    note:    '我们从不存储你的服务商密码。账号通过可撤销的 API Token 连接，你始终掌控一切。',
    s1: { tag: '连接', title: '添加订阅账号', body: '使用 API Token 添加 Claude Pro、ChatGPT Plus、Gemini Adv. 或 Perplexity 账号，设置每千 Token 的价格，或让平台自动定价。' },
    s2: { tag: '匹配', title: '买家找到你的账号', body: 'MoonDock 在你账号有配额时将请求路由至此。撮合算法综合价格、延迟和卖家评级进行优先排序。' },
    s3: { tag: '赚钱', title: '每日结算', body: '每次会话结束后生成透明收据。收益每 24 小时结算至你的钱包。平台收取固定 10% 手续费，别无其他。' },
    receipt: {
      tokens:         '使用 Token 数',
      tokensValue:    '每次请求后统计',
      buyerPaid:      '买家支付',
      buyerPaidValue: '从买家钱包扣减',
      fee:            '手续费（10%）',
      feeValue:       '平台分成已应用',
      youEarn:        '你获得',
      youEarnValue:   '结算至卖家钱包',
    },
  },
  features: {
    eyebrow: '平台能力',
    title:   '每一层都为可靠性而设计',
    items: [
      { icon: '⬡', title: '兼容 OpenAI 协议',  body: '直接替换现有代码。网关支持 /v1/chat/completions、/v1/models、流式 SSE，与 OpenAI SDK 完全一致，零迁移成本。' },
      { icon: '◎', title: '按 Token 计费',     body: '无月订阅，买家只为实际用量付费。预付钱包让消费完全可预测。' },
      { icon: '▲', title: '将闲置配额变现',    body: '有用不完的 Claude Pro？挂出余额，每个被路由的 Token 都为你带来分成。' },
      { icon: '◈', title: '账号池调度',        body: '平台在所有已接入账号间负载均衡，买家获得高吞吐量，不受单账号速率限制影响。' },
      { icon: '◆', title: '实时计费',          body: '每个 Token 都被计入。买家每次请求后看到钱包扣减，卖家每次调用后看到收益入账，月底不再有惊喜。' },
      { icon: '◉', title: '企业级安全防护',    body: '速率限制、严格请求校验、脱敏错误信封，每一层 fail-closed 设计。你的密钥永远不会泄露。' },
    ],
  },
  ctaBand: {
    eyebrow: '准备好了吗？',
    headline: '你的控制台已就绪。',
    sub:      '五分钟完成配置，无需信用卡。前 ¥20 收益免手续费。',
    primary:  '成为卖家',
    ghost:    '浏览可用账号',
  },
  footer: {
    tagline: '共享你的 AI 订阅，只为使用量付费。产品来自深圳与柏林。',
    copy:    '© 2026 MOONDOCK INC.',
    built:   '实时构建',
    cols: {
      product: {
        title: '产品',
        links: [
          { label: '面向卖家',  href: '/register' },
          { label: '面向买家',  href: '/register' },
          { label: '定价',      href: '#' },
          { label: '更新日志',  href: '#' },
          { label: '服务状态',  href: '/api/health' },
        ],
      },
      develop: {
        title: '开发',
        links: [
          { label: 'API 参考文档',    href: '#' },
          { label: 'SDK · Python',     href: '#' },
          { label: 'SDK · TypeScript', href: '#' },
          { label: '网关文档',         href: '#' },
          { label: '开源项目',         href: '#' },
        ],
      },
      company: {
        title: '公司',
        links: [
          { label: '关于我们',     href: '#' },
          { label: '信任与安全',   href: '#' },
          { label: '服务商兼容性', href: '#' },
          { label: '服务条款',     href: '#' },
          { label: '隐私政策',     href: '#' },
        ],
      },
    },
  },
  picker: {
    title:    'Choose your language',
    subtitle: '选择语言',
    en:       'English',
    zh:       '中文',
    enSub:    'Continue in English',
    zhSub:    '以中文继续',
  },
}

export const translations = { en, zh } satisfies Record<Lang, typeof en>
export type T = typeof en
