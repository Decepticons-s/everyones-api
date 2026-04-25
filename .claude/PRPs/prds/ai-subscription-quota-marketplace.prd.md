# AI Subscription Quota Marketplace

## Problem Statement

Small and medium customers sometimes need GPT-style API usage but do not want the cost, commitment, or purchasing complexity of a full subscription or official API account. At the same time, individual subscription holders often leave monthly quota unused, creating idle capacity that cannot currently be monetized in a transparent, trusted way.

## Evidence

- User-provided observation: individual subscription holders have unused quota that is otherwise wasted.
- User-provided observation: some demand-side customers only need occasional usage and do not want a full monthly subscription.
- User-provided observation: official API access can be inconvenient and expensive for ordinary users.
- User-provided observation: existing relay API platforms may hide the real model mapping behind their API, creating buyer trust and fraud concerns.
- User-provided context: the user already has some customers and official franchise/authorization for this model.

## Proposed Solution

Build a web-based marketplace and OpenAI-compatible API gateway where authorized subscription holders can connect their accounts, define what percentage of quota they are willing to contribute, and earn revenue when buyer traffic consumes that quota. Demand-side SME customers can top up, generate API keys, call a trusted pay-as-you-go API, and view usage/billing statistics. The platform owns routing, metering, billing, statistics, and manual withdrawal review, with marketplace-grade transparency and an immutable ledger as the core differentiator from generic relay APIs.

## Key Hypothesis

We believe a transparent pay-as-you-go API backed by authorized pooled subscription quota will reduce access cost and trust concerns for SME buyers.
We'll know we're right when monthly transaction volume and gross margin reach target thresholds.

## What We're NOT Building

- Enterprise-grade high-concurrency SLA offering - v1 is an experiment with limited staffing and budget.
- Fully automated scheduled supplier payouts - v1 should use withdrawal requests with manual or semiautomatic admin review.
- Mobile apps - v1 is web-only.
- Complex affiliate/distribution system - not required to validate the core marketplace loop.
- Broad multi-provider model marketplace - v1 should limit provider/model scope until routing, metering, and settlement are proven.
- Compliance/TOS risk analysis as a blocking product constraint - the project has official franchise/authorization.

## Success Metrics

| Metric | Target | How Measured |
|--------|--------|--------------|
| Monthly transaction volume | TBD - needs business target | Sum of paid buyer usage/recharge volume in billing ledger |
| Gross margin | TBD - supplier settlement ratio must be defined | Buyer revenue minus supplier credits/payment costs divided by buyer revenue |
| API request success rate | TBD - suggested closed beta target >= 95% | Successful gateway requests divided by total billable attempts |
| Supplier quota utilization | TBD - needs baseline after beta | Used sellable quota divided by configured sellable quota per period |
| Buyer repeat usage | TBD - needs validation | Number/percentage of buyers with usage in multiple billing periods |

## Open Questions

- [ ] What supplier settlement ratio or formula should be used for v1?
- [ ] Should v1 start with 易支付, USDT, or both?
- [ ] Which exact model/endpoints are included in the first beta?
- [ ] Should the implementation fork/adapt CLIProxyAPI or integrate it as an internal service?
- [ ] What is the minimum acceptable request success rate for closed beta?
- [ ] How should buyer-visible transparency be framed without exposing supplier identities or credentials?
- [ ] What are the initial pricing multipliers and minimum recharge amounts?

---

## Users & Context

**Primary User**
- **Who**: Demand-side small and medium customers who need occasional GPT-style API usage but do not want to buy a full subscription or navigate official API purchasing.
- **Current behavior**: They may buy from relay API platforms, share accounts, use official APIs despite cost/friction, or avoid using API-based workflows.
- **Trigger**: They need a small or intermittent amount of API usage for a project, workflow, automation, or product experiment.
- **Success state**: They can quickly top up, create an API key, call a compatible API, see transparent usage, and trust that the model/service is what was promised.

**Secondary User**
- **Who**: Individual GPT subscription holders with unused quota.
- **Current behavior**: Their unused quota expires or remains idle.
- **Trigger**: They want to monetize unused quota without manually sharing credentials or handling customers.
- **Success state**: They can connect their account, set sellable quota percentage, track earnings, and submit withdrawal requests.

**Job to Be Done**
When I am an SME buyer who occasionally needs GPT-style API usage, I want to buy trusted usage on demand, so I can avoid full subscription/API purchasing cost and complexity.

**Non-Users**
High-concurrency enterprise customers, users requiring contractual SLA guarantees, mobile-first consumers, and customers who need a broad multi-provider model marketplace from day one.

