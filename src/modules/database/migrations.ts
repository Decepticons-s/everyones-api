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
])
