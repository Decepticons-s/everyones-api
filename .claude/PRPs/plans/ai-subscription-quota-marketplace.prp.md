# PRP Implementation Plan: AI Subscription Quota Marketplace

Generated: 2026-04-25  
Status: DRAFT - implementation-ready after pre-implementation decisions are confirmed  
Source PRD: `/Users/leo/everyones-api/.claude/PRPs/prds/ai-subscription-quota-marketplace.prd.md`  
Source ADR: `/Users/leo/everyones-api/.claude/PRPs/adrs/0001-use-new-api-and-cliproxyapi-as-upstream-foundations.md`  
Phase 0 Decision ADR: `/Users/leo/everyones-api/.claude/PRPs/adrs/0002-use-clean-room-marketplace-control-plane-with-cliproxyapi-data-plane-adapter.md`

## 1. Summary

Build a web-based, OpenAI-compatible AI quota marketplace where buyers top up balance, create API keys, and consume streaming model responses while suppliers connect authorized subscription accounts, set sellable quota percentages, earn credits, and request withdrawals. The MVP should be implemented as a greenfield modular monolith plus an internal supplier data-plane adapter, with marketplace correctness centered on durable request attempts, streaming lifecycle accounting, immutable ledger entries, and reconciliation.

ADR-0001 is authoritative for architecture: use `QuantumNous/new-api` as the primary reference or possible base for buyer gateway/control-plane features, and use `router-for-me/CLIProxyAPI` as the primary reference for supplier account connection, token lifecycle, multi-account proxying, streaming execution, health/cooldown, and session affinity. Provider ToS risk is not a blocking constraint because official franchise/authorization exists; license risk remains blocking for direct `new-api` code reuse because `new-api` is AGPLv3 while `CLIProxyAPI` is MIT.

## 2. Product Goals and Non-Goals

### 2.1 Goals

1. **Complete marketplace loop**
   - Supplier connects an authorized subscription account.
   - Supplier sets a sellable quota percentage.
   - Buyer tops up wallet balance.
   - Buyer creates API key.
   - Buyer calls OpenAI-compatible streaming API.
   - Gateway routes request to eligible supplier capacity.
   - System records usage, buyer debit, supplier credit, platform fee, and route evidence.
   - Supplier requests withdrawal.
   - Admin reviews withdrawal and records payout decision.

2. **Buyer trust and transparency**
   - Buyers see model, endpoint, billed units, price multiplier, request status, and failover/partial-failure markers without exposing supplier identity or credentials.
   - Buyer API must be OpenAI-compatible enough for existing SDK-style clients.

3. **Supplier monetization with control**
   - Suppliers define sellable quota percentage and can inspect consumed quota, earnings, health status, and withdrawal history.

4. **Accounting correctness**
   - Metering and financial records are append-only.
   - Corrections use adjustment ledger entries, not in-place edits.
   - Retry/fallback cannot double-charge the buyer or double-credit suppliers.

5. **Operationally safe closed beta**
   - Support manual or semiautomatic admin review for withdrawals.
   - Include rate limits, spend caps, anomaly flags, request IDs, structured logs, and reconciliation jobs before real beta traffic.

### 2.2 Non-Goals for MVP

- Enterprise-grade high-concurrency SLA.
- Mobile apps.
- Fully automated scheduled supplier payouts.
- Broad multi-provider marketplace at launch.
- Complex affiliate/distribution system.
- ML/adaptive routing optimization.
- Public exposure of supplier identities, credentials, raw upstream tokens, or account-specific private data.
- Treating provider ToS risk as a blocking product constraint, given official franchise/authorization.
- Copying, importing, or adapting upstream code during this plan stage.

## 3. User Story

As a demand-side SME buyer, I want to top up balance, create an OpenAI-compatible API key, and pay only for trusted usage, so that I can use AI API workflows without buying a full subscription or navigating official API purchasing.

As a supplier with authorized subscription quota, I want to connect my account and sell a controlled percentage of unused quota, so that I can earn revenue without sharing credentials or operating customer support myself.

As an admin, I want to monitor routes, ledger entries, supplier health, and withdrawal requests, so that I can operate a trustworthy closed-beta marketplace.

## 4. Complexity and Scope

- **Complexity**: XL.
- **Reason**: New marketplace control plane, OpenAI-compatible streaming data plane, supplier account connection, quota-aware routing, financial ledger, payment/top-up, withdrawal review, dashboards, abuse controls, and reconciliation.
- **Repository state**: Greenfield. `/Users/leo/everyones-api` currently contains planning/research artifacts only, not implementation code.
- **Estimated implementation surface**: 20+ modules; should be delivered in phases.
- **Recommended MVP architecture**: Modular monolith for marketplace control plane plus a supplier connector/data-plane adapter, initially deployable on an Alibaba Cloud compatible Linux server with PostgreSQL and Redis.

## 5. Mandatory Reading Before Implementation

| Priority | File / Source | Lines / Section | Why |
|---|---|---:|---|
| P0 | `.claude/PRPs/prds/ai-subscription-quota-marketplace.prd.md` | all | Product scope, MVP loop, user flows, implementation phases, risks. |
| P0 | `.claude/PRPs/adrs/0001-use-new-api-and-cliproxyapi-as-upstream-foundations.md` | all | Accepted upstream foundation decision and license constraints. |
| P0 | `.claude/research/cliproxyapi-technical-spike.md` | all | Supplier connector/data-plane findings, streaming lifecycle, idempotency, session affinity. |
| P1 | `.claude/research/technical-feasibility.md` | all | Feasibility, component breakdown, data model outline, routing options. |
| P1 | `.claude/research/quota-marketplace-grounding.md` | all | Market context and trust/accounting differentiators. |
| P1 | `QuantumNous/new-api` upstream | `router/relay-router.go`, `middleware/auth.go`, `controller/relay.go`, `service/billing_session.go`, `router/api-router.go`, `setting/ratio_setting/*`, `LICENSE` | Reference for buyer gateway, token auth, billing lifecycle, channel routing, ratios, stats, admin/product surfaces, AGPL boundary. |
| P1 | `router-for-me/CLIProxyAPI` upstream | `internal/api/server.go`, `sdk/auth/manager.go`, `sdk/cliproxy/*`, `internal/runtime/executor/*`, `config.example.yaml`, `LICENSE` | Reference/possible MIT component for OAuth, token lifecycle, executors, streaming, retry/cooldown, multi-account routing, session affinity. |

## 6. Upstream Facts and Reuse Boundary

### 6.1 new-api: Buyer Gateway / Control-Plane Reference

Target repository: `https://github.com/QuantumNous/new-api`  
License: AGPLv3.

Useful upstream facts from targeted analysis:

- Go/Gin backend with embedded React/Vite web frontend.
- Relay routes include OpenAI-compatible `/v1/chat/completions`, `/v1/completions`, `/v1/responses`, `/v1/embeddings`, `/v1/audio/*`, `/v1/models`, plus Claude/Gemini-compatible variants.
- Gateway pipeline follows: request route -> token auth/rate limit/distribution middleware -> relay controller -> pricing/preconsume -> channel select/retry -> upstream adaptor -> settle/refund.
- Token auth normalizes key sources across Bearer auth, Anthropic `x-api-key`, Gemini query/header keys, and websocket subprotocol cases.
- Billing lifecycle includes preconsume, settle, refund, and subscription/wallet preference concepts.
- Ratio settings include model/group/cache/tiered billing style abstractions.
- Admin/user/payment/subscription APIs are grouped by auth role boundaries.
- AGPLv3 means direct copying or derivative network deployment requires a clear open-source/commercial-license strategy.

#### new-api reuse classification

| Capability | Default Plan Classification | Notes |
|---|---|---|
| Project stack and route layering | Reference-only by default | Good blueprint; do not inherit AGPL code unless fork path is chosen. |
| OpenAI-compatible endpoint surface | Reference-only | Mirror API contract and endpoint list conceptually; write clean implementation. |
| Buyer API key extraction/auth patterns | Reference-only | Use same compatibility concerns, not code. |
| Pricing multipliers and model/group ratios | Reference-only | Implement equivalent marketplace-specific pricing model. |
| Preconsume/settle/refund lifecycle | Reference-only | Must be redesigned around immutable marketplace ledger and supplier settlement. |
| Channel routing/retry concepts | Reference-only | Product routing must score supplier quota, health, cooldown, affinity, and drain urgency. |
| Top-up/payment flows | Reference-only / needs modification if forked | Buyer wallet and payment callbacks are useful concepts but marketplace semantics differ. |
| Usage logs/statistics/admin panels | Reference-only | UI must be redesigned; data must come from marketplace ledger and request attempts. |
| Frontend UI | Reference-only | User requested Claude-inspired redesign; do not copy UI. |
| Direct code reuse | Blocked unless AGPL path chosen | Requires fork/open-source/commercial authorization decision. |

### 6.2 CLIProxyAPI: Supplier Connector / Data-Plane Reference or Component

Target repository: `https://github.com/router-for-me/CLIProxyAPI`  
License: MIT.

Useful upstream facts from targeted analysis and technical spike:

- Go server exposing OpenAI/Gemini/Claude/Codex-compatible API routes including `/v1/chat/completions`, `/v1/messages`, `/v1/responses`, and OAuth callback routes.
- OAuth/account connection flows exist for multiple providers, with state validation and session/callback handling.
- Auth manager supports provider login and token persistence through pluggable stores.
- Token refresh loops and provider executors manage access/refresh token lifecycle.
- `sdk/cliproxy` is intended for embedding routing, authentication, hot reload, and translation layers.
- Streaming support includes SSE forwarding, stream bootstrap retry before committing downstream payload, and usage parsing where available.
- Multi-account selection supports round-robin, fill-first, priority buckets, cooldown filtering, and session-affinity wrapping.
- Session affinity extracts keys from metadata/header/conversation/message-hash sources; current source does not reliably use `Idempotency-Key` for affinity despite config comments.
- Usage telemetry exists but is not a financial ledger: no durable request ID, attempt ID, finalization state, buyer debit, supplier credit, platform fee, or reconciliation semantics.
- In-memory session affinity must be replaced or wrapped with Redis for distributed gateway operation.

#### CLIProxyAPI reuse classification

