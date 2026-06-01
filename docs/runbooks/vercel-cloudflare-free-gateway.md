# Vercel + Cloudflare Tunnel + Local Docker Free Gateway Runbook

Last updated: 2026-06-01

## Purpose

This is the free hybrid deployment path for the MVP:

```text
Buyer client
  -> Vercel Next.js gateway /api/v1
  -> hosted Postgres + hosted Redis
  -> Cloudflare Tunnel
  -> local Docker cpa-router
  -> provider OAuth accounts
```

Do not expose local Postgres or Redis through Cloudflare Tunnel. Vercel must use a hosted Postgres and Redis endpoint. The tunnel is only for `cpa-router`.

## Required Files

- App runtime: `src/config/env.ts`
- Docker services: `docker-compose.yml`
- Local env example: `.env.docker.example`
- General env example: `.env.example`
- Public smoke script: `scripts/public-gateway-smoke.ts`

## 1. Prepare Local Docker CPA Router

Create `.env.docker` from `.env.docker.example` and set real values locally. Do not commit it.

```bash
docker compose --env-file .env.docker up -d --build cpa-router
curl -sS -i http://127.0.0.1:8080/health
```

Expected: HTTP 200 with `service` equal to `cpa-router`.

Confirm protected routes reject requests without the internal bearer:

```bash
curl -sS -i -X POST http://127.0.0.1:8080/supplier-accounts/refresh-health \
  -H 'content-type: application/json' \
  -d '{}'
```

Expected: HTTP 401.

## 2. Expose Only CPA Router Through Cloudflare Tunnel

Quick tunnel for one test session:

```bash
cloudflared tunnel --url http://localhost:8080
```

Keep this process running in a dedicated terminal or a supervised local service while Vercel uses the URL. Do not use a short-lived background shell whose child processes may be killed when the command exits; that leaves Vercel pointing at an unregistered tunnel and Cloudflare returns HTTP 530.

Use the emitted HTTPS URL as `CPA_ROUTER_BASE_URL` in Vercel only after the verification below passes. Quick tunnel URLs change after restart. For a stable test group, use a named tunnel and a real hostname, but still point it only at local port `8080`.

Verify the public tunnel before deploying Vercel:

```bash
export CPA_ROUTER_BASE_URL=https://<your-cpa-router-tunnel-host>

curl -sS -i "$CPA_ROUTER_BASE_URL/health"
curl -sS -i -X POST "$CPA_ROUTER_BASE_URL/supplier-accounts/refresh-health" \
  -H 'content-type: application/json' \
  -d '{}'
```

Expected: health returns HTTP 200; protected POST returns HTTP 401.

If either probe returns HTTP 530, remove or replace the stale `CPA_ROUTER_BASE_URL` Vercel env before redeploying.

Named tunnel readiness gate:

```bash
npm run cpa-router:tunnel-preflight
```

Before Cloudflare login, this should report `cloudflared-auth` as `blocked` with `missing-origin-cert` and local `cpa-router-local-health` as `ok` if Docker CPA is running. Complete the browser login first:

```bash
cloudflared tunnel login
```

Then create and route a named tunnel. Use a stable hostname that is only for the CPA router, not the buyer gateway:

```bash
export CPA_ROUTER_NAMED_TUNNEL_NAME=everyones-api-cpa-router
export CPA_ROUTER_NAMED_TUNNEL_HOSTNAME=cpa.<your-domain>

cloudflared tunnel create "$CPA_ROUTER_NAMED_TUNNEL_NAME"
cloudflared tunnel route dns "$CPA_ROUTER_NAMED_TUNNEL_NAME" "$CPA_ROUTER_NAMED_TUNNEL_HOSTNAME"
cloudflared tunnel run "$CPA_ROUTER_NAMED_TUNNEL_NAME" --url http://localhost:8080
```

In a second shell, verify:

```bash
CPA_ROUTER_NAMED_TUNNEL_NAME=everyones-api-cpa-router \
CPA_ROUTER_NAMED_TUNNEL_HOSTNAME=cpa.<your-domain> \
npm run cpa-router:tunnel-preflight
```

Expected: `cloudflared-auth`, `cpa-router-local-health`, `named-tunnel`, `named-tunnel-public-health`, and `named-tunnel-protected-endpoints` are all `ok`.

## 3. Configure Vercel Environment

Link the local checkout to the existing Vercel project:

```bash
vercel link --yes --project everyones-api
```

Provision free hosted storage through Vercel Marketplace:

```bash
vercel integration add neon --plan free_v3 --name everyones-api-postgres \
  -m region=iad1 -m auth=false \
  -e production -e preview -e development --no-env-pull

vercel integration add upstash/upstash-kv --plan free --name everyones-api-redis \
  -m primaryRegion=iad1 -m prodPack=false -m autoUpgrade=false -m eviction=true \
  -e production -e preview -e development --no-env-pull
```

If either command returns `integration_terms_acceptance_required`, open the provided Vercel URL, review and accept the provider terms in your own Vercel account, then rerun the same command. Do not let an agent accept legal or billing terms for you.

Neon should inject `DATABASE_URL`. Upstash may inject `KV_URL` rather than `REDIS_URL`; the app uses `REDIS_URL` first and falls back to `KV_URL`.

With Vercel CLI 53, `vercel integration installations` may show only installation IDs. Use `vercel integration list` or `npm run gateway:preflight` to verify project-connected Neon/Upstash resource names.

After Marketplace provisioning and `vercel env pull` into a secure local env file, verify the hosted storage resources directly:

```bash
set -a
source .local/vercel-production.env
set +a

npm run gateway:storage-smoke
```

Expected:

- `neon-postgres` is `ok`, with `pendingMigrationCount: 0`.
- `upstash-redis` is `ok` and performs `ping` plus write/read/delete.

When Vercel Marketplace provides `KV_REST_API_URL` and `KV_REST_API_TOKEN`, this smoke verifies Upstash through the REST API. The production app's own Redis runtime path is still covered by `/api/ready` and `npm run gateway:preflight`.

Set or confirm these values in Vercel. Use real secret values only in Vercel or a secure local shell, never in docs or chat.

```bash
DATABASE_URL=<hosted-postgres-url>
REDIS_URL=<hosted-redis-url-or-leave-unset-when-KV_URL-is-present>
KV_URL=<upstash-redis-url-if-provisioned-by-marketplace>
AUTH_SESSION_SECRET=<strong-random-secret>
APP_ORIGIN=https://<your-vercel-app-host>
BUYER_API_KEY_TRUSTED_ORIGINS=https://<your-vercel-app-host>

CPA_ROUTER_BASE_URL=https://<your-cpa-router-tunnel-host>
CPA_ROUTER_PUBLIC_TUNNEL_ALLOWED=true
CPA_ROUTER_QUICK_TUNNEL_ACCEPTANCE_ALLOWED=false
CPA_ROUTER_INTERNAL_BEARER_TOKEN=<same-token-as-local-docker-cpa-router>

ADMIN_EMAIL=<admin-email>
ADMIN_PASSWORD=<admin-password>
ADMIN_DISPLAY_NAME=Admin
ADMIN_TRIGGER_TOKEN=<strong-random-token>

DEV_BUYER_BOOTSTRAP_ENABLED=false
```

Important constraints:

- `DATABASE_URL` and either `REDIS_URL` or `KV_URL` must exist in Vercel before `/api/ready` can become ready.
- `CPA_ROUTER_BASE_URL` must be a bare HTTPS origin with no path, query, hash, or credentials.
- `CPA_ROUTER_PUBLIC_TUNNEL_ALLOWED=true` is only for the Vercel-to-local-Docker tunnel path.
- `CPA_ROUTER_QUICK_TUNNEL_ACCEPTANCE_ALLOWED=true` is only for a short smoke window with `*.trycloudflare.com`; leave it unset or `false` for production readiness.
- Buyer clients must never use the CPA router tunnel URL. Their baseURL is the Vercel gateway URL ending in `/api/v1`.

