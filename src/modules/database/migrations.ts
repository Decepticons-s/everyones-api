export type Migration = Readonly<{
  id: string
  up: string
  down: string
}>

export const migrations: readonly Migration[] = Object.freeze([
  {
    id: '0001_phase_1_foundation',
    up: `
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  email TEXT,
  phone TEXT UNIQUE,
  password_hash TEXT,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled', 'pending_review')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower_unique ON users (LOWER(email)) WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS roles (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL UNIQUE CHECK (name IN ('buyer', 'supplier', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO roles (id, name)
VALUES
  ('00000000-0000-0000-0000-000000000001', 'buyer'),
  ('00000000-0000-0000-0000-000000000002', 'supplier'),
  ('00000000-0000-0000-0000-000000000003', 'admin')
ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name;

CREATE TABLE IF NOT EXISTS user_roles (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, role_id)
);

CREATE INDEX IF NOT EXISTS idx_user_roles_role_id ON user_roles (role_id);

CREATE TABLE IF NOT EXISTS wallets (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wallet_type TEXT NOT NULL CHECK (wallet_type IN ('buyer_cash', 'supplier_payable', 'platform_revenue')),
  currency TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'frozen', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, wallet_type, currency)
);

CREATE INDEX IF NOT EXISTS idx_wallets_user_id ON wallets (user_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id UUID,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_user_id ON audit_logs (actor_user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs (created_at);

CREATE TABLE IF NOT EXISTS model_catalog (
  id UUID PRIMARY KEY,
  model_name TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO model_catalog (id, model_name, provider, endpoint, status)
VALUES
  ('00000000-0000-0000-0000-000000000101', 'gpt-5.5', 'openai', 'chat_completions', 'active'),
  ('00000000-0000-0000-0000-000000000102', 'gpt-5.4', 'openai', 'chat_completions', 'active'),
  ('00000000-0000-0000-0000-000000000103', 'gpt-5.3-codex', 'openai', 'chat_completions', 'active'),
  ('00000000-0000-0000-0000-000000000104', 'gpt-5.3-codex-spark', 'openai', 'chat_completions', 'active')
ON CONFLICT (model_name) DO UPDATE SET
  provider = EXCLUDED.provider,
  endpoint = EXCLUDED.endpoint,
  status = EXCLUDED.status,
  updated_at = NOW();
`,
    down: `
DROP TABLE IF EXISTS model_catalog;
DROP TABLE IF EXISTS audit_logs;
DROP TABLE IF EXISTS wallets;
DROP TABLE IF EXISTS user_roles;
DROP TABLE IF EXISTS roles;
DROP TABLE IF EXISTS users;
`,
  },
  {
    id: '0002_supplier_connector_spike',
    up: `
CREATE TABLE IF NOT EXISTS supplier_connector_sessions (
  id UUID PRIMARY KEY,
  supplier_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  supplier_role_id UUID NOT NULL DEFAULT '00000000-0000-0000-0000-000000000002' CHECK (supplier_role_id = '00000000-0000-0000-0000-000000000002'),
  provider TEXT NOT NULL CHECK (provider IN ('openai')),
  FOREIGN KEY (supplier_user_id, supplier_role_id) REFERENCES user_roles(user_id, role_id) ON DELETE RESTRICT,
  connector_type TEXT NOT NULL CHECK (connector_type IN ('cliproxy_sidecar', 'mock')),
  connector_session_ref TEXT NOT NULL UNIQUE,
  authorization_url TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'completing', 'completed', 'expired', 'failed')),
  expires_at TIMESTAMPTZ NOT NULL,
  completion_reservation_token UUID,
  completion_reserved_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  CHECK ((status = 'completed' AND completed_at IS NOT NULL) OR (status <> 'completed' AND completed_at IS NULL)),
  CHECK (
    (status = 'completing' AND completion_reservation_token IS NOT NULL AND completion_reserved_until IS NOT NULL)
    OR (status <> 'completing' AND completion_reservation_token IS NULL AND completion_reserved_until IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_supplier_connector_sessions_account_fk ON supplier_connector_sessions (id, supplier_user_id, provider);
CREATE INDEX IF NOT EXISTS idx_supplier_connector_sessions_user_role ON supplier_connector_sessions (supplier_user_id, supplier_role_id);
CREATE INDEX IF NOT EXISTS idx_supplier_connector_sessions_user_status ON supplier_connector_sessions (supplier_user_id, status);

CREATE TABLE IF NOT EXISTS supplier_accounts (
  id UUID PRIMARY KEY,
  connector_session_id UUID NOT NULL UNIQUE,
  supplier_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  supplier_role_id UUID NOT NULL DEFAULT '00000000-0000-0000-0000-000000000002' CHECK (supplier_role_id = '00000000-0000-0000-0000-000000000002'),
  provider TEXT NOT NULL CHECK (provider IN ('openai')),
  account_label TEXT NOT NULL,
  connector_type TEXT NOT NULL CHECK (connector_type IN ('cliproxy_sidecar')),
  connector_account_ref TEXT NOT NULL UNIQUE,
  encrypted_credential_ref TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending_connection', 'connected', 'health_checking', 'active', 'cooldown', 'disabled', 'revoked', 'error')),
  health_state TEXT NOT NULL CHECK (health_state IN ('unknown', 'healthy', 'degraded', 'unhealthy', 'cooldown')),
  last_health_check_at TIMESTAMPTZ,
  last_token_refresh_at TIMESTAMPTZ,
  cooldown_until TIMESTAMPTZ,
  failure_count_recent INTEGER NOT NULL DEFAULT 0 CHECK (failure_count_recent >= 0),
  latency_ewma_ms INTEGER CHECK (latency_ewma_ms IS NULL OR latency_ewma_ms >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  disabled_at TIMESTAMPTZ,
  FOREIGN KEY (supplier_user_id, supplier_role_id) REFERENCES user_roles(user_id, role_id) ON DELETE RESTRICT,
  FOREIGN KEY (connector_session_id, supplier_user_id, provider) REFERENCES supplier_connector_sessions(id, supplier_user_id, provider) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_supplier_accounts_supplier_user_created ON supplier_accounts (supplier_user_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_supplier_accounts_supplier_user_role ON supplier_accounts (supplier_user_id, supplier_role_id);
CREATE INDEX IF NOT EXISTS idx_supplier_accounts_status_health_provider ON supplier_accounts (status, health_state, provider);

CREATE TABLE IF NOT EXISTS supplier_quota_policies (
  id UUID PRIMARY KEY,
  supplier_account_id UUID NOT NULL REFERENCES supplier_accounts(id) ON DELETE CASCADE,
  policy_version INTEGER NOT NULL CHECK (policy_version > 0),
  sellable_percentage NUMERIC(5, 2) NOT NULL CHECK (sellable_percentage >= 0 AND sellable_percentage <= 100),
  period_type TEXT NOT NULL CHECK (period_type IN ('daily', 'weekly', 'monthly', 'provider_period')),
  period_start TIMESTAMPTZ,
  period_end TIMESTAMPTZ,
  estimated_total_quota_units INTEGER CHECK (estimated_total_quota_units IS NULL OR estimated_total_quota_units >= 0),
  sellable_quota_units INTEGER CHECK (sellable_quota_units IS NULL OR sellable_quota_units >= 0),
  reserved_quota_units INTEGER CHECK (reserved_quota_units IS NULL OR reserved_quota_units >= 0),
  used_quota_units INTEGER CHECK (used_quota_units IS NULL OR used_quota_units >= 0),
  model_allowlist JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'paused', 'expired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  activated_at TIMESTAMPTZ,
  deactivated_at TIMESTAMPTZ,
  UNIQUE (supplier_account_id, policy_version)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_supplier_quota_policies_one_active ON supplier_quota_policies (supplier_account_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_supplier_quota_policies_account_status ON supplier_quota_policies (supplier_account_id, status);
`,
    down: `
DROP TABLE IF EXISTS supplier_quota_policies;
DROP TABLE IF EXISTS supplier_accounts;
DROP TABLE IF EXISTS supplier_connector_sessions;
`,
  },
  {
    id: '0003_supplier_completion_unknown',
    up: `
ALTER TABLE supplier_connector_sessions
DROP CONSTRAINT supplier_connector_sessions_status_check;

ALTER TABLE supplier_connector_sessions
ADD CONSTRAINT supplier_connector_sessions_status_check
CHECK (status IN ('pending', 'completing', 'completion_unknown', 'completed', 'expired', 'failed'));
`,
    down: `
UPDATE supplier_connector_sessions
SET status = 'failed', updated_at = NOW()
WHERE status = 'completion_unknown';

ALTER TABLE supplier_connector_sessions
DROP CONSTRAINT supplier_connector_sessions_status_check;

ALTER TABLE supplier_connector_sessions
ADD CONSTRAINT supplier_connector_sessions_status_check
CHECK (status IN ('pending', 'completing', 'completed', 'expired', 'failed'));
`,
  },
  {
    id: '0004_gateway_lifecycle_skeleton',
    up: `
CREATE UNIQUE INDEX IF NOT EXISTS idx_supplier_accounts_id_user_provider ON supplier_accounts (id, supplier_user_id, provider);

CREATE TABLE IF NOT EXISTS gateway_requests (
  id UUID PRIMARY KEY,
  supplier_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  supplier_account_id UUID NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('openai')),
  model TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('started', 'completed', 'upstream_failed')),
  started_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  failed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (supplier_account_id, supplier_user_id, provider) REFERENCES supplier_accounts(id, supplier_user_id, provider) ON DELETE CASCADE,
  CHECK ((status = 'completed' AND completed_at IS NOT NULL AND failed_at IS NULL) OR (status <> 'completed')),
  CHECK ((status = 'upstream_failed' AND failed_at IS NOT NULL AND completed_at IS NULL) OR (status <> 'upstream_failed'))
);

CREATE TABLE IF NOT EXISTS route_attempts (
  id UUID PRIMARY KEY,
  gateway_request_id UUID NOT NULL REFERENCES gateway_requests(id) ON DELETE CASCADE,
  connector_type TEXT NOT NULL CHECK (connector_type IN ('cliproxy_sidecar', 'mock')),
  status TEXT NOT NULL CHECK (status IN ('routed', 'completed', 'upstream_failed')),
  routed_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  failed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((status = 'completed' AND completed_at IS NOT NULL AND failed_at IS NULL) OR (status <> 'completed')),
  CHECK ((status = 'upstream_failed' AND failed_at IS NOT NULL AND completed_at IS NULL) OR (status <> 'upstream_failed'))
);

CREATE TABLE IF NOT EXISTS usage_events (
  id UUID PRIMARY KEY,
  gateway_request_id UUID NOT NULL REFERENCES gateway_requests(id) ON DELETE CASCADE,
  route_attempt_id UUID NOT NULL REFERENCES route_attempts(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('request_started', 'routed', 'first_token', 'usage_received', 'completed', 'upstream_failed')),
  occurred_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gateway_requests_supplier_user_created ON gateway_requests (supplier_user_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_route_attempts_gateway_request_created ON route_attempts (gateway_request_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_usage_events_gateway_request_created ON usage_events (gateway_request_id, created_at, id);
`,
    down: `
DROP TABLE IF EXISTS usage_events;
DROP TABLE IF EXISTS route_attempts;
DROP TABLE IF EXISTS gateway_requests;
DROP INDEX IF EXISTS idx_supplier_accounts_id_user_provider;
`,
  },
  {
    id: '0005_gateway_lifecycle_client_aborted',
    up: `
ALTER TABLE gateway_requests
DROP CONSTRAINT IF EXISTS gateway_requests_status_check;
ALTER TABLE gateway_requests
DROP CONSTRAINT IF EXISTS gateway_requests_check;
ALTER TABLE gateway_requests
DROP CONSTRAINT IF EXISTS gateway_requests_check1;
ALTER TABLE gateway_requests
DROP CONSTRAINT IF EXISTS gateway_requests_completed_status_check;
ALTER TABLE gateway_requests
DROP CONSTRAINT IF EXISTS gateway_requests_failed_status_check;
ALTER TABLE gateway_requests
ADD CONSTRAINT gateway_requests_status_check
CHECK (status IN ('started', 'completed', 'upstream_failed', 'client_aborted'));
ALTER TABLE gateway_requests
ADD CONSTRAINT gateway_requests_completed_status_check
CHECK ((status = 'completed' AND completed_at IS NOT NULL AND failed_at IS NULL) OR (status <> 'completed'));
ALTER TABLE gateway_requests
ADD CONSTRAINT gateway_requests_failed_status_check
CHECK (((status = 'upstream_failed' OR status = 'client_aborted') AND failed_at IS NOT NULL AND completed_at IS NULL) OR (status <> 'upstream_failed' AND status <> 'client_aborted'));

ALTER TABLE route_attempts
DROP CONSTRAINT IF EXISTS route_attempts_status_check;
ALTER TABLE route_attempts
DROP CONSTRAINT IF EXISTS route_attempts_check;
ALTER TABLE route_attempts
DROP CONSTRAINT IF EXISTS route_attempts_check1;
ALTER TABLE route_attempts
DROP CONSTRAINT IF EXISTS route_attempts_completed_status_check;
ALTER TABLE route_attempts
DROP CONSTRAINT IF EXISTS route_attempts_failed_status_check;
ALTER TABLE route_attempts
ADD CONSTRAINT route_attempts_status_check
CHECK (status IN ('routed', 'completed', 'upstream_failed', 'client_aborted'));
ALTER TABLE route_attempts
ADD CONSTRAINT route_attempts_completed_status_check
CHECK ((status = 'completed' AND completed_at IS NOT NULL AND failed_at IS NULL) OR (status <> 'completed'));
ALTER TABLE route_attempts
ADD CONSTRAINT route_attempts_failed_status_check
CHECK (((status = 'upstream_failed' OR status = 'client_aborted') AND failed_at IS NOT NULL AND completed_at IS NULL) OR (status <> 'upstream_failed' AND status <> 'client_aborted'));

ALTER TABLE usage_events
DROP CONSTRAINT IF EXISTS usage_events_event_type_check;
ALTER TABLE usage_events
ADD CONSTRAINT usage_events_event_type_check
CHECK (event_type IN ('request_started', 'routed', 'first_token', 'usage_received', 'completed', 'upstream_failed', 'client_aborted'));
`,
    down: `
UPDATE route_attempts
SET status = 'upstream_failed', updated_at = NOW()
WHERE status = 'client_aborted';

UPDATE gateway_requests
SET status = 'upstream_failed', updated_at = NOW()
WHERE status = 'client_aborted';

UPDATE usage_events
SET event_type = 'upstream_failed',
    payload = payload || '{"legacyEventType":"clientAborted"}'::jsonb
WHERE event_type = 'client_aborted';

ALTER TABLE usage_events
DROP CONSTRAINT IF EXISTS usage_events_event_type_check;
ALTER TABLE usage_events
ADD CONSTRAINT usage_events_event_type_check
CHECK (event_type IN ('request_started', 'routed', 'first_token', 'usage_received', 'completed', 'upstream_failed'));

ALTER TABLE route_attempts
DROP CONSTRAINT IF EXISTS route_attempts_status_check;
ALTER TABLE route_attempts
ADD CONSTRAINT route_attempts_status_check
CHECK (status IN ('routed', 'completed', 'upstream_failed'));

ALTER TABLE route_attempts
DROP CONSTRAINT IF EXISTS route_attempts_check1;
ALTER TABLE route_attempts
DROP CONSTRAINT IF EXISTS route_attempts_failed_status_check;
ALTER TABLE route_attempts
ADD CONSTRAINT route_attempts_failed_status_check
CHECK ((status = 'upstream_failed' AND failed_at IS NOT NULL AND completed_at IS NULL) OR (status <> 'upstream_failed'));

ALTER TABLE gateway_requests
DROP CONSTRAINT IF EXISTS gateway_requests_status_check;
ALTER TABLE gateway_requests
ADD CONSTRAINT gateway_requests_status_check
CHECK (status IN ('started', 'completed', 'upstream_failed'));

ALTER TABLE gateway_requests
DROP CONSTRAINT IF EXISTS gateway_requests_check1;
ALTER TABLE gateway_requests
DROP CONSTRAINT IF EXISTS gateway_requests_failed_status_check;
ALTER TABLE gateway_requests
ADD CONSTRAINT gateway_requests_failed_status_check
CHECK ((status = 'upstream_failed' AND failed_at IS NOT NULL AND completed_at IS NULL) OR (status <> 'upstream_failed'));
`,
  },
  {
    id: '0006_buyer_api_keys',
    up: `
CREATE TABLE IF NOT EXISTS buyer_api_keys (
  id UUID PRIMARY KEY,
  buyer_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  buyer_role_id UUID NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001' CHECK (buyer_role_id = '00000000-0000-0000-0000-000000000001'),
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked', 'disabled')),
  name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (buyer_user_id, buyer_role_id) REFERENCES user_roles(user_id, role_id) ON DELETE RESTRICT,
  CHECK ((status = 'revoked' AND revoked_at IS NOT NULL) OR (status <> 'revoked' AND revoked_at IS NULL)),
  CHECK (key_prefix ~ '^eak_[A-Za-z0-9_-]{8}$'),
  CHECK (key_hash LIKE 'scrypt$v1$%' AND char_length(key_hash) >= 80)
);

CREATE INDEX IF NOT EXISTS idx_buyer_api_keys_prefix_status ON buyer_api_keys (key_prefix, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_buyer_api_keys_active_prefix_unique ON buyer_api_keys (key_prefix) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_buyer_api_keys_user_created ON buyer_api_keys (buyer_user_id, created_at, id);
`,
    down: `
DROP TABLE IF EXISTS buyer_api_keys;
`,
  },
  {
    id: '0007_supplier_multi_provider',
    up: `
ALTER TABLE supplier_connector_sessions
DROP CONSTRAINT IF EXISTS supplier_connector_sessions_provider_check;
ALTER TABLE supplier_connector_sessions
ADD CONSTRAINT supplier_connector_sessions_provider_check
CHECK (provider IN ('openai', 'anthropic', 'gemini'));

ALTER TABLE supplier_accounts
DROP CONSTRAINT IF EXISTS supplier_accounts_provider_check;
ALTER TABLE supplier_accounts
ADD CONSTRAINT supplier_accounts_provider_check
CHECK (provider IN ('openai', 'anthropic', 'gemini'));

ALTER TABLE gateway_requests
DROP CONSTRAINT IF EXISTS gateway_requests_provider_check;
ALTER TABLE gateway_requests
ADD CONSTRAINT gateway_requests_provider_check
CHECK (provider IN ('openai', 'anthropic', 'gemini'));
`,
    down: `
UPDATE gateway_requests SET provider = 'openai' WHERE provider <> 'openai';
ALTER TABLE gateway_requests
DROP CONSTRAINT IF EXISTS gateway_requests_provider_check;
ALTER TABLE gateway_requests
ADD CONSTRAINT gateway_requests_provider_check
CHECK (provider IN ('openai'));

UPDATE supplier_accounts SET provider = 'openai' WHERE provider <> 'openai';
ALTER TABLE supplier_accounts
DROP CONSTRAINT IF EXISTS supplier_accounts_provider_check;
ALTER TABLE supplier_accounts
ADD CONSTRAINT supplier_accounts_provider_check
CHECK (provider IN ('openai'));

UPDATE supplier_connector_sessions SET provider = 'openai' WHERE provider <> 'openai';
ALTER TABLE supplier_connector_sessions
DROP CONSTRAINT IF EXISTS supplier_connector_sessions_provider_check;
ALTER TABLE supplier_connector_sessions
ADD CONSTRAINT supplier_connector_sessions_provider_check
CHECK (provider IN ('openai'));
`,
  },
  {
    id: '0008_supplier_account_plan_tier',
    up: `
ALTER TABLE supplier_accounts ADD COLUMN IF NOT EXISTS plan_tier TEXT;
`,
    down: `
ALTER TABLE supplier_accounts DROP COLUMN IF EXISTS plan_tier;
`,
  },
  {
    id: '0009_model_catalog_pool_tier',
    up: `
ALTER TABLE model_catalog ADD COLUMN IF NOT EXISTS pool_tier TEXT;

UPDATE model_catalog SET pool_tier = 'plus' WHERE provider = 'openai' AND pool_tier IS NULL;
`,
    down: `
ALTER TABLE model_catalog DROP COLUMN IF EXISTS pool_tier;
`,
  },
  {
    id: '0010_buyer_pool_selection',
    up: `
ALTER TABLE model_catalog DROP COLUMN IF EXISTS pool_tier;

ALTER TABLE buyer_api_keys ADD COLUMN IF NOT EXISTS selected_tier TEXT NOT NULL DEFAULT 'plus';
`,
    down: `
ALTER TABLE buyer_api_keys DROP COLUMN IF EXISTS selected_tier;

ALTER TABLE model_catalog ADD COLUMN IF NOT EXISTS pool_tier TEXT;
UPDATE model_catalog SET pool_tier = 'plus' WHERE provider = 'openai' AND pool_tier IS NULL;
`,
  },
  {
    id: '0011_billing_step3',
    up: `
ALTER TABLE wallets ADD COLUMN IF NOT EXISTS balance_usd_cents BIGINT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id UUID PRIMARY KEY,
  wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
  amount_usd_cents BIGINT NOT NULL,
  balance_after_usd_cents BIGINT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('admin_topup', 'request_charge', 'supplier_payout')),
  gateway_request_id UUID REFERENCES gateway_requests(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_wallet_created ON wallet_transactions (wallet_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_transactions_gateway_request ON wallet_transactions (gateway_request_id) WHERE gateway_request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS pool_tier_pricing (
  tier TEXT PRIMARY KEY,
  input_usd_cents_per_1k INTEGER NOT NULL,
  output_usd_cents_per_1k INTEGER NOT NULL,
  supplier_share_pct NUMERIC(5,2) NOT NULL DEFAULT 70.00,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled'))
);

INSERT INTO pool_tier_pricing (tier, input_usd_cents_per_1k, output_usd_cents_per_1k, supplier_share_pct)
VALUES
  ('plus', 1, 3, 70.00),
  ('pro',  2, 5, 70.00),
  ('max',  3, 8, 70.00)
ON CONFLICT (tier) DO UPDATE SET
  input_usd_cents_per_1k = EXCLUDED.input_usd_cents_per_1k,
  output_usd_cents_per_1k = EXCLUDED.output_usd_cents_per_1k,
  supplier_share_pct = EXCLUDED.supplier_share_pct,
  status = EXCLUDED.status;

ALTER TABLE gateway_requests ADD COLUMN IF NOT EXISTS buyer_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE gateway_requests ADD COLUMN IF NOT EXISTS buyer_api_key_id UUID REFERENCES buyer_api_keys(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_gateway_requests_buyer_user ON gateway_requests (buyer_user_id, created_at DESC) WHERE buyer_user_id IS NOT NULL;
`,
    down: `
DROP INDEX IF EXISTS idx_gateway_requests_buyer_user;
ALTER TABLE gateway_requests DROP COLUMN IF EXISTS buyer_api_key_id;
ALTER TABLE gateway_requests DROP COLUMN IF EXISTS buyer_user_id;

DROP TABLE IF EXISTS pool_tier_pricing;
DROP INDEX IF EXISTS idx_wallet_transactions_gateway_request;
DROP INDEX IF EXISTS idx_wallet_transactions_wallet_created;
DROP TABLE IF EXISTS wallet_transactions;
ALTER TABLE wallets DROP COLUMN IF EXISTS balance_usd_cents;
`,
  },
  {
    id: '0012_model_catalog_billing_ratios',
    up: `
ALTER TABLE model_catalog
  ADD COLUMN IF NOT EXISTS input_ratio NUMERIC(10,4) NOT NULL DEFAULT 1.0,
  ADD COLUMN IF NOT EXISTS output_ratio NUMERIC(10,4) NOT NULL DEFAULT 1.0;
`,
    down: `
ALTER TABLE model_catalog
  DROP COLUMN IF EXISTS output_ratio,
  DROP COLUMN IF EXISTS input_ratio;
`,
  },
  {
    id: '0013_gateway_request_upstream_attribution',
    up: `
ALTER TABLE gateway_requests ADD COLUMN IF NOT EXISTS upstream_request_id TEXT;
ALTER TABLE gateway_requests ADD COLUMN IF NOT EXISTS supplier_payout_state TEXT NOT NULL DEFAULT 'pending';

ALTER TABLE gateway_requests
  DROP CONSTRAINT IF EXISTS gateway_requests_supplier_payout_state_check;
ALTER TABLE gateway_requests
  ADD CONSTRAINT gateway_requests_supplier_payout_state_check
  CHECK (supplier_payout_state IN ('pending', 'settled', 'unmatched'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_gateway_requests_upstream_request_id
  ON gateway_requests (upstream_request_id)
  WHERE upstream_request_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_transactions_request_charge_once
  ON wallet_transactions (gateway_request_id)
  WHERE reason = 'request_charge' AND gateway_request_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_transactions_supplier_payout_once
  ON wallet_transactions (gateway_request_id)
  WHERE reason = 'supplier_payout' AND gateway_request_id IS NOT NULL;
`,
    down: `
DROP INDEX IF EXISTS idx_wallet_transactions_supplier_payout_once;
DROP INDEX IF EXISTS idx_wallet_transactions_request_charge_once;
DROP INDEX IF EXISTS idx_gateway_requests_upstream_request_id;
ALTER TABLE gateway_requests DROP CONSTRAINT IF EXISTS gateway_requests_supplier_payout_state_check;
ALTER TABLE gateway_requests DROP COLUMN IF EXISTS supplier_payout_state;
ALTER TABLE gateway_requests DROP COLUMN IF EXISTS upstream_request_id;
`,
  },
  {
    id: '0014_gateway_request_selected_tier',
    up: `
ALTER TABLE gateway_requests ADD COLUMN IF NOT EXISTS selected_tier TEXT NOT NULL DEFAULT 'plus';
ALTER TABLE gateway_requests
  DROP CONSTRAINT IF EXISTS gateway_requests_selected_tier_fk;
ALTER TABLE gateway_requests
  ADD CONSTRAINT gateway_requests_selected_tier_fk
  FOREIGN KEY (selected_tier) REFERENCES pool_tier_pricing(tier);
`,
    down: `
ALTER TABLE gateway_requests DROP CONSTRAINT IF EXISTS gateway_requests_selected_tier_fk;
ALTER TABLE gateway_requests DROP COLUMN IF EXISTS selected_tier;
`,
  },
  {
    id: '0015_buyer_session_read_indexes',
    up: `
CREATE INDEX IF NOT EXISTS idx_gateway_requests_buyer_started
  ON gateway_requests (buyer_user_id, started_at DESC, id DESC)
  WHERE buyer_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_usage_events_gateway_event_occurred
  ON usage_events (gateway_request_id, event_type, occurred_at DESC, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_gateway_reason_created
  ON wallet_transactions (gateway_request_id, reason, created_at DESC, id DESC)
  WHERE gateway_request_id IS NOT NULL;
`,
    down: `
DROP INDEX IF EXISTS idx_wallet_transactions_gateway_reason_created;
DROP INDEX IF EXISTS idx_usage_events_gateway_event_occurred;
DROP INDEX IF EXISTS idx_gateway_requests_buyer_started;
`,
  },
  {
    id: '0016_buyer_transaction_read_indexes',
    up: `
CREATE INDEX IF NOT EXISTS idx_wallet_transactions_buyer_history
  ON wallet_transactions (wallet_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_buyer_request_charge_recent
  ON wallet_transactions (wallet_id, created_at DESC, id DESC)
  WHERE reason = 'request_charge' AND amount_usd_cents < 0;
`,
    down: `
DROP INDEX IF EXISTS idx_wallet_transactions_buyer_request_charge_recent;
DROP INDEX IF EXISTS idx_wallet_transactions_buyer_history;
`,
  },
  {
    id: '0017_supplier_earnings_read_hardening',
    up: `
ALTER TABLE pool_tier_pricing
  DROP CONSTRAINT IF EXISTS pool_tier_pricing_supplier_share_pct_range;

ALTER TABLE pool_tier_pricing
  ADD CONSTRAINT pool_tier_pricing_supplier_share_pct_range
  CHECK (supplier_share_pct >= 0 AND supplier_share_pct < 100);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_supplier_payout_recent
  ON wallet_transactions (wallet_id, created_at DESC, id DESC)
  WHERE reason = 'supplier_payout' AND amount_usd_cents > 0;
`,
    down: `
DROP INDEX IF EXISTS idx_wallet_transactions_supplier_payout_recent;
ALTER TABLE pool_tier_pricing DROP CONSTRAINT IF EXISTS pool_tier_pricing_supplier_share_pct_range;
`,
  },
  {
    id: '0018_supplier_session_read_indexes',
    up: `
CREATE INDEX IF NOT EXISTS idx_gateway_requests_supplier_started
  ON gateway_requests (supplier_user_id, started_at DESC, id DESC);
`,
    down: `
DROP INDEX IF EXISTS idx_gateway_requests_supplier_started;
`,
  },
  {
    id: '0019_admin_supplier_account_visibility_indexes',
    up: `
CREATE INDEX IF NOT EXISTS idx_supplier_accounts_admin_updated
  ON supplier_accounts (updated_at DESC, id DESC);
`,
    down: `
DROP INDEX IF EXISTS idx_supplier_accounts_admin_updated;
`,
  },
  {
    id: '0020_admin_wallet_visibility_indexes',
    up: `
CREATE INDEX IF NOT EXISTS idx_wallets_admin_updated
  ON wallets (updated_at DESC, id DESC)
  WHERE currency = 'USD';
`,
    down: `
DROP INDEX IF EXISTS idx_wallets_admin_updated;
`,
  },
  {
    id: '0021_admin_overview_aggregate_indexes',
    up: `
CREATE INDEX IF NOT EXISTS idx_gateway_requests_started_at
  ON gateway_requests (started_at DESC);

CREATE INDEX IF NOT EXISTS idx_wallets_admin_overview_active_usd_type
  ON wallets (wallet_type)
  WHERE currency = 'USD' AND status = 'active';
`,
    down: `
DROP INDEX IF EXISTS idx_wallets_admin_overview_active_usd_type;
DROP INDEX IF EXISTS idx_gateway_requests_started_at;
`,
  },
  {
    id: '0022_admin_buyer_usage_indexes',
    up: `
CREATE INDEX IF NOT EXISTS idx_gateway_requests_buyer_api_key_started
  ON gateway_requests (buyer_api_key_id, started_at DESC, id DESC)
  WHERE buyer_api_key_id IS NOT NULL;
`,
    down: `
DROP INDEX IF EXISTS idx_gateway_requests_buyer_api_key_started;
`,
  },
  {
    id: '0023_supplier_account_router_authority',
    up: `
ALTER TABLE supplier_accounts ADD COLUMN IF NOT EXISTS auth_id TEXT;
UPDATE supplier_accounts SET auth_id = connector_account_ref WHERE auth_id IS NULL;
ALTER TABLE supplier_accounts ALTER COLUMN auth_id SET NOT NULL;

ALTER TABLE supplier_accounts ADD COLUMN IF NOT EXISTS route_weight INTEGER NOT NULL DEFAULT 100;

ALTER TABLE supplier_accounts DROP CONSTRAINT IF EXISTS supplier_accounts_auth_id_not_blank;
ALTER TABLE supplier_accounts
  ADD CONSTRAINT supplier_accounts_auth_id_not_blank
  CHECK (char_length(trim(auth_id)) > 0);

ALTER TABLE supplier_accounts DROP CONSTRAINT IF EXISTS supplier_accounts_route_weight_positive;
ALTER TABLE supplier_accounts
  ADD CONSTRAINT supplier_accounts_route_weight_positive
  CHECK (route_weight > 0);

CREATE UNIQUE INDEX IF NOT EXISTS idx_supplier_accounts_provider_auth_id_unique
  ON supplier_accounts (provider, auth_id);

CREATE INDEX IF NOT EXISTS idx_supplier_accounts_routable_tier_weight
  ON supplier_accounts (plan_tier, route_weight DESC, created_at, id)
  WHERE status = 'active' AND health_state IN ('healthy', 'degraded');
`,
    down: `
DROP INDEX IF EXISTS idx_supplier_accounts_routable_tier_weight;
DROP INDEX IF EXISTS idx_supplier_accounts_provider_auth_id_unique;
ALTER TABLE supplier_accounts DROP CONSTRAINT IF EXISTS supplier_accounts_route_weight_positive;
ALTER TABLE supplier_accounts DROP CONSTRAINT IF EXISTS supplier_accounts_auth_id_not_blank;
ALTER TABLE supplier_accounts DROP COLUMN IF EXISTS route_weight;
ALTER TABLE supplier_accounts DROP COLUMN IF EXISTS auth_id;
`,
  },
  {
    id: '0024_supplier_account_selector_indexes',
    up: `
CREATE INDEX IF NOT EXISTS idx_supplier_accounts_selector_tier_provider_weight
  ON supplier_accounts (plan_tier, provider, route_weight DESC, created_at, id)
  INCLUDE (auth_id, supplier_user_id, cooldown_until)
  WHERE status = 'active' AND health_state IN ('healthy', 'degraded') AND route_weight > 0;

CREATE INDEX IF NOT EXISTS idx_supplier_accounts_availability_tier_cooldown
  ON supplier_accounts (plan_tier, cooldown_until)
  WHERE status = 'active' AND health_state IN ('healthy', 'degraded') AND route_weight > 0;
`,
    down: `
DROP INDEX IF EXISTS idx_supplier_accounts_availability_tier_cooldown;
DROP INDEX IF EXISTS idx_supplier_accounts_selector_tier_provider_weight;
`,
  },
  {
    id: '0025_gateway_request_auth_session_attribution',
    up: `
ALTER TABLE gateway_requests ADD COLUMN IF NOT EXISTS selected_auth_id TEXT;
ALTER TABLE gateway_requests ADD COLUMN IF NOT EXISTS execution_session_id TEXT;

ALTER TABLE gateway_requests DROP CONSTRAINT IF EXISTS gateway_requests_selected_auth_id_not_blank;
ALTER TABLE gateway_requests
  ADD CONSTRAINT gateway_requests_selected_auth_id_not_blank
  CHECK (selected_auth_id IS NULL OR char_length(trim(selected_auth_id)) > 0);

ALTER TABLE gateway_requests DROP CONSTRAINT IF EXISTS gateway_requests_execution_session_id_not_blank;
ALTER TABLE gateway_requests
  ADD CONSTRAINT gateway_requests_execution_session_id_not_blank
  CHECK (execution_session_id IS NULL OR char_length(trim(execution_session_id)) > 0);

CREATE INDEX IF NOT EXISTS idx_gateway_requests_execution_session_id
  ON gateway_requests (execution_session_id)
  WHERE execution_session_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_gateway_requests_selected_auth_id_started
  ON gateway_requests (selected_auth_id, started_at DESC, id DESC)
  WHERE selected_auth_id IS NOT NULL;
`,
    down: `
DROP INDEX IF EXISTS idx_gateway_requests_selected_auth_id_started;
DROP INDEX IF EXISTS idx_gateway_requests_execution_session_id;
ALTER TABLE gateway_requests DROP CONSTRAINT IF EXISTS gateway_requests_execution_session_id_not_blank;
ALTER TABLE gateway_requests DROP CONSTRAINT IF EXISTS gateway_requests_selected_auth_id_not_blank;
ALTER TABLE gateway_requests DROP COLUMN IF EXISTS execution_session_id;
ALTER TABLE gateway_requests DROP COLUMN IF EXISTS selected_auth_id;
`,
  },
  {
    id: '0026_supplier_constraint_repair',
    up: `
ALTER TABLE supplier_connector_sessions
DROP CONSTRAINT IF EXISTS supplier_connector_sessions_connector_type_check;
ALTER TABLE supplier_connector_sessions
ADD CONSTRAINT supplier_connector_sessions_connector_type_check
CHECK (connector_type IN ('cliproxy_sidecar', 'mock'));

ALTER TABLE supplier_connector_sessions
DROP CONSTRAINT IF EXISTS supplier_connector_sessions_provider_check;
ALTER TABLE supplier_connector_sessions
ADD CONSTRAINT supplier_connector_sessions_provider_check
CHECK (provider IN ('openai', 'anthropic', 'gemini'));

ALTER TABLE supplier_connector_sessions
DROP CONSTRAINT IF EXISTS supplier_connector_sessions_status_check;
ALTER TABLE supplier_connector_sessions
ADD CONSTRAINT supplier_connector_sessions_status_check
CHECK (status IN ('pending', 'completing', 'completion_unknown', 'completed', 'expired', 'failed'));

ALTER TABLE supplier_accounts
DROP CONSTRAINT IF EXISTS supplier_accounts_provider_check;
ALTER TABLE supplier_accounts
ADD CONSTRAINT supplier_accounts_provider_check
CHECK (provider IN ('openai', 'anthropic', 'gemini'));

ALTER TABLE gateway_requests
DROP CONSTRAINT IF EXISTS gateway_requests_provider_check;
ALTER TABLE gateway_requests
ADD CONSTRAINT gateway_requests_provider_check
CHECK (provider IN ('openai', 'anthropic', 'gemini'));
`,
    down: `
UPDATE gateway_requests SET provider = 'openai' WHERE provider <> 'openai';
ALTER TABLE gateway_requests
DROP CONSTRAINT IF EXISTS gateway_requests_provider_check;
ALTER TABLE gateway_requests
ADD CONSTRAINT gateway_requests_provider_check
CHECK (provider IN ('openai'));

UPDATE supplier_accounts SET provider = 'openai' WHERE provider <> 'openai';
ALTER TABLE supplier_accounts
DROP CONSTRAINT IF EXISTS supplier_accounts_provider_check;
ALTER TABLE supplier_accounts
ADD CONSTRAINT supplier_accounts_provider_check
CHECK (provider IN ('openai'));

UPDATE supplier_connector_sessions SET status = 'failed', updated_at = NOW() WHERE status = 'completion_unknown';
UPDATE supplier_connector_sessions SET provider = 'openai' WHERE provider <> 'openai';
UPDATE supplier_connector_sessions SET connector_type = 'cliproxy_sidecar' WHERE connector_type = 'mock';
ALTER TABLE supplier_connector_sessions
DROP CONSTRAINT IF EXISTS supplier_connector_sessions_status_check;
ALTER TABLE supplier_connector_sessions
ADD CONSTRAINT supplier_connector_sessions_status_check
CHECK (status IN ('pending', 'completing', 'completed', 'expired', 'failed'));
ALTER TABLE supplier_connector_sessions
DROP CONSTRAINT IF EXISTS supplier_connector_sessions_provider_check;
ALTER TABLE supplier_connector_sessions
ADD CONSTRAINT supplier_connector_sessions_provider_check
CHECK (provider IN ('openai'));
ALTER TABLE supplier_connector_sessions
DROP CONSTRAINT IF EXISTS supplier_connector_sessions_connector_type_check;
ALTER TABLE supplier_connector_sessions
ADD CONSTRAINT supplier_connector_sessions_connector_type_check
CHECK (connector_type IN ('cliproxy_sidecar'));
`,
  },
  {
    id: '0027_normalize_prolite_supplier_plan_tier',
    up: `
UPDATE supplier_accounts
SET plan_tier = 'pro',
    updated_at = NOW()
WHERE plan_tier IS NOT NULL
  AND REGEXP_REPLACE(LOWER(plan_tier), '[^a-z0-9]+', '', 'g') = 'prolite';
`,
    down: `
SELECT 1;
`,
  },
  {
    id: '0028_backfill_dual_buyer_supplier_accounts',
    up: `
WITH marketplace_users AS (
  SELECT DISTINCT user_id
  FROM user_roles
  WHERE role_id IN (
    '00000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000002'
  )
)
INSERT INTO user_roles (user_id, role_id)
SELECT marketplace_users.user_id, roles.id
FROM marketplace_users
CROSS JOIN roles
WHERE roles.id IN (
    '00000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000002'
  )
ON CONFLICT (user_id, role_id) DO NOTHING;

WITH marketplace_users AS (
  SELECT DISTINCT user_id
  FROM user_roles
  WHERE role_id IN (
    '00000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000002'
  )
)
INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
SELECT (
    SUBSTR(MD5(marketplace_users.user_id::text || ':' || wallet_types.wallet_type), 1, 8) || '-' ||
    SUBSTR(MD5(marketplace_users.user_id::text || ':' || wallet_types.wallet_type), 9, 4) || '-' ||
    SUBSTR(MD5(marketplace_users.user_id::text || ':' || wallet_types.wallet_type), 13, 4) || '-' ||
    SUBSTR(MD5(marketplace_users.user_id::text || ':' || wallet_types.wallet_type), 17, 4) || '-' ||
    SUBSTR(MD5(marketplace_users.user_id::text || ':' || wallet_types.wallet_type), 21, 12)
  )::uuid,
  marketplace_users.user_id,
  wallet_types.wallet_type,
  'USD',
  'active',
  0
FROM marketplace_users
CROSS JOIN (
  VALUES ('buyer_cash'), ('supplier_payable')
) AS wallet_types(wallet_type)
ON CONFLICT (user_id, wallet_type, currency) DO NOTHING;
`,
    down: `
SELECT 1;
`,
  },
])
