# CLIProxyAPI Technical Spike: Supplier Connector and Streaming Proxy

Generated: 2026-04-25  
Status: Technical spike, no business implementation  
Upstream reviewed: `router-for-me/CLIProxyAPI` at commit `28d78273e4366c8f5430c8ce2c7188e66fd6fc42`

## 1. Executive verdict

CLIProxyAPI is a strong fit as the **supplier account connector + streaming proxy data plane** for the quota marketplace MVP, but it is not a marketplace platform by itself.

Recommended approach: **embed CLIProxyAPI as a pinned internal data-plane service / SDK dependency, wrapped by our own adapter**, while building marketplace routing policy, request attempts, immutable billing ledger, supplier settlement, buyer wallets, and reconciliation in our own control plane.

Do **not** start with a long-lived hard fork. Do **not** reimplement from scratch using CLIProxyAPI as reference-only unless the PoC proves its connector behavior cannot satisfy the authorized provider flow.

## 2. Source material reviewed

Project context:

- `.claude/PRPs/prds/ai-subscription-quota-marketplace.prd.md`
- `.claude/research/quota-marketplace-grounding.md`
- `.claude/research/technical-feasibility.md`

Upstream evidence:

- Repository metadata via `gh repo view router-for-me/CLIProxyAPI` on 2026-04-25:
  - MIT license
  - ~28.7k stars, ~4.8k forks at review time
  - Active upstream, pushed 2026-04-25
- Upstream source clone at `/tmp/CLIProxyAPI-main`, commit `28d78273e4366c8f5430c8ce2c7188e66fd6fc42`
- Relevant upstream test subset run locally:
  - `go test -C "/tmp/CLIProxyAPI-main" ./sdk/api/handlers ./sdk/cliproxy/auth ./internal/runtime/executor/helps ./internal/usage ./test`
  - Result: all selected packages passed.

## 3. Capability evidence

### 3.1 License and adoption

CLIProxyAPI is MIT licensed. The license permits use, copy, modification, merge, publish, distribution, sublicense, and sale, subject to preserving copyright/license notices.

Evidence:

- `LICENSE:6-14`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/LICENSE#L6-L14

### 3.2 OpenAI-compatible proxy surface

The README describes CLIProxyAPI as a proxy server exposing OpenAI/Gemini/Claude/Codex-compatible API interfaces and supporting local or multi-account CLI access with compatible clients and SDKs.

Evidence:

- `README.md:5-9`
- `README.md:56-71`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/README.md#L5-L9
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/README.md#L56-L71

The server exposes OpenAI-compatible routes such as `/v1/chat/completions`, `/v1/completions`, `/v1/messages`, and `/v1/responses`.

Evidence:

- `internal/api/server.go:351-364`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/internal/api/server.go#L351-L364

### 3.3 OAuth / supplier account connection

CLIProxyAPI has built-in OAuth callback paths for Anthropic/Claude, Codex/OpenAI, and Google/Gemini. The management OAuth session store validates state, enforces TTL, and persists callback files for pending sessions.

Evidence:

- `internal/api/server.go:398-429`
- `internal/api/handlers/management/oauth_sessions.go:14-23`
- `internal/api/handlers/management/oauth_sessions.go:193-233`
- `internal/api/handlers/management/oauth_callback.go:20-100`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/internal/api/handlers/management/oauth_sessions.go#L193-L233
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/internal/api/handlers/management/oauth_callback.go#L20-L100

The SDK auth manager supports provider login and persistence through a token store.

Evidence:

- `sdk/auth/manager.go:47-75`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/sdk/auth/manager.go#L47-L75

Token refresh is handled through an auto-refresh loop and provider executors. For Claude, refresh updates access/refresh token metadata and last refresh timestamp.

Evidence:

- `sdk/cliproxy/auth/conductor.go:3163-3507`
- `internal/runtime/executor/claude_executor.go:647-679`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/sdk/cliproxy/auth/conductor.go#L3163-L3507
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/internal/runtime/executor/claude_executor.go#L647-L679

