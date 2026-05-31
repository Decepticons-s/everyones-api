# 快速开始 - 作为 AI 中转站使用

## 当前状态

✅ **项目已经可以作为真正的 AI 中转站使用！**

用户只需要获得 `baseURL` 和 `API key`，就可以在任何支持 OpenAI API 的客户端中使用。

## 系统架构

```
用户客户端 (Claude Desktop/Cursor/etc)
    ↓ OpenAI-compatible API
Next.js Gateway (认证/计费/限流)
    ↓ 内部调用
CPA Router (账号池/反向代理)
    ↓ OAuth 认证
真实 AI 服务商 (OpenAI/Anthropic/Google)
```

## 当前已具备的功能

### 1. 完整的 OpenAI-compatible API
- ✅ `GET /api/v1/models` - 列出可用模型
- ✅ `POST /api/v1/chat/completions` - 聊天补全（支持 streaming）
- ✅ `POST /api/v1/messages?beta=true` - Anthropic Messages API 兼容

### 2. 用户系统
- ✅ 邮箱+密码注册登录
- ✅ 单账号支持 buyer + supplier 双角色
- ✅ Session cookie 认证

### 3. Buyer（买家）功能
- ✅ API key 自助生成/删除
- ✅ 钱包系统（余额查询/交易历史）
- ✅ Tier 选择（plus/pro/max）
- ✅ 用量计费（按请求扣费）

### 4. Supplier（卖家）功能
- ✅ OAuth 自助入驻（OpenAI/Anthropic/Google）
- ✅ 账号池管理（自动健康检查）
- ✅ 收益分配（70% 给卖家）

### 5. 基础设施
- ✅ Docker Compose 部署
- ✅ PostgreSQL 数据库
- ✅ Redis 缓存/限流
- ✅ 内置 CPA Router（账号池调度）

## 快速使用指南

### 方式 1: 开发环境快速测试

1. **启动服务**（如果还没启动）：
```bash
docker compose up -d
npm run dev
```

2. **获取 API Key**：
```bash
curl -X POST http://localhost:3000/api/auth/dev-buyer-bootstrap \
  -H "x-dev-buyer-bootstrap-token: local-dev-bootstrap-token"
```

返回示例：
```json
{
  "buyerApiKey": "eak_REPLACE_WITH_YOUR_KEY",
  "model": "gpt-5.5"
}
```

3. **测试 API**：

列出模型：
```bash
curl http://localhost:3000/api/v1/models \
  -H "Authorization: Bearer eak_REPLACE_WITH_YOUR_KEY"
```

聊天补全：
```bash
curl -X POST http://localhost:3000/api/v1/chat/completions \
  -H "Authorization: Bearer eak_REPLACE_WITH_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-4o",
    "messages": [{"role": "user", "content": "Hello"}],
    "stream": false
  }'
```

### 方式 2: 在 Claude Desktop 中使用

编辑 `~/Library/Application Support/Claude/claude_desktop_config.json`：

```json
{
  "mcpServers": {
    "everyones-api": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-everything"],
      "env": {
        "OPENAI_API_KEY": "eak_REPLACE_WITH_YOUR_KEY",
        "OPENAI_BASE_URL": "http://localhost:3000/api/v1"
      }
    }
  }
}
```

### 方式 3: 在 Cursor/VSCode 中使用

在设置中配置：
- Base URL: `http://localhost:3000/api/v1`
- API Key: `eak_REPLACE_WITH_YOUR_KEY`

### 方式 4: 通过浏览器 UI

1. 访问 `http://localhost:3000`
2. 注册/登录账号
3. 进入 Dashboard → API Console
4. 生成 API Key
5. 查看余额和使用记录

## 当前限制和已知问题

### 1. Supplier 账号需要真实 OAuth
系统可以登记 active supplier accounts，但账号必须具备真实 OAuth 凭证才能调用上游 API。

**解决方案**：
- 作为 Supplier 登录系统
- 通过 Dashboard → Seller → Connect an account
- 完成 OpenAI/Anthropic/Google OAuth 授权

### 2. Chat Completions 返回 `upstream_unavailable`
这是因为：
- CPA Router 健康运行 ✅
- Supplier accounts 存在 ✅
- 但缺少真实的 OAuth 凭证来调用上游 API ❌

**临时解决方案**：
系统已经具备完整的 API 契约和计费逻辑，只需要添加真实的 supplier OAuth 凭证即可正常工作。

### 3. 模型列表
当前返回的模型列表是从数据库 `model_catalog` 读取的，包括：
- gpt-5.5
- gpt-5.4
- gpt-5.3-codex
- gpt-5.3-codex-spark

## 生产部署建议

### 1. 使用 VPS + Docker Compose

```bash
# 1. 克隆项目
git clone <repo-url>
cd everyones-api

# 2. 配置环境变量
cp .env.example .env
# 编辑 .env，设置：
# - DATABASE_URL
# - REDIS_URL
# - AUTH_SESSION_SECRET (生成强密码)
# - ADMIN_EMAIL/PASSWORD
# - APP_ORIGIN (你的域名)

# 3. 启动服务
docker compose up -d

# 4. 运行数据库迁移
npm run db:migrate

# 5. 配置反向代理（Nginx/Caddy）
# 将域名指向 localhost:3000
```

