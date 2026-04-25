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
])