## 4. Migrate and Seed Against Hosted DB

Run these from a secure shell where `DATABASE_URL`, Redis env (`REDIS_URL` or `KV_URL`), and admin env names point at the hosted environment.

```bash
npm run db:check
npm run db:migrate
npm run seed:admin
```

`db:migrate` changes schema. Confirm the hosted DB target before running it.

When pulling Vercel env locally, sensitive values may be present by name but written as blank values. Do not treat that as proof the hosted env is missing them. For local migration scripts, source only a secure operator env file with real hosted values, or unset unrelated blank CPA env vars before running DB-only commands so config validation does not fail on redacted local values.

## 5. Deploy Vercel

For a preview deployment:

```bash
vercel deploy
```

For production:

```bash
vercel deploy --prod
```

After deployment:

```bash
curl -sS -i https://<your-vercel-app-host>/api/ready
curl -sS -i https://<your-vercel-app-host>/api/v1/models \
  -H 'Authorization: Bearer invalid-test-token'
```

Expected: readiness is HTTP 200 or 503 with only high-level status; invalid model auth returns HTTP 401 or rate-limited if deliberately overloaded.

Run the secret-safe free gateway preflight before creating a real buyer key:

```bash
GATEWAY_ORIGIN=https://<your-vercel-app-host> \
CPA_ROUTER_BASE_URL=https://<your-cpa-router-tunnel-host> \
npm run gateway:preflight
```

Expected before final smoke: Vercel env, marketplace storage, gateway health/readiness, CPA router health, and CPA protected endpoint checks are all `ok`. This command reports env names and HTTP status only; it must not print secret values.

If `CPA_ROUTER_BASE_URL` points at `*.trycloudflare.com`, preflight blocks on `cpa-router-tunnel-durability` by default. That is intentional: quick tunnel URLs are temporary. For a one-off acceptance window only, run the preflight and smoke with:

```bash
CPA_ROUTER_QUICK_TUNNEL_ACCEPTANCE_ALLOWED=true
```

Do not keep that override for the durable production gate. Replace the quick tunnel with a named Cloudflare tunnel and stable hostname.

## 6. Create a Real Buyer Key

Use the browser UI or admin flow, not `dev-buyer-bootstrap`, for production acceptance:

1. Register or log in as a buyer.
2. Log in as admin and top up the buyer wallet.
3. Return to buyer dashboard and generate an API key.
4. Save the one-time plaintext key in a secure local shell variable only.

For operator acceptance against the hosted DB, the same real DB path can be run from a secure shell without `dev-buyer-bootstrap`:

```bash
FUNDED_BUYER_EMAIL=<buyer-email> \
FUNDED_BUYER_MIN_BALANCE_USD_CENTS=10000 \
APP_ORIGIN=https://<your-vercel-app-host> \
npm run buyer:create-funded-key
```

Optional inputs:

- `FUNDED_BUYER_PASSWORD=<strong-password>`: if omitted for a new buyer, the script generates one and writes it to the local secret output file.
- `FUNDED_BUYER_DISPLAY_NAME=<display-name>`
- `FUNDED_BUYER_KEY_NAME=<key-name>`
- `FUNDED_BUYER_BASE_URL=https://<your-vercel-app-host>/api/v1`: overrides `APP_ORIGIN`.
- `FUNDED_BUYER_OUTPUT_PATH=.local/generated-funded-buyer.json`: must resolve inside `.local`.
- `FUNDED_BUYER_RESET_EXISTING_PASSWORD=true`: only use when intentionally rotating an existing buyer password.