### 3.4 Embeddable SDK

CLIProxyAPI explicitly exposes `sdk/cliproxy` as a reusable Go library for embedding routing, authentication, hot reload, and translation layers.

Evidence:

- `docs/sdk-usage.md:1-4`
- `docs/sdk-usage.md:24-44`
- `docs/sdk-usage.md:79-116`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/docs/sdk-usage.md#L1-L4
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/docs/sdk-usage.md#L79-L116

The SDK also documents custom provider executors and translators, which is important if the marketplace later needs an authorized-provider-specific connector rather than stock upstream behavior.

Evidence:

- `docs/sdk-advanced.md:10-15`
- `docs/sdk-advanced.md:16-68`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/docs/sdk-advanced.md#L10-L68

### 3.5 Streaming support

CLIProxyAPI supports streaming and non-streaming responses per README and implementation.

Evidence:

- `README.md:60`
- `sdk/api/handlers/openai/openai_handlers.go:452-518`
- `sdk/api/handlers/stream_forwarder.go:32-119`
- `sdk/api/handlers/handlers.go:583-758`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/sdk/api/handlers/openai/openai_handlers.go#L452-L518
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/sdk/api/handlers/handlers.go#L583-L758

The OpenAI handler peeks the first stream chunk before committing SSE headers, allowing immediate upstream failures to be returned as proper JSON errors. The lower-level stream executor supports configured bootstrap retries before any payload is sent.

Evidence:

- `sdk/api/handlers/openai/openai_handlers.go:476-518`
- `sdk/api/handlers/handlers.go:647-758`
- `sdk/api/handlers/handlers_stream_bootstrap_test.go:273-337`

### 3.6 Session/context affinity and cache behavior

CLIProxyAPI supports session-affinity routing when enabled. Config exposes `routing.session-affinity` and TTL. The implementation wraps a fallback selector and maintains a TTL-based session-to-auth mapping.

Evidence:

- `config.example.yaml:103-112`
- `sdk/cliproxy/auth/selector.go:434-533`
- `sdk/cliproxy/auth/session_cache.go:14-24`
- `sdk/cliproxy/auth/session_cache.go:58-94`
- `sdk/cliproxy/builder.go:224-240`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/config.example.yaml#L103-L112
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/sdk/cliproxy/auth/selector.go#L434-L533

Session ID extraction priority in code:

1. Claude Code `metadata.user_id` session format
2. `X-Session-ID` header
3. non-Claude `metadata.user_id`
4. `conversation_id`
5. hash from first messages

Evidence:

- `sdk/cliproxy/auth/selector.go:569-627`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/sdk/cliproxy/auth/selector.go#L569-L627

Important discrepancy: `config.example.yaml` says session IDs are extracted from `Idempotency-Key`, but the reviewed source stores `Idempotency-Key` as request metadata and does not appear to use it in `extractSessionIDs`. For marketplace design, do not assume Idempotency-Key currently drives affinity without an adapter or upstream patch.

Evidence:

- Config claim: `config.example.yaml:106-108`
- Metadata capture: `sdk/api/handlers/handlers.go:197-223`
- Actual extraction: `sdk/cliproxy/auth/selector.go:585-627`

### 3.7 Multi-account routing

CLIProxyAPI has built-in round-robin and fill-first selectors, priority buckets, cooldown filtering, and special handling for Gemini CLI virtual parent accounts.

Evidence:

- `sdk/cliproxy/auth/selector.go:26-36`
- `sdk/cliproxy/auth/selector.go:257-369`
- `sdk/cliproxy/auth/scheduler.go:33-66`
- `sdk/cliproxy/builder.go:224-240`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/sdk/cliproxy/auth/selector.go#L257-L369