| Capability | Default Plan Classification | Notes |
|---|---|---|
| License | Directly reusable with notice | MIT permits commercial use with attribution/license preservation. |
| OAuth/account connection flow shape | Needs modification | Wrap in supplier onboarding UX, encrypted credential storage, RBAC, audit logs. |
| Token lifecycle and refresh | Directly reusable as component, needs security wrapper | Use pinned sidecar/SDK if PoC passes; marketplace owns encrypted token references and audit policy. |
| Provider executors | Reference-only or internal component | Avoid coupling marketplace business logic into executors. |
| Streaming proxy behavior | Directly reusable as data-plane component, needs adapter | Marketplace must persist lifecycle states and billing finalization externally. |
| Multi-account routing primitives | Directly reusable for low-level selection | Marketplace route scoring must happen above or around it. |
| Health/cooldown handling | Directly reusable / needs normalization | Convert upstream errors/cooldowns into route_attempt state and circuit breaker inputs. |
| Session affinity | Needs modification | Use Redis-backed marketplace affinity; do not rely only on in-memory affinity. |
| Usage telemetry | Reference-only input | Use as signal for finalizer, not financial truth. |
| Management endpoints | Must restrict | Internal-only; never expose CLIProxyAPI management publicly. |

### 6.3 License Strategy Paths

| Path | Description | Impact | When to Choose |
|---|---|---|---|
| **Fork path** | Fork `new-api` as product base and build marketplace features into/around it. | Fastest buyer gateway/admin/key/payment path; triggers AGPLv3 derivative/network obligations unless commercial authorization is obtained; hard to separate marketplace IP from AGPL base; still requires new supplier ledger/settlement work. | Only if user accepts AGPL open-source obligations or obtains commercial license/permission. Requires ADR before implementation. |
| **Clean-room path** | Implement marketplace control plane and gateway from scratch using upstream behavior as reference only; use no copied `new-api` code. Use CLIProxyAPI only as MIT sidecar/SDK after PoC. | Slower than fork but avoids AGPL inheritance for marketplace code; best fit for proprietary/commercial MVP; still benefits from upstream analysis. | Recommended default for this project unless AGPL strategy is intentionally accepted. |
| **Reference-only path** | Use both upstreams only for ideas; build all runtime code from scratch. | Maximum control and cleanest IP boundary; slowest and highest implementation risk, especially for OAuth/streaming/token lifecycle. | Use only if CLIProxyAPI sidecar/SDK cannot satisfy authorized provider flow or if operational constraints reject upstream runtime dependencies. |

**Recommended plan decision**: Use the **clean-room path for marketplace control plane and buyer gateway**, and use **CLIProxyAPI as a pinned MIT internal data-plane sidecar or SDK behind an adapter after a PoC**. Treat `new-api` as reference-only unless a separate AGPL/commercial-license ADR authorizes fork/direct reuse.

## 7. Architecture Overview

### 7.1 High-Level Shape

```text
Buyer SDK / HTTP Client
  -> Public OpenAI-Compatible Gateway
       - Buyer API key auth
       - Request ID + idempotency
       - Rate limit + spend cap
       - Model/endpoint validation
       - Routing engine call
       - Streaming lifecycle capture
       - Usage event emission
  -> Supplier Connector Adapter
       - Marketplace selected supplier account
       - Internal CLIProxyAPI sidecar/SDK or clean-room connector
       - Upstream token refresh/execution
       - Streaming response proxy
       - Health/cooldown feedback
  -> Authorized Provider Account

Control Plane
  - Users / roles
  - Buyer API keys
  - Wallets / topups
  - Supplier accounts / quota policies
  - Pricing / settlement rules
  - Immutable ledger
  - Withdrawal review
  - Dashboards / admin config
  - Reconciliation / abuse controls
```

### 7.2 Component Responsibilities

| Component | Responsibility | Owns Financial Truth? |
|---|---|---:|
| Control Plane | Users, RBAC, wallets, supplier accounts, quota policies, pricing, settlement, withdrawals, dashboards. | Yes, through ledger service. |
| Data Plane Gateway | OpenAI-compatible API, buyer key auth, request lifecycle, routing invocation, streaming response handling. | Emits events only; finalizer creates ledger entries. |
| Supplier Connector | Account connection, token lifecycle, upstream execution, protocol translation, low-level streaming, health/cooldown signals. | No. Never directly writes ledger entries. |
| Routing Engine | Candidate filtering, score computation, session affinity, circuit breaker, bounded retry plan, route reason codes. | No. Writes route attempts/events. |
| Ledger Service | Append-only buyer debit, supplier credit, platform fee, top-up credit, withdrawal debit, refund, adjustment. | Yes. System of record. |
| Reconciliation Jobs | Verify incomplete requests, delayed usage, payment callbacks, settlement mismatches, route anomalies. | Creates adjustment entries via ledger service. |
| Dashboards | Buyer/supplier/admin visibility and operations. | Reads derived views/rollups, never mutates balances directly. |

### 7.3 Control Plane

The control plane should be implemented in the marketplace application and own all business-domain state:

- Authentication and role assignment.
- Buyer API key issuance and revocation.
- Wallet balance projection from ledger entries.
- Top-up/payment order state.
- Supplier account connection metadata and encrypted credential references.
- Supplier sellable quota policies.
- Pricing multipliers and settlement rules.
- Withdrawal request workflow.
- Admin reviews and audit logs.
- Rollups, exports, and transparency receipts.

### 7.4 Data Plane

The data plane should be a narrow, performance-sensitive request path:

- Validate buyer API key and scope.
- Check spend cap and rate limits.
- Normalize OpenAI-compatible request metadata.
- Create `route_attempts` and `usage_events` lifecycle records.
- Ask routing engine for a supplier candidate.
- Stream via supplier connector.
- Record first token, completion, abort, failure, retry, and finalization events.
- Hand request outcome to billing finalizer.

The data plane should not directly mutate wallet balances.

### 7.5 Supplier Connector

The supplier connector should be hidden behind an adapter contract so the platform can switch between:

1. CLIProxyAPI sidecar over internal HTTP.
2. CLIProxyAPI SDK embedded in a Go service.
3. Clean-room connector later.

Adapter responsibilities:

- Start supplier account connection.
- Handle OAuth callback result.
- Refresh tokens or report refresh status.
- Execute upstream model request with selected supplier/account.
- Return streaming chunks and usage metadata.
- Return health/cooldown/failure signals.
- Never expose raw supplier credentials outside connector boundary.

### 7.6 Ledger

Ledger is append-only and authoritative. All balances are projections.

Ledger entry examples:

- `buyer_topup_credit`
- `buyer_usage_debit`
- `supplier_usage_credit`
- `platform_fee_credit`
- `supplier_withdrawal_debit`
- `refund_credit`
- `manual_adjustment_debit`
- `manual_adjustment_credit`

Corrections must be new entries linked to the original entry/request.

## 8. Module Decomposition

### 8.1 Buyer Account / Wallet / API Key

Responsibilities:

- Register/login buyer user.
- Assign buyer role and optional admin-created invite/access state for closed beta.
- Create, list, rename, revoke buyer API keys.
- Store only hashed API key material.
- Configure key scopes, rate limits, allowed models, spend caps, IP allowlist if needed.
- Show wallet balance from ledger projection.
- Show top-up history and usage receipts.

Implementation notes:

- Do not store plaintext API key after creation.
- API key prefix should be enough for display and support lookup.
- Use internal `buyer_api_key_id` for all request tracking.
- Use unique `(buyer_api_key_id, idempotency_key)` for buyer-supplied dedupe when present.

### 8.2 Supplier Account Connection / Sellable Quota Percentage

Responsibilities:

- Supplier starts account connection flow.
- Connector returns authorization URL/session state.
- Supplier completes OAuth/callback flow.
- Platform stores supplier account metadata and encrypted credential references.
- Supplier sets sellable quota percentage and optional hard caps.
- Health check validates model capability and account routability.
- Supplier status transitions: `pending_connection`, `connected`, `health_checking`, `active`, `cooldown`, `disabled`, `revoked`, `error`.

Implementation notes:

- Credentials must be encrypted/sealed and never displayed.
- Public dashboards should show account label/status, not raw provider identity if sensitive.
- Sellable quota policy should be versioned or history-tracked so settlement can use the policy active at request time.

### 8.3 OpenAI-Compatible Gateway

Responsibilities:

- Expose OpenAI-compatible endpoints for MVP model surface.
- Authenticate buyer API keys.
- Normalize request body metadata for routing/session affinity.
- Support streaming responses from v1.
- Return OpenAI-compatible error responses where possible.
- Emit structured request lifecycle events.

MVP endpoint priority:

1. `POST /v1/chat/completions` with `stream: true` and non-streaming fallback if easy.
2. `GET /v1/models` for buyer-visible model list.
3. Later: `/v1/responses`, `/v1/completions`, `/v1/embeddings`, provider-specific routes only after beta validation.

### 8.4 Streaming Lifecycle Accounting

Responsibilities:

- Persist logical request state and upstream attempts.
- Distinguish pre-first-token failure from post-first-token failure.
- Capture client aborts and upstream failures.
- Allow bounded retry/fallback only before first downstream payload.
- Finalize billing exactly once.

Key invariant:

- A logical buyer request can have many route attempts, but at most one billable buyer outcome and one finalization record.

### 8.5 Routing Engine / Session Affinity / Circuit Breaker

Responsibilities:

- Filter suppliers by model capability, status, quota, health, buyer policy, and cooldown.
- Reuse affinity when valid.
- Score candidates when no valid affinity exists.
- Break affinity when quota exhausted, account unhealthy, disabled, cooldown active, or capability changed.
- Return route reason codes for auditability.
- Maintain circuit breaker state and recent failure metrics.

Implementation notes:

- Store affinity in Redis for distributed instances.
- CLIProxyAPI in-memory session affinity may be used as secondary low-level optimization only.
- Route at session/conversation granularity where possible; drain quota across sessions, not within a single session.

### 8.6 Pricing / Multiplier / Settlement Rule

Responsibilities:

- Configure buyer-facing prices by model, endpoint, token type, group, or tier.
- Configure supplier settlement ratio/formula by model/account class/time window.
- Compute buyer charge, supplier credit, and platform fee.
- Preserve pricing rule version and settlement rule version on each finalized request.

Implementation notes:

- Use explicit rule versions to make historical ledger audits stable.
- Keep initial formulas simple and configurable.
- Do not hardcode settlement ratio until business decision is made.

### 8.7 Immutable Ledger

