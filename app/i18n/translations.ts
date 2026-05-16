export type Lang = 'en' | 'zh'

const en = {
  nav: {
    login: 'Log in',
    signup: 'Sign up free',
    langSwitch: '中文',
  },
  hero: {
    eyebrow: 'AI Quota Marketplace',
    headline1: 'Your AI budget,',
    headline2: 'finally working harder.',
    sub: 'Buyers get affordable, on-demand AI API access. Suppliers earn from idle subscription quota. One OpenAI-compatible endpoint.',
    ctaBuyer: 'Start using the API →',
    ctaSupplier: 'Sell your quota',
    codeComment: '# Drop-in OpenAI replacement',
  },
  stats: [
    { value: '100%', label: 'OpenAI API Compatible' },
    { value: '2',    label: 'Revenue Roles' },
    { value: '∞',   label: 'Scalable Quota Pool' },
    { value: '0',   label: 'Monthly Subscription' },
  ],
  how: {
    eyebrow: 'How it works',
    title: 'Two sides, one marketplace',
    buyer: {
      badge: 'For Buyers',
      tagline: 'Access AI without subscriptions',
      cta: 'Get my API key',
    },
    supplier: {
      badge: 'For Suppliers',
      tagline: 'Monetize quota you already own',
      cta: 'Start earning',
    },
  },
  stepsBuyer: [
    { n: '01', title: 'Create an account',  body: 'Sign up with email. One account unlocks both buyer and supplier roles.' },
    { n: '02', title: 'Top up your wallet', body: 'Deposit credits. Spend them across any model available in the marketplace.' },
    { n: '03', title: 'Grab your API key', body: 'Your dashboard shows a bearer token ready to plug into any OpenAI SDK.' },
    { n: '04', title: 'Call the API',       body: 'Point to our gateway URL. Stream responses, list models — same as OpenAI, cheaper.' },
  ],
  stepsSupplier: [
    { n: '01', title: 'Create an account',      body: 'Sign up with email. Both roles are available from day one.' },
    { n: '02', title: 'Connect a subscription', body: 'OAuth-link your Claude, ChatGPT, or other AI subscription account.' },
    { n: '03', title: 'Set your price',         body: 'Choose a per-token rate. We handle routing, billing, and payout accounting.' },
    { n: '04', title: 'Earn passively',         body: "Every time a buyer's request routes through your account, credits flow to you." },
  ],
  features: {
    eyebrow: 'Platform capabilities',
    title: 'Built for reliability at every layer',
    items: [
      { icon: '⬡', title: 'OpenAI-Compatible',       body: 'Drop in your existing code. Our gateway speaks /v1/chat/completions, /v1/models, streaming SSE — identical to the OpenAI SDK. Zero migration.',           accent: '#3a7abf' },
      { icon: '◎', title: 'Pay Per Token',            body: 'No monthly subscriptions, no wasted budget. Buyers pay exactly for what they use. Wallet-based prepay keeps spend predictable.',                         accent: '#c8a96e' },
      { icon: '▲', title: 'Earn on Idle Quota',       body: "Got Claude Pro or ChatGPT Plus you're not fully using? List your surplus. Earn a cut on every token while your subscription sits idle.",                 accent: '#6b8c6b' },
      { icon: '◈', title: 'Account Pool Scheduling',  body: 'The platform load-balances across every connected supplier account, so buyers get high throughput without hitting per-account rate limits.',              accent: '#8a5fa0' },
      { icon: '◆', title: 'Real-Time Billing',        body: 'Every token is counted. Buyers see wallet deductions per request; suppliers see earnings per call. No surprises at month-end.',                         accent: '#c85042' },
      { icon: '◉', title: 'Enterprise-Grade Guards',  body: 'Rate limiting, strict request validation, sanitized error envelopes, and fail-closed design at every layer. Your secrets never leak.',                   accent: '#231f20' },
    ],
  },
  value: {
    buyer: {
      eyebrow: 'For developers',
      headline: "Stop paying for subscriptions you don't fully use.",
      body: "Every major AI subscription comes with a usage ceiling. Most users hit maybe 20% of it. The rest is wasted. Everyone's API pools that idle capacity and makes it available to developers who need it — at a fraction of the retail API price.",
      list: [
        'No subscription required — pay per token, spend exactly what you need',
        'OpenAI-compatible — works with LangChain, LlamaIndex, AutoGen, any SDK',
        'Instant access — API key ready in under 60 seconds after signup',
      ],
    },
    supplier: {
      eyebrow: 'For subscription holders',
      headline: 'Turn a fixed cost into a revenue stream.',
      body: "Your Claude Pro or ChatGPT Plus is paid for whether you use it or not. With Everyone's API, you connect your account once and start earning every time a buyer routes through your quota — no maintenance, no infrastructure.",
      list: [
        'Connect via OAuth — your credentials stay with you, never stored in plaintext',
        'Real-time earnings — see revenue credit on every routed token',
        'Full control — disconnect any time, see every call in your dashboard',
      ],
    },
  },
  workspaces: {
    eyebrow: 'Get started',
    title: 'Choose your role',
    roles: [
      { id: 'buyer',    href: '/register', label: 'Buyer',    tagline: 'Consume at scale',    description: 'Get an OpenAI-compatible API key in seconds. Pay only for tokens used — no subscription, no lock-in.',                                                icon: '◈', char: 'B', accent: '#3a7abf' },
      { id: 'supplier', href: '/register', label: 'Supplier', tagline: 'Monetize your quota', description: 'Connect your AI subscription and earn on every token buyers consume. Zero infrastructure, passive income.',                                          icon: '◆', char: 'S', accent: '#c8a96e' },
      { id: 'admin',    href: '/admin',    label: 'Admin',    tagline: 'Control plane',        description: 'Full-spectrum visibility. Monitor flows, manage accounts, and govern every transaction across the marketplace.',                                      icon: '◉', char: 'A', accent: '#231f20' },
    ],
    cta: 'Enter workspace →',
  },
  ctaBand: {
    headline: 'Ready to make every token count?',
    sub: 'Join as a buyer, a supplier, or both. One account, two revenue models.',
    primary: 'Create free account →',
    ghost: 'Already have an account',
  },
  footer: {
    copy: 'AI Quota Marketplace · OpenAI-compatible gateway',
    login: 'Log in',
    signup: 'Sign up',
  },
  picker: {
    title: 'Choose your language',
    subtitle: '选择语言',
    en: 'English',
    zh: '中文',
    enSub: 'Continue in English',
    zhSub: '以中文继续',
  },
}

