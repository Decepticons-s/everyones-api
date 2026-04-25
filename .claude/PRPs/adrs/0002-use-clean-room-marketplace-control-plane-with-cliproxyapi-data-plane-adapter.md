# ADR-0002: Use Clean-Room Marketplace Control Plane with CLIProxyAPI Data Plane Adapter

**Date**: 2026-04-25
**Status**: accepted
**Deciders**: Leo, Claude Code

## Context

ADR-0001 selected QuantumNous/new-api and router-for-me/CLIProxyAPI as upstream foundations, but left the concrete implementation path open for the PRP plan. The project needs to resolve Phase 0 decisions before implementation because license boundaries, runtime integration mode, model scope, payment path, streaming failure billing, supplier credit rules, and beta success targets all affect the first database schema and gateway/ledger design. The project has official franchise/authorization, so provider ToS risk is not treated as a blocking constraint; license risk remains separate, especially because new-api is AGPLv3 and CLIProxyAPI is MIT.

## Decision

Use a clean-room marketplace control plane and buyer gateway, with new-api used only as a product and architecture reference for MVP. Use CLIProxyAPI as a pinned MIT internal data-plane sidecar behind a `SupplierConnector` adapter, while the marketplace application owns users, wallets, buyer API keys, supplier quota policies, route attempts, immutable ledger entries, settlement, withdrawals, dashboards, and reconciliation.

Build the MVP as a TypeScript / Next.js modular monolith with PostgreSQL and Redis. The first beta model scope follows the CLIProxyAPI GPT/Codex boundary and supports `gpt-5.5`, `gpt-5.4`, `gpt-5.3-codex`, and `gpt-5.3-codex-spark` through `POST /v1/chat/completions` and `GET /v1/models`; other models/providers remain admin-configured future extensions.

For beta finance behavior, support admin-confirmed manual top-up as the initial fallback and prefer 易支付 as the first automated payment integration. Use conservative streaming billing: do not estimate buyer charges when authoritative usage is missing; credit suppliers only for the winning billable route attempt in MVP; use versioned settlement rules with a default proposed supplier share ratio of 70%; and do not expand closed beta until request success is at least 95%, ledger finalization success is at least 99.5%, duplicate billing incidents are zero, and daily reconciliation is operating.

## Alternatives Considered

### Alternative 1: Fork new-api as the product base
- **Pros**: Fastest path to buyer API key management, OpenAI-compatible gateway routes, pricing multiplier concepts, top-up flows, usage statistics, and admin pages.
- **Cons**: AGPLv3 creates network-service source-distribution obligations unless a compatible commercial/license path is chosen. new-api still lacks the marketplace-specific supplier account model, sellable quota policy, immutable two-sided ledger, supplier settlement, withdrawal review, and transparent route-attempt accounting.
- **Why not**: The MVP should avoid AGPL inheritance until there is an explicit open-source or commercial-license strategy. new-api remains reference-only for clean-room implementation.

### Alternative 2: Build every component from scratch, including supplier connector runtime
- **Pros**: Maximum control over architecture, IP boundary, security model, and marketplace semantics.
- **Cons**: Reimplements the highest-risk data-plane capabilities: OAuth/account connection, token refresh, provider execution, streaming translation, cooldown handling, multi-account selection, and session affinity.
- **Why not**: Too slow and risky for the MVP. CLIProxyAPI is MIT and already covers the supplier connector/runtime surface closely enough to validate via adapter.

### Alternative 3: Embed CLIProxyAPI SDK directly in the main backend
- **Pros**: Potentially tighter integration with selected account, usage, streaming, cooldown, and session-affinity metadata.
- **Cons**: Makes the main backend stack Go-centric or requires cross-language complexity if the product application is TypeScript/Next.js. It also risks coupling marketplace billing logic into data-plane internals too early.
- **Why not**: A sidecar preserves a clean boundary for the MVP. Direct SDK embedding can be revisited if the sidecar cannot expose required lifecycle metadata.

### Alternative 4: Use Go backend plus separate frontend
- **Pros**: Closer to both upstream stacks and potentially simpler in-process CLIProxyAPI SDK integration.
- **Cons**: Slower product/dashboard iteration for a web-only marketplace MVP and heavier frontend/backend coordination.
- **Why not**: The MVP needs fast dashboard, admin, buyer, and supplier iteration. TypeScript/Next.js modular monolith plus CLIProxyAPI sidecar is the better speed/control trade-off.

### Alternative 5: Charge estimated usage on partial streams with missing usage
- **Pros**: Protects platform and supplier revenue when upstream quota was likely consumed but usage metadata is unavailable.
- **Cons**: Creates buyer trust and dispute risk, especially during closed beta when accounting behavior is still being validated.
- **Why not**: Buyer trust is a core differentiator. Beta billing should be conservative: actual authoritative usage can be charged; missing usage should go through reconciliation and manual adjustment.

### Alternative 6: Credit all upstream attempts that may have consumed supplier quota
- **Pros**: More supplier-friendly if failed attempts consume upstream quota.
- **Cons**: Exposes the platform to abuse and margin loss from repeated failed attempts, and may compensate non-buyer-visible failures before reconciliation proves consumption.
- **Why not**: MVP uses winner-only supplier credit. Failed attempts are tracked for reconciliation, and admins can create adjustment entries when justified.

## Consequences

### Positive

- Keeps marketplace code outside new-api's AGPL derivative boundary by default.
- Reuses CLIProxyAPI's strongest MIT-covered data-plane capabilities without letting it own financial truth.
- Preserves a clean adapter seam for replacing, embedding, or forking the supplier connector later.
- Allows fast web product iteration through a TypeScript/Next.js modular monolith.
- Makes streaming billing and supplier settlement conservative and auditable for closed beta.
- Keeps model/provider scope tight enough to validate routing, streaming, ledger, and reconciliation before expanding.

### Negative

- Clean-room buyer gateway/control-plane implementation is slower than directly forking new-api.
- Sidecar integration requires a careful `SupplierConnector` contract and lifecycle metadata normalization.
- TypeScript gateway streaming code must be implemented carefully to avoid abort/finalization bugs.
- Manual top-up fallback and manual adjustments increase operational work during beta.
- Winner-only supplier credit may under-compensate suppliers for failed attempts until reconciliation policies mature.

### Risks

- **CLIProxyAPI metadata gap**: The sidecar may not expose selected supplier, usage, or stream lifecycle details needed for billing. Mitigation: run the supplier connector spike early and switch to SDK embedding or a narrow clean-room connector if needed.
- **AGPL boundary drift**: Engineers may copy new-api snippets while treating it as a reference. Mitigation: keep new-api reference-only unless a later ADR explicitly approves a fork/commercial-license path.
- **Streaming accounting errors**: Client aborts, upstream failures, and retries can create incorrect ledger outcomes. Mitigation: persist request/attempt lifecycle states and make billing finalization idempotent.
- **Payment uncertainty**: 易支付 integration may not be ready when beta starts. Mitigation: keep admin-confirmed manual top-up as the initial fallback.
- **Model naming/config drift**: Beta model IDs may change as provider capabilities evolve. Mitigation: store model support in `model_catalog` and admin config instead of hardcoding business logic.

## Follow-Up

Proceed to implementation only after the PRP plan is updated or interpreted with this ADR as the Phase 0 decision source. If direct new-api code reuse, a new provider family, a different backend stack, automatic supplier payouts, or estimated billing for missing usage is proposed later, record a superseding or additional ADR before implementation.