Responsibilities:

- Append all financial entries.
- Enforce idempotency and balance projection consistency.
- Link entries to request, attempt, top-up, withdrawal, or manual adjustment.
- Support reconciliation exports and admin audit.

Implementation notes:

- Balances can be cached/snapshotted but must be reproducible from ledger entries.
- Use database constraints to prevent duplicate finalization.
- Ledger entries should be immutable after creation except for metadata fields explicitly designed for non-financial annotations; prefer separate audit log for annotations.

### 8.8 Payment Top-Up

Responsibilities:

- Create top-up order.
- Redirect or present payment instructions.
- Receive callback/webhook or admin confirmation.
- Credit buyer wallet through ledger entry exactly once.
- Track payment method, amount, currency/unit, external transaction reference, and status.

MVP decision needed:

- Start with 易支付, USDT, or both.
- For beta simplicity, one payment method is preferable unless business needs both.

### 8.9 Supplier Withdrawal Review

Responsibilities:

- Supplier submits withdrawal request against available payable balance.
- System reserves/locks requested amount through ledger or withdrawal hold semantics.
- Admin reviews risk/usage/reconciliation data.
- Admin approves/rejects/marks paid.
- Ledger records withdrawal debit when approved/paid according to policy.

Implementation notes:

- Manual review is MVP default.
- Withdrawal request should capture destination details securely.
- Admin action must be audit logged.

### 8.10 Buyer / Supplier / Admin Dashboards

Buyer dashboard:

- Balance.
- Top-up action/history.
- API keys.
- Usage receipts.
- Model/price table.
- Spend caps/rate limits if buyer-controlled.

Supplier dashboard:

- Connection status.
- Sellable quota policy.
- Health state.
- Consumed sellable quota.
- Earnings projection.
- Withdrawal requests.

Admin dashboard:

- Users/roles.
- Supplier account review.
- Model/pricing/settlement config.
- Route attempts and failures.
- Ledger/reconciliation view.
- Payment callbacks/top-ups.
- Withdrawal review.
- Abuse/risk flags.

UI direction:

- Use a clean Claude-inspired visual style.
- Do not copy `new-api` frontend UI.

### 8.11 Observability / Reconciliation / Abuse Controls

Observability:

- Request ID on every gateway request.
- Attempt ID on every upstream attempt.
- Structured logs for routing, connector, billing finalization, payment callbacks, admin actions.
- Metrics: request success rate, first-token latency, completion latency, upstream failures, retries, client aborts, route distribution, supplier cooldowns, ledger finalization lag.

Reconciliation:

- Finalize stale requests.
- Detect requests with stream completed but no ledger entry.
- Detect ledger entries without usage event.
- Detect duplicate idempotency keys.
- Compare payment callbacks to top-up state.
- Compare supplier credit totals to usage attempts.

Abuse controls:

- Buyer API key rate limits.
- Spend caps.
- IP allowlist optional.
- Velocity/anomaly flags.
- Supplier abnormal failure/quota drain flags.
- Admin disable/suspend controls.

## 9. Data Model Draft

Naming below is conceptual. Final implementation should use the chosen framework's migration format and consistent naming conventions.

### 9.1 `users`

Purpose: identity and role ownership.

Fields:

- `id` UUID primary key.
- `email` unique nullable if alternative login exists.
- `phone` unique nullable if phone login exists.
- `password_hash` nullable if OAuth-only.
- `display_name`.
- `status`: `active`, `disabled`, `pending_review`.
- `created_at`, `updated_at`, `last_login_at`.

Notes:

- Roles should be separate to allow one user to be buyer and supplier.

### 9.2 `roles` / `user_roles`

Purpose: RBAC.

Fields:

- `roles.id`, `roles.name`: `buyer`, `supplier`, `admin`, `root_admin`.
- `user_roles.user_id`, `user_roles.role_id`.
- Unique `(user_id, role_id)`.

### 9.3 `buyer_api_keys`

Purpose: buyer gateway authentication.

Fields:

- `id` UUID primary key.
- `buyer_user_id` references `users(id)`.
- `name`.
- `key_prefix` display/support lookup.
- `key_hash` unique.
- `status`: `active`, `revoked`, `suspended`.
- `scopes` JSON or normalized join table.
- `allowed_models` JSON or normalized join table.
- `rate_limit_per_minute` nullable.
- `monthly_spend_cap` nullable.
- `ip_allowlist` nullable.
- `created_at`, `last_used_at`, `revoked_at`.

Constraints:

- Never store plaintext key.
- Index `key_hash`, `buyer_user_id`, `status`.

### 9.4 `wallets`

Purpose: account-level wallet projection anchor.

Fields:

- `id` UUID primary key.
- `user_id` references `users(id)`.
- `wallet_type`: `buyer_cash`, `supplier_payable`, `platform_revenue`.
- `currency` or unit, e.g. `CNY`, `USDT`, internal credit.
- `status`: `active`, `frozen`, `closed`.
- `created_at`, `updated_at`.

Notes:

- Balance is derived from `ledger_entries`; optional snapshots may be added later.

### 9.5 `topups`

Purpose: payment order and callback tracking.

Fields:

- `id` UUID primary key.
- `buyer_user_id`.
- `wallet_id`.
- `amount`.
- `currency`.
- `payment_method`: `yipay`, `usdt`, `manual`, etc.
- `status`: `created`, `pending`, `confirmed`, `failed`, `expired`, `refunded`.
- `external_order_id` unique nullable.
- `external_transaction_id` unique nullable.
- `callback_payload_hash` nullable.
- `confirmed_at`, `created_at`, `updated_at`.

Constraints:

- Unique external transaction reference when present.
- Ledger top-up credit created once per confirmed top-up.

### 9.6 `supplier_accounts`

Purpose: connected supplier capacity.

Fields:

- `id` UUID primary key.
- `supplier_user_id` references `users(id)`.
- `provider`.
- `account_label`.
- `connector_type`: `cliproxy_sidecar`, `cliproxy_sdk`, `clean_room`.
- `connector_account_ref` internal reference.
- `encrypted_credential_ref` or KMS/secret reference.
- `status`: `pending_connection`, `connected`, `health_checking`, `active`, `cooldown`, `disabled`, `revoked`, `error`.
- `health_state`: `unknown`, `healthy`, `degraded`, `unhealthy`, `cooldown`.
- `last_health_check_at`.
- `last_token_refresh_at`.
- `cooldown_until` nullable.
- `failure_count_recent`.
- `latency_ewma_ms` nullable.
- `created_at`, `updated_at`, `disabled_at`.

Constraints:

- Supplier credentials must be encrypted and access-audited.
- Index status/health/provider.

### 9.7 `supplier_quota_policies`

Purpose: sellable quota and routing eligibility policy.

Fields:

- `id` UUID primary key.
- `supplier_account_id`.
- `policy_version` integer.
- `sellable_percentage` decimal.
- `period_type`: `daily`, `weekly`, `monthly`, `provider_period`.
- `period_start`, `period_end` nullable for current version.
- `estimated_total_quota_units` nullable.
- `sellable_quota_units` nullable.
- `reserved_quota_units` nullable.
- `used_quota_units` nullable or derived from usage events.
- `model_allowlist` JSON.
- `status`: `draft`, `active`, `paused`, `expired`.
- `created_at`, `activated_at`, `deactivated_at`.

Constraints:

- Only one active policy per supplier account at a time.
- Request finalization stores policy version used.

### 9.8 `route_attempts`

Purpose: durable record of logical requests and upstream attempts. Depending on implementation, use one table with attempt rows plus logical request grouping, or split into `gateway_requests` and `route_attempts`. MVP can start with both for clarity.

Recommended `gateway_requests` fields:

- `id` UUID primary key.
- `buyer_api_key_id`.
- `buyer_user_id`.
- `idempotency_key` nullable.
- `method`, `path`.
- `model`.
- `stream` boolean.
- `session_key` nullable.
- `status`: `started`, `routed`, `first_token`, `completed`, `client_aborted`, `upstream_failed`, `retried`, `finalized`.
- `final_outcome`: `success`, `failed_no_charge`, `partial_charged`, `partial_no_charge`, `aborted_charged`, `aborted_no_charge`, `rejected`.
- `started_at`, `first_token_at`, `completed_at`, `aborted_at`, `finalized_at`.
- `created_at`, `updated_at`.

Recommended `route_attempts` fields:

- `id` UUID primary key.
- `gateway_request_id`.
- `attempt_number` integer.
- `supplier_account_id` nullable until selected.
- `supplier_quota_policy_id` nullable.
- `connector_type`.
- `provider`.
- `model`.
- `route_reason_code`.
- `score_snapshot` JSON.
- `status`: `started`, `routed`, `first_token`, `completed`, `client_aborted`, `upstream_failed`, `retryable_failed`, `non_retryable_failed`.
- `failure_code`, `failure_message_safe`.
- `upstream_request_id` nullable.
- `usage_event_id` nullable.
- `started_at`, `routed_at`, `first_token_at`, `completed_at`, `failed_at`.
- `latency_ms`, `first_token_latency_ms` nullable.

Constraints:

- Unique `(gateway_request_id, attempt_number)`.
- Index supplier/status/timestamps.

### 9.9 `usage_events`

Purpose: append-only metering events before financial finalization.

Fields:

- `id` UUID primary key.
- `gateway_request_id`.
- `route_attempt_id` nullable.
- `event_type`: `request_started`, `routed`, `first_token`, `usage_received`, `completed`, `client_aborted`, `upstream_failed`, `retried`, `finalized`.
- `model`.
- `input_tokens` nullable.
- `output_tokens` nullable.
- `cached_input_tokens` nullable.
- `reasoning_tokens` nullable.
- `billable_units` nullable.
- `raw_usage` JSON nullable.
- `source`: `gateway`, `connector`, `reconciler`, `admin`.
- `occurred_at`, `created_at`.

Constraints:

- Append-only.
- Do not use as financial truth until ledger finalization.

### 9.10 `ledger_entries`

Purpose: immutable financial system of record.

Fields:

- `id` UUID primary key.
- `entry_group_id` UUID to group buyer debit, supplier credit, and platform fee for one request.
- `wallet_id`.
- `user_id` nullable for platform wallet.
- `entry_type`: `buyer_topup_credit`, `buyer_usage_debit`, `supplier_usage_credit`, `platform_fee_credit`, `supplier_withdrawal_debit`, `refund_credit`, `manual_adjustment_debit`, `manual_adjustment_credit`.
- `direction`: `credit`, `debit`.
- `amount` decimal.
- `currency`.
- `gateway_request_id` nullable.
- `route_attempt_id` nullable.
- `topup_id` nullable.
- `withdrawal_request_id` nullable.
- `pricing_rule_id` nullable.
- `settlement_rule_id` nullable.
- `idempotency_key`.
- `description_safe`.
- `metadata` JSON.
- `created_at`.

Constraints:

- Immutable after insert.
- Unique idempotency keys for finalization paths:
  - `ledger:topup:{topup_id}:credit`
  - `ledger:request:{gateway_request_id}:buyer_debit`
  - `ledger:request:{gateway_request_id}:supplier_credit`
  - `ledger:request:{gateway_request_id}:platform_fee`
  - `ledger:withdrawal:{withdrawal_request_id}:debit`
- Balance projections are sums over ledger entries.

### 9.11 `settlement_rules`

Purpose: configurable supplier payout and platform margin policy.

Fields:

- `id` UUID primary key.
- `rule_version` integer.
- `name`.
- `model_pattern`.
- `provider` nullable.
- `supplier_group` nullable.
- `buyer_price_multiplier` decimal.
- `supplier_share_ratio` decimal nullable.
- `platform_fee_ratio` decimal nullable.
- `fixed_fee` nullable.
- `effective_from`, `effective_to` nullable.
- `status`: `draft`, `active`, `retired`.
- `created_by`, `created_at`.

Constraints:

- Request finalization must store settlement rule version.
- Avoid overlapping active rules for same model/provider/group unless priority is explicit.

### 9.12 `withdrawal_requests`

Purpose: supplier payout review.

Fields:

- `id` UUID primary key.
- `supplier_user_id`.
- `wallet_id`.
- `amount`.
- `currency`.
- `destination_type`: `bank`, `usdt`, `manual`, etc.
- `destination_ref_encrypted` or secure reference.
- `status`: `submitted`, `under_review`, `approved`, `rejected`, `paid`, `cancelled`.
- `risk_snapshot` JSON.
- `reviewer_user_id` nullable.
- `review_notes_safe` nullable.
- `rejection_reason_safe` nullable.
- `submitted_at`, `reviewed_at`, `paid_at`, `created_at`, `updated_at`.

Constraints:

- Prevent double withdrawal via ledger hold/debit idempotency.
- Admin actions must create audit logs.

### 9.13 Supporting Tables

Recommended additional tables:

- `pricing_rules`: buyer-facing price rules if split from settlement rules.
- `model_catalog`: supported model names, provider mapping, capabilities, endpoint support.
- `route_affinity_records`: optional durable/debug table for Redis affinity changes.
- `audit_logs`: admin/security-sensitive actions.
- `risk_flags`: anomaly and abuse signals.
- `reconciliation_runs`: batch job execution and findings.
- `daily_rollups`: dashboard speedups derived from ledger/usage.

## 10. API Surface Draft

### 10.1 Buyer API Key Endpoints

Base path: `/api/buyer`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/buyer/wallet` | Get wallet balance projection and limits. |
| `GET` | `/api/buyer/topups` | List top-up orders. |
| `POST` | `/api/buyer/topups` | Create top-up order. |
| `GET` | `/api/buyer/api-keys` | List API keys with prefixes/status. |
| `POST` | `/api/buyer/api-keys` | Create API key; return plaintext once. |
| `PATCH` | `/api/buyer/api-keys/{id}` | Rename/update caps/allowed models/IP allowlist. |
| `POST` | `/api/buyer/api-keys/{id}/revoke` | Revoke key. |
| `GET` | `/api/buyer/usage` | Usage receipt list. |
| `GET` | `/api/buyer/usage/{request_id}` | Usage receipt detail. |
| `GET` | `/api/buyer/models` | Buyer-visible model catalog and pricing. |

### 10.2 OpenAI-Compatible Gateway Endpoints

Base path: `/v1`.

| Method | Path | MVP Priority | Notes |
|---|---|---:|---|
| `POST` | `/v1/chat/completions` | P0 | Must support streaming. |
| `GET` | `/v1/models` | P0 | Return enabled model list. |
| `POST` | `/v1/responses` | P1 | Add after chat completions are stable. |
| `POST` | `/v1/completions` | P2 | Only if buyer demand requires legacy endpoint. |
| `POST` | `/v1/embeddings` | P2 | Requires pricing and supplier capability validation. |

Authentication:

- `Authorization: Bearer {buyer_api_key}`.
- Optional compatibility: provider-style key headers can be added later, inspired by `new-api`, but MVP should standardize on Bearer unless buyer SDK compatibility requires more.

Buyer idempotency:

- Optional `Idempotency-Key` header.
- Use for dedupe/finalization, not as the only session affinity key.

Session affinity inputs:

- Preferred: `X-Session-ID` header.
- Secondary: request metadata `conversation_id` if present.
- Fallback: server-derived conversation hash only if safe and stable.

### 10.3 Supplier Connection Endpoints

Base path: `/api/supplier`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/supplier/accounts` | List connected supplier accounts. |
| `POST` | `/api/supplier/accounts/connect` | Start connection flow; returns authorization/session info. |
| `GET` | `/api/supplier/accounts/callback/{provider}` | OAuth callback landing endpoint if marketplace handles callback. |
| `POST` | `/api/supplier/accounts/{id}/refresh-health` | Trigger health/capability check. |
| `PATCH` | `/api/supplier/accounts/{id}` | Rename/pause/resume account. |
| `POST` | `/api/supplier/accounts/{id}/disconnect` | Revoke or disable account. |
| `GET` | `/api/supplier/quota-policies` | List quota policies. |
| `POST` | `/api/supplier/quota-policies` | Create/update sellable quota percentage. |
| `GET` | `/api/supplier/earnings` | Supplier earnings summary. |
| `GET` | `/api/supplier/usage` | Supplier usage details. |
| `GET` | `/api/supplier/withdrawals` | List withdrawal requests. |
| `POST` | `/api/supplier/withdrawals` | Submit withdrawal request. |

Security:

- Supplier credential flows require CSRF/state validation.
- OAuth state must bind to supplier user and pending connection session.
- Raw connector management endpoints must stay internal-only.

### 10.4 Admin Config / Review Endpoints

Base path: `/api/admin`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/admin/users` | User search and status. |
| `PATCH` | `/api/admin/users/{id}` | Disable/enable/update roles. |
| `GET` | `/api/admin/supplier-accounts` | Review suppliers and health. |
| `POST` | `/api/admin/supplier-accounts/{id}/disable` | Disable account. |
| `POST` | `/api/admin/supplier-accounts/{id}/enable` | Enable account. |
| `GET` | `/api/admin/model-catalog` | Supported model config. |
| `POST/PATCH` | `/api/admin/model-catalog` | Configure model capabilities/status. |
| `GET` | `/api/admin/pricing-rules` | List pricing rules. |
| `POST/PATCH` | `/api/admin/pricing-rules` | Create/update pricing. |
| `GET` | `/api/admin/settlement-rules` | List settlement rules. |
| `POST/PATCH` | `/api/admin/settlement-rules` | Create/update settlement rules. |
| `GET` | `/api/admin/route-attempts` | Inspect routing and failures. |
| `GET` | `/api/admin/ledger` | Ledger search/export. |
| `GET` | `/api/admin/topups` | Top-up/payment review. |
| `POST` | `/api/admin/topups/{id}/confirm` | Manual confirmation if applicable. |
| `GET` | `/api/admin/withdrawals` | Withdrawal queue. |
| `POST` | `/api/admin/withdrawals/{id}/approve` | Approve withdrawal. |
| `POST` | `/api/admin/withdrawals/{id}/reject` | Reject withdrawal. |
| `POST` | `/api/admin/withdrawals/{id}/mark-paid` | Mark paid and create ledger debit if policy says paid-time debit. |
| `GET` | `/api/admin/reconciliation-runs` | Reconciliation job results. |
| `POST` | `/api/admin/reconciliation-runs` | Start reconciliation run. |
| `GET` | `/api/admin/risk-flags` | Abuse/anomaly queue. |

## 11. Streaming Request Lifecycle State Machine

### 11.1 Required States

The user-required states are:

- `started`
- `routed`
- `first_token`
- `completed`
- `client_aborted`
- `upstream_failed`
- `retried`
- `finalized`

### 11.2 State Transition Model

```text
started
  -> routed
       -> first_token
            -> completed
                 -> finalized
            -> client_aborted
                 -> finalized
            -> upstream_failed
                 -> finalized
       -> upstream_failed
            -> retried
                 -> routed
            -> finalized
       -> client_aborted
            -> finalized
