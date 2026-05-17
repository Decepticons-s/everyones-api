# Frontend Real-Data Adaptation & Billing Attribution Plan

Created: 2026-05-18
Status: planned — to be implemented in a fresh session, one slice per session, browser-verified, then committed.

## Why this plan exists

Two problems were found while auditing the project against the two upstream
repos (new-api, CLIProxyAPI):

1. **Billing attribution is wrong.** The platform pre-selects one supplier
   account per tier and credits the 70% supplier share to it, but CLIProxyAPI's
   standard HTTP API cannot pin a request to a specific account — it round-robins
   internally. When a tier has more than one account, revenue is credited to the
   wrong supplier.
2. **The dashboard is mostly mock data.** `app/dashboard/page.tsx` ships large
   hardcoded `SELLER_*` / `BUYER_*` constants. Only the seller's own connected
   accounts are real. The admin page is 100% placeholder ("APIs pending").

This plan fixes both. Part A is the correctness fix; Parts B–D make the frontend
truly reflect backend state.

---

## Part A — Billing attribution fix (CLIProxyAPI cannot pin accounts)

### Root cause

- Platform picks one account: `findOneRoutableSupplierAccountForTier`
  (`src/modules/suppliers/supplier-repository.ts:658`, `LIMIT 1`, health-ordered).
- That account's `supplierUserId` flows into `chargeForRequest`
  (`app/api/v1/chat/completions/route.ts:363` → `src/modules/billing/billing-repository.ts:112`),
  which credits the `supplier_payable` wallet and writes a `supplier_payout`
  `wallet_transactions` row.
- The sidecar bridge `handleStreamingRequest`
  (`scripts/cliproxy-sidecar.ts:443`) receives `connectorAccountRef` but **ignores
  it** — it POSTs only `model`/`messages`/`stream` to CLIProxyAPI `/v1/chat/completions`.
- CLIProxyAPI's standard HTTP path has no header/body/query/model-alias to pin an
  account (`pinned_auth_id` exists in its SDK but is only wired to the WebSocket
  Responses handler). So the account that actually serves the request is chosen by
  CLIProxyAPI's round-robin and is generally NOT the one the platform credited.

### Decision: Option A — trust CLIProxyAPI's pool, attribute from usage data

CLIProxyAPI's usage records reliably carry the real account:
`usage.Record` has `AuthID`/`AuthIndex` (`sdk/cliproxy/usage/manager.go`), and the
Redis usage-queue JSON persists `auth_index` plus `request_id`, `provider`,
`model`, token counts, `failed` (`internal/redisqueue/plugin.go`).

### Implementation steps

1. **Demote pre-selection to an admission gate.**
   - Keep `findOneRoutableSupplierAccountForTier` only to answer "does this tier
     have any healthy account?" — if none, fail the request `402`/`503` as today.
   - Stop using its returned `supplierUserId`/`supplierAccountId` for billing
     attribution.

2. **Propagate the upstream `request_id`.**
   - The bridge already reads `chunk.id` as `upstreamRequestId` on the
     `first_token` event (`scripts/cliproxy-sidecar.ts:535`). Make it deterministic
     and persist it on the platform's `gateway_requests` row (add a column, e.g.
     `upstream_request_id TEXT`, via a new migration).
   - For non-stream requests, capture the response `id` similarly.

3. **Consume the CLIProxyAPI usage queue.**
   - Add a background consumer (new module, e.g.
     `src/modules/billing/usage-queue-consumer.ts`) that reads CLIProxyAPI's Redis
     usage-queue (or polls `GET /v0/management/usage-queue`).
   - For each usage record: match by `request_id` → read `auth_index` → map to the
     CLIProxyAPI auth-file name → map to the platform `supplier_account` via
     `connector_account_ref` → resolve the real `supplier_user_id`.

4. **Split billing into two phases.**
   - Buyer charge stays request-time (token-based, pre-flight 402 unchanged).
   - **Supplier 70% share moves to the async consumer**: only credit
     `supplier_payable` once the usage record (with the real account) is in.
   - Refactor `chargeForRequest` so buyer debit and supplier credit are separable;
     add `creditSupplierShareForUsage(gatewayRequestId, realSupplierUserId, ...)`.

5. **Reconciliation + tests.**
   - Handle usage records that never arrive (timeout → flag for operator).
   - Unit tests: attribution maps `auth_index` → correct supplier.
   - Integration test: two accounts in one tier, request served by account B,
     payout lands on B not A.

### Migration impact

- New migration: `gateway_requests.upstream_request_id`, and an attribution-state
  column (e.g. `supplier_payout_state` = `pending`/`settled`/`unmatched`).
- This corrects already-shipped Step 6 (billing). Update `PROJECT_PROGRESS.md`.

---

## Part B — Backend API gaps (read endpoints the frontend needs)