Relevant tests cover same-session stickiness, failover when auth is unavailable, multi-model session isolation, cross-provider isolation, round-robin distribution, and concurrency.

Evidence:

- `sdk/cliproxy/auth/selector_test.go:518-553`
- `sdk/cliproxy/auth/selector_test.go:652-701`
- `sdk/cliproxy/auth/selector_test.go:1076-1134`
- `sdk/cliproxy/auth/selector_test.go:1174-1257`
- `sdk/cliproxy/auth/selector_test.go:1259-1345`

### 3.8 Retry, cooldown, and fallback

Config exposes request retry count, max retry credentials, max retry interval, quota-exceeded behavior, and streaming bootstrap retries.

Evidence:

- `config.example.yaml:80-88`
- `config.example.yaml:97-126`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/config.example.yaml#L80-L126

The core manager stores retry settings and uses them for non-streaming, count, and streaming execution. It retries/cools down on specific classes of auth/model failure and uses provider `Retry-After` where available.

Evidence:

- `sdk/cliproxy/auth/conductor.go:1041-1058`
- `sdk/cliproxy/auth/conductor.go:1179-1283`
- `sdk/cliproxy/auth/conductor.go:1441-1492`
- `sdk/cliproxy/auth/conductor.go:1913-1989`
- `sdk/cliproxy/auth/conductor.go:2005-2156`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/sdk/cliproxy/auth/conductor.go#L1913-L1989

Streaming bootstrap retry is explicitly tested.

Evidence:

- `sdk/api/handlers/handlers_stream_bootstrap_test.go:273-337`

### 3.9 Usage telemetry

CLIProxyAPI has a usage plugin manager with a usage record containing provider, model, API key, auth ID/index/type, source, timestamp, latency, failure flag, and token detail.

Evidence:

- `sdk/cliproxy/usage/manager.go:11-37`
- `sdk/cliproxy/usage/manager.go:45-58`
- `sdk/cliproxy/usage/manager.go:108-177`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/sdk/cliproxy/usage/manager.go#L11-L37

Usage reporters publish once per executor request and guarantee at least a zero-token request record when no upstream usage is returned.

Evidence:

- `internal/runtime/executor/helps/usage_helpers.go:47-88`
- `test/usage_logging_test.go:19-69`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/internal/runtime/executor/helps/usage_helpers.go#L47-L88

OpenAI-compatible streaming requests ask upstream for a final usage chunk with `stream_options.include_usage = true`; streaming parsers publish usage when seen and publish failure on scanner errors.

Evidence:

- `internal/runtime/executor/openai_compat_executor.go:180-314`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/internal/runtime/executor/openai_compat_executor.go#L180-L314

Claude streaming parses usage from SSE lines where available and publishes failure on scanner errors.

Evidence:

- `internal/runtime/executor/claude_executor.go:318-532`
- GitHub: https://github.com/router-for-me/CLIProxyAPI/blob/28d78273e4366c8f5430c8ce2c7188e66fd6fc42/internal/runtime/executor/claude_executor.go#L318-L532

## 4. Suitability assessment

| Requirement | Fit | Evidence / notes |
|---|---:|---|
| Supplier account connector | Strong | OAuth callback/session flow, SDK auth manager, provider refresh executors. Needs marketplace onboarding wrapper and encrypted credential storage policy. |
| OpenAI-compatible API gateway | Strong | `/v1/chat/completions`, `/v1/messages`, `/v1/responses`, translators. |
| Streaming proxy | Strong | SSE handlers, stream forwarder, bootstrap retry, streaming tests. |
| Context/session affinity | Medium-strong | Built-in TTL session affinity. Cache is in-memory, not Redis/distributed. Idempotency-Key config comment does not match source extraction. |
| Cache/session-affinity behavior | Medium | Claude executor manipulates cache-control for upstream prompt caching, and session affinity helps preserve cache locality. Marketplace still needs explicit Redis affinity policy. |
| Multi-account routing | Strong for proxy MVP | Round-robin, fill-first, priority/cooldown, model support checks, retry/fallback. Marketplace needs quota-aware scoring beyond built-ins. |
| Failure retry | Medium-strong | Bounded retry, credential retry limit, cooldown, bootstrap stream retry. Billing semantics must be externalized. |
| Billing-grade usage | Weak | Usage telemetry exists but is not an immutable ledger and lacks request/attempt IDs, finalization state, pricing, buyer debit, supplier credit, or reconciliation. |
| Supplier settlement | Not present | No seller payable/payout workflow, rate cards, settlement ratio, dispute handling, or adjustment ledger. |

