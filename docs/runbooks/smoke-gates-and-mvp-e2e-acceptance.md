# Smoke Gates and MVP E2E Acceptance Runbook

**Last Updated:** 2026-06-01

## Purpose

This runbook provides operator-safe, copy-paste commands to validate:
- Real sidecar integration smoke paths.
- Public gateway smoke paths (models, non-stream chat, SSE stream, structured text-only Responses, Anthropic Messages, and sanitized `/api/ready` sidecar readiness evidence).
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

# Supplier/operator visibility E2E
npm run test:e2e -- tests/e2e/shell-routes.spec.ts

# Real deployed gateway smoke, after a buyer key exists
BUYER_BASE_URL="https://<gateway-host>/api/v1" \
BUYER_API_KEY="<redacted-buyer-key>" \
SMOKE_MODEL="<model-from-models-list>" \
CPA_ROUTER_BASE_URL="https://<cpa-router-tunnel-host>" \
npm run gateway:smoke

# Secret-safe Vercel free gateway preflight, before a buyer key exists
GATEWAY_ORIGIN="https://<gateway-host>" \
CPA_ROUTER_BASE_URL="https://<cpa-router-tunnel-host>" \
npm run gateway:preflight

# Operator Claude Code text smoke, after a buyer key exists
ANTHROPIC_BASE_URL="https://<gateway-host>/api/v1" \
ANTHROPIC_API_KEY="<redacted-buyer-key>" \
claude --bare --setting-sources local -p "Reply with exactly: gateway-ok"

# Repeatable real local client CLI smoke, after a buyer key exists
BUYER_BASE_URL="https://<gateway-host>/api/v1" \
BUYER_API_KEY="<redacted-buyer-key>" \
SMOKE_MODEL="<model-from-models-list>" \
npm run gateway:client-smoke

# Fresh deployed ledger smoke, after a buyer key exists
BUYER_BASE_URL="https://<gateway-host>/api/v1" \
BUYER_API_KEY="<redacted-buyer-key>" \
SMOKE_MODEL="<model-from-models-list>" \
npm run gateway:ledger-smoke
```

Codex CLI currently needs a provider config in addition to the buyer key environment value:

```toml
model = "gpt-5.5"
model_provider = "everyones"

