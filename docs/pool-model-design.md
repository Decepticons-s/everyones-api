# Pool-based Marketplace — Design

## Context

The platform relays buyer API traffic to supplier-owned AI subscription accounts.
Earlier work let suppliers connect accounts via real OAuth (commit 756944c). The
marketplace model is now settled: a **pooled-utility** model, not a matchmaking
marketplace. The traded good is a commodity (one ChatGPT Plus token is equivalent
to another), so buyers should not pick individual suppliers — they consume from a
pool and the platform handles load-balancing and failover.

## Model

- **Pool** = `(provider, tier)`. Tiers per provider:
  - `openai` → `plus`, `pro`
  - `anthropic` → `pro`, `max`
  - `gemini` → `pro`
- **Sellers**: after OAuth connect, the account is auto-tagged with its tier (from
  CLIProxyAPI's `id_token.plan_type`) and auto-placed into the matching pool — i.e.
  health-checked to `active`/`healthy` so it is immediately routable. No manual
  publish step.
- **Buyers**: one API key, **not** bound to a pool. The request's `model` field
  determines the pool. Switching model switches pool — zero client changes, the
  buyer uses a standard OpenAI SDK.
- **Pricing**: platform sets a price per pool (dynamic pricing deferred — Step 3).
  Suppliers contribute capacity and take a revenue share (deferred — Step 3).

## Routing

```
buyer request `model`
  → model_catalog lookup → (provider, pool_tier)
  → pick a healthy `active` supplier_account in that pool
  → stream via the connector
```

MVP routing match is exact: a model belongs to exactly one pool; an account serves
it when `account.provider = model.provider AND account.plan_tier = model.pool_tier`.
Tier-superset routing (a `pro` account also serving `plus` models) is a later
optimization.

## Data model changes

- `supplier_accounts`: add `plan_tier TEXT` (nullable; set on connect).
- `model_catalog`: add `pool_tier TEXT` (which tier's pool serves the model).
- Routing query selects on `provider + plan_tier`, `status = 'active'`,
  `health_state IN ('healthy','degraded')`.
- MVP drops the `supplier_quota_policies` gate from routing — pool membership is
  simply `(active, healthy, plan_tier set)`. Sellable-percentage / revenue split
  return in Step 3.

## Slices

### Step 1 — Seller → pool (make a connected account routable)

1a. Sidecar `completeConnection` / `refreshHealth` return a structured `planTier`
    (from `id_token.plan_type`); connector contract `CompleteConnectionResult` +
    `RefreshHealthResult` and the `cliproxy-sidecar-connector` Zod schemas carry it.
1b. Migration: `supplier_accounts.plan_tier`. `supplier-repository` /
    `supplier-service` persist it on finalize.
1c. `POST /api/suppliers/connections/complete` auto-runs a health refresh after
    finalize so the account reaches `active`/`healthy` and joins its pool.

### Step 2 — Buyer → pool routing

2a. Migration: `model_catalog.pool_tier`; seed existing models with their tier.
2b. `findOneRoutableSupplierAccountForModel` → resolves the model's `(provider,
    pool_tier)` from `model_catalog` and selects an account in that pool. Drop the
    hardcoded `'openai'` in `default-supplier-route-resolver`.
2c. Buyer model allowlist (`gateway-chat-completions-model-allowlist.ts`) derives
    from `model_catalog` instead of a hardcoded list.

### Step 3 — DEFERRED (not in this phase)

Pricing rate multipliers, per-request billing, buyer balance debit, supplier
revenue split, dynamic per-pool pricing.

## Verification

- Connect a `plus` Codex account → it lands `active`/`healthy` with `plan_tier='plus'`.
- `GET /api/suppliers/accounts` shows the tier.
- A buyer key calling `POST /api/v1/chat/completions` with a `plus`-pool model routes
  to that account; a `pro`-pool model with no `pro` account returns upstream-unavailable.
- `npm run typecheck`, `npm test` green.