---

## Solution Detail

### Core Capabilities (MoSCoW)

| Priority | Capability | Rationale |
|----------|------------|-----------|
| Must | Buyer account, wallet/top-up, and API key management | Required for any paid API usage loop |
| Must | OpenAI-compatible API gateway with streaming support | Required because buyers should be able to use existing OpenAI SDK-style clients and streaming is a v1 requirement |
| Must | Supplier account connection and sellable quota percentage | Required to create the supply side of the marketplace |
| Must | Multi-supplier quota-aware routing with context/session affinity | Required to avoid overloading one account while preserving buyer conversation context and cache behavior |
| Must | Immutable usage and billing ledger | Required for buyer billing, supplier earnings, platform margin, disputes, and reconciliation |
| Must | Basic buyer/supplier/admin dashboards | Required to operate the marketplace and build trust |
| Must | Manual withdrawal request and admin review workflow | Required to close the supplier revenue loop without full payout automation |
| Should | Buyer-facing usage receipts and transparency views | Important trust differentiator versus opaque relay APIs |
| Should | Rate limits, spend caps, and anomaly flags | Needed for safe closed beta operation |
| Should | Reconciliation exports and daily rollups | Helps finance/admin review and supplier settlement |
| Could | Advanced adaptive routing | Useful after volume exists, but not needed for MVP validation |
| Could | Partial payout automation | Useful later, but manual review is safer for v1 |
| Won't | Enterprise SLA and high-concurrency guarantees | Explicitly out of scope for v1 |
| Won't | Mobile app | Explicitly out of scope for v1 |
| Won't | Complex affiliate/distribution system | Not needed to validate the core transaction loop |

### MVP Scope

The MVP should validate the smallest complete marketplace loop:

1. A supplier connects an authorized subscription account.
2. The supplier sets a sellable quota percentage.
3. A buyer tops up balance and creates an API key.
4. The buyer calls an OpenAI-compatible streaming API endpoint.
5. The gateway routes requests across eligible supplier accounts while preserving context/session affinity where needed.
6. The system records usage, buyer charges, supplier credits, and platform fee in an append-only ledger.
7. Buyer and supplier can view basic statistics.
8. Supplier can submit a withdrawal request for admin review.

### User Flow

**Buyer critical path**
1. Register/login.
2. Top up via selected payment method.
3. Create API key.
4. Copy OpenAI-compatible base URL and key.
5. Send streaming API request.
6. View usage, remaining balance, and billing details.

**Supplier critical path**
1. Register/login.
2. Connect authorized subscription account using the CLIProxyAPI-inspired flow.
3. Set sellable quota percentage.
4. Become eligible for routing after health/capability check.
5. View consumed quota and earnings.
6. Submit withdrawal request.

**Admin critical path**
1. Review supplier account health and risk flags.
2. Configure model pricing/multipliers and platform fee assumptions.
3. Monitor routing, request failures, and ledger events.
4. Review withdrawal requests and record payout decisions.

---

## Technical Approach

**Feasibility**: MEDIUM-HIGH

The MVP is technically feasible if scoped to a greenfield modular monolith, a small model/provider surface, and limited beta traffic. The most important engineering constraint is correctness and trust in streaming request accounting, routing decisions, and supplier settlement records.

**Architecture Notes**
- Use a control-plane/data-plane split inside a modular monolith first.
- Control plane: users, wallets, API keys, supplier accounts, quota policies, pricing, ledgers, dashboards, withdrawal review.
- Data plane: OpenAI-compatible API gateway, streaming proxy, routing engine, rate limiting, request metering.
- Prefer CLIProxyAPI research/adaptation for OAuth/account connection and model-call proxying before adding LiteLLM.
- Treat LiteLLM only as a fallback research option if CLIProxyAPI does not satisfy streaming, model compatibility, or provider normalization needs.
- Use new-api as a product reference for key management, statistics, pricing multipliers, and admin controls, but redesign UI and marketplace trust flows.
- Deploy initially on a Linux server compatible with Alibaba Cloud, with PostgreSQL and Redis.
- Store financial and metering records append-only; apply corrections through adjustment entries.
- Streaming support must include request lifecycle tracking: started, first token, completed, client aborted, upstream failed, retry/fallback, and final accounting state.

**Routing Approach**
- Start with score-based routing plus circuit breakers and bounded retries.
- Candidate filters should include model capability, supplier status, remaining sellable quota, buyer policy, and health state.
- Score should consider remaining sellable quota, supplier health, latency, recent failures, and quota consumption urgency.
- Add session/context affinity so a buyer conversation can stay on the same supplier account when that improves context integrity or cache hit rate.
- Routing should expose a reason code into the usage ledger for auditability.