The data already exists in `gateway_requests`, `route_attempts`, `usage_events`,
`wallet_transactions`, `supplier_accounts`. What is missing is **read APIs** and
**session-cookie auth** for buyer pages. Add:

| New endpoint | Auth | Returns | Backed by |
|---|---|---|---|
| `GET /api/auth/me` (extend) | session | add `userId`, `displayName`, `email` | `users` |
| `GET /api/buyer/wallet` (session variant) | session cookie | balance + selectedTier | `billing-repository.getBuyerBalanceUsdCents` |
| `GET /api/buyer/transactions` | session/buyer-key | `request_charge` history (paginated) | `wallet_transactions` — new repo read |
| `GET /api/buyer/sessions` | session/buyer-key | buyer's gateway requests + tokens + amount | `gateway_requests` + `usage_events` — new repo read |
| `GET /api/buyer/pools` | session/buyer-key | available tiers, price/1k, healthy-account count | `pool_tier_pricing` + `supplier_accounts` count |
| `GET /api/suppliers/sessions` | session | seller's hosted sessions | `gateway_requests` by `supplier_user_id` |
| `GET /api/suppliers/earnings` | session | 7d earnings, payout history | `wallet_transactions` `supplier_payout` rows |
| `GET /api/suppliers/stats` | session | active accounts, sessions hosted, fees | aggregates |
| `GET /api/admin/overview` | admin session | platform counts, volume, quota burn | aggregates |
| `GET /api/admin/wallets` | admin session | buyer balances, supplier payables | `wallets` + `wallet_transactions` |
| `GET /api/admin/audit-logs` | admin session | audit entries | `audit_logs` |
| `GET /api/admin/supplier-accounts` | admin session | all connector/health state | `supplier_accounts` |

New repository reads to add (no new tables — data exists):
- `billing-repository`: `listBuyerTransactions`, `listSupplierPayouts`,
  `getSupplierEarningsSummary`.
- `supplier-repository`: `listGatewayRequestsBySupplier`,
  `listGatewayRequestsByBuyer`, `getSupplierStats`.
- Admin aggregate repo (new): platform-wide counts.

**Auth note:** `/api/buyer/wallet` and `/api/buyer/pool` currently require a buyer
API key (`Bearer eak_...`). The dashboard authenticates with a **session cookie**.
Either add session-cookie variants of the buyer endpoints, or have the dashboard
fetch/display the buyer key first. Recommended: session-cookie variants for
dashboard pages, keep the `eak_` variants for programmatic API use.

---

## Part C — Frontend mock→real replacement

### `app/dashboard/page.tsx` — delete all mock constants

Remove `SELLER_ACCOUNTS`, `BUYER_ACCOUNTS`, `SELLER_SESSIONS`, `BUYER_SESSIONS`,
`SELLER_SIGNALS`, `BUYER_SIGNALS` and the hardcoded greeting/balances/StatCards.

| UI element | Current (mock) | Replace with |
|---|---|---|
| `mode` seller/buyer toggle | free toggle | drive from `GET /api/auth/me` roles; only show modes the user holds |
| Greeting "Good evening, Wei." | hardcoded | `displayName` from `/api/auth/me` |
| TopBar `balance` | `'1,284.40'` / `'142.60'` | seller: `/api/suppliers/earnings`; buyer: `/api/buyer/wallet` |
| Seller StatCards | hardcoded values + sparklines | `/api/suppliers/stats` + `/api/suppliers/earnings` |
| Buyer StatCards | hardcoded | `/api/buyer/wallet` + `/api/buyer/sessions` aggregates |
| Buyer "Available accounts" (`BUYER_ACCOUNTS`) | mock cards | `/api/buyer/pools` — show tiers, price/1k, availability |
| `LogsTable` sessions | `SELLER_SESSIONS`/`BUYER_SESSIONS` | `/api/suppliers/sessions` or `/api/buyer/sessions` |
| `NotificationsPanel` signals | `SELLER_SIGNALS`/`BUYER_SIGNALS` | **defer** — no notifications backend. Hide panel or derive a minimal feed from recent sessions/health events. Do not ship fake signals. |
| Tip card | static copy | acceptable as static marketing copy; leave or mark clearly static |
| Seller's own accounts | already real (`/api/suppliers/accounts`) | keep |

Add proper loading / empty / error states for every new fetch (the seller
accounts block already has the pattern — reuse it).

### `app/admin/page.tsx` — build the real control plane

Replace the 6 placeholder `FEATURES` cards and the "APIs pending" badge with real
sections backed by Part B admin endpoints:
- Connectors / supplier accounts table (`/api/admin/supplier-accounts`)
- Usage analytics (`/api/admin/overview`)
- Billing & wallets (`/api/admin/wallets`)
- Audit log (`/api/admin/audit-logs`)
- Recent jobs — reconciliation runs (existing reconcile endpoint history)
- Model readiness (`model_catalog`)

