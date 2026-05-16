# VPS Deployment Runbook

**Last Updated:** 2026-05-16

End-to-end steps for deploying everyones-api on a fresh Ubuntu/Debian VPS with Docker and nginx.

---

## Prerequisites

- A VPS with at least 2 vCPU / 2 GB RAM running Ubuntu 22.04+ or Debian 12+.
- A domain or subdomain pointing to the VPS public IP (required for HTTPS).
- SSH access as root or a sudo-capable user.
- CLIProxyAPI running on the VPS at port 8317 (or configure `CLIPROXY_BASE_URL` to reach it).

---

## 1. Install Docker and Docker Compose

```bash
# Install Docker Engine (Ubuntu/Debian)
curl -fsSL https://get.docker.com | sh

# Add your user to the docker group so you don't need sudo
usermod -aG docker $USER
newgrp docker

# Verify
docker --version
docker compose version
```

---

## 2. Clone the repository

```bash
git clone https://github.com/<your-org>/everyones-api.git /opt/everyones-api
cd /opt/everyones-api
```

---

## 3. Create .env.docker with production values

```bash
cp .env.docker.example .env.docker
# Edit all placeholders with real production secrets
nano .env.docker
```

Required values (never commit this file):

| Variable | Description |
|---|---|
| `POSTGRES_PASSWORD` | Strong random password for postgres |
| `AUTH_SESSION_SECRET` | ≥32-char random string for session signing |
| `SIDECAR_BEARER_TOKEN` | `openssl rand -hex 32` |
| `CLIPROXY_API_KEY` | CLIProxyAPI key from CLIProxyAPI config |
| `CLIPROXY_BASE_URL` | URL where sidecar container can reach CLIProxyAPI (`http://host.docker.internal:8317`) |
| `ADMIN_EMAIL` | Admin account email |
| `ADMIN_PASSWORD` | Admin account password |
| `DEV_BUYER_BOOTSTRAP_TOKEN` | Token for controlled MVP buyer bootstrap |

After supplier connection is established (step 7), also set:
- `CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF`

---

## 4. Start the stack

```bash
cd /opt/everyones-api
docker compose --env-file .env.docker up -d

# Watch logs until all services are healthy
docker compose --env-file .env.docker logs -f
```

Expected services: `postgres` (healthy), `redis` (healthy), `sidecar` (started), `db-migrate` (exited 0), `app` (started).

---

## 5. Seed the admin account

Run once after first deploy (idempotent — safe to re-run):

```bash
docker compose --env-file .env.docker exec app \
  npx tsx scripts/seed-admin.ts
```

---

## 6. Install nginx and configure HTTPS

```bash
apt-get update && apt-get install -y nginx certbot python3-certbot-nginx

# Copy the nginx config
cp /opt/everyones-api/deploy/nginx.conf /etc/nginx/sites-available/everyones-api
ln -s /etc/nginx/sites-available/everyones-api /etc/nginx/sites-enabled/everyones-api
rm -f /etc/nginx/sites-enabled/default

# Edit server_name to your actual hostname
nano /etc/nginx/sites-available/everyones-api
# Change: server_name _;  →  server_name api.example.com;

# Test and reload
nginx -t && systemctl reload nginx

# Obtain TLS certificate (replace with your domain and email)
certbot --nginx -d api.example.com --email admin@example.com --agree-tos --no-eff-email
```

Certbot automatically modifies the nginx config to add TLS directives and sets up auto-renewal.

---

## 7. Establish supplier connection

This step requires CLIProxyAPI to be running and reachable from the sidecar.

```bash
cd /opt/everyones-api

# Step 1: start the OAuth flow
npx tsx scripts/start-supplier-connection.ts
# Outputs an authorization URL — open it in a browser and complete OAuth

# Step 2: complete the connection (use the session ref from step 1 output)
CONNECTOR_SESSION_REF=<session-ref-from-step-1> \
  npx tsx scripts/complete-supplier-connection.ts

# Step 3: get the connector_account_ref from the database
docker compose --env-file .env.docker exec postgres \
  psql -U postgres -d everyones_api \
  -c "SELECT connector_account_ref FROM supplier_accounts ORDER BY created_at DESC LIMIT 1;"

# Step 4: add it to .env.docker
echo "CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF=cpa:your-id-here" >> .env.docker

# Step 5: restart app to pick up the new env var
docker compose --env-file .env.docker up -d app
```

---

## 8. Smoke test readiness

```bash
curl -sS -i https://api.example.com/api/ready
# Expected: HTTP/2 200, {"status":"ready"} or {"status":"degraded"} with diagnostics

curl -sS -i https://api.example.com/api/v1/models \
  -H "Authorization: Bearer invalid-test-token"
# Expected: HTTP/2 401, {"error":"unauthorized"}
```

---

## 9. Ingress body-size evidence

Run from any machine with `curl`:

```bash
# Payload just below 10 MB (9.5 MB of zeros)
dd if=/dev/zero bs=9961472 count=1 2>/dev/null | \
  curl -sS -o /dev/null -w "%{http_code}" \
  -X POST https://api.example.com/api/v1/chat/completions \
  -H "Content-Type: application/json" \
  --data-binary @-
# Expected: 401 (reaches auth — body accepted by nginx)

# Payload above 10 MB (10.5 MB of zeros)
dd if=/dev/zero bs=11010048 count=1 2>/dev/null | \
  curl -sS -o /dev/null -w "%{http_code}" \
  -X POST https://api.example.com/api/v1/chat/completions \
  -H "Content-Type: application/json" \
  --data-binary @-
# Expected: 413 (nginx rejects before app — body too large)
```

Capture the terminal output including timestamps as the ingress body-size evidence.

---

## 10. Edge rate-limit evidence

The nginx `api_per_ip` zone allows 60 r/m (burst 20). Test with a fast burst:

```bash
# Send 25 rapid requests; the 21st+ should return 429 from nginx
for i in $(seq 1 25); do
  code=$(curl -sS -o /dev/null -w "%{http_code}" \
    https://api.example.com/api/v1/models \
    -H "Authorization: Bearer test-token-$RANDOM")
  echo "Request $i: $code"
done
# Expected: first ~20 return 401/200, then 429 from nginx rate limiter
```

Wait 60 seconds (one rate-limit window) and confirm recovery:

```bash
sleep 60
curl -sS -i https://api.example.com/api/v1/models \
  -H "Authorization: Bearer test-token"
# Expected: 401 (rate limit cleared — request reaches auth again)
```

Capture the terminal output as the edge rate-limit evidence.

---

## Redeploy / Update

```bash
cd /opt/everyones-api
git pull
docker compose --env-file .env.docker build
docker compose --env-file .env.docker up -d
```

Migrations run automatically via the `db-migrate` service on every `up`.

---

## Rollback

```bash
git checkout <previous-known-good-commit>
docker compose --env-file .env.docker build
docker compose --env-file .env.docker up -d
curl -sS -i https://api.example.com/api/ready
```

For schema rollback, prefer restoring a pre-deploy database snapshot over `npm run db:rollback`.

---

## Persistent volumes

Data lives in named Docker volumes:

| Volume | Contents |
|---|---|
| `postgres_data` | PostgreSQL database |
| `redis_data` | Redis data (session cache) |

Back these up before any deployment that includes schema migrations.