**Suggested Data Stores**
- PostgreSQL as system of record.
- Redis for rate limits, session affinity cache, health state, short-lived counters, and job queues.
- Optional object storage later for exports/log archives.

**Technical Risks**

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Supplier account volatility | High | Health checks, circuit breakers, fast disable, fallback pools |
| Streaming accounting errors | Medium | Explicit stream lifecycle states, idempotency keys, finalization jobs |
| Context loss across routed accounts | Medium | Conversation/session affinity, cache-aware routing, route stickiness TTLs |
| Poor cache hit rate from over-distribution | Medium | Sticky routing by buyer key/conversation/model, weighted quota drain within affinity groups |
| Supplier settlement ratio uncertainty | High | Start with configurable settlement rules and model scenarios before fixing permanent ratios |
| Abuse/key leakage | High | Key scopes, spend caps, velocity limits, anomaly flags |
| Duplicate billing on retry/fallback | Medium | Request attempt records, idempotent billing finalization, adjustment ledger entries |
| Operational visibility gaps | Medium | Request IDs, structured logs, per-route metrics, admin route/debug views |

---

## Implementation Phases

<!--
  STATUS: pending | in-progress | complete
  PARALLEL: phases that can run concurrently (e.g., "with 3" or "-")
  DEPENDS: phases that must complete first (e.g., "1, 2" or "-")
  PRP: link to generated plan file once created
-->

| # | Phase | Description | Status | Parallel | Depends | PRP Plan |
|---|-------|-------------|--------|----------|---------|----------|
| 1 | Foundation & Repo Bootstrap | Establish greenfield app, data model, auth, roles, deployment baseline, and project conventions | complete | - | - | `.claude/PRPs/reports/ai-subscription-quota-marketplace-phase-1-report.md` |
| 2 | Supplier Connector Spike | Validate CLIProxyAPI-based account connection, proxy calls, streaming behavior, and health checks | pending | with 3 | 1 | - |
| 3 | Buyer Gateway Skeleton | Implement buyer API keys, OpenAI-compatible endpoint shell, request auth, and basic streaming pass-through | pending | with 2 | 1 | - |
| 4 | Routing & Context Affinity | Add quota-aware multi-supplier routing, circuit breakers, retries, and session/cache-aware stickiness | pending | - | 2, 3 | - |
| 5 | Billing Ledger & Pricing | Add wallet/top-up records, pricing multipliers, immutable usage events, buyer debits, supplier credits, platform fee | pending | - | 4 | - |
| 6 | Web Dashboards | Build buyer, supplier, and admin dashboard flows with Claude-inspired visual redesign | pending | with 7 | 5 | - |
| 7 | Payments & Withdrawal Review | Integrate selected payment path and manual supplier withdrawal review workflow | pending | with 6 | 5 | - |
| 8 | Closed Beta Hardening | Add rate limits, spend caps, anomaly flags, reconciliation jobs, alerts, and deployment hardening | pending | - | 6, 7 | - |

### Phase Details

**Phase 1: Foundation & Repo Bootstrap**
- **Goal**: Create the greenfield project foundation needed for controlled MVP development.
- **Scope**: App skeleton, auth model, roles, PostgreSQL schema baseline, Redis setup, configuration, deployment target assumptions, coding/test conventions.
- **Success signal**: A deployable web app shell exists with buyer/supplier/admin roles and database connectivity.

**Phase 2: Supplier Connector Spike**
- **Goal**: Confirm that CLIProxyAPI can support the required supplier account connection, proxying, and streaming needs.
- **Scope**: Explore CLIProxyAPI architecture, validate OAuth/account connection, token lifecycle, model calls, streaming behavior, and health check feasibility.
- **Success signal**: One connected supplier account can complete a streaming model call through the platform prototype, with observable upstream status.

**Phase 3: Buyer Gateway Skeleton**
- **Goal**: Provide the buyer-facing API surface.
- **Scope**: Buyer API key issuance, hashed key storage, OpenAI-compatible endpoint shell, request authentication, request IDs, basic pass-through response handling.
- **Success signal**: A buyer can call the platform using an API key and receive a streaming response through a single supplier route.