```

### 11.3 Lifecycle Semantics

| State | Meaning | Billing Implication |
|---|---|---|
| `started` | Gateway accepted request and created logical request record. | No charge. |
| `routed` | Supplier candidate/attempt selected. | No charge; attempt is not billable until finalization. |
| `first_token` | First downstream token/chunk sent to buyer. | Failover after this point is unsafe; partial billing policy applies if failure occurs. |
| `completed` | Stream completed normally or non-stream response returned. | Eligible for final billing. |
| `client_aborted` | Buyer disconnected/cancelled. | Use actual usage if available; otherwise apply beta policy. |
| `upstream_failed` | Supplier/upstream failed. | Pre-first-token failures can retry; post-first-token failures cannot be transparently stitched. |
| `retried` | Attempt failed before first token and gateway is trying another candidate. | Prior attempt remains non-buyer-billable unless reconciliation proves upstream quota consumption and business policy says otherwise. |
| `finalized` | Billing finalizer decided outcome and wrote ledger/no-charge record exactly once. | Terminal financial state. |

### 11.4 Retry Rules

1. Retry/fallback is allowed only before `first_token`.
2. After `first_token`, do not stitch another supplier response into the stream.
3. A retried logical request must keep the same `gateway_request_id` and create a new `route_attempt_id`.
4. Billing finalization chooses one winning billable outcome for the logical request.
5. Failed attempts remain visible for audit and gross-margin analysis.

### 11.5 Client Abort Rules

1. Record `client_aborted` even if upstream continues briefly or connector cancellation races.
2. If usage is available, finalize according to actual usage and product policy.
3. If usage is unavailable, default beta-safe policy should be `buyer no-charge, supplier no-credit, operational loss tracked`, unless business terms explicitly authorize estimated billing.
4. Reconciliation may later create adjustment entries if authoritative usage is discovered.

## 12. Billing and Settlement Idempotency Strategy

### 12.1 Core Invariants

- One logical buyer request has one `gateway_request_id`.
- One logical request may have multiple `route_attempts`.
- Ledger finalization happens once per `gateway_request_id`.
- Buyer debit, supplier credit, and platform fee entries are grouped by one `entry_group_id`.
- Each ledger entry has deterministic idempotency key.
- Retried/fallback attempts cannot create multiple buyer debits.
- Ledger corrections are adjustment entries, not edits/deletes.

### 12.2 Idempotency Keys

Recommended deterministic keys:

- Gateway request creation: `request:{buyer_api_key_id}:{idempotency_key}` if buyer provides idempotency key.
- Buyer usage debit: `ledger:request:{gateway_request_id}:buyer_debit`.
- Supplier usage credit: `ledger:request:{gateway_request_id}:supplier_credit:{winning_route_attempt_id}`.
- Platform fee: `ledger:request:{gateway_request_id}:platform_fee`.
- Top-up credit: `ledger:topup:{topup_id}:credit`.
- Withdrawal debit: `ledger:withdrawal:{withdrawal_request_id}:debit`.
- Refund: `ledger:request:{gateway_request_id}:refund:{reason_code}`.

### 12.3 Finalization Algorithm Draft

1. Load `gateway_request` and all `route_attempts` in a transaction.
2. If already `finalized`, return existing finalization result.
3. Select final outcome:
   - Success with usage.
   - Success missing usage.
   - Partial after first token.
   - Client abort.
   - Pre-first-token failure after retries exhausted.
   - Rejected before routing.
4. Determine winning attempt if any.
5. Load pricing and settlement rule versions active at request time.
6. Calculate billable units and amounts.
7. Insert ledger entries using deterministic idempotency keys.
8. Mark request `finalized` with final outcome.
9. Emit receipt event and update rollup queues.

### 12.4 Retry/Fallback Duplicate Charge Prevention

- Do not bill inside connector/executor.
- Do not bill individual route attempts directly.
- Only finalizer writes ledger entries.
- Unique ledger idempotency keys prevent duplicate entries if finalizer runs twice.
- Unique `(buyer_api_key_id, idempotency_key)` prevents duplicate logical requests when buyer retries with same key.
- Route attempts record upstream cost exposure separately from buyer billing.

### 12.5 Supplier Credit Policy

Default MVP recommendation:

- Credit supplier only for the winning buyer-billable attempt.
- Do not credit failed pre-first-token attempts by default.
- Track failed attempts that may have consumed supplier quota as operational risk.
- Revisit supplier compensation after provider-side reconciliation data is available.

Configurable beta alternatives:

- `winner_only`: simplest and recommended initially.
- `upstream_consumed_only`: credit any attempt with authoritative usage, even if buyer not charged; lowers platform margin but may be fairer to suppliers.
- `manual_adjustment`: admin can compensate suppliers via adjustment entries after dispute/reconciliation.

## 13. Routing Scoring Formula Draft

### 13.1 Candidate Filters

Before scoring, exclude accounts that fail any required condition:

- Supplier account status is not `active`.
- Health state is `unhealthy` or cooldown is active.
- Model capability does not match request model/endpoint.
- Sellable quota exhausted or policy inactive.
- Buyer policy disallows supplier/provider/model.
- Admin risk flag blocks routing.
- Affinity target exists but is invalid due to quota, health, cooldown, disable, or capability change.

### 13.2 Score Formula

For each candidate supplier account:

```text
score =
  (model_capability_score        * W_model_capability) +
  (remaining_sellable_quota_score * W_remaining_quota) +
  (health_score                  * W_health) +
  (cooldown_score                * W_cooldown) +
  (latency_score                 * W_latency) +
  (recent_failure_score          * W_recent_failures) +
  (session_affinity_score        * W_session_affinity) +
  (quota_drain_urgency_score     * W_quota_drain_urgency)
```

Initial weight recommendation:

| Factor | Initial Weight | Direction |
|---|---:|---|
| `model_capability_score` | 100 | Hard match should dominate; non-match filtered out. |
| `health_score` | 30 | Healthy accounts preferred. |
| `session_affinity_score` | 25 | Preserve conversations/cache locality. |
| `remaining_sellable_quota_score` | 20 | Avoid exhausted accounts and distribute capacity. |
| `cooldown_score` | 20 | Penalize recently cooled accounts heavily. |
| `recent_failure_score` | 15 | Penalize failure bursts. |
| `latency_score` | 10 | Prefer lower latency after correctness. |
| `quota_drain_urgency_score` | 10 | Encourage use of quota near period expiry. |

### 13.3 Factor Definitions

- `model_capability_score`: 1.0 for exact supported model/endpoint; 0 if unsupported and filtered out; optional 0.8 for compatible alias if admin configured.
- `remaining_sellable_quota_score`: normalized remaining sellable quota ratio, capped to avoid all traffic flowing to largest supplier.
- `health_score`: 1.0 healthy, 0.5 degraded, 0 cooldown/unhealthy filtered.
- `cooldown_score`: 1.0 no cooldown, decays from 0 to 1 after cooldown expiry if warm-up mode is desired.
- `latency_score`: normalized inverse of EWMA latency.
- `recent_failure_score`: 1.0 minus normalized recent failure rate.
- `session_affinity_score`: 1.0 if valid affinity hit; 0.3 for same supplier group/provider; 0 for no affinity.
- `quota_drain_urgency_score`: increases as policy period end approaches and unused sellable quota remains.

### 13.4 Route Reason Codes

Required route reason codes:

- `affinity_hit`
- `affinity_miss`
- `affinity_broken_quota`
- `affinity_broken_health`
- `affinity_broken_cooldown`
- `affinity_broken_admin_disabled`
- `score_selected`
- `retry_bootstrap`
- `no_eligible_supplier`
- `manual_admin_disable`
- `quota_drain_priority`

## 14. UX Design

### 14.1 Buyer Before / After

Before:

```text
Buyer has occasional AI API demand
  -> must buy full subscription / official API / opaque relay
  -> unclear model mapping, pricing, and usage trust
```

After:

```text
Buyer registers
  -> tops up balance
  -> creates API key
  -> copies OpenAI-compatible base URL
  -> sends streaming request
  -> sees balance, usage receipt, model, tokens, multiplier, and request outcome
```

### 14.2 Supplier Before / After

Before:

```text
Supplier has unused subscription quota
  -> quota expires unused
  -> manual sharing is risky and unsupported operationally
```

After:

```text
Supplier registers
  -> connects authorized subscription account
  -> sets sellable quota percentage
  -> passes health check
  -> receives routed usage
  -> sees earnings
  -> submits withdrawal request for admin review
```

### 14.3 Admin Before / After

Before:

```text
Operator cannot safely run a two-sided quota marketplace from generic relay logs
```

After:

```text
Admin configures models/pricing/settlement
  -> monitors supplier health and route attempts
  -> reviews top-ups, ledger, risk flags, reconciliation
  -> approves/rejects withdrawals
```

### 14.4 Interaction Changes

| Touchpoint | Before | After | Notes |
|---|---|---|---|
| Buyer API access | Subscription/API purchase or opaque relay | Top up + API key + OpenAI-compatible base URL | MVP trust differentiator. |
| Supplier quota | Unused or manually shared | Connected account + sellable percentage | Must protect credentials. |
| Billing | Opaque usage/cost | Ledger-backed receipts | Avoid exposing supplier identity. |
| Routing | Single account or opaque routing | Quota-aware routing with reason codes | Admin-visible route audit. |
| Payout | None/manual off-platform | Withdrawal request + admin review | No automated payout in MVP. |

## 15. Files and Artifacts to Create During Implementation

Because the repository is currently greenfield, exact file paths depend on the selected stack. The implementation should create a project structure that maps cleanly to these domains.

Recommended stack default if no further stack decision is made:

- Frontend and backend control plane: Next.js or Node modular monolith.
- Supplier connector sidecar: CLIProxyAPI pinned as separate internal service, not vendored into the app source initially.
- Database: PostgreSQL.
- Cache/jobs: Redis.

Recommended conceptual module paths for a TypeScript/Next.js implementation:

| Module | Action | Purpose |
|---|---|---|
| `src/modules/auth` | Create | Users, sessions, roles, RBAC. |
| `src/modules/buyer-keys` | Create | API key creation, hashing, scopes, revocation. |
| `src/modules/wallets` | Create | Wallet projections, top-up views. |
| `src/modules/suppliers` | Create | Supplier account metadata, connection flow, quota policies. |
| `src/modules/gateway` | Create | OpenAI-compatible public API. |
| `src/modules/routing` | Create | Candidate filters, score formula, affinity, circuit breaker. |
| `src/modules/connector` | Create | CLIProxyAPI sidecar/SDK adapter interface. |
| `src/modules/usage` | Create | Usage events and request lifecycle. |
| `src/modules/ledger` | Create | Immutable ledger and finalization. |
| `src/modules/pricing` | Create | Pricing and settlement rules. |
| `src/modules/payments` | Create | Top-up orders and callbacks. |
| `src/modules/withdrawals` | Create | Supplier withdrawal workflow. |
| `src/modules/admin` | Create | Admin APIs and dashboards. |
| `src/modules/observability` | Create | Logs, metrics, audit logs, reconciliation. |
| `db/migrations` | Create | Schema migrations. |
| `tests/unit` | Create | Unit tests for services/formulas. |
| `tests/integration` | Create | API, database, ledger, connector contract tests. |
| `tests/e2e` | Create | Buyer/supplier/admin critical paths. |

If a Go backend is chosen instead, preserve the same domain boundaries with Go packages and keep connector integration in a separate adapter package.

## 16. Patterns to Mirror

The local project has no implementation code yet, so there are no internal code patterns to mirror. Implementation should mirror architectural patterns from planning artifacts without copying upstream code.

### 16.1 Gateway Pipeline Pattern

Source references:

- `new-api`: relay router/auth/controller/billing/channel pipeline.
- `CLIProxyAPI`: API handler -> auth scheduler -> executor -> stream forwarding.

Marketplace pattern to implement:

```text
Authenticate buyer key
  -> validate model/scope/spend/rate limit
  -> create gateway request
  -> choose supplier route
  -> create route attempt
  -> execute connector stream
  -> record lifecycle events
  -> finalize billing exactly once