The script creates or reuses an active buyer, ensures the USD buyer wallet balance is at least `FUNDED_BUYER_MIN_BALANCE_USD_CENTS`, creates a fresh active buyer API key, and writes the plaintext key to a mode `0600` file under `.local`. Its stdout reports only safe metadata such as the buyer email, baseURL, key prefix, balance, and secret file path.

## 7. Run Real Public Gateway Smoke

This smoke calls the deployed gateway and real upstream path. It does not mock API routes and does not print the buyer key.

```bash
export BUYER_BASE_URL=https://<your-vercel-app-host>/api/v1
export BUYER_API_KEY=<buyer-key>
export SMOKE_MODEL=<model-from-models-list>
export CPA_ROUTER_BASE_URL=https://<your-cpa-router-tunnel-host>

npm run gateway:smoke
```

Then verify the real local client CLIs against the same buyer values:

```bash
export BUYER_BASE_URL=https://<your-vercel-app-host>/api/v1
export BUYER_API_KEY=<buyer-key>
export SMOKE_MODEL=<model-from-models-list>

npm run gateway:client-smoke
```

Finally verify the hosted DB ledger for a fresh real gateway request:

```bash
export BUYER_BASE_URL=https://<your-vercel-app-host>/api/v1
export BUYER_API_KEY=<buyer-key>
export SMOKE_MODEL=<model-from-models-list>

npm run gateway:ledger-smoke
```

Expected result:

- `cpa-router-health` is `ok`.
- `cpa-router-protected-endpoints` is `ok`.
- `gateway-models` is `ok`.
- `gateway-chat-completions` is `ok`.
- `gateway-chat-completions-tool-transcript` is `ok` and `matchedExpectedText` is `true`.
- `gateway-chat-completions-tool-output` is `ok` and reports `toolName: exec_command`.
- `gateway-chat-completions-stream` is `ok`.
- `gateway-responses` is `ok` using `instructions` plus structured text-only `input_text` content.
- `gateway-responses-stream` is `ok` using the same structured text-only Responses input shape.
- `gateway-responses-tool-call` is `ok` and reports `toolName: exec_command`.
- `gateway-responses-tool-call-stream` is `ok` and returns Responses `function_call` argument delta events.
- `gateway-anthropic-messages` is `ok`.
- `gateway-anthropic-messages-v1-alias` is `ok` using the Claude Code appended `/v1/messages` path.
- `gateway-anthropic-messages-tool-use` is `ok` and reports `toolName: exec_command`.
- `gateway-anthropic-messages-stream` is `ok`.
- `gateway-anthropic-messages-tool-use-stream` is `ok` and returns Anthropic `input_json_delta` events.
- `gateway:client-smoke` reports real local client checks as `ok`: `codex-cli-responses`, `codex-cli-responses-tool-loop`, `claude-code-default-model-messages`, `claude-code-messages`, and `claude-code-messages-tool-loop`.
- `gateway:ledger-smoke` reports `buyer-key` and `gateway-ledger` as `ok`, with a completed request, positive buyer charge, and `supplierPayoutState: settled`.

If this passes, the client values are:

```bash
OPENAI_BASE_URL=$BUYER_BASE_URL
OPENAI_API_KEY=$BUYER_API_KEY

ANTHROPIC_BASE_URL=$BUYER_BASE_URL
ANTHROPIC_API_KEY=$BUYER_API_KEY
```

Claude Code can use only `ANTHROPIC_BASE_URL` and `ANTHROPIC_API_KEY` for the verified default-model path. Use `claude --bare --setting-sources local` for operator smoke tests or clear first-party Anthropic settings that override environment variables. Claude Code appends `/v1/messages`; the gateway keeps `/api/v1/v1/messages` as an alias so `ANTHROPIC_BASE_URL=$BUYER_BASE_URL` works.

Codex CLI 0.133.0 did not send traffic to `OPENAI_BASE_URL` when tested with a clean temporary `CODEX_HOME` and no provider config. Give buyers a minimal `~/.codex/config.toml` provider block in addition to `OPENAI_API_KEY`:

```toml
model = "gpt-5.5"
model_provider = "everyones"

[model_providers.everyones]
name = "Everyones API"
base_url = "https://<gateway-host>/api/v1"
wire_api = "responses"
env_key = "OPENAI_API_KEY"
```

Current client compatibility has closed the OpenAI Chat Completions, OpenAI Responses, and Anthropic Messages tool-call gaps used by the smoke gates: top-level `tools`, `tool_choice`, and `parallel_tool_calls` are forwarded through the gateway and cpa-router where applicable; model-side Chat `tool_calls`, Responses `function_call`, and Anthropic `tool_use` are returned in non-stream and SSE responses. Client follow-up inputs carrying OpenAI Chat Completions `tool_calls` / `role: "tool"` messages, Responses `function_call` / `function_call_output`, Anthropic assistant `tool_use`, or Anthropic user `tool_result` are accepted as safe text transcripts.

`gateway:client-smoke` proves the issued buyer key and base URL work in real Codex CLI and Claude Code text turns plus local shell/Bash tool loops. It uses temporary local marker files and prints only safe pass/fail metadata.

## 8. Evidence To Record

Record command names, timestamps, deployment URL, git commit, and pass/fail summaries. Do not record secret values.

Minimum acceptance evidence:

- Docker `cpa-router` health passed locally.
- Cloudflare tunnel health passed and protected POST returned 401 without bearer.
- Vercel `/api/ready` returned only a public high-level status.
- Real buyer key listed models through Vercel.
- Real buyer key completed a non-stream chat request through Vercel and local Docker CPA.
- Real buyer key completed an SSE streaming chat request through Vercel and local Docker CPA.
- Hosted storage smoke passed against Neon Postgres and Upstash Redis without printing secrets.
- Real buyer key completed a Chat Completions follow-up request through Vercel and local Docker CPA with assistant `tool_calls` and `role: "tool"` input transcript.
- Real `gateway:smoke` included `gateway-chat-completions-tool-transcript` and matched the expected transcript response text.
- Real `gateway:smoke` included `gateway-chat-completions-tool-output` and returned an OpenAI-compatible assistant `tool_calls` payload.
- Real buyer key completed a non-stream Responses request through Vercel and local Docker CPA using `instructions` plus structured text-only `input_text` content.
- Real buyer key completed a streaming Responses request through Vercel and local Docker CPA using the same structured text-only Responses input shape.
- Real buyer key completed a non-stream Responses request through Vercel and local Docker CPA that returns model-side `function_call`.
- Real buyer key completed a streaming Responses request through Vercel and local Docker CPA that returns `function_call` argument delta events.
- Real buyer key completed a non-stream Responses follow-up request through Vercel and local Docker CPA with `function_call` / `function_call_output` input transcript.
- Real buyer key completed an Anthropic Messages request through Vercel and local Docker CPA using `x-api-key`.
- Real buyer key completed an Anthropic Messages request through Vercel and local Docker CPA at the Claude Code appended `/v1/messages` path.
- Real buyer key completed an Anthropic Messages request through Vercel and local Docker CPA that returns non-stream `tool_use`.
- Real buyer key completed an Anthropic Messages follow-up request through Vercel and local Docker CPA with `tool_result` input transcript.
- Real buyer key completed a streaming Anthropic Messages request through Vercel and local Docker CPA using `x-api-key`.
- Real buyer key completed a streaming Anthropic Messages request through Vercel and local Docker CPA that returns `tool_use` SSE events.
- Real Codex CLI completed `gateway:client-smoke` through the buyer base URL, including a local shell tool loop that reads a marker file.
- Real Claude Code completed `gateway:client-smoke` through the buyer base URL, including a local Bash tool loop that reads a marker file.
- Real `gateway:ledger-smoke` completed a fresh gateway request and confirmed hosted DB usage, buyer charge, and settled supplier payout state.