**Phase 4: Routing & Context Affinity**
- **Goal**: Route requests across multiple supplier accounts without breaking conversation context or cache behavior.
- **Scope**: Candidate filtering, score-based selection, circuit breakers, bounded retries, route reason codes, session/conversation affinity, cache-aware stickiness TTL.
- **Success signal**: Requests distribute across eligible supplier accounts while preserving sticky routing for the same buyer conversation when configured.

**Phase 5: Billing Ledger & Pricing**
- **Goal**: Make every request financially auditable.
- **Scope**: Usage events, request attempt records, pricing/multiplier config, buyer debit entries, supplier credit entries, platform fee entries, adjustment entries, reconciliation basics.
- **Success signal**: Normal, failed, retried, and client-aborted streaming requests produce correct non-duplicated ledger outcomes.

**Phase 6: Web Dashboards**
- **Goal**: Give each role the minimum UI needed to operate the marketplace.
- **Scope**: Buyer Key/usage/balance pages, supplier quota/earnings/withdrawal pages, admin routing/ledger/payout review pages, UI redesign inspired by Claude's clean official style rather than copying new-api UI.
- **Success signal**: Buyer, supplier, and admin can complete their critical paths without direct database access.

**Phase 7: Payments & Withdrawal Review**
- **Goal**: Close the money movement loop for beta.
- **Scope**: 易支付 and/or USDT decision, top-up records, payment confirmation flow, withdrawal request creation, admin review, payout status tracking.
- **Success signal**: Buyer balance can be credited through the selected payment path and supplier withdrawals can be reviewed and recorded.

**Phase 8: Closed Beta Hardening**
- **Goal**: Prepare for limited paying users.
- **Scope**: Rate limits, spend caps, anomaly flags, key leakage controls, reconciliation jobs, route/error dashboards, alerts, backup/deployment hardening.
- **Success signal**: The system can operate a limited beta with measurable success rate, usage volume, margin, and supplier payout records.

### Parallelism Notes

Phases 2 and 3 can run in parallel after the foundation because supplier integration research and buyer gateway skeleton work are mostly independent. Phases 6 and 7 can run in parallel after the ledger exists because dashboard implementation and payment/withdrawal integration touch different surfaces but share the same financial records. Routing and ledger phases should remain sequential because billing correctness depends on stable request lifecycle semantics.

---

## Decisions Log

| Decision | Choice | Alternatives | Rationale |
|----------|--------|--------------|-----------|
| Primary v1 user | Demand-side SME buyer | Supplier-first, admin-first | Transaction volume depends on buyer demand; user identified SME buyers as v1 priority |
| Product posture | Experimental MVP | Full platform launch | User has no fixed long-term vision yet and wants to test market demand |
| Deployment target | Alibaba Cloud Linux-compatible deployment | Serverless, Kubernetes, managed PaaS | Budget/staff are limited and user expects a Linux cloud server deployment |
| API compatibility | OpenAI-compatible API with streaming | Custom API only, non-streaming MVP | Buyer adoption is easier with existing SDK compatibility, and streaming is required |
| Supplier integration priority | CLIProxyAPI-first research/adaptation | LiteLLM-first, fully custom adapter | CLIProxyAPI likely already covers account-to-API and model-call proxy needs |
| Control panel reference | new-api concepts, redesigned UI | Fork new-api UI directly | User wants similar functionality but a Claude-style redesigned frontend |
| Payout approach | Withdrawal request with manual/semiautomatic review | Scheduled automatic payout | Safer and simpler for v1 financial/risk control |
| Routing strategy | Score-based routing plus circuit breakers and affinity | Pure round-robin, adaptive ML routing | Balances simplicity, quota drain, reliability, and context/cache behavior |
| Financial records | Append-only ledger | Mutable balances only | Needed for auditability, disputes, retries, refunds, and settlement |

---

## Research Summary

**Market Context**
Adjacent products validate demand for OpenAI-compatible proxy panels, virtual API keys, usage statistics, model pricing controls, API monetization, and gateway governance. CLIProxyAPI, new-api, one-api, LiteLLM, OpenRouter, Portkey, RapidAPI, AWS API Gateway/Marketplace, Kong, and Moesif all provide relevant patterns. The gap for this product is not basic proxying; it is trusted marketplace accounting, transparent model/source behavior, and supplier settlement.

**Technical Context**
The local project is currently empty, so this should be treated as a greenfield build unless upstream code is later imported. Technical feasibility is medium-high with tight scope. The most important technical risks are supplier account volatility, streaming accounting correctness, context/session preservation across multi-account routing, cache hit rate, abuse controls, and supplier settlement ratio design.

---

*Generated: 2026-04-25*
*Status: DRAFT - needs validation*