Gate the page on an admin role from `/api/auth/me` (redirect non-admins to
`/forbidden`).

### Buyer "Quick start" button

Currently inert. Wire it to the existing buyer quickstart / API console flow.

---

## Part E — Route guard inconsistency (`/dashboard` is unprotected)

A three-way mismatch between the proxy matcher, the route policy, and the actual
pages. Found while auditing the 2 pre-existing test failures
(`tests/unit/auth.test.ts`, `tests/integration/proxy.test.ts`).

Current state:
- `proxy.ts` `config.matcher` = `['/buyer/:path*', '/supplier/:path*', '/admin/:path*']`.
- `canAccessPath` `protectedRouteRoles` (`src/modules/auth/roles.ts:5`) = `/admin`
  and `/dashboard`.
- Actual page folders: `app/admin` and `app/dashboard` only — there is **no
  `app/buyer` or `app/supplier`** (buyer + supplier views were merged into the
  `/dashboard` workspace with a mode toggle).

Consequences:
1. **Real security gap:** `/dashboard` is NOT in the proxy `matcher`, so the
   middleware never runs on it. The dashboard workspace has no route-level auth
   guard — an unauthenticated visitor can load `/dashboard` directly. Page-level
   checks (if any) are the only thing standing in the way.
2. `/buyer` and `/supplier` in the matcher point at non-existent pages — the
   middleware runs, `canAccessPath` returns `true` (not in `protectedRouteRoles`),
   request falls through to a 404. Dead, misleading config.
3. The 2 failing tests assert the old `/buyer` / `/supplier` route names and are
   stale — they predate the merge into `/dashboard`.

Fix steps:
1. `proxy.ts` — change `config.matcher` to `['/dashboard/:path*', '/admin/:path*']`.
2. `src/modules/auth/roles.ts` — `protectedRouteRoles` already lists `/admin` and
   `/dashboard` correctly; remove any remaining `/buyer` / `/supplier` assumptions.
   Confirm no other code references those prefixes.
3. Update `tests/unit/auth.test.ts` and `tests/integration/proxy.test.ts` to use
   `/dashboard` and `/admin` instead of `/buyer` / `/supplier`. Cover:
   unauthenticated `/dashboard` → redirect to `/login`; wrong-role `/admin` →
   redirect to `/forbidden`; correct role → allowed.
4. Verify in a browser: logged-out `/dashboard` redirects to `/login`;
   non-admin `/admin` redirects to `/forbidden`.

This also unblocks the suite — these are 2 of the 2 known pre-existing failures.
Best done early since Part C touches the dashboard and admin pages.

## Part D — Suggested slice sequencing (one per session)

Part A is independent of Parts B–D and is the highest-priority correctness fix.
Part E is small, self-contained, and best done first (it fixes a real auth gap
and unblocks the test suite).

0. **E1** — fix proxy matcher + route guard inconsistency; update stale
   `auth.test.ts` / `proxy.test.ts`.
1. **A1** — migration + propagate `upstream_request_id`; split `chargeForRequest`.
2. **A2** — usage-queue consumer + async supplier attribution + tests.
3. **B1** — extend `/api/auth/me`; add session-cookie buyer wallet endpoint.
4. **B2** — buyer read APIs: `/api/buyer/transactions`, `/sessions`, `/pools`.
5. **B3** — supplier read APIs: `/sessions`, `/earnings`, `/stats`.
6. **B4** — admin read APIs.
7. **C1** — dashboard: drive `mode`/greeting/balances from real auth + wallet.
8. **C2** — dashboard: StatCards + LogsTable from real APIs; remove mock constants.
9. **C3** — dashboard buyer: available pools from `/api/buyer/pools`.
10. **C4** — admin page rebuilt on real endpoints, role-gated.
11. **C5** — NotificationsPanel decision (hide or minimal real feed); wire Quick start.

Each slice: implement → `npm test` (keep 80%+) → browser click-through →
update `docs/progress/YYYY-MM-DD.md` + `PROJECT_PROGRESS.md` → commit.

---

## Reusable designs from new-api (reference, not blockers)

When implementing Part A/B, port these *designs* (new-api is Go — port logic, not
code):
- `decimal`-precise pricing + integer quota unit — already partially in
  `billing-repository`; keep cents-integer discipline.
- Token-table design (per-key quota / expiry / IP allowlist / model limits) —
  relevant later for `buyer-keys`.
- Redis sliding-window rate limit — relevant for gateway hardening.
- Topup state machine + `trade_no` idempotency — relevant for buyer top-up
  (Step 2, still "待开始").

Skip: new-api's `relay/` adapters (CLIProxyAPI covers upstreams), Midjourney/task
modules, affiliate codes.