## 5. Fork vs embed vs reference-only

| Option | Pros | Cons | Recommendation |
|---|---|---|---|
| Hard fork CLIProxyAPI | Maximum control; can patch source for marketplace-specific routing, ledger hooks, and credential store integration. | High upstream merge burden; security/compatibility patch lag; fork will accumulate product-specific changes before MVP is validated; harder to separate data-plane bugs from marketplace bugs. | Avoid for MVP. Reconsider only if PoC requires deep patches that cannot be handled with SDK/hooks/adapter. |
| Embed as internal data-plane service / SDK | Fastest route to working OAuth connector, protocol translation, streaming, multi-account selection, refresh, and retry; MIT license; upstream already tests hard proxy edge cases; keeps marketplace ledger separate. | Requires version pinning, adapter contract tests, and clear boundary; if main backend is not Go, likely run as internal sidecar/service rather than in-process SDK. | Recommended. Pin commit/tag, wrap behind our own `SupplierConnector`/`StreamingProxy` adapter, and keep financial state external. |
| Reference-only implementation | Full product control and no runtime dependency on upstream. | Reimplements the highest-risk pieces: OAuth flows, stream translation, retry/cooldown, multi-account selection, token refresh, usage parsing; slower and riskier for MVP. | Not recommended initially. Use only for selected patterns if legal/operational constraints later reject embedding. |

Recommended integration shape:

1. Keep marketplace control plane in our app: users, wallets, buyer API keys, supplier accounts, quota policies, pricing, immutable ledger, dashboards, withdrawal review.
2. Run CLIProxyAPI as a pinned internal data-plane component:
   - If backend is Go: embed via `sdk/cliproxy`.
   - If backend is Node/FastAPI: run as a private internal service/sidecar and call it through an adapter.
3. The marketplace gateway should own external buyer authentication, request IDs, spend caps, pricing, and final billing.
4. CLIProxyAPI should own authorized upstream account execution, streaming translation, token refresh, and low-level retry/cooldown.
5. All cross-boundary events should be normalized into our own request-attempt model before any ledger entry is produced.

## 6. Streaming, retry, and billing implications

### 6.1 Required lifecycle states

The marketplace should record both a logical request and one or more upstream attempts:

- `request.started`
- `attempt.started`
- `attempt.upstream_selected`
- `attempt.first_byte_received`
- `attempt.usage_received`
- `attempt.completed`
- `attempt.upstream_failed`
- `request.client_aborted`
- `request.finalized`
- `ledger.buyer_debit_created`
- `ledger.supplier_credit_created`
- `ledger.adjustment_created` when needed

CLIProxyAPI already distinguishes pre-first-payload bootstrap retry from after-stream payload forwarding, but the marketplace must persist that distinction.

### 6.2 Retry before first token

If an upstream attempt fails before any downstream payload is emitted, retry/failover is usually safe from a client-protocol perspective. CLIProxyAPI supports bootstrap retry before payload.

Billing policy recommendation:

- Buyer: charge only the final successful billable request, not failed pre-first-token attempts.
- Supplier: credit only the winning supplier attempt, unless business rules explicitly compensate suppliers for upstream attempts that consumed quota without buyer-visible output.
- Platform: treat non-winning failed attempts as operational cost/risk until upstream reconciliation proves billable quota was consumed.

