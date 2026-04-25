# AI Subscription Quota Marketplace Grounding

Generated: 2026-04-25

## User-provided problem foundation

- Primary supply user: individuals with GPT subscriptions who do not fully use monthly quota.
- Primary demand user: customers who only need occasional usage and do not want a full monthly subscription.
- Current alternatives fail because official API access is inconvenient for general users and relatively expensive; existing relay/API platforms may hide actual model mappings, creating trust and fraud concerns.
- Timing: there is idle subscription capacity, existing customers, and official franchise/authorization.
- Success: monthly transaction volume is the key metric; gross margin must remain healthy.

## Market context

Adjacent categories already exist:

1. OpenAI-compatible proxy/panel products
   - CLIProxyAPI: https://github.com/router-for-me/CLIProxyAPI
   - new-api: https://github.com/QuantumNous/new-api
   - one-api: https://github.com/songquanpeng/one-api
   - LiteLLM: https://github.com/BerriAI/litellm

2. Commercial LLM gateways and governance layers
   - OpenRouter docs: https://openrouter.ai/docs
   - OpenRouter usage accounting: https://openrouter.ai/docs/guides/guides/administration/usage-accounting
   - Portkey virtual keys: https://portkey.ai/docs/product/ai-gateway/virtual-keys
   - Portkey budget/rate enforcement: https://portkey.ai/docs/product/administration/enforce-budget-and-rate-limit

3. API marketplace and monetization references
   - AWS API Gateway usage plans: https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-usage-plans.html
   - AWS Marketplace SaaS API sales: https://docs.aws.amazon.com/apigateway/latest/developerguide/sell-api-as-saas-on-aws-marketplace.html
   - RapidAPI provider analytics: https://docs.rapidapi.com/docs/provider-analytics
   - Kong API monetization: https://konghq.com/solutions/api-monetization
   - Moesif API monetization: https://www.moesif.com/docs/getting-started/api-monetization/

## Key competitor patterns

| Product | Useful pattern | Gap for this product |
|---|---|---|
| CLIProxyAPI | Account-to-API proxy and multi-account routing | Marketplace-grade reconciliation, seller settlement, buyer trust layer |
| new-api | Admin panel, channels, token pricing, recharge, stats | Not centered on transparent third-party capacity exchange |
| one-api | Unified OpenAI-compatible endpoint across providers | Marketplace escrow/fraud workflows generally external |
| LiteLLM Gateway | Routing, fallback, budget/cost tracking | Seller capacity marketplace and payout logic not native |
| OpenRouter | API key management, usage accounting, organization controls | Not peer capacity resale |
| Portkey | Virtual keys, budgets, rate limits, analytics | No seller-side quota marketplace mechanics |
| RapidAPI | Marketplace plans, overage, provider analytics | Not LLM quota-pool-specific |
| AWS API Gateway + Marketplace | API key usage plans and metered billing | Heavyweight; quotas are not hard cost controls alone |
| Kong/Moesif | Monetization, analytics, rate limiting, billing pipeline | Need custom routing and seller settlement layers |

## Technical patterns to reuse

- Control plane/data plane split:
  - Control plane: users, seller accounts, buyer API keys, wallets, pricing, payouts, risk, disputes.
  - Data plane: OpenAI-compatible request path, routing, health checks, metering hooks.
- Key hierarchy:
  - Seller OAuth/account credentials sealed and never exposed.
  - Platform-managed buyer API keys.
  - Optional workspace/project keys for demand-side customers.
- Immutable metering ledger:
  - Per request: buyer key, seller account, model, token counts, latency, status, price, seller payout basis, platform fee, routing reason.
  - Required for billing, refunds, payouts, fraud investigation, transparency reports.
- Routing/quota pool:
  - Weighted scheduling based on remaining sellable quota, health, latency, seller trust score, model capability, and payout/price.
  - Circuit breakers and fallback are required for account failures.
- Transparency and anti-fraud:
  - Buyer-facing usage receipts should show actual model/provider class, billed tokens, price multiplier, and failover events.
  - System should detect spend spikes, key leakage, abnormal seller/account behavior, and model mismatch.

## Local project context

- `/Users/leo/everyones-api` is currently empty.
- No package manifests, docs, source files, Docker files, or existing implementation patterns were found.
- This PRD should assume a greenfield implementation, unless the user later imports a starter project or upstream codebase.

## Initial feasibility assessment

Feasibility: MEDIUM-HIGH for an MVP if scoped to one provider/model family, simple wallet billing, basic seller quota onboarding, and a robust metering ledger.

Main risk: accurate, trustworthy quota accounting and settlement across many seller accounts while keeping buyer API reliability high.

Recommended MVP emphasis: trust and accounting first, routing optimization second.
