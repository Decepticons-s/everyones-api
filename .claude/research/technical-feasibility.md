# Technical Feasibility: AI Subscription Quota Marketplace

Generated: 2026-04-25

## Verdict

Feasibility: MEDIUM-HIGH for an MVP, if scoped tightly.

Recommended MVP constraints:
- Web-only control plane.
- OpenAI-compatible API gateway.
- Limited model/provider surface at launch.
- Streaming support is required in v1.
- Payment options can start with 易支付 and/or USDT.
- Deployment should be compatible with an Alibaba Cloud Linux server.
- Manual or semiautomatic supplier withdrawal review.
- Score-based quota routing with circuit breakers, not ML/adaptive optimization in v1.

The hardest engineering areas are supplier account volatility, accurate cost attribution, abuse controls, and operational observability.

## Recommended Architecture

### Components

1. Web App
   - Buyer portal: API keys, usage, invoices/top-ups.
   - Supplier portal: account connection, sellable quota percentage, earnings, withdrawal requests.
   - Admin portal: risk review, disputes, payout approval, account suspension.

2. API Gateway
   - OpenAI-compatible endpoints.
   - Buyer API key authentication.
   - Rate limits and spend caps.
   - Routing engine integration.
   - Usage/billing event emission.

3. Routing Engine
   - Chooses supplier account per request.
   - Enforces quota policy.
   - Uses account health, remaining sellable quota, latency, and failure history.
   - Supports retry/failover and circuit breakers.

4. Supplier Connector Service
   - OAuth/account-link flow inspired by CLIProxyAPI.
   - Encrypted token lifecycle management.
   - Health checks and model capability sync.

5. Billing & Ledger Service
   - Buyer debit, supplier credit, platform fee.
   - Pricing multipliers inspired by new-api.
   - Append-only financial ledger.
   - Adjustment entries instead of mutable balance edits.

6. Analytics/Stats Service
   - Per-key, per-model, per-supplier usage.
   - Latency/error/success-rate metrics.
   - Hourly/daily rollups.

7. Withdrawal Review Module
   - Supplier withdrawal request workflow.
   - Risk checks and manual approval.
   - Payout status and reconciliation notes.

## Data Model Outline

- `users`: buyer, supplier, admin roles.
- `api_keys`: hashed key, owner, scopes, status, last used timestamp.
- `supplier_accounts`: provider, encrypted token refs, status, health score, failure counters.
- `supplier_quota_policies`: sellable percentage, period caps.
- `buyer_pricing_plans`: model pricing and multiplier rules.
- `requests`: buyer key, supplier account, model, token usage, latency, status.
- `usage_events`: append-only metering events.
- `billing_ledger`: buyer debit, supplier credit, platform fee, currency, adjustment refs.
- `withdrawal_requests`: amount, status, reviewer, decision metadata.
- `audit_logs`: admin/security-sensitive actions.
- Redis keys/counters: rate limits, route health cache, short-lived counters.

Financial and metering data should be append-only. Balances should be derived or snapshotted from ledger entries, not manually overwritten.

## Routing Options

| Option | Description | Pros | Cons | Fit |
|---|---|---|---|---|
| Weighted round robin with quota gates | Filter eligible suppliers, then rotate by weights | Simple, predictable | Weak health/latency handling unless weights update often | Early prototype |
| Score-based deterministic routing | Score by remaining sellable quota, health, latency, cost, trust | Balanced and explainable | Requires tuning and observability | Recommended MVP default |
| Least-risk-first | Prioritize healthiest band, then consume quota proportionally | Reliability-first | May underuse available/cheap suppliers | Conservative mode |
| Adaptive/bandit routing | Learns from success, latency, cost rewards | Can optimize over time | Complex, cold-start and observability burden | Post-MVP |

Recommended MVP: score-based routing + circuit breakers + bounded retries.

## Build vs Adopt

### CLIProxyAPI

Source: https://github.com/router-for-me/CLIProxyAPI

Use for inspiration around account-to-API bridging and OAuth/account connection. Avoid a deep fork unless its architecture naturally fits the marketplace ledger/routing model.

### new-api

Source: https://github.com/QuantumNous/new-api

Use for product reference around key management, usage stats, channels, model pricing, and multipliers. Prefer selective concept adoption because this product needs a redesigned UI and a different marketplace trust model.

### LiteLLM

Sources:
- https://github.com/BerriAI/litellm
- https://docs.litellm.ai/

LiteLLM is not a required MVP dependency if CLIProxyAPI already covers the needed model-call/proxy adaptation. Treat LiteLLM only as a fallback research option if CLIProxyAPI cannot satisfy streaming, model compatibility, or provider normalization requirements. It should not own marketplace routing or settlement decisions.

## Key Risks and Mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Supplier account volatility | High | High | Health checks, circuit breakers, fast disable, fallback pools |
| Cost attribution errors | Medium | High | Immutable usage events, idempotency keys, reconciliation jobs |
| Abuse/key leakage | High | High | Key scopes, spend caps, velocity limits, anomaly flags |
| Routing thrash | Medium | Medium | EWMA metrics, cooldown windows, bounded retries |
| Streaming accounting complexity | Medium | Medium | Implement stream lifecycle accounting early or defer streaming in MVP |
| Observability gaps | Medium | High | Request IDs, structured logs, per-hop traces, supplier dashboards |

## Phased Implementation Notes

### Phase 0: Foundation

Goal: prove one end-to-end request can pass through one connected supplier account.

Scope:
- Auth.
- Buyer API key issuance.
- Base data model.
- OpenAI-compatible skeleton endpoint.
- Minimal supplier connect flow.
- Basic request logging.

### Phase 1: Transaction Core

Goal: support reliable multi-supplier requests with correct ledger entries.

Scope:
- Sellable quota percentage.
- Score-based routing.
- Retry/circuit breaker.
- Buyer billing multipliers.
- Supplier earnings ledger.
- Usage dashboard basics.
- Manual withdrawal workflow.

### Phase 2: Closed Beta Hardening

Goal: make the system safe enough for limited paying users.

Scope:
- Rate limits.
- Spend caps.
- Anomaly detection v1.
- Reconciliation jobs.
- Exportable statements.
- Alerts and dashboards.
- UI polish.

### Phase 3: Post-MVP Optimization

Goal: improve scale, quality, and automation after market validation.

Scope:
- Advanced routing optimization.
- Additional model/provider support.
- Partial payout automation.
- Cost/performance tuning.

## Suggested MVP Stack

- Frontend: Next.js.
- Backend: Node/NestJS or FastAPI modular monolith.
- Database: PostgreSQL.
- Cache/rate limits/jobs: Redis.
- Background workers: BullMQ/Celery/RQ equivalent.
- Observability: structured logs, metrics, error tracking.

A modular monolith is preferred for MVP because it lowers operational overhead while keeping future service extraction possible.
