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
- **Tiers do not change which models are available.** Every tier unlocks the full
  model set; the tier differs only in built-in parameters (context window, rate
  limits, reasoning depth, etc.). The tier therefore drives the **billing
  multiplier**, not model availability or routing eligibility.
- **Sellers**: after OAuth connect, the account is auto-tagged with its tier (from
  CLIProxyAPI's `id_token.plan_type`) and auto-placed into the matching pool — i.e.
  health-checked to `active`/`healthy` so it is immediately routable. No manual
  publish step.
- **Buyers**: one API key. After getting the key the buyer **explicitly chooses
  which pool to use** and may switch pools at any time. The pool choice is a
  buyer-side selection — it is **not** derived from the request `model`. The
  requested model is passed through transparently; the platform does not gate or
  route on it.
- **Pricing**: platform sets a per-pool billing multiplier (dynamic pricing
  deferred — Step 3). Suppliers contribute capacity and take a revenue share
  (deferred — Step 3).

## Routing

```
buyer request (standard OpenAI-compatible, model passed through untouched)
  → resolve the buyer's currently-selected pool (provider, tier)
  → pick a healthy `active` supplier_account in that pool
  → forward via the connector / CLIProxyAPI request-forwarding rules
  → meter consumption → bill at the pool's multiplier
```

Routing match: an account serves the buyer's selected pool when
`account.provider = pool.provider AND account.plan_tier = pool.tier`,
`status = 'active'`, `health_state IN ('healthy','degraded')`.

**Open decision for the next session** — how the buyer's pool choice travels with
a request. Since the buyer uses a standard OpenAI SDK (only `model` is settable)
and keeps one switchable key, the pool selection is most naturally a mutable
server-side setting on the buyer key/account (e.g. a `selected_pool` column on
`buyer_api_keys`, toggled via a dashboard/API call). Confirm this before 2b.

## Data model changes

- `supplier_accounts`: `plan_tier TEXT` — DONE (migration 0008, Step 1).
- Buyer pool selection — a mutable `(provider, tier)` choice stored against the
  buyer key/account (mechanism to be confirmed — see Open decision above).
- ~~`model_catalog.pool_tier`~~ — migration 0009 added this under the earlier
  (incorrect) "model determines pool" assumption. **Superseded**: models are not
  pool-scoped. The column is currently unused; the next session should drop it
  (new migration) or leave it inert.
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

### Step 2 — Buyer → pool routing (NEXT SESSION)

2a. ~~Migration `model_catalog.pool_tier`~~ — DONE (migration 0009) but superseded
    by the corrected model; reconsider/drop it.
2b. Buyer pool selection: confirm + implement how the pool choice is stored
    against the buyer key/account, with an endpoint to switch it. Rewrite routing
    so it selects an account in the buyer's currently-selected pool
    (`provider + plan_tier` match); drop the hardcoded `'openai'` in
    `default-supplier-route-resolver` and the `supplier_quota_policies` gate.
    Update `dev-buyer-bootstrap` (its fabricated account needs a `plan_tier`) and
    rework the quota-gate cases in `api-v1-chat-completions-route-persistence.test.ts`
    around pool-tier routing.
2c. The buyer model allowlist is no longer pool-scoped — models pass through
    untouched. Revisit `gateway-chat-completions-model-allowlist.ts` accordingly.

### Step 3 — DEFERRED (not in this phase)

Per-pool billing multipliers, per-request consumption metering, buyer balance
debit, supplier revenue split, dynamic per-pool pricing.

## Verification

- Connect a `plus` Codex account → it lands `active`/`healthy` with `plan_tier='plus'`.
- `GET /api/suppliers/accounts` shows the tier.
- A buyer with a pool selected → requests forward to an account in that pool;
  switching the selected pool re-routes subsequent requests.
- `npm run typecheck`, `npm test` green.