[model_providers.everyones]
name = "Everyones API"
base_url = "https://<gateway-host>/api/v1"
wire_api = "responses"
env_key = "OPENAI_API_KEY"
```

## Staging launch checklist

Use this checklist for controlled staging/MVP launch evidence. Record env var names only; never paste secret values into shared notes.

### Evidence header

Capture this header once per launch attempt:

```bash
date -u
git rev-parse --abbrev-ref HEAD
git rev-parse HEAD
git status --short
```

Attach the deployment target identifier, operator name, exact command, exit code, and final pass/fail summary for every gate. Evidence is stale if older than 7 days or if deployment, ingress, rate-limit, sidecar, or database config changes.

### Ordered gates

1. Confirm required env names are present in the secure staging shell: `NODE_ENV`, `DATABASE_URL`, Redis env (`REDIS_URL` or Vercel Upstash `KV_URL`), `AUTH_SESSION_SECRET`, sidecar `CLIPROXY_*` smoke/config names, and admin seed names if seeding is required.
2. Run local deterministic gates before touching staging state: `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`.
3. Run non-mutating migration preflight: `npm run db:check`.
4. Apply migrations only after isolated staging DB, backup/snapshot, and rollback owner are confirmed: `npm run db:migrate`.
5. Seed or update the admin account only when required for acceptance: `npm run seed:admin`.
6. Deploy the intended commit and capture sanitized readiness:

```bash
curl -sS -i https://<staging-host>/api/ready
```

7. Run real sidecar smoke with the gate matrix below: `npm test -- tests/integration/cliproxy-sidecar-real-smoke.test.ts`.
8. Run browser acceptance: `npm run test:e2e -- tests/e2e/buyer-visible-flow.spec.ts`.
9. Run supplier/operator visibility acceptance: `npm run test:e2e -- tests/e2e/shell-routes.spec.ts`.
10. Run secret-safe deployed gateway preflight: `npm run gateway:preflight`.
11. Run deployed real gateway smoke with a funded buyer key: `npm run gateway:smoke`.
12. Run deployed client CLI smoke with the same funded buyer key: `npm run gateway:client-smoke`.
13. Run fresh ledger acceptance with the same funded buyer key: `npm run gateway:ledger-smoke`.
14. Attach ingress body-size and edge/shared rate-limit evidence packs before unrestricted public traffic.

### Mutating command cautions

- `npm run db:migrate` changes schema; require staging DB target confirmation and backup/snapshot evidence.
- `npm run seed:admin` writes account data; require admin env names and confirm idempotent acceptance behavior.
- `npm run db:rollback` can revert all applied migrations; use only with explicit rollback approval and prefer restoring a pre-deploy snapshot for production/shared staging.
- Do not use `npm run autopilot:once` or `npm run autopilot:loop` for deterministic smoke acceptance.

### Ingress body-size evidence pack

Launch blocker remains open until this pack is attached or a time-bound risk exception is signed by security and platform owners.

**Config source of truth:** `deploy/nginx.conf` → `client_max_body_size 10m;`  
**Component:** nginx reverse proxy (enforces before proxy_pass to app)  
**Limit:** 10 485 760 bytes (10 MiB)  
**Expected enforcement response:** HTTP 413 from nginx, before any app code runs  

Fill in these fields on the VPS after deploy:

- **Last change timestamp:** `git log --oneline deploy/nginx.conf | head -1`
- **Approver:** operator name

Test transcript (run from the VPS runbook, [docs/runbooks/vps-deployment.md](./vps-deployment.md) § 9):
```
# Payload below limit → nginx forwards → app returns 401 (reaches auth)
# Payload above limit → nginx returns 413 (never reaches app)
```
Record exact curl output + timestamp.

### Edge/shared rate-limit evidence pack

Launch blocker remains open until this pack is attached or a time-bound risk exception is signed by security and platform owners.

**Config source of truth:** `deploy/nginx.conf` → `limit_req_zone … zone=api_per_ip:10m rate=60r/m`  
**Component:** nginx reverse proxy (enforces before proxy_pass — shared across all app instances behind this proxy)  
**Keying scope:** client IP (`$binary_remote_addr`)  
**Sustained threshold:** 60 requests / minute  
**Burst allowance:** +20 (nodelay — excess above burst immediately returns 429)  
**Window:** 60 seconds rolling  
**Retry semantics:** no Retry-After header by default; clients should back off before retrying  
**Expected enforcement response:** HTTP 429 (set via `limit_req_status 429`)  

Fill in these fields on the VPS after deploy:

- **Last change timestamp:** `git log --oneline deploy/nginx.conf | head -1`
- **Approver:** operator name

Test transcript (run from the VPS runbook, [docs/runbooks/vps-deployment.md](./vps-deployment.md) § 10):
```
# Burst 25 requests → first ~20 return 401/200, requests 21+ return 429 from nginx
# Wait 60 s → next request returns 401 (rate-limit window cleared)
```
Record exact loop output + timestamp.

Reduced-exposure controls (apply while evidence is being collected):
- Limit access to an allowlisted cohort via app-level bearer auth.
- Keep `DEV_BUYER_BOOTSTRAP_TOKEN` private and share only with trusted testers.
- Monitor access logs for unexpected volume spikes.

### Rollback evidence

If any gate fails:
1. Remove the failed app instance from traffic or keep the previous healthy revision active.
2. Roll back the app to the previous known-good revision using the deployment platform.
3. Probe sanitized readiness with `curl -sS -i https://<staging-host>/api/ready` unless the probe is loopback-only or inside an explicitly trusted private network segment.
4. Prefer DB snapshot restore over `npm run db:rollback` for production/shared staging.
5. Re-run the failed smoke/E2E gate and capture command, exit code, timestamp, branch, commit, and env gate names.

## Real sidecar smoke gate matrix

`CLIPROXY_SIDECAR_SMOKE=1` is the global gate for all real sidecar smoke tests.

