# ADR-0001: Use new-api and CLIProxyAPI as Upstream Foundations

**Date**: 2026-04-25
**Status**: accepted
**Deciders**: Leo, Claude Code

## Context

The AI subscription quota marketplace needs an OpenAI-compatible buyer gateway, streaming proxying, buyer API key management, quota accounting, top-up/payment, admin controls, and usage statistics. It also needs a supplier-side account connector that can turn authorized subscription accounts into routable upstream capacity with OAuth, token refresh, multi-account proxying, health/cooldown state, and session affinity.

A first research pass found two strong upstream references: QuantumNous/new-api and router-for-me/CLIProxyAPI. The project has official franchise/authorization, so provider ToS concerns are not treated as a blocking product constraint. License risk remains a separate architecture constraint: new-api is AGPLv3, while CLIProxyAPI is MIT.

## Decision

Use QuantumNous/new-api as the primary reference or possible base for the platform gateway, buyer API key management, quota/billing concepts, recharge/payment flow, pricing multipliers, usage statistics, channel routing, admin panel capabilities, and streaming gateway behavior.

Use router-for-me/CLIProxyAPI as the primary reference for supplier subscription-account connection, OAuth callback flows, provider executors, multi-account proxy scheduling, streaming execution, health/cooldown state, token lifecycle, refresh scheduling, and session affinity.

Do not directly start implementation from either repository. First convert this reuse boundary into a PRP plan that decides whether new-api is forked, module-extracted, or used only as reference after the AGPL strategy is resolved.

## Alternatives Considered

### Alternative 1: Build the marketplace fully from scratch
- **Pros**: Maximum control over architecture, clean domain model, no AGPL inheritance from copied new-api code.
- **Cons**: Rebuilds already-solved gateway, API key, quota, pricing, payment, streaming, OAuth, and routing primitives.
- **Why not**: Too slow for an experimental MVP with limited budget/staff; upstream projects cover a large part of the infrastructure surface.

### Alternative 2: Fork new-api as the entire product base
- **Pros**: Fastest path to buyer gateway, admin panel, key management, recharge, multiplier, statistics, and routing features.
- **Cons**: AGPLv3 creates a major commercial/open-source obligation for a network service; new-api does not provide supplier marketplace, supplier settlement, or subscription-account OAuth connector semantics.
- **Why not**: Viable only after explicit AGPL/commercial-license strategy; by itself it does not solve the supply-side account connection and marketplace ledger problem.

### Alternative 3: Fork CLIProxyAPI as the entire product base
- **Pros**: Strong supplier account connection, OAuth, token refresh, executor, streaming, session affinity, and multi-account proxy foundation under MIT.
- **Cons**: Lacks buyer wallet/top-up, pricing multipliers, admin marketplace controls, buyer API key product surface, and financial ledger.
- **Why not**: It is a supplier runtime, not a complete marketplace platform.

### Alternative 4: Use LiteLLM or another generic LLM proxy first
- **Pros**: Broad provider abstraction and existing proxy patterns.
- **Cons**: Does not directly address subscription-account OAuth conversion, supplier sellable quota, session/cache-aware account affinity, or dual-sided settlement.
- **Why not**: It may remain a fallback provider-normalization option, but CLIProxyAPI is closer to the supply-side subscription-account requirement.

## Consequences

### Positive

- Accelerates the MVP by reusing proven gateway, streaming, key, quota, routing, payment, OAuth, token refresh, and multi-account proxy patterns.
- Keeps the architecture aligned with the PRD's control-plane/data-plane split: new-api informs the marketplace control plane and buyer gateway; CLIProxyAPI informs the supplier connector/runtime.
- Reduces technical uncertainty around streaming and account volatility by starting from existing implementations with retries, cooldowns, and session affinity.
- Makes the next planning step concrete: classify each upstream capability as direct reuse, modification, reference-only, or new implementation.

### Negative

- The project now has two upstream architectures to reconcile: new-api's channel/user/quota model and CLIProxyAPI's auth/provider/executor model.
- Directly copying new-api code may impose AGPLv3 obligations unless a compatible release strategy or commercial authorization is chosen.
- Marketplace-specific concepts still require new design: supplier offers, sellable quota percentage, buyer debit, supplier credit, platform fee, payout review, immutable ledger, reconciliation, and transparent receipts.

### Risks

- **AGPL risk**: new-api is AGPLv3. Mitigation: decide before implementation whether to open source the derivative service, obtain commercial permission, isolate as reference-only, or replace copied portions with clean-room implementation.
- **Domain mismatch risk**: new-api's quota/log system is not an immutable two-sided financial ledger. Mitigation: design a new append-only ledger and use new-api's quota logic only as buyer-side pricing inspiration.
- **Credential security risk**: CLIProxyAPI stores and manages sensitive supplier auth material. Mitigation: marketplace implementation must add encrypted storage, RBAC, secret access audit, and no-plaintext-display policies.
- **Routing correctness risk**: draining supplier sellable quota can conflict with session affinity and success rate. Mitigation: PRP plan must define score-based routing with reason codes, circuit breakers, bounded retries, and ledger-visible route attempts.
- **Streaming accounting risk**: client aborts, upstream failures, and retries can cause incorrect billing. Mitigation: PRP plan must model stream lifecycle states and idempotent finalization.

## Next Step

Proceed to `prp-plan` using the PRD, this ADR, and the gap analysis as inputs. Council is not required unless the AGPL strategy or fork-vs-clean-room boundary remains undecided.