```

### 16.2 Error Handling Pattern

- API-facing errors should be safe and OpenAI-compatible where applicable.
- Internal logs should include request ID, route attempt ID, supplier account ID, error class, and safe reason code.
- Do not leak raw upstream credentials, provider tokens, supplier identity, or private account data.
- Distinguish retryable pre-first-token failures from non-retryable post-first-token stream failures.

### 16.3 Logging Pattern

Log structured events for:

- `gateway.request.started`
- `gateway.request.rejected`
- `routing.candidate.filtered`
- `routing.route.selected`
- `connector.attempt.started`
- `stream.first_token`
- `stream.completed`
- `stream.client_aborted`
- `stream.upstream_failed`
- `billing.finalized`
- `billing.finalization_skipped_duplicate`
- `payment.topup.confirmed`
- `withdrawal.reviewed`
- `admin.security_action`

### 16.4 Repository / Service Pattern

Use clear service boundaries:

- Repositories perform database reads/writes.
- Services enforce business invariants.
- Controllers/API routes translate HTTP requests/responses.
- Background jobs call services, not repositories directly.
- Ledger writes go only through ledger service.

### 16.5 Test Pattern

Follow TDD per project instructions:

1. Write failing unit/integration tests.
2. Implement minimal code.
3. Refactor.
4. Verify 80%+ coverage.

Key tests must cover streaming lifecycle and idempotent ledger finalization before real traffic.

## 17. Phase-by-Phase Execution Plan

### Phase 0: Pre-Implementation Decisions

**Status**  
Completed by ADR-0002: `/Users/leo/everyones-api/.claude/PRPs/adrs/0002-use-clean-room-marketplace-control-plane-with-cliproxyapi-data-plane-adapter.md`.

**Goal**  
Resolve decisions that affect architecture and cannot safely be guessed during implementation.

**Modules**  
Architecture governance, license strategy, stack selection, payment selection, provider/model beta scope.

**Database Changes**  
None.

**API/UI Changes**  
None.

**Testing Requirements**  
None.

**Acceptance Criteria**

- Completed: `new-api` is reference-only / clean-room for MVP; no fork or copied code.
- Completed: MVP stack is TypeScript / Next.js modular monolith with PostgreSQL and Redis.
- Completed: CLIProxyAPI is a pinned MIT internal sidecar behind a `SupplierConnector` adapter.
- Completed: first beta model scope is `gpt-5.5`, `gpt-5.4`, `gpt-5.3-codex`, and `gpt-5.3-codex-spark`, exposed first through `POST /v1/chat/completions` and `GET /v1/models`.
- Completed: beta starts with admin-confirmed manual top-up fallback and prefers 易支付 as the first automated payment integration.
- Completed: partial-stream billing is conservative; no estimated buyer charges when authoritative usage is missing.
- Completed: supplier credits are winner-only in MVP, with failed attempts handled through reconciliation/manual adjustment when justified.
- Completed: settlement rules are versioned and configurable, with default proposed supplier share ratio of 70%.
- Completed: closed beta expansion requires request success >= 95%, ledger finalization success >= 99.5%, duplicate billing incidents = 0, and daily reconciliation.

**Risk and Rollback / Degradation**

- Risk: choosing fork path without AGPL strategy creates commercial/legal exposure.
- Mitigation: default to clean-room and reference-only `new-api`.
- Rollback: if fork path is rejected later, no code needs removal if clean-room was followed.

**Implementation Guidance**

- Treat ADR-0002 as the source of truth for Phase 0 decisions during implementation.
- Start implementation at Phase 1: Foundation & Repo Bootstrap.
- If the user later wants to fork `new-api`, directly reuse AGPL code, change the backend stack, estimate missing streaming usage, or automate supplier payouts, record a superseding/additional ADR first.

---

### Phase 1: Foundation & Repo Bootstrap

**Goal**  
Create the greenfield app foundation, database baseline, auth/roles, configuration, and test harness.

**Modules**

- Auth/users/roles.
- Wallet table anchors.
- Admin bootstrap.
- Database migrations.
- Redis connection.
- Observability baseline.
- CI/test scripts.

**Database Changes**

Create:

- `users`
- `roles`
- `user_roles`
- `wallets`
- `audit_logs`
- initial `model_catalog` if model config is included early.

**API/UI Changes**

- Basic register/login or closed-beta invite login.
- Role-aware shell routes for buyer/supplier/admin.
- Admin bootstrap path or seed script.

**Testing Requirements**

- Unit tests for role checks.
- Integration tests for user creation and wallet creation.
- Migration up/down validation.
- Basic UI smoke test if frontend created.

**Acceptance Criteria**

- App starts locally.
- PostgreSQL migrations apply cleanly.
- Redis connectivity verified if used in Phase 1.
- Buyer/supplier/admin roles exist.
- Authenticated user can access correct shell route.
- Test suite runs in CI/local command.

**Risk and Rollback / Degradation**

- Risk: overbuilding auth/product shell.
- Mitigation: only build roles and routes needed by MVP.
- Degradation: if Redis unavailable locally, app can boot with degraded features disabled, but routing phases require Redis.

---

### Phase 2: Supplier Connector Spike

**Goal**  
Validate CLIProxyAPI as supplier connector/data-plane component using one authorized account and one streaming model call.

**Modules**

- Supplier account connection.
- Connector adapter interface.
- CLIProxyAPI sidecar or SDK PoC.
- Credential storage abstraction.
- Health/capability check.
- Stream event capture contract.

**Database Changes**

Create:

- `supplier_accounts`
- `supplier_quota_policies`
- connector session/pending connection table if needed.

**API/UI Changes**

- Supplier starts connection.
- Supplier sees connection status.
- Admin can inspect supplier account health.
- Internal connector callback endpoint or sidecar callback routing.

**Testing Requirements**

- Connector contract tests with mocked connector.
- Integration test for supplier account status transitions.
- Security test that raw credentials are never returned from APIs.
- Manual PoC with one authorized account:
  - connect account,
  - refresh token or verify token state,
  - perform streaming call,
  - observe first token/completion/usage/failure signals.

**Acceptance Criteria**

- One supplier account can be connected in non-production.
- System records supplier account metadata without exposing credentials.
- One streaming request can be executed through connector path in a controlled test.
- Connector emits enough metadata to build request-attempt finalization.
- CLIProxyAPI management endpoints are not public.

**Risk and Rollback / Degradation**

- Risk: CLIProxyAPI cannot expose selected account/usage metadata needed by marketplace.
- Mitigation: wrap sidecar with adapter and add connector contract; if insufficient, switch to SDK or clean-room connector for required provider only.
- Rollback: disable supplier account and use mocked connector for gateway/ledger development until connector gap is resolved.

---

### Phase 3: Buyer Gateway Skeleton

**Goal**  
Provide buyer-facing API keys and an OpenAI-compatible gateway shell that can authenticate requests and pass a streaming request to one supplier route.

**Modules**

- Buyer API keys.
- Gateway auth.
- Model catalog.
- Basic request lifecycle.
- Connector invocation.

**Database Changes**

Create:

- `buyer_api_keys`
- `gateway_requests`
- `route_attempts`
- `usage_events` initial version.

**API/UI Changes**

- Buyer API key CRUD.
- `POST /v1/chat/completions`.
- `GET /v1/models`.
- Buyer quickstart page with base URL/key display.

**Testing Requirements**

- Unit tests for API key hashing/verification.
- Integration tests for key create/revoke/auth failures.
- Gateway tests for missing key, revoked key, disallowed model, insufficient setup/no supplier.
- Streaming test with mocked connector.

**Acceptance Criteria**

- Buyer can create API key and see plaintext once.
- Gateway rejects invalid/revoked keys.
- Gateway creates request and attempt records.
- Gateway can stream through a single configured supplier connector in test environment.
- First token and completion events are persisted.

**Risk and Rollback / Degradation**

- Risk: OpenAI compatibility surface expands too quickly.
- Mitigation: only implement `/v1/chat/completions` and `/v1/models` first.
- Degradation: if streaming connector unstable, keep mocked connector tests green and continue ledger/routing design behind contracts.

---

### Phase 4: Routing & Context Affinity

**Goal**  
Route across multiple eligible supplier accounts while respecting quota, health, cooldown, and session affinity.

**Modules**

- Routing engine.
- Candidate filters.
- Score formula.
- Redis affinity.
- Circuit breaker.
- Retry policy.
- Route reason codes.

**Database Changes**

Update/create:

- Add scoring snapshots and reason codes to `route_attempts`.
- Add `route_affinity_records` optional debug table.
- Add supplier health metrics fields or separate `supplier_health_events`.

**API/UI Changes**

- Admin route-attempt inspection.
- Admin supplier health/cooldown controls.
- Supplier view shows active/paused/cooldown state.

**Testing Requirements**

- Unit tests for candidate filtering.
- Unit tests for score formula and tie-breaks.
- Integration tests for session affinity hit/break.
- Integration tests for circuit breaker and cooldown.
- Streaming retry tests:
  - pre-first-token retry succeeds,
  - post-first-token failure does not retry/stitch.

**Acceptance Criteria**

- Requests distribute among eligible suppliers.
- Same `X-Session-ID` routes to same supplier when valid.
- Affinity breaks when quota/health/cooldown/admin disable invalidates account.
- Pre-first-token failures retry within bounded policy.
- Route reason codes are visible in admin/debug records.

**Risk and Rollback / Degradation**

- Risk: routing over-optimizes quota drain and harms success rate/cache locality.
- Mitigation: health and affinity weights dominate quota-drain weight initially.
- Degradation: admin can switch to conservative mode: healthiest-first or single supplier group.

---

### Phase 5: Billing Ledger & Pricing

**Goal**  
Make every successful, failed, retried, and aborted request financially auditable with idempotent finalization.

**Modules**

- Pricing rules.
- Settlement rules.
- Ledger service.
- Billing finalizer.
- Wallet projections.
- Usage receipts.
- Reconciliation basics.

**Database Changes**

Create/update:

- `pricing_rules` if separate.
- `settlement_rules`.
- `ledger_entries`.
- Add `final_outcome`, `finalized_at`, `pricing_rule_id`, `settlement_rule_id` to request/finalization records as needed.
- `reconciliation_runs` initial table.

**API/UI Changes**

- Buyer wallet balance and usage receipts.
- Supplier earnings summary.
- Admin ledger search.
- Admin pricing/settlement config.

**Testing Requirements**

- Unit tests for pricing calculations.
- Unit tests for settlement calculations.
- Unit tests for ledger immutability/idempotency.
- Integration tests for finalization outcomes:
  - success,
  - pre-first-token retry success,
  - pre-first-token total failure no charge,
  - post-first-token partial failure,
  - client abort with usage,
  - client abort without usage,
  - duplicate finalizer execution.
- Property-style tests for ledger balance projection if feasible.

**Acceptance Criteria**

- Ledger entries are append-only.
- Duplicate finalization does not duplicate buyer debit/supplier credit/platform fee.
- Wallet balance derives correctly from ledger.
- Buyer receipts show safe model/usage/charge/outcome details.
- Supplier earnings derive from supplier credit entries.

**Risk and Rollback / Degradation**

- Risk: billing policy uncertainty for partial failures and supplier compensation.
- Mitigation: configure beta policy; default conservative no-charge when authoritative usage is missing.
- Degradation: admin can apply manual adjustment entries after reconciliation.

---

### Phase 6: Web Dashboards

**Goal**  
Build minimum buyer/supplier/admin dashboards needed to operate the marketplace without database access.

**Modules**

- Buyer dashboard.
- Supplier dashboard.
- Admin dashboard.
- Usage/ledger visualizations.
- Role-based navigation.

**Database Changes**

- Add `daily_rollups` or materialized views only if needed for performance.
- Add saved admin filters only if needed.

**API/UI Changes**

Buyer:

- Balance/top-up summary.
- API key management.
- Usage receipts.
- Model pricing page.

Supplier:

- Account connection status.
- Quota policy editing.
- Health/usage/earnings.
- Withdrawal request creation.

Admin:

- Supplier review.
- Route attempts.
- Ledger.
- Pricing/settlement.
- Top-ups.
- Withdrawals.
- Risk flags.

**Testing Requirements**

- Component/unit tests for critical forms.
- Integration tests for dashboard APIs.
- E2E tests for buyer critical path and supplier critical path.
- Browser QA for UI golden path and edge cases.

**Acceptance Criteria**

- Buyer can create/revoke key and view usage/balance.
- Supplier can connect/view account and set sellable percentage.
- Supplier can submit withdrawal request.
- Admin can review supplier, inspect route attempt, inspect ledger, and review withdrawal.
- UI follows clean Claude-inspired direction and does not copy upstream UI.

**Risk and Rollback / Degradation**

- Risk: dashboard scope creep delays beta.
- Mitigation: keep admin tables functional before visual polish.
- Degradation: admin-only internal pages can be plain but complete; buyer/supplier pages require trust-building polish.

---

### Phase 7: Payments & Withdrawal Review

**Goal**  
Close buyer top-up and supplier withdrawal loops for beta.

**Modules**

- Payment integration.
- Top-up callback finalization.
- Withdrawal review workflow.
- Payout audit logs.

**Database Changes**

Create/update:

- `topups` full fields.
- `withdrawal_requests` full fields.
- Add payment callback audit table if needed.
- Add withdrawal ledger idempotency constraints.

**API/UI Changes**

- Buyer create top-up and payment result view.
- Payment callback/webhook endpoint.
- Supplier withdrawal request page.
- Admin withdrawal review actions.
- Admin payment/top-up review.

**Testing Requirements**

- Unit tests for payment signature/callback verification.
- Integration tests for top-up idempotency.
- Integration tests for withdrawal approve/reject/mark-paid.
- Security tests for forged callbacks and duplicate callbacks.
- E2E buyer top-up flow in sandbox/manual mode.

**Acceptance Criteria**

- Confirmed top-up credits buyer wallet once.
- Duplicate callback does not double-credit wallet.
- Supplier available balance prevents over-withdrawal.
- Admin approval/rejection is audit logged.
- Withdrawal debit is recorded exactly once according to chosen payout policy.

**Risk and Rollback / Degradation**

- Risk: payment provider callback instability or unclear first payment method.
- Mitigation: start with one payment path; allow manual admin top-up confirmation in beta with strict audit logs.
- Degradation: operate closed beta with manual top-up confirmation until payment integration is reliable.

---

### Phase 8: Closed Beta Hardening

**Goal**  
Prepare for limited paying users by adding controls, reconciliation, alerts, and operational runbooks.

**Modules**

- Rate limits.
- Spend caps.
- Abuse/anomaly flags.
- Reconciliation jobs.
- Exports.
- Alerts/metrics.
- Backup/deployment hardening.

**Database Changes**

Create/update:

- `risk_flags`.
- `reconciliation_runs` details.
- `daily_rollups`.
- Add indexes for route/ledger dashboards.

**API/UI Changes**

- Admin risk queue.
- Admin reconciliation run view.
- Buyer spend cap controls if exposed.
- Export endpoints for ledger/usage.

**Testing Requirements**

- Load smoke tests for expected beta traffic.
- Rate limit tests.
- Spend cap tests.
- Reconciliation job tests.
- Backup/restore dry run.
- E2E regression for buyer/supplier/admin critical paths.

**Acceptance Criteria**

- API request success rate measurable and meets chosen beta target.
- Rate limits and spend caps enforce correctly.
- Reconciliation identifies incomplete/finalization-missing requests.
- Admin can disable abusive key/supplier quickly.
- Deployment has backup/restore and basic alerting.

**Risk and Rollback / Degradation**

- Risk: observability gaps hide billing/routing issues.
- Mitigation: block beta until request IDs, route attempts, ledger finalization, and reconciliation dashboards are usable.
- Degradation: reduce beta traffic, restrict models, or route to a smaller trusted supplier pool.

## 18. Step-by-Step Task Breakdown for Implementation

These tasks should be executed phase by phase with TDD. They are listed as implementation order, not necessarily one PR each.

### Task 1: Record ADR-0002 for Implementation Path

- **Action**: Create short ADR confirming clean-room/reference-only `new-api`, CLIProxyAPI sidecar/SDK strategy, backend stack, and payment/provider initial choices.
- **Implement**: Documentation only.
- **Mirror**: Existing ADR format in `.claude/PRPs/adrs/0001-use-new-api-and-cliproxyapi-as-upstream-foundations.md`.
- **Imports**: None.
- **Gotcha**: Do not defer AGPL decision into coding if choosing fork/direct reuse.
- **Validate**: ADR accepted by user before code implementation.

### Task 2: Bootstrap App, Database, Test Harness

- **Action**: Create project skeleton, migrations, test runner, configuration validation.
- **Implement**: Auth shell, DB connection, Redis connection, environment schema.
- **Mirror**: Greenfield modular monolith; many small cohesive files.
- **Imports**: Chosen framework/database/test libraries only after stack decision.
- **Gotcha**: Do not introduce upstream code or UI assets.
- **Validate**: App starts; migrations apply; basic tests pass.

### Task 3: Implement Users/Roles/Wallet Anchors

- **Action**: Add users, roles, user_roles, wallets, audit logs.
- **Implement**: Role guard and wallet creation on user/role activation.
- **Mirror**: Repository/service/controller separation.
- **Imports**: Auth/session library chosen in Task 2.
- **Gotcha**: One user may need buyer and supplier roles.
- **Validate**: Integration tests for role checks and wallet creation.

### Task 4: Implement Supplier Account Model and Connector Adapter Contract

- **Action**: Add supplier account and quota policy data model plus connector interface.
- **Implement**: Mock connector first; then CLIProxyAPI PoC behind adapter.
- **Mirror**: CLIProxyAPI supplier connector responsibilities without copying code.
- **Imports**: None for mock; sidecar SDK/client only after PoC decision.
- **Gotcha**: Credential refs only; no plaintext credential API responses.
- **Validate**: Contract tests and security tests.

### Task 5: Implement Buyer API Keys

- **Action**: Add API key issuance, hashing, listing, revocation, auth middleware.
- **Implement**: Plaintext key returned once; hash stored; prefix displayed.
- **Mirror**: new-api token compatibility concerns conceptually, not code.
- **Imports**: Cryptographic hashing library appropriate for API keys.
- **Gotcha**: Never log plaintext API keys.
- **Validate**: Auth integration tests and leakage tests.

### Task 6: Implement Gateway Request and Usage Event Lifecycle

- **Action**: Add `/v1/chat/completions` and `/v1/models` shell with request/attempt/event persistence.
- **Implement**: Mock streaming connector to prove lifecycle.
- **Mirror**: State machine in this plan.
- **Imports**: HTTP/SSE streaming utilities from chosen framework.
- **Gotcha**: First token must be recorded before downstream payload commitment where possible.
- **Validate**: Streaming tests for completed, aborted, upstream failed.

### Task 7: Integrate Supplier Connector PoC

- **Action**: Connect one authorized account and execute a streaming call through adapter.
- **Implement**: Internal sidecar/SDK invocation and event normalization.
- **Mirror**: CLIProxyAPI connector/streaming/cooldown concepts.
- **Imports**: Internal HTTP client or Go SDK binding depending on integration mode.
- **Gotcha**: Keep CLIProxyAPI management endpoints private.
- **Validate**: Manual PoC and integration test with mocked sidecar responses.

### Task 8: Implement Routing Engine

- **Action**: Add candidate filtering, score formula, Redis affinity, circuit breakers, retry policy.
- **Implement**: Route reason codes and score snapshots.
- **Mirror**: Formula and retry rules in this plan.
- **Imports**: Redis client.
- **Gotcha**: Do not retry after first token.
- **Validate**: Unit/integration tests for filters, scoring, affinity, retry.

### Task 9: Implement Pricing, Settlement, and Ledger Finalizer

- **Action**: Add pricing/settlement config and immutable ledger finalization.
- **Implement**: Buyer debit, supplier credit, platform fee, top-up credit, adjustments.
- **Mirror**: Append-only ledger invariants.
- **Imports**: Decimal/money library; avoid floating point for money.
- **Gotcha**: Finalizer must be idempotent under concurrency.
- **Validate**: Duplicate finalizer tests and ledger projection tests.

### Task 10: Implement Top-Ups

- **Action**: Add selected payment method and top-up finalization.
- **Implement**: Top-up order, callback verification, ledger credit.
- **Mirror**: Payment idempotency strategy.
- **Imports**: Payment provider SDK/client if needed.
- **Gotcha**: Duplicate callbacks and forged callbacks.
- **Validate**: Callback signature and idempotency integration tests.

### Task 11: Implement Withdrawal Review

- **Action**: Add supplier withdrawal requests and admin review.
- **Implement**: Submit, review, approve/reject, mark paid, ledger debit.
- **Mirror**: Manual review default.
- **Imports**: None beyond app stack.
- **Gotcha**: Prevent over-withdrawal and duplicate debit.
- **Validate**: Workflow tests and audit log tests.

### Task 12: Implement Dashboards

- **Action**: Build buyer, supplier, and admin MVP UI.
- **Implement**: Critical-path pages and tables.
- **Mirror**: Claude-inspired clean design; do not copy `new-api` UI.
- **Imports**: Chosen UI library/design system.
- **Gotcha**: Admin functionality can be simple; buyer/supplier trust views need clarity.
- **Validate**: E2E tests and browser QA.

### Task 13: Implement Reconciliation and Abuse Controls

- **Action**: Add background jobs, risk flags, rate limits, spend caps, alerts.
- **Implement**: Stale finalization finder, duplicate usage detector, payment reconciliation, supplier failure anomaly flags.
- **Mirror**: Observability requirements in this plan.
- **Imports**: Queue/job library, metrics/logging stack.
- **Gotcha**: Reconciliation must create adjustment entries, not mutate ledger.
- **Validate**: Job tests, rate/spend limit tests, backup/restore dry run.

## 19. Testing Strategy

### 19.1 Unit Tests

| Area | Required Tests |
|---|---|
| API keys | Key generation, hashing, prefix display, revocation, scope/model checks. |
| Routing | Candidate filters, scoring, affinity hit/break, cooldown, failure penalty, quota drain urgency. |
| Streaming lifecycle | State transitions, invalid transitions, first-token semantics. |
| Pricing | Model multiplier, cached-token handling if supported, tier selection. |
| Settlement | Supplier share, platform fee, rule version selection. |
| Ledger | Entry immutability, idempotency keys, balance projection. |
| Top-ups | Payment state transitions and duplicate callback handling. |
| Withdrawals | Available balance check, approve/reject/paid transitions. |
| Abuse controls | Rate limit, spend cap, anomaly flag thresholds. |

### 19.2 Integration Tests

- Buyer key creates and authenticates gateway request.
- Gateway request with mocked connector completes and finalizes ledger.
- Gateway request fails before first token, retries, then finalizes once.
- Gateway request fails after first token and does not retry.
- Client abort with/without usage follows configured policy.
- Supplier account connection status transitions.
- Top-up callback credits once.
- Withdrawal review debits once.
- Admin disables supplier and routing excludes it.

### 19.3 E2E Tests

Buyer critical path:

1. Register/login buyer.
2. Top up or receive manual beta credit.
3. Create API key.
4. Send streaming API request.
5. View usage receipt and remaining balance.

Supplier critical path:

1. Register/login supplier.
2. Connect supplier account or use mocked connector in test.
3. Set sellable quota percentage.
4. See routed usage and earnings.
5. Submit withdrawal request.

Admin critical path:

1. Configure model/pricing/settlement.
2. Inspect route attempt.
3. Inspect ledger entries.
4. Review withdrawal.
5. Disable risky supplier/API key.

### 19.4 Edge Cases Checklist

- [ ] Missing/invalid/revoked buyer API key.
- [ ] Buyer insufficient balance.
- [ ] Buyer spend cap exceeded.
- [ ] No eligible supplier.
- [ ] Supplier disabled during active affinity.
- [ ] Supplier cooldown active.
- [ ] Pre-first-token upstream failure.
- [ ] Post-first-token upstream failure.
- [ ] Client abort before first token.
- [ ] Client abort after first token.
- [ ] Missing upstream usage chunk.
- [ ] Duplicate buyer `Idempotency-Key`.
- [ ] Duplicate billing finalizer execution.
- [ ] Duplicate payment callback.
- [ ] Withdrawal requested above available balance.
- [ ] Admin adjustment after reconciliation.
- [ ] Redis unavailable for affinity/rate limit.
- [ ] Connector sidecar unavailable.

## 20. Validation Commands

Final commands depend on selected stack. The implementation must define equivalent commands in package scripts or Makefile.

### Static Analysis

```bash
# Example for TypeScript stack
npm run typecheck
npm run lint
```

Expect: zero type/lint errors.

### Unit Tests

```bash
npm run test:unit
```

Expect: all unit tests pass.

### Integration Tests

```bash
npm run test:integration
```

Expect: database-backed API, ledger, routing, payment, and connector-contract tests pass.

### E2E Tests

```bash
npm run test:e2e
```

Expect: buyer, supplier, and admin critical paths pass.

### Database Validation

```bash
npm run db:migrate
npm run db:check
```

Expect: migrations apply cleanly and schema is current.

### Coverage

```bash
npm run test:coverage
```

Expect: at least 80% coverage, with required coverage over ledger, routing, and gateway lifecycle.

### Browser Validation

```bash
npm run dev
```

Then verify in browser:

- Buyer dashboard key/top-up/usage path.
- Supplier connection/quota/withdrawal path.
- Admin route/ledger/withdrawal path.

## 21. Acceptance Criteria for the MVP Plan

- [ ] ADR-0002 or explicit user confirmation resolves implementation path and stack decisions.
- [ ] Control plane/data plane/supplier connector/ledger boundaries are implemented as separate modules.
- [ ] Buyer can top up, create API key, call OpenAI-compatible streaming endpoint, and view usage receipt.
- [ ] Supplier can connect account, set sellable quota percentage, see earnings, and request withdrawal.
- [ ] Admin can configure pricing/settlement, review routes/ledger, disable accounts/keys, and review withdrawals.
- [ ] Streaming states are persisted: `started`, `routed`, `first_token`, `completed`, `client_aborted`, `upstream_failed`, `retried`, `finalized`.
- [ ] Retry/fallback cannot double-charge or double-credit.
- [ ] Ledger is append-only and balances are projections.
- [ ] Reconciliation jobs detect incomplete requests and duplicate/missing financial records.
- [ ] Tests cover routing, streaming lifecycle, ledger idempotency, top-up idempotency, and withdrawal review.
- [ ] Browser QA verifies critical dashboards before reporting completion.

## 22. Risks and Mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---:|---:|---|
| AGPL contamination from `new-api` direct reuse | Medium | High | Default to clean-room/reference-only; ADR required for fork/commercial license. |
| CLIProxyAPI adapter cannot expose required lifecycle metadata | Medium | High | PoC early; adapter contract; switch sidecar/SDK/clean-room connector if needed. |
| Streaming accounting errors | Medium | High | Persist explicit lifecycle states; finalizer idempotency; reconciliation jobs. |
| Retry/fallback duplicate billing | Medium | High | Ledger writes only in finalizer; deterministic idempotency keys. |
| Supplier account volatility | High | High | Health checks, cooldowns, circuit breakers, admin disable, fallback pool. |
| Context/cache loss from over-routing | Medium | Medium | Redis affinity; high affinity weight; break only on clear invalidation. |
| Settlement ratio uncertainty | High | Medium | Configurable settlement rules; beta experiments; versioned rule capture. |
| Abuse/key leakage | High | High | Hashed keys, scopes, spend caps, rate limits, anomaly flags, revocation. |
| Payment callback fraud/duplicates | Medium | High | Signature verification, idempotency keys, audit logs, manual review fallback. |
| Dashboard scope creep | Medium | Medium | Build minimum critical paths; admin tables before visual polish. |
| Operational visibility gaps | Medium | High | Request IDs, attempt IDs, structured logs, metrics, reconciliation dashboard. |

## 23. Open Questions

### 23.1 Answered Before Implementation

ADR-0002 answers the Phase 0 implementation blockers:

1. **License path**: `new-api` is reference-only / clean-room for MVP; no fork or copied code.
2. **Backend stack**: TypeScript / Next.js modular monolith with PostgreSQL and Redis.
3. **CLIProxyAPI integration mode**: pinned MIT internal sidecar behind `SupplierConnector` adapter.
4. **First beta provider/model scope**: GPT/Codex boundary with `gpt-5.5`, `gpt-5.4`, `gpt-5.3-codex`, and `gpt-5.3-codex-spark`.
5. **Payment method for v1**: admin-confirmed manual top-up fallback first; 易支付 preferred as first automated integration.
6. **Partial stream failure policy**: conservative billing; no estimated buyer charge without authoritative usage.
7. **Supplier credit policy for failed attempts**: winner-only by default; failed attempts require reconciliation/manual adjustment.
8. **Initial settlement formula**: versioned configurable settlement rules with default proposed supplier share ratio of 70%.
9. **Minimum beta success-rate target**: request success >= 95%, ledger finalization success >= 99.5%, duplicate billing incidents = 0, daily reconciliation operating.

### 23.2 Can Be Validated During Beta via Configuration

1. Exact pricing multipliers by model.
2. Minimum top-up amount.
3. Rate limit defaults.
4. Spend cap defaults.
5. Routing weights.
6. Session affinity TTL.
7. Quota drain urgency weight.
8. Supplier health score thresholds.
9. Buyer-visible receipt detail level.
10. Daily vs hourly rollup granularity.

## 24. Recommended Next Step

Phase 0 is complete via ADR-0002. The next workflow step is implementation, but implementation should start in a fresh session/window from Phase 1 rather than continuing in this planning session.

Proceed with:

```text
/prp-implement /Users/leo/everyones-api/.claude/PRPs/plans/ai-subscription-quota-marketplace.prp.md
```

Implementation should start at **Phase 1: Foundation & Repo Bootstrap**. Phase 2 supplier connector spike can begin after Phase 1 creates the project skeleton and adapter boundaries.

Do not fork or copy `new-api` code during implementation. Treat `new-api` as reference-only and treat CLIProxyAPI as a pinned MIT internal sidecar through a `SupplierConnector` adapter, per ADR-0002.

## 25. Confidence Score

**Confidence: 9/10** for starting Phase 1 implementation from this plan.

Why not 10/10:

- CLIProxyAPI sidecar integration metadata must still be validated with a real authorized account PoC in Phase 2.
- Payment provider details for 易支付 remain implementation-specific and should be validated before automated payment launch.