| Path | Extra gate(s) | Required env |
|---|---|---|
| refreshHealth / base smoke | none | `CLIPROXY_SIDECAR_BASE_URL`, `CLIPROXY_SIDECAR_SUPPLIER_ACCOUNT_ID`, `CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF` |
| startConnection smoke | none | `CLIPROXY_SIDECAR_BASE_URL`, `CLIPROXY_SIDECAR_SUPPLIER_USER_ID`, `CLIPROXY_SIDECAR_PROVIDER` unset or `openai` |
| completeConnection smoke | `CLIPROXY_SIDECAR_COMPLETE_SMOKE_AUTH_READY=1` | `CLIPROXY_SIDECAR_BASE_URL`, `CLIPROXY_SIDECAR_SUPPLIER_USER_ID`, `CLIPROXY_SIDECAR_COMPLETE_CONNECTOR_SESSION_REF`, `CLIPROXY_SIDECAR_PROVIDER` unset or `openai` |
| connector executeStreamingRequest smoke | `CLIPROXY_SIDECAR_STREAM_SMOKE=1` | `CLIPROXY_SIDECAR_BASE_URL`, `CLIPROXY_SIDECAR_SUPPLIER_ACCOUNT_ID`, `CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF`, `CLIPROXY_SIDECAR_STREAM_MODEL`, `CLIPROXY_SIDECAR_PROVIDER` unset or `openai` |
| public gateway bootstrap-to-models (`GET /api/v1/models`) | `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE=1` | `CLIPROXY_SIDECAR_BASE_URL`, `CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF`, `CLIPROXY_SIDECAR_STREAM_MODEL`, `CLIPROXY_SIDECAR_PROVIDER` unset or `openai`, `DATABASE_URL`, Redis env (`REDIS_URL` or `KV_URL`), `AUTH_SESSION_SECRET` (length >= 32) |
| public gateway bootstrap-to-chat (non-stream) | `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE=1` | `CLIPROXY_SIDECAR_BASE_URL`, `CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF`, `CLIPROXY_SIDECAR_STREAM_MODEL`, `CLIPROXY_SIDECAR_PROVIDER` unset or `openai`, `DATABASE_URL`, Redis env (`REDIS_URL` or `KV_URL`), `AUTH_SESSION_SECRET` (length >= 32) |
| public gateway bootstrap-to-chat (SSE stream) | `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE=1`, `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_STREAM_SMOKE=1` | Same as public gateway non-stream |
| public gateway bootstrap-to-responses (non-stream) | `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE=1` | Same as public gateway non-stream |
| public gateway bootstrap-to-responses (SSE stream) | `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE=1`, `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_STREAM_SMOKE=1` | Same as public gateway non-stream |
| operator readiness (`GET /api/ready`) sanitized sidecar readiness evidence | `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE=1` | Same required env as public gateway non-stream |

Note: `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE=1` runs public-gateway models, non-stream chat, and non-stream Responses smoke tests. Responses smoke uses `instructions` plus structured text-only `input_text` content, not only plain string input. SSE coverage for chat and Responses requires the additional `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_STREAM_SMOKE=1` gate.

Validation constraints:
- `CLIPROXY_SIDECAR_BASE_URL` must be loopback-only and use `http` or `https`.
- Run real sidecar smoke from the same host, pod, or network namespace where that loopback sidecar URL is reachable; do not run it from a remote workstation unless a secure tunnel/proxy terminates at loopback for the test runner.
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
# Or use Vercel Upstash Marketplace fallback:
# export KV_URL="<upstash-kv-url>"
export AUTH_SESSION_SECRET="<32-plus-char-secret>"

npm test -- tests/integration/cliproxy-sidecar-real-smoke.test.ts
```

## Browser E2E acceptance

Run browser acceptance independently from sidecar smoke gates:

```bash
npm run test:e2e -- tests/e2e/buyer-visible-flow.spec.ts
npm run test:e2e -- tests/e2e/shell-routes.spec.ts
```

Suggested operator flow:
1. Run sidecar smoke command from a runner with loopback reachability to the sidecar.
2. Retain the smoke command and final test summary as operator readiness evidence; the sidecar smoke suite validates sanitized `/api/ready` sidecar readiness under the public gateway smoke gate.
3. If you separately capture raw `/api/ready` output, redact it before sharing (no secrets, no raw tokens, no internal URLs).
4. Run buyer-visible E2E command.
5. Run supplier/operator visibility E2E command.
6. Save terminal outputs for acceptance evidence.

## Pass/fail evidence

Minimum evidence to attach to operator validation notes:
- Exact command executed.
- Exit code (`0` pass, non-zero fail).
- Final test summary lines (passed/failed/skipped).
- If failed: first actionable error stack/frame.
- Timestamp and branch name.

Optional but useful:
- Environment gate list used (without secret values).
- Screenshot of buyer-visible and supplier/operator E2E pass summaries.

## Security notes

- Never commit `.env` or shell history containing real credentials.
- Never paste real tokens into docs, issues, or PR descriptions.
- Use placeholders in shared artifacts: `<redacted-bearer-token>`, `<database-url>`, `<redis-url>`.
- Keep `CLIPROXY_SIDECAR_BASE_URL` loopback-only for local smoke runs.
- Rotate any token immediately if accidentally exposed.