Risk: some upstream providers may count quota even when a stream fails before first downstream token. This can reduce gross margin if the buyer is not charged for failed attempts. Track all attempts even if only one attempt becomes the buyer-billable winner.

### 6.3 Failure after first token

After the first streamed payload is sent to the buyer, transparent failover is unsafe because the client has already received a partial stream from one account/model. A second upstream account could produce inconsistent continuation and break auditability.

Billing policy recommendation:

- Do not automatically stitch a second supplier stream after first token.
- Mark the request as `partial_stream_failed`.
- If upstream usage is available, finalize actual partial usage.
- If usage is unavailable, choose a conservative product policy before beta:
  - no-charge failed partial stream; or
  - estimated charge with visible adjustment path; or
  - supplier-only accounting, buyer no-charge.

For trust, buyer receipts should show partial failure and whether any charge was applied.

### 6.4 Client abort

Client aborts can still consume upstream quota. CLIProxyAPI cancels on downstream context cancellation and stream forwarding returns when the request context is done.

Billing policy recommendation:

- Persist `client_aborted_at` and selected supplier attempt.
- If upstream usage is emitted before/after abort, use actual usage.
- If no usage is available, default to no buyer charge or conservative estimate only if terms clearly say so.
- Add reconciliation jobs to compare upstream/provider-side usage snapshots if available.

### 6.5 Usage event limitations

CLIProxyAPI usage records are useful telemetry, but not sufficient for financial finalization:

- No immutable ledger model.
- No request ID / attempt ID in `usage.Record`.
- No explicit first-byte, abort, retry reason, winning-attempt, buyer debit, supplier credit, platform fee, or adjustment entry.
- In-memory statistics are aggregations, not a system of record.

Therefore: use CLIProxyAPI usage plugin/event data as **input** to our request-attempt finalizer, not as the billing ledger.

### 6.6 Idempotency and duplicate billing

The marketplace must own idempotency. CLIProxyAPI captures `Idempotency-Key` into metadata, but current session extraction does not appear to use it for affinity.

Recommendation:

- Require every buyer request to get an internal `request_id`.
- Use `(buyer_api_key_id, idempotency_key)` as an optional dedupe key when the buyer supplies one.
- Create multiple `request_attempts` under one `request_id`.
- Finalize ledger entries exactly once per `request_id` with a database uniqueness constraint.
- Treat retry attempts as non-billable until finalization chooses a billable outcome.

## 7. Session affinity and cache strategy

CLIProxyAPI session affinity is useful but should not be the only affinity layer.

Recommended marketplace affinity model:

- Affinity key: `(buyer_api_key_id, session_id_or_conversation_id, model_family)`.
- Value: selected supplier account / CLIProxyAPI auth ID, provider, model, TTL, health state.
- Store: Redis for distributed gateway instances.
- TTL: start with 1 hour, matching CLIProxyAPI default; tune after observing conversation length and cache hit rate.
- Break affinity only when:
  - supplier is disabled,
  - sellable quota is exhausted,
  - health/cooldown blocks the account,
  - admin/manual risk action disables supplier,
  - model capability changed.

If using CLIProxyAPI SDK in-process, pass pinned auth where appropriate and capture selected auth via callback. If using it as sidecar service, either expose a safe internal pinning mechanism or keep one CLIProxyAPI pool per supplier group and route at the marketplace layer.

For prompt/cache locality:

- Preserve same supplier account for multi-turn buyer sessions.
- Prefer not to over-distribute within a single conversation.
- Drain quota with weighted routing across sessions, not within a session.
- Record route reason codes such as `affinity_hit`, `affinity_miss`, `affinity_broken_quota`, `affinity_broken_health`, `retry_bootstrap`, and `manual_admin_disable`.

## 8. Key gaps to close before implementation

1. **Financial ledger**
   - Build append-only buyer debit, supplier credit, platform fee, refund, and adjustment entries.
   - Never use CLIProxyAPI in-memory usage stats as financial truth.