const zh = {
  nav: {
    login: '登录',
    signup: '免费注册',
    langSwitch: 'EN',
  },
  hero: {
    eyebrow: 'AI 配额交易市场',
    headline1: '让你的 AI 预算，',
    headline2: '真正物尽其用。',
    sub: 'Buyer 按需获取平价 AI API；Supplier 将闲置订阅配额变现。一个兼容 OpenAI 的接入端点，搞定一切。',
    ctaBuyer: '立即接入 API →',
    ctaSupplier: '出售我的配额',
    codeComment: '# 兼容 OpenAI 协议，零迁移成本',
  },
  stats: [
    { value: '100%', label: '兼容 OpenAI API' },
    { value: '2',    label: '收益角色' },
    { value: '∞',   label: '可扩展配额池' },
    { value: '0',   label: '月订阅费' },
  ],
  how: {
    eyebrow: '使用流程',
    title: '供需两侧，共同撮合',
    buyer: {
      badge: '对 Buyer',
      tagline: '无需订阅，即用即付',
      cta: '获取我的 API Key',
    },
    supplier: {
      badge: '对 Supplier',
      tagline: '将已有配额变现',
      cta: '开始赚取收益',
    },
  },
  stepsBuyer: [
    { n: '01', title: '注册账号',   body: '邮箱注册，一个账号同时解锁 Buyer 和 Supplier 两种角色。' },
    { n: '02', title: '充值钱包',   body: '预存余额，在市场中可用的所有模型上消耗。' },
    { n: '03', title: '获取 API Key', body: '控制台展示 Bearer Token，直接插入任何 OpenAI SDK。' },
    { n: '04', title: '调用 API',   body: '将网关地址填入代码，流式返回、模型列表——和 OpenAI 完全一样，价格更低。' },
  ],
  stepsSupplier: [
    { n: '01', title: '注册账号',   body: '邮箱注册，当天即可同时使用两种角色。' },
    { n: '02', title: '连接订阅账号', body: '通过 OAuth 绑定 Claude、ChatGPT 或其他 AI 订阅账号。' },
    { n: '03', title: '设置单价',   body: '选择每 token 的收费标准，路由、计费、结算全由平台处理。' },
    { n: '04', title: '被动赚收益', body: '每当 Buyer 的请求通过你的账号路由，收益实时到账。' },
  ],
  features: {
    eyebrow: '平台能力',
    title: '每一层都为可靠性而设计',
    items: [
      { icon: '⬡', title: '兼容 OpenAI 协议',  body: '直接替换现有代码。我们的网关支持 /v1/chat/completions、/v1/models、流式 SSE——与 OpenAI SDK 完全一致，零迁移成本。',         accent: '#3a7abf' },
      { icon: '◎', title: '按 Token 计费',     body: '没有月订阅，没有浪费的预算。Buyer 只为实际使用的 token 付费，预付钱包让消费完全可预测。',                                   accent: '#c8a96e' },
      { icon: '▲', title: '将闲置配额变现',    body: '有用不完的 Claude Pro 或 ChatGPT Plus？挂出你的余额，每个被路由的 token 都为你带来分成——订阅费照旧，收益额外多。',          accent: '#6b8c6b' },
      { icon: '◈', title: '账号池调度',        body: '平台在所有已接入的 Supplier 账号之间负载均衡，Buyer 可获得高吞吐量，不受单账号速率限制影响。',                               accent: '#8a5fa0' },
      { icon: '◆', title: '实时计费',          body: '每个 token 都被计入。Buyer 每次请求后看到钱包扣减，Supplier 每次调用后看到收益入账，月底不再有惊喜。',                        accent: '#c85042' },
      { icon: '◉', title: '企业级安全防护',    body: '速率限制、严格请求校验、脱敏错误信封，每一层都采用 fail-closed 设计。你的密钥永远不会泄露。',                              accent: '#231f20' },
    ],
  },
  value: {
    buyer: {
      eyebrow: '面向开发者',
      headline: '不要再为用不完的订阅付钱。',
      body: "每个主流 AI 订阅都有用量上限，大多数用户只用了大约 20%，剩下的全都浪费。Everyone's API 汇聚这些闲置容量，以远低于官方 API 的价格提供给真正需要它的开发者。",
      list: [
        '无需订阅——按 token 付费，花多少算多少',
        '兼容 OpenAI——LangChain、LlamaIndex、AutoGen，任意 SDK 均可直接使用',
        '即时接入——注册后 60 秒内即可拿到 API Key',
      ],
    },
    supplier: {
      eyebrow: '面向订阅持有者',
      headline: '将固定成本转化为收益来源。',
      body: "无论你用不用，Claude Pro 或 ChatGPT Plus 的费用每月照扣。通过 Everyone's API，你只需连接一次账号，每当 Buyer 的请求经由你的配额路由，收益就自动累积——无需运维，无需基础设施。",
      list: [
        '通过 OAuth 连接——凭证始终属于你，从不以明文存储',
        '实时收益——每个路由 token 的收入立即可见',
        '完全掌控——随时断开连接，在控制台查看每一笔调用记录',
      ],
    },
  },
  workspaces: {
    eyebrow: '开始使用',
    title: '选择你的角色',
    roles: [
      { id: 'buyer',    href: '/register', label: 'Buyer',    tagline: '按需消费',    description: '秒级获取兼容 OpenAI 的 API Key，只为实际使用的 token 付费——无订阅，无绑定。',                icon: '◈', char: 'B', accent: '#3a7abf' },
      { id: 'supplier', href: '/register', label: 'Supplier', tagline: '将配额变现',  description: '连接你的 AI 订阅账号，每次 Buyer 消耗 token 都为你带来收益。零基础设施，被动收入。',     icon: '◆', char: 'S', accent: '#c8a96e' },
      { id: 'admin',    href: '/admin',    label: 'Admin',    tagline: '控制平面',    description: '全局可见性。监控流量、管理账号，治理市场上的每一笔交易。',                                   icon: '◉', char: 'A', accent: '#231f20' },
    ],
    cta: '进入工作区 →',
  },
  ctaBand: {
    headline: '准备好让每个 token 都物有所值了吗？',
    sub: '以 Buyer、Supplier 或双重身份加入。一个账号，两种盈利模式。',
    primary: '免费创建账号 →',
    ghost: '已有账号，去登录',
  },
  footer: {
    copy: 'AI 配额交易市场 · 兼容 OpenAI 网关',
    login: '登录',
    signup: '注册',
  },
  picker: {
    title: 'Choose your language',
    subtitle: '选择语言',
    en: 'English',
    zh: '中文',
    enSub: 'Continue in English',
    zhSub: '以中文继续',
  },
}

export const translations = { en, zh } satisfies Record<Lang, typeof en>
export type T = typeof en
