# Smoke Gates and MVP E2E Acceptance Runbook

**Last Updated:** 2026-04-29

## Purpose

This runbook provides operator-safe, copy-paste commands to validate:
- Real sidecar integration smoke paths.
- Public gateway smoke paths (models, non-stream chat, SSE stream, and sanitized `/api/ready` sidecar readiness evidence).
- Buyer-visible browser E2E acceptance path.

Use this during docs-only/operator acceptance checks. Do not commit secrets or paste real tokens into shell history.

## Safe defaults

Set only placeholders first, then replace with real values in a secure shell session. Disable shell history or load sensitive values from an approved local secret source before using real credentials. This block is only the shared baseline; add path-specific required vars from the gate matrix/recipe before running a specific smoke path.

```bash
export CLIPROXY_SIDECAR_SMOKE=1
export CLIPROXY_SIDECAR_BASE_URL="<loopback-sidecar-url>"   # must be localhost/127.0.0.1/[::1]/::1 over http/https
export CLIPROXY_SIDECAR_PROVIDER="openai"                   # optional; if set, must be openai

# Optional sidecar auth
export CLIPROXY_SIDECAR_BEARER_TOKEN="<redacted-bearer-token>"
```

Placeholder examples:
- `<loopback-sidecar-url>`: `http://127.0.0.1:8787`
- `<connector-account-ref>`: operator-provided connector account ref
- `<supplier-account-id>` / `<supplier-user-id>`: operator-provided IDs

## Automated acceptance commands

Run from repo root: `/Users/leo/everyones-api`

```bash
# Real sidecar smoke suite
npm test -- tests/integration/cliproxy-sidecar-real-smoke.test.ts

# Buyer-visible browser E2E
npm run test:e2e -- tests/e2e/buyer-visible-flow.spec.ts
```

## Real sidecar smoke gate matrix

`CLIPROXY_SIDECAR_SMOKE=1` is the global gate for all real sidecar smoke tests.

| Path | Extra gate(s) | Required env |
|---|---|---|
| refreshHealth / base smoke | none | `CLIPROXY_SIDECAR_BASE_URL`, `CLIPROXY_SIDECAR_SUPPLIER_ACCOUNT_ID`, `CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF` |
| startConnection smoke | none | `CLIPROXY_SIDECAR_BASE_URL`, `CLIPROXY_SIDECAR_SUPPLIER_USER_ID`, `CLIPROXY_SIDECAR_PROVIDER` unset or `openai` |
| completeConnection smoke | `CLIPROXY_SIDECAR_COMPLETE_SMOKE_AUTH_READY=1` | `CLIPROXY_SIDECAR_BASE_URL`, `CLIPROXY_SIDECAR_SUPPLIER_USER_ID`, `CLIPROXY_SIDECAR_COMPLETE_CONNECTOR_SESSION_REF`, `CLIPROXY_SIDECAR_PROVIDER` unset or `openai` |
| connector executeStreamingRequest smoke | `CLIPROXY_SIDECAR_STREAM_SMOKE=1` | `CLIPROXY_SIDECAR_BASE_URL`, `CLIPROXY_SIDECAR_SUPPLIER_ACCOUNT_ID`, `CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF`, `CLIPROXY_SIDECAR_STREAM_MODEL`, `CLIPROXY_SIDECAR_PROVIDER` unset or `openai` |
| public gateway bootstrap-to-models (`GET /api/v1/models`) | `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE=1` | `CLIPROXY_SIDECAR_BASE_URL`, `CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF`, `CLIPROXY_SIDECAR_STREAM_MODEL`, `CLIPROXY_SIDECAR_PROVIDER` unset or `openai`, `DATABASE_URL`, `REDIS_URL`, `AUTH_SESSION_SECRET` (length >= 32) |
| public gateway bootstrap-to-chat (non-stream) | `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE=1` | `CLIPROXY_SIDECAR_BASE_URL`, `CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF`, `CLIPROXY_SIDECAR_STREAM_MODEL`, `CLIPROXY_SIDECAR_PROVIDER` unset or `openai`, `DATABASE_URL`, `REDIS_URL`, `AUTH_SESSION_SECRET` (length >= 32) |
| public gateway bootstrap-to-chat (SSE stream) | `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE=1`, `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_STREAM_SMOKE=1` | Same as public gateway non-stream |
| operator readiness (`GET /api/ready`) sanitized sidecar readiness evidence | `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE=1` | Same required env as public gateway non-stream |

Note: `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE=1` runs both public-gateway models and non-stream chat smoke tests. SSE coverage requires the additional `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_STREAM_SMOKE=1` gate.

Validation constraints:
- `CLIPROXY_SIDECAR_BASE_URL` must be loopback-only and use `http` or `https`.
- Base URL must not include userinfo.
- `CLIPROXY_SIDECAR_PROVIDER` is optional, but if set must equal `openai`.

## Public gateway smoke recipe

Use this minimal recipe when validating public gateway paths:

```bash
export CLIPROXY_SIDECAR_SMOKE=1
export CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE=1
export CLIPROXY_SIDECAR_PUBLIC_GATEWAY_STREAM_SMOKE=1

export CLIPROXY_SIDECAR_BASE_URL="<loopback-sidecar-url>"
export CLIPROXY_SIDECAR_PROVIDER="openai"
export CLIPROXY_SIDECAR_SUPPLIER_ACCOUNT_ID="<supplier-account-id>"
export CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF="<connector-account-ref>"
export CLIPROXY_SIDECAR_SUPPLIER_USER_ID="<supplier-user-id>"
export CLIPROXY_SIDECAR_STREAM_MODEL="<stream-model>"

export DATABASE_URL="<database-url>"
export REDIS_URL="<redis-url>"
export AUTH_SESSION_SECRET="<32-plus-char-secret>"

npm test -- tests/integration/cliproxy-sidecar-real-smoke.test.ts
```

## Buyer-visible browser E2E

Run buyer-visible acceptance independently from sidecar smoke gates:

```bash
npm run test:e2e -- tests/e2e/buyer-visible-flow.spec.ts
```

Suggested operator flow:
1. Run sidecar smoke command.
2. Retain the smoke command and final test summary as operator readiness evidence; the sidecar smoke suite validates sanitized `/api/ready` sidecar readiness under the public gateway smoke gate.
3. If you separately capture raw `/api/ready` output, redact it before sharing (no secrets, no raw tokens, no internal URLs).
4. Run buyer-visible E2E command.
5. Save terminal outputs for acceptance evidence.

## Pass/fail evidence

Minimum evidence to attach to operator validation notes:
- Exact command executed.
- Exit code (`0` pass, non-zero fail).
- Final test summary lines (passed/failed/skipped).
- If failed: first actionable error stack/frame.
- Timestamp and branch name.

Optional but useful:
- Environment gate list used (without secret values).
- Screenshot of buyer-visible E2E pass summary.

## Security notes

- Never commit `.env` or shell history containing real credentials.
- Never paste real tokens into docs, issues, or PR descriptions.
- Use placeholders in shared artifacts: `<redacted-bearer-token>`, `<database-url>`, `<redis-url>`.
- Keep `CLIPROXY_SIDECAR_BASE_URL` loopback-only for local smoke runs.
- Rotate any token immediately if accidentally exposed.