2. **Request-attempt schema**
   - Add durable request/attempt tracking with first-byte, abort, upstream failure, retry reason, and selected supplier.

3. **Distributed affinity**
   - CLIProxyAPI `SessionCache` is in-memory. Use our own Redis affinity if multiple gateway/proxy instances exist.

4. **Quota-aware marketplace routing**
   - CLIProxyAPI has round-robin/fill-first and cooldown. MVP marketplace needs scoring by sellable quota, supplier health, recent latency/failures, buyer policy, and route reason codes.

5. **Idempotency-Key mismatch**
   - Config comments mention Idempotency-Key for affinity, but reviewed source does not use it in session extraction. Do not rely on it unless patched or wrapped.

6. **Usage correctness under edge cases**
   - Verify real provider behavior for streaming final usage chunks, client aborts, upstream timeouts, and provider-side quota consumption on failed attempts.

7. **Credential security**
   - Supplier credentials must be encrypted/sealed by our platform, access-controlled, audited, and never exposed to buyers.

8. **Operational boundaries**
   - Disable or restrict CLIProxyAPI management endpoints from public access. Expose only internal control-plane operations needed by the marketplace.

## 9. Implementation recommendation

Proceed with a focused Phase 2 supplier connector PoC using CLIProxyAPI as an internal data-plane component, but do not start full business implementation yet.

Recommended next spike/PoC scope:

1. Pin CLIProxyAPI commit/tag.
2. Connect one authorized supplier account in a non-production environment.
3. Send one OpenAI-compatible streaming request through the proxy.
4. Capture selected auth/supplier, stream lifecycle, first byte, completion, and usage payload.
5. Repeat with controlled failure cases:
   - pre-first-token upstream failure,
   - post-first-token upstream failure,
   - client abort,
   - missing usage chunk,
   - zero-token usage,
   - session affinity hit,
   - affinity broken due to auth unavailable/cooldown.
6. Produce a request-attempt event contract before writing marketplace ledger code.

Recommended architecture after PoC:

```text
Buyer client
  -> Marketplace API Gateway
       - buyer API key auth
       - request_id / idempotency
       - spend cap / rate limit
       - marketplace route policy
       - durable request_attempt rows
  -> CLIProxyAPI internal data plane
       - supplier auth execution
       - protocol translation
       - streaming proxy
       - token refresh
       - low-level retry/cooldown
  -> Provider

CLIProxyAPI usage/events + gateway lifecycle
  -> Billing finalizer
  -> Append-only ledger
  -> Buyer receipt + supplier earnings
```

## 10. Decision

Decision: **Embed CLIProxyAPI as a pinned internal data-plane component for MVP, with our own marketplace control plane and ledger.**

Rationale:

- It already solves hard, non-differentiating proxy concerns: OAuth connection, streaming, protocol translation, multi-account selection, cooldown, token refresh, and usage parsing.
- It does not solve the product differentiators: trusted marketplace accounting, settlement, transparent receipts, withdrawal review, buyer wallet, and dispute/reconciliation workflows.
- Embedding lets us validate transaction volume and gross margin faster while preserving the ability to fork or replace later behind an adapter boundary.

## 11. Open questions

- Which exact authorized provider/model/account type will be used for the first supplier PoC?
- Should the first marketplace backend be Go to embed SDK directly, or should CLIProxyAPI run as an internal sidecar behind a language-neutral HTTP adapter?
- What is the v1 policy for partially streamed failures when upstream usage is unavailable?
- Should suppliers be credited only for buyer-billable winning attempts, or also for upstream attempts that consume quota but fail before buyer-visible output?
- What session ID should buyers be encouraged to pass: `X-Session-ID`, `conversation_id`, or SDK-level metadata?
- What minimum stream lifecycle fields are required in buyer-visible receipts without exposing supplier identity?