### 2. 使用 Cloudflare Tunnel（快速演示）

```bash
# 启动生产服务器
npm run build
npm run start

# 在另一个终端启动 tunnel
npx cloudflared tunnel --url http://localhost:3000
```

这会给你一个公开的 `https://xxx.trycloudflare.com` URL。

### 3. Vercel 网站 + 本机 Docker CPA Router（免费混合方案）

这个方案让 Vercel 上的 Next.js gateway 继续负责 buyer key、计费、限流和路由选择；本机 Docker 只暴露受保护的 `cpa-router` 给 Vercel 调用。不要把 PostgreSQL 或 Redis 通过 tunnel 暴露到公网。

本机 Docker 侧：
```bash
docker compose up -d postgres redis cpa-router
cloudflared tunnel --url http://localhost:8080
```

Vercel 环境变量侧：
```bash
CPA_ROUTER_BASE_URL=https://<your-cpa-router-tunnel-host>
CPA_ROUTER_PUBLIC_TUNNEL_ALLOWED=true
CPA_ROUTER_INTERNAL_BEARER_TOKEN=<same-strong-token-as-local-docker>
```

要求：
- `CPA_ROUTER_BASE_URL` 必须是没有 path/query/hash 的 HTTPS URL。
- `CPA_ROUTER_INTERNAL_BEARER_TOKEN` 必须和本机 Docker `cpa-router` 使用同一个强随机值。
- `cpa-router` 的 supplier/data endpoints 仍要求 internal bearer；public buyer 不应该直接拿这个 tunnel URL 当 baseURL 使用。
- Buyer 客户端的 baseURL 仍然是 marketplace gateway，例如 `https://<your-vercel-app>/api/v1` 或你公开的 Next.js gateway tunnel。

完整操作顺序见 `docs/runbooks/vercel-cloudflare-free-gateway.md`。拿到真实 buyer key 后，用下面的非 mock smoke 验证公网 gateway：

```bash
BUYER_BASE_URL=https://<your-vercel-app>/api/v1 \
BUYER_API_KEY=<buyer-key> \
SMOKE_MODEL=<model-from-models-list> \
CPA_ROUTER_BASE_URL=https://<your-cpa-router-tunnel-host> \
npm run gateway:smoke
```

### 4. 环境变量配置

生产环境必须配置：
```bash
NODE_ENV=production
APP_ORIGIN=https://your-domain.com
DATABASE_URL=postgres://...
REDIS_URL=redis://...
AUTH_SESSION_SECRET=<strong-random-secret>
CPA_ROUTER_INTERNAL_BEARER_TOKEN=<strong-random-token>

# 禁用 dev bootstrap
DEV_BUYER_BOOTSTRAP_ENABLED=false
```

## 安全检查清单

在公开部署前，确保：

- [ ] `NODE_ENV=production`
- [ ] `DEV_BUYER_BOOTSTRAP_ENABLED=false`
- [ ] 所有 secrets 使用强随机值（不是示例值）
- [ ] 数据库使用强密码
- [ ] Redis 配置密码认证
- [ ] CPA Router 只在 Docker 内部网络可访问
- [ ] 配置 HTTPS（通过反向代理或 Cloudflare）
- [ ] 配置 rate limiting（已内置）
- [ ] 配置 CORS（已内置 same-origin 保护）

## 监控和运维

### 健康检查
```bash
curl http://localhost:3000/api/health
curl http://localhost:3000/api/ready
```

### 查看日志
```bash
# Next.js 应用日志
npm run logs

# Docker 服务日志
docker compose logs -f app
docker compose logs -f cpa-router
docker compose logs -f postgres
docker compose logs -f redis
```

### 数据库查询
```bash
# 查看活跃用户
docker exec everyones-api-postgres-1 psql -U postgres -d everyones_api \
  -c "SELECT COUNT(*) FROM users WHERE status = 'active';"

# 查看 API key 数量
docker exec everyones-api-postgres-1 psql -U postgres -d everyones_api \
  -c "SELECT COUNT(*) FROM buyer_api_keys WHERE status = 'active';"

# 查看 supplier 账号
docker exec everyones-api-postgres-1 psql -U postgres -d everyones_api \
  -c "SELECT provider, plan_tier, status, health_state FROM supplier_accounts;"
```

## 下一步计划

根据 `PROJECT_PROGRESS.md`，核心业务功能已完成（#1-6 全部 ✅）。

建议的优化方向：
1. 添加更多 supplier OAuth 凭证（真实账号）
2. 完善前端 UI（清理剩余 mock 数据）
3. 添加更多模型支持
4. 优化账号池调度算法
5. 添加更详细的使用统计和报表

## 技术支持

- 项目文档：`/Users/leo/everyones-api/PROJECT_PROGRESS.md`
- 开发日志：`/Users/leo/everyones-api/docs/progress/`
- 架构设计：`/Users/leo/everyones-api/docs/pool-model-design.md`

---

**总结：项目已经可以作为 AI 中转站使用，只需要添加真实的 supplier OAuth 凭证即可完全工作。**
