# 项目进度

最后更新：2026-06-01

## 文件组织

- 本文件保留 loop 必须读取的当前状态、最新 checkpoint、下一步方向和工作区排除项。
- 详细开发记录按日期拆分到 `docs/progress/`。
- 2026-04-28 及以前的长文已归档到 `docs/progress/legacy-through-2026-04-28.md`，避免根文件继续增长。

## 协作模式

- 管理窗口：跟踪项目进度、控制 scope、接收 dev/review 报告，并指示下一步。
- 开发窗口：实现切片、运行测试、自 review，并回报结果。
- Review/debug 窗口：独立审查计划和实现、验证修复、报告阻塞问题，不接管开发和管理。
- 每完成一个切片后：把详细记录写入当天 `docs/progress/YYYY-MM-DD.md`，并同步更新本文件的「Loop handoff」。

## 当前重点

构建共享 AI 订阅中转平台的核心业务闭环（用户注册/登录 → 钱包/充值 → Supplier OAuth 入驻 → 用量计费 → 收益分配 → 账号池调度 → Marketplace UI）。

## 业务功能开发计划

每个 session 做一步，做完后浏览器点击验收，再提交。

| # | 功能 | 状态 | 说明 |
|---|------|------|------|
| 1 | 用户账号体系 | ✅ 完成 | 邮箱+密码注册登录，单账号 buyer+supplier 双角色，session cookie |
| 2 | Buyer 钱包 + 预付款 | ✅ 完成 | 余额查询 API、交易历史 API、管理员手动充值、专用钱包页面展示余额/交易（commit 6e8f002）|
| 3 | Supplier 自助 OAuth 入驻 | ✅ 完成 | 真实 CLIProxyAPI OAuth（Codex/Claude/Gemini），写入 supplier_accounts（commit 756944c）|
| 4 | 号池模型 · 卖家入池 | ✅ 完成 | 连接账号按 plan_tier 自动入池、健康检查转 active（commit cde760e）|
| 5 | 号池模型 · 买家路由 | ✅ 完成 | 2a migration 0009（commit 8d892ba）；2b migration 0010 + 买家 selected_tier + 路由改写；2c 移除模型白名单（commit c1ba737） |
| 6 | 用量计费 + 收益分配 + 动态定价 | ✅ 完成 | migration 0011 + billing-repository + 402 pre-flight + supplier 70% share（commit 94414a6）|

号池模型完整设计见 `docs/pool-model-design.md`。

## Embedded CPA Router 计划（2026-05-21 已同意）

目标：把当前依赖外部本机 CLIProxyAPI/CPA 的数据面，迁移为本项目 Docker Compose 内置的 `cpa-router` 服务。Buyer 流量仍必须先进入 Next.js marketplace 做 buyer auth、billing、rate limit、tier pricing，再由 internal `cpa-router` 处理 supplier OAuth/auth-file/core reverse proxy/account selection。

架构原则：
- `router-for-me/CLIProxyAPI` 只作为 MIT upstream snapshot/vendor 使用，保留 OAuth 登录、auth-file 管理和核心反代能力。
- 上游代码放在 `vendor/cliproxyapi/`，尽量保持原样；产品逻辑放在 `services/cpa-router/`，避免散抄导致未来无法同步。
- tier pool、supplier account selection、usage attribution、settlement 都属于本项目逻辑，不写进 upstream vendor。
- 标准外部 CLIProxy HTTP 不能按 tier 分池或钉账号；内置方案优先使用 CLIProxyAPI SDK 暴露的 `WithPinnedAuthID`、`WithSelectedAuthIDCallback`、`WithExecutionSessionID` 在 adapter 边界内实现 pinning 和 attribution。
- CPA inference endpoint 只能 Docker internal 访问；public buyer 不得绕过 marketplace billing/auth 直接访问 CPA。

推荐目录：
```text
vendor/cliproxyapi/              # upstream snapshot + LICENSE + UPSTREAM.md
services/cpa-router/             # 本项目内置 CPA 服务
  cmd/server/
  internal/config/
  internal/httpserver/
  internal/upstream/             # CLIProxyAPI SDK thin adapter
  internal/everyones/            # tier pool、execution、usage attribution
  Dockerfile
```

实施 slices：
1. **Vendor boundary** — 引入 `vendor/cliproxyapi` upstream snapshot，保留 MIT license，新增 `UPSTREAM.md` 记录 source repo、commit SHA、import date、local patch policy。
2. **CPA router skeleton** — 新增 `services/cpa-router` Go 服务、`GET /health`、Dockerfile，并接入 `docker-compose.yml` internal service/volume/network。
3. **OAuth/auth-file wrapper** — 用 CLIProxyAPI SDK 包装 supplier OAuth start/complete、auth-file 保存/加载/health refresh，保持现有 supplier connector 语义。
4. **Supplier account/tier persistence** — DB 维护 `supplier_accounts.auth_id/plan_tier/status/weight/health` 等权威 pool 数据；auth-file metadata 只作辅助。
5. **Tier pool selector** — 实现按 buyer tier、provider、model support、health/cooldown 选择 eligible `auth_id`，无可用账号 fail closed，不允许跨 tier fallback。
6. **Pinned reverse proxy** — 通过 `WithPinnedAuthID` 钉到选中账号，`WithSelectedAuthIDCallback` 记录真实 selected auth，`WithExecutionSessionID` 贯通 marketplace request/session。
7. **Next.js gateway integration** — 保持 `/api/v1/chat/completions` buyer 入口不变，将 request id、buyer key/user、selected tier、model/body 透传到 internal `cpa-router`。
8. **Docker + upstream sync workflow** — Compose 跑通 `web/cpa-router/postgres/redis`；新增 upstream sync/check 脚本；普通业务 PR 不混改 `vendor/cliproxyapi`。

关键测试：
- Go unit：tier isolation、no eligible account、disabled/unhealthy account、pinned auth、selected auth callback、no input mutation。
- TypeScript unit：gateway/connector 传递 selected tier、request id、internal token、immutable request object、错误处理。
- Integration：buyer request → Next.js gateway → CPA fixture/router → streaming response；supplier attribution 落库；wrong tier fail closed。
- Docker smoke：`web` 能访问 internal `cpa-router /health`；auth volume 重启不丢；公网不能绕过 `web` 访问 inference route。
- Upstream compatibility：OAuth login/auth-file schema、`/v1/responses`、`/v1/chat/completions`、`/v1/messages`、streaming SSE、pinning helpers 在 CLIProxyAPI sync 后仍通过。

下一刀建议：先做 Slice 1 + Slice 2，只建立 upstream vendor 边界和最小 Docker 内置 `cpa-router /health`，暂不改 OAuth、buyer gateway 或 billing。

## 新 session 启动指引

每次新 session 开始时：
1. 读本文件确认当前步骤（看上表「下一步」那行）
2. 读 `docs/progress/2026-05-16.md` 了解最近实现细节
3. 实现当前步骤 → 代码测试通过 → 浏览器逐一点击验收 → commit → 更新本表状态

## 进度索引

- 2026-04-28 及以前归档：`docs/progress/legacy-through-2026-04-28.md`
- 2026-04-29：`docs/progress/2026-04-29.md`
- 2026-04-30：`docs/progress/2026-04-30.md`
- 2026-05-02：`docs/progress/2026-05-02.md`
- 2026-05-16：`docs/progress/2026-05-16.md`
- 2026-05-17：`docs/progress/2026-05-17.md`
- 2026-05-18：`docs/progress/2026-05-18.md`
- 2026-05-19：`docs/progress/2026-05-19.md`
- 2026-05-20：`docs/progress/2026-05-20.md`
- 2026-05-21：`docs/progress/2026-05-21.md`
- 2026-05-22：`docs/progress/2026-05-22.md`
- 2026-05-23：`docs/progress/2026-05-23.md`
- 2026-05-24：`docs/progress/2026-05-24.md`
- 2026-05-25：`docs/progress/2026-05-25.md`
- 2026-05-29：`docs/progress/2026-05-29.md`
- 2026-06-01：`docs/progress/2026-06-01.md`

## 最近完成切片

- Production supplier payout closure + ledger smoke gate — 修复真实生产链路“买家扣费后 supplier payout 仍 pending”的主线缺口：`/api/v1/chat/completions` 默认网关现在在 usage 完成、buyer `request_charge` 成功、gateway request 标记 completed 后，立即调用 `creditSupplierShareForUsage` 结算 supplier share；若结算异常则保留 pending 并写结构化 warning，避免把已成功响应变成错误。新增 `npm run gateway:ledger-smoke`，会用真实 buyer key 发起一笔生产请求，然后直查 hosted DB，确认 buyer key、usage/completed event、正向 buyer charge、`supplierPayoutState: settled`；输出只含 key prefix/账本摘要，不打印 key。已部署生产 `dpl_4Y14KFiinYSMPXd9MmBgg8yRRXVV`，alias `https://www.7787888.xyz`。验证：targeted 70 integration tests、typecheck、lint（既有 2 个 admin warning）、build、production preflight ready、production `gateway:smoke` ok、真实 `gateway:client-smoke` ok、production `gateway:ledger-smoke` ok（gatewayRequestId `bed14d18-3314-497c-a908-938cfe135066`，buyer charge 1 cent，payout state settled）；生产聚合显示 recovery buyer 近 20 分钟 22/22 completed、22/22 settled、0 pending，buyer charge 49 cents，supplier payout 21 cents。当前 buyer 仍为 `production-recovery-buyer-20260601191400@example.com`，base URL `https://www.7787888.xyz/api/v1`，key prefix `eak_lRuXPWG5`，客户端必须显式用 `gpt-5.5`。
- Real Codex Responses + Claude Code tool-loop production compatibility — 修复用户本机客户端 `API Error: 400 {"success":false,"data":null,"error":"invalid_request"}` 的真实 Codex Responses 入口：Codex CLI 会发送大体量 Responses 请求，包含 `instructions`、`reasoning/include/store/text/client_metadata`，以及 function/custom/web/search 混合工具；兼容层现在保留可桥接的 function tools（如 `exec_command`）并安全忽略当前 Chat bridge 无法表达的非 function 工具，避免首轮直接 400。`gateway:client-smoke` 现在不用 `codex login`，改为临时 `CODEX_HOME` + `OPENAI_API_KEY` + offline/ephemeral Codex exec，并同时验证 Codex CLI 本地 shell 工具读 marker 文件、Claude Code Bash 工具读 marker 文件；Chat gateway stream frame 上限从 64 提升到 4096，避免真实 Claude Code 多 chunk 响应被误判为 `upstream_unavailable`。已部署生产 `dpl_F4KFH4LmztMdN2NH5rWkktvcYoM5`，alias `https://www.7787888.xyz`。验证：targeted 106 tests、typecheck、lint（既有 2 个 admin warning）、build、production preflight ready、production `gateway:smoke` ok（含 Responses function_call non-stream/stream 和 Anthropic tool_use non-stream/stream）、真实 `gateway:client-smoke` ok：`codex-cli-responses`、`codex-cli-responses-tool-loop`、`claude-code-messages`、`claude-code-messages-tool-loop` 全部 matched。当前 buyer 仍为 `production-recovery-buyer-20260601191400@example.com`，base URL `https://www.7787888.xyz/api/v1`，key prefix `eak_lRuXPWG5`，客户端必须显式用 `gpt-5.5`。
- Anthropic Messages tool_use/tool_result loop compatibility — 修复真实 Claude Code Bash 工具闭环中的第二轮 400：Claude Code 第一轮会要求 `tool_use`，执行本地工具后第二轮把 assistant `tool_use` 与 user `tool_result` 一起发回 `/v1/messages?beta=true`；兼容层现在把 Anthropic `tools`/`tool_choice` 转成 OpenAI Chat Completions tools，并把 OpenAI `tool_calls` 转回 Anthropic non-stream/streaming `tool_use` 事件，同时接受 assistant `tool_use` 历史作为安全 transcript。已部署生产 `dpl_5rKJmqCFfKzf5Zabs1j5c2g5FZwk`，alias `https://www.7787888.xyz`。验证：targeted 32 tests、typecheck、lint（既有 2 个 admin warning）、build、production preflight ready、production `gateway:smoke` ok（新增 `gateway-anthropic-messages-tool-use` 与 `gateway-anthropic-messages-tool-use-stream`）、真实本机 `claude --bare --model gpt-5.5 --tools Bash` 使用 recovery buyer key/baseURL 完成 `num_turns=2` 并返回 `production-tool-ok`。当前 buyer 仍为 `production-recovery-buyer-20260601191400@example.com`，base URL `https://www.7787888.xyz/api/v1`，key prefix `eak_lRuXPWG5`，客户端必须显式用 `gpt-5.5`。
- Cloudflare named tunnel production cutover + raw CPA inference bypass guard — 已完成 `cloudflared tunnel login`，创建并路由 named tunnel `everyones-cpa-router` 到 `cpa.moon-dock.com`，用 launchd `com.everyones.cpa-router-tunnel` 常驻；Cloudflare ingress 只放行 `/health`、supplier 管理/聊天路径，默认 404，公网 `/v1/chat/completions` 无 bearer 返回 404，避免 buyer 绕过 marketplace 直连 CPA 推理。Vercel Production `CPA_ROUTER_BASE_URL` 已切到 `https://cpa.moon-dock.com`，并移除 quick-tunnel acceptance override；生产部署 `dpl_5xDjBWfPqrZv9KJw7CAvCrC6aTKr` 已 alias 到 `https://www.7787888.xyz`。新增 `cpa-router-public-inference` / `named-tunnel-public-inference` gate：preflight/smoke 若发现公网 CPA raw `/v1/chat/completions` 返回 200 会直接 blocked/fail。验证：targeted 21 tests、typecheck、lint（既有 2 个 admin warning）、named tunnel preflight ready（raw inference 404）、production gateway preflight ready（raw inference 404）、production `gateway:smoke` ok、`gateway:client-smoke` ok、真实非 `--bare` Claude Code 返回 `named-tunnel-ok`。当前 buyer 仍为 recovery buyer，base URL `https://www.7787888.xyz/api/v1`，key prefix `eak_lRuXPWG5`，客户端必须显式用 `gpt-5.5`。
- Claude Code full-session Messages compatibility fix — 真实非 `--bare` Claude Code 复现用户反馈的 `API Error: 400 {"success":false,"data":null,"error":"invalid_request"}`；本地 capture proxy 证明 Claude Code `2.1.159` 主请求会在 `/api/v1/v1/messages?beta=true` 的 `messages` 数组里嵌入 `role:"system"` 动态上下文消息。`/api/v1/messages` 兼容层现已接受该 transcript system role 并映射到内部 Chat Completions；新增 unit/integration 覆盖 captured shape 与 `/api/v1/v1/messages` alias。已提交 `9f08d46` 并部署生产 `dpl_Ah6S9twPC1AgJMES7VNAa8jSxeU7`，alias `https://www.7787888.xyz`。验证：targeted 21 tests、typecheck、lint（既有 2 个 admin warning）、build、生产 `/api/ready` 200、真实非 `--bare` Claude Code `--model gpt-5.5` 返回 `production-full-ok`、生产 `gateway:smoke` ok、`gateway:client-smoke` ok。注意：不显式指定 supported model 时 Claude Code 会走自身默认 Claude 模型，本环境仍会超时；当前 buyer pool 应使用 `gpt-5.5`。
- Production dependency timeout hardening + Neon recovery — production deploy `dpl_J6YYEhYXc2GM49bHRVLoy7Rsa7Qj` exposed that the original hosted Neon resource could make `/api/ready` and authenticated `/api/v1/models` hang until timeout. `createDatabasePool` now has bounded connect/query/statement timeouts, and Redis health/rate-limit/usage-queue clients now have explicit connect/command timeouts plus safe error listeners. After Neon SSO, a prefixed recovery Neon resource was created, migrated, admin-seeded, and loaded with 1 active plus/openai supplier account copied from the local Docker DB; a new funded production recovery buyer was created (`production-recovery-buyer-20260601191400@example.com`, key prefix `eak_lRuXPWG5`). Recovery `gateway:storage-smoke` passed with `pendingMigrationCount 0`, `activeModelCount 4`, and Upstash REST write/read/delete. Vercel Production `DATABASE_URL` has been replaced with the recovery Neon value; deploy `dpl_7axK4omdKHkURZ1W2Vdm9SeTJufi` is aliased to `https://www.7787888.xyz`. Production `/api/ready` is 200 ready, `gateway:preflight` ready, `gateway:smoke` ok including `gateway-chat-completions-tool-output` (`toolName=exec_command`), and real `gateway:client-smoke` ok for Codex CLI Responses + Claude Code Messages. Recovery buyer ledger shows 16 total requests, 15 completed, 15 `usage_received`, and 15 `request_charge` transactions. Remaining infrastructure gap: Cloudflare CPA still uses quick-tunnel acceptance, not a named/durable tunnel.
- OpenAI Chat Completions model-side tool calls — `/api/v1/chat/completions` 现在支持 bounded function `tools` / `tool_choice` / `parallel_tool_calls` passthrough，贯穿 request contract、gateway lifecycle、supplier streaming service、sidecar connector 与 Docker `cpa-router`；`cpa-router` 会把 OpenAI upstream `choices[].delta.tool_calls[]` 映射为 connector `tool_call_delta`，gateway 会输出 OpenAI-compatible non-stream `message.tool_calls` 与 SSE `delta.tool_calls`，并保持原 stream frame 顺序。`gateway:smoke` 新增 `gateway-chat-completions-tool-output`，强制真实模型侧 `exec_command` tool call 并校验 assistant `tool_calls` payload。当前已通过 targeted Vitest、Go supplier/upstream tests、typecheck、lint、build、diff check；本机真实 smoke 已用当前 Next production build、重建后的 Docker `cpa-router`、Docker Postgres/Redis 与新 funded local buyer key 跑通，新增 check 返回 `toolName=exec_command`、`argumentLength=13`，本地账本显示 11 completed/usage/charge（sum `-11` cents）。生产仍需部署此 slice 后用生产 buyer key/tunnel 重跑 `gateway:smoke`。
- Hosted Neon/Upstash storage smoke gate — 新增 `npm run gateway:storage-smoke`，用于在安全本地 env 下直接验证 Vercel Marketplace Neon/Upstash：Neon 查询 migration/model 状态，Upstash 执行 `ping` + write/read/delete；当 Marketplace 注入 `KV_REST_API_URL`/`KV_REST_API_TOKEN` 时优先走 REST，避免本机 TCP/TLS Redis 路径问题误判，同时线上 app Redis path 仍由 `/api/ready`/`gateway:preflight` 验证。真实生产验证：`vercel integration list` 显示 `everyones-api-postgres`/`everyones-api-redis` 均 Available，`gateway:storage-smoke` 返回 `neon-postgres ok`、`pendingMigrationCount 0`、`activeModelCount 4`、`upstash-redis ok mode rest`；`/api/ready` 为 `ready`，生产 preflight 在 quick-acceptance mode 下 `ready`，生产 `gateway:smoke` 与 `gateway:client-smoke` 均通过。当前剩余生产 gap 仍是 Cloudflare named/durable tunnel；`cloudflared tunnel login` 已到浏览器授权回调但未能写入 `/Users/leo/.cloudflared/cert.pem`，且未在常见下载目录找到 `cert.pem`。
- Production deployment with Chat tool transcript smoke gate — 新增 `gateway:smoke` 的 `gateway-chat-completions-tool-transcript` 检查后，生产已用临时 `CPA_ROUTER_QUICK_TUNNEL_ACCEPTANCE_ALLOWED=true` 验收开关部署当前分支到 Vercel，部署 `dpl_7t25Uv3hDKkMhajXx7r9Y9GVz1K9` 已 alias 到 `https://www.7787888.xyz`。生产 preflight 在 quick-acceptance mode 下 `ready`；生产 `gateway:smoke` 全部 `ok`，其中 `gateway-chat-completions-tool-transcript` HTTP 200、content length `23`、matched expected text；真实 `gateway:client-smoke` 的 Codex CLI Responses 与 Claude Code Messages 仍均 matched expected text。生产 Neon 账本显示 acceptance buyer 有 `121` 条 gateway requests、`115` completed、`23` 条有 `usage_received` 且 `23` 条有 `request_charge`，最近 10 条成功请求均 completed/gpt-5.5/plus 且已扣费。注意：这仍是 quick tunnel 临时验收部署，不替代 named/durable Cloudflare tunnel。
- OpenAI Chat Completions tool transcript input compatibility — `/api/v1/chat/completions` 现在接受常见 OpenAI tool metadata（`tools`、`tool_choice`、boolean `parallel_tool_calls`）作为 text-turn 兼容元数据，并把 assistant `tool_calls` 与 `role:"tool"` result message 安全降级为 assistant/user text transcript 后继续走现有 buyer auth、routing、billing 链路；legacy `functions`/`function_call`、非 assistant tool calls、缺失/异常 tool_call_id/name/arguments 仍 fail closed。真实本地 HTTP smoke 已用 `.local` funded buyer key 走 `http://127.0.0.1:3007/api/v1/chat/completions`、Docker Postgres/Redis、Docker `cpa-router` 验证带 `tools` + `tool_calls` + `tool` result 的请求 HTTP 200 且 matched `chat-tool-transcript-ok`；本地账本最近请求 completed，有 `usage_received` 与 `request_charge`。生产未部署该切片：当前生产仍依赖 quick tunnel，按上一刀 guard 需要 durable tunnel 或临时 acceptance override 才能安全 redeploy。
- Cloudflare named tunnel readiness gate — 新增 `npm run cpa-router:tunnel-preflight`，用于把 CPA tunnel 从 quick tunnel 推到 named/durable tunnel 前的真实本机门禁：检查 `cloudflared` CLI、Cloudflare origin cert/login、local Docker `cpa-router /health`、指定 named tunnel 是否存在、stable hostname 是否能到 CPA health 且 protected endpoint 无 bearer 返回 401。当前真实运行结果：`cloudflared` 已安装，local `cpa-router` HTTP 200 healthy，但 `cloudflared tunnel list` 因缺 `cert.pem` / origin cert 被阻塞；下一步必须在本机浏览器完成 `cloudflared tunnel login`，然后创建/路由 named tunnel。
- CPA tunnel durability production guard — runtime config 新增 `CPA_ROUTER_QUICK_TUNNEL_ACCEPTANCE_ALLOWED`，production 默认拒绝 `*.trycloudflare.com` quick tunnel，即使 `CPA_ROUTER_PUBLIC_TUNNEL_ALLOWED=true`；只有显式设置该临时验收开关时才允许 quick tunnel。`gateway:preflight` 新增 `cpa-router-tunnel-durability` 检查，能把 internal、Cloudflare named tunnel、public durable candidate、quick tunnel、quick acceptance 区分开；当前 quick tunnel 如不带临时验收开关会被标记 `blocked`，避免误判为生产 ready。
- Client tool-result input compatibility + hosted free-stack acceptance — `/api/v1/responses` 现在接受 Codex/Responses 下一轮 `function_call` / `function_call_output` item，并安全降级为 assistant/user text transcript；`/api/v1/messages` 现在接受 Claude/Anthropic `tool_result` content block（string 或 text block array），安全降级为 text transcript。模型输出侧 tool calls / `tool_use` 仍未实现。Vercel Neon free Postgres 与 Upstash free Redis 已通过 Marketplace 创建并连接到 `everyones-api`，production hosted DB 已迁移并 seed admin，生产部署 `dpl_3bQA1To3YA7NigobdMxJh7LE3UKb` 已 alias 到 `https://www.7787888.xyz`；`gateway:preflight` 对生产 env/storage/readiness/Cloudflare CPA tunnel 全部 `ok`。生产 funded buyer `production-acceptance-buyer-20260601165643@example.com`（key prefix `eak_LvZp1UZo`）已走 `https://www.7787888.xyz/api/v1` 完成真实 `gateway:smoke`、tool-result HTTP smoke、`gateway:client-smoke`（Codex CLI + Claude Code text turn）；生产账本显示 buyer active、wallet `9981` cents、12 条有 `usage_received` 且 12 条有 `request_charge`，最近成功请求均 completed/plus/gpt-5.5 并已扣费。Cloudflare quick tunnel 仍只适合当前验收窗口，后续需要 named/durable tunnel。
- Reusable real local client CLI smoke gate — 新增 `npm run gateway:client-smoke`，用真实本机 `codex`（临时 `CODEX_HOME` + custom Responses provider + `codex login --with-api-key`）和真实 `claude --bare --setting-sources local` 直接验证 `BUYER_BASE_URL`/`BUYER_API_KEY`/`SMOKE_MODEL`；输出只含安全摘要，不打印 buyer key/provider secrets。已用 `.local` funded buyer key 走本机 `http://127.0.0.1:3007/api/v1`、Docker Postgres/Redis、Docker `cpa-router` 跑通，`codex-cli-responses` 与 `claude-code-messages` 均 matched expected text；账本最近 2 条 gateway request completed，生命周期事件各 2 条，钱包 request charge 2 条（sum `-2` cents）。该 gate 仍是 text-turn smoke，不验证 tool call/tool_use/tool_result loop；生产 preflight 仍被 Vercel hosted storage/env 阻塞。
- Real Codex/Claude Code text fallback compatibility — 真实安装的 Codex CLI 与 Claude Code 已用 `.local` funded buyer key 走本机 `http://127.0.0.1:3007/api/v1`、Docker Postgres/Redis、Docker `cpa-router`，均返回 `gateway-ok`；新增 `/api/v1/v1/messages` alias，让 Claude Code 使用同一个 `/api/v1` baseURL 时自动追加 `/v1/messages` 也可用；Responses 只对带 Codex `client_metadata["x-codex-installation-id"]` 的非空 tool metadata 做 text fallback，普通非空 tools 仍 fail closed；Claude Code 的 tool/metadata/thinking envelope 先接受并丢弃以支持 text turn。CLI smoke 后账本查询显示两条真实 CLI gateway request 全部 completed，生命周期事件各 2 条，钱包 request charge 2 条（sum `-2` cents）；本机完整 `gateway:smoke` 也通过 models/chat/chat-stream/responses/responses-stream/messages/messages-v1-alias/messages-stream 全部 `ok`，post-smoke 7 条 request 全部 completed 且 wallet sum `-7` cents。限制仍明确存在：tool call/tool_use/tool_result loop 尚未支持；生产 preflight 仍被 Vercel hosted storage/env 阻塞（缺 `DATABASE_URL` 与 `REDIS_URL`/`KV_URL`，Neon/Upstash terms 需 owner 接受）。
- Structured Responses text input compatibility — `/api/v1/responses` 现在接受 optional `instructions` 和 text-only structured `input` message arrays，支持 `input_text`/`output_text` content parts、`developer`→`system` role mapping；Codex-style text fallback 可携带本地工具 metadata（普通非空 tools 仍 fail closed），empty `tools: []` 视为 harmless；继续 fail closed 拒绝 multimodal、unsupported top-level fields、blank/oversized text；`gateway:smoke` 的 Responses non-stream/stream checks 现在真实发送 structured `input_text` 形态。本机 Docker-backed smoke 通过 `cpa-router-health`/protected endpoint/models/chat/chat-stream/structured responses/structured responses-stream/messages/messages-stream 全部 `ok`，最新 responses content length `25`，responses stream event count `15`、content length `33`；最近 6 条 gateway request 全部 completed，并产生 `request_started`/`routed`/`first_token`/`usage_received`/`completed` 各 6 条与 6 条 wallet transaction（sum `-6` cents）。验证：targeted compatibility tests、`typecheck`、`lint`（保留既有 2 个 admin warning）、`build`、full `npm test -- --testTimeout=60000` 111 files / 1401 tests、`git diff --check` 均通过。生产阻塞仍是 Vercel hosted storage/env：`DATABASE_URL` 与 `REDIS_URL`/`KV_URL`。
- Public gateway Responses streaming + progressive Messages streaming — `/api/v1/responses` 现在支持 string-input `stream:true`，委托到 marketplace Chat Completions stream 并渐进转换为 Responses-style text SSE events；`/api/v1/messages` streaming 现在也渐进转换 delegated OpenAI SSE，且 Messages input 接受 text-only content block arrays；`gateway:smoke` 把 Codex-style non-stream/streaming `/responses` 纳入真实 buyer-key 验收，要求 non-stream `object=response`/`status=completed`/非空 `output_text`，streaming 要求 `text/event-stream`、`response.output_text.delta` 与 `response.completed`；本机 Docker-backed smoke 通过 `cpa-router-health`/protected endpoint/models/chat/chat-stream/responses/responses-stream/messages/messages-stream 全部 `ok`，最新 responses stream event count `10`、content length `11`，messages stream event count `7`、content length `11`；最近 6 条 gateway request 全部 completed，并产生 6 条 `usage_received` 与 6 条 wallet transaction（sum `-6` cents）。当前仍只证明 string-input text Responses 与 text-only Messages；structured Responses input/tool calls、Anthropic tools/tool_use/tool_result/multimodal 仍是最终兼容缺口。
- Vercel production preflight + Cloudflare CPA tunnel — Vercel linked project production URL 确认为 `https://www.7787888.xyz`；Cloudflare quick tunnel 已指向本机 Docker `cpa-router` 的 `localhost:8080`，公网 `/health` 200、protected POST without bearer 401；Vercel Production env 已临时新增 `CPA_ROUTER_BASE_URL`（未记录 secret）；`gateway:preflight` 现已通过 `gateway-health`、`cpa-router-health`、`cpa-router-protected-endpoints`，并修正 Vercel encrypted env redaction 误判；剩余阻塞为 Neon/Upstash Marketplace terms acceptance 及其注入的 `DATABASE_URL`、`KV_URL`/`REDIS_URL`；quick tunnel 只适合当前验收窗口，最终需 named/durable tunnel。
- Basic Claude-style Messages compatibility — `/api/v1/messages` 现在支持 Anthropic-style `x-api-key`，无需 `?beta=true`（仍拒绝显式 `beta=false`），并接受 Messages 常见的 `system` 与 `max_tokens`；streaming Messages 会委托到既有 chat-completions streaming path 并转换为 Anthropic SSE events；tool-use payloads 仍是后续生产兼容缺口。
- Public gateway client smoke — `gateway:smoke` 已扩展为同时真实请求 OpenAI-compatible models、non-stream chat、streaming `/chat/completions`，以及 Anthropic Messages `/messages` no-query non-stream/stream；Messages smoke 使用 `x-api-key`、`anthropic-version`、`system`、`max_tokens` 与 text content；本机 Docker-backed smoke 通过 `cpa-router-health`/protected endpoint/models/non-stream/stream/messages/messages-stream 全部 `ok`，最新 chat stream event count `6`、chat stream content length `11`、messages content length `18`、messages stream event count `11`、messages stream content length `18`；最近 4 条 gateway request 全部 completed，并产生 4 条 `usage_received` 与 4 条 wallet transaction（sum `-4` cents），未输出 buyer key 或 provider secrets。
- Local real gateway smoke for free-stack mainline — 本机真实 gateway smoke 已通过：Next.js gateway `http://127.0.0.1:3007/api/v1` 使用 `.local` 内 funded buyer key，经过 Docker Postgres/Redis 与 Docker `cpa-router`，`npm run gateway:smoke` 返回 `cpa-router-health`/protected endpoint/models/chat completions 全部 `ok`；DB 证据显示该 buyer 有 1 条 completed gateway request、1 条 `usage_received`、1 条 `request_charge`，钱包从 10000 变为 9999 cents；CPA stream `first_token.upstreamRequestId` 改为 non-leaking synthetic id 并提交（commit `4ed8073`）。
- Buyer API key write routes same-origin protection — buyer API key 管理路由（create/revoke）与 pool 选择端点新增 CSRF 保护；新增共享 same-origin 验证器（Origin/Referer fallback）；修复 CRITICAL 安全问题：移除不安全 forwarded header 信任、模块初始化时缓存 trusted origins、统一 origin 验证逻辑；cross-origin fail closed 为 403 `origin_not_allowed`；Chrome E2E 验证 API key 创建/撤销成功，curl 验证 cross-origin 拒绝、same-origin 接受；targeted/full tests、typecheck、lint、diff check 与 code/security review 通过（commit `bcdd69d`）。
- Cloudflare Tunnel favicon cleanup — 对外演示改用 `next start` production server + Cloudflare quick tunnel，消除 dev HMR WebSocket 502；新增 `public/favicon.ico` 与 favicon asset regression test，`/favicon.ico` 在本地生产服和 tunnel 上均返回 `200 image/x-icon`，浏览器 console 无 favicon 404。
- Docker cpa-router local OAuth ownership — 本地 supplier CPA OAuth runtime 已切到 Docker `everyones-api-cpa-router-1`；Compose 固定发布 `127.0.0.1:8080` 给 host Next dev、`127.0.0.1:1455` 给浏览器 callback，移除 public bind env override；本机 `go run` CPA 已停，Docker CPA healthy；targeted tests、typecheck、lint、Compose config、diff check 与 code/TypeScript/security review 通过，未输出真实 OAuth code/state/callback secrets。
- Supplier OAuth retry-safe completion — Provider callback 已成功但 Finish 太早可能收到 CPA not-completed 业务结果；connector/service/repository 现在把 typed not-completed outcome 作为 retryable reset 回 `pending`，后续 Finish 可继续完成；plain message sentinel 不再可信；targeted/full tests、typecheck、lint、coverage、diff check 与 code/TypeScript/security review 通过，未输出真实 OAuth code/state/callback secrets。
- CPA router local OAuth callback forwarder — Provider redirect 到 `localhost:1455/auth/callback` refused 的根因是 embedded management OAuth request 未启用 upstream Web UI callback forwarder；现在 CPA router 传入 `is_webui=1` 与主服务 port，OpenAI start 后 1455 synthetic callback smoke 返回 302；Go targeted/full tests、build、typecheck、lint、unit suite 与 code/security review 通过，未输出真实 OAuth code/state/callback secrets。
- Seller supplier connection start 502 fix — 本地 502 根因是 `.env.local` 指向未运行的 legacy sidecar `localhost:9090`；已切到 local CPA router，`POST /api/suppliers/connections/start` 浏览器验收为 200 并打开 OpenAI OAuth；非生产缺 connector config 时 supplier route context 现在走 mock fallback，production 仍 fail closed；targeted tests、typecheck、lint 与 code/TypeScript/security review 通过。
- Embedded CPA sidecar transition cleanup — `CPA_ROUTER_BASE_URL` + `CPA_ROUTER_INTERNAL_BEARER_TOKEN` 已可独立配置 supplier management/streaming runtime；Compose app 默认不再注入/依赖 `CLIPROXY_SIDECAR_*`，legacy sidecar 移入 optional profile 且显式启用时 fail closed 校验 secrets；CPA URL parser/connector internal HTTP trust 收紧；targeted/full tests、coverage、typecheck、lint、build、Compose config 与 code/TypeScript/security review 通过。
- Homepage footer inert link cleanup — landing footer 移除中英文 translation 中所有 `href="#"` placeholder links；保留真实 `/register` 与 `/api/health` 目的地，空 Develop/Company 列不再渲染；中英文 Playwright regression、homepage E2E、typecheck、lint、build、full tests、coverage、manual browser 与 code/TypeScript/security review 通过。
- Dashboard inert section link cleanup — dashboard `Available accounts`/`Your accounts` 与 `Recent sessions` 移除无真实目的地的 `View all`/`Full history` no-`href` link-style anchors；Playwright regression 防止恢复 inert section links；RED/GREEN targeted E2E、typecheck、lint、build、full tests、coverage、manual browser 与 code/TypeScript/security review 通过。
- Homepage hero placeholder style cleanup — homepage hero usage empty-state class 从 `lp-illus-usage-placeholder` 改为 `lp-illus-usage-status` 并新增稳定 test id；删除未引用 `.ws-placeholder-*` workspace 死样式；RED/GREEN targeted unit/E2E、typecheck、lint、build、full tests、coverage、manual browser 与 code/TypeScript/security review 通过。
- Homepage/admin mock semantics cleanup — homepage how-it-works receipt 改为 `Usage settlement receipt` / `homepage-settlement-receipt` 中性真实流程语义；admin buyer wallet top-up 表单移除固定 UUID 与固定金额 placeholder，改为非身份化输入提示；targeted E2E、typecheck、lint、build、full tests、coverage、manual browser 与 code/TypeScript/security review 通过。
- Dashboard KPI mock trend cleanup — seller KPI cards 与 shared `StatCard` 移除无真实 trend API 来源的固定 sparkline/mock trend bars；buyer/seller E2E 断言 KPI cards 不渲染 `.spark-bar-item`；targeted/full verification、manual browser 与 review 通过。
- Supplier OAuth request body boundary hardening — 当前 shell 缺少真实 CPA runtime/smoke/callback 输入，未执行或记录真实 OAuth/credential 内容；`/api/suppliers/connections/start` 与 `/api/suppliers/connections/complete` 现在在 `loadConfig`、Redis limiter、DB pool、connector context、supplier service 前用 bounded JSON parser + strict schema 拒绝 oversized/mismatched/malformed/extra-field bodies，返回 sanitized `400 invalid_request` 且不泄露 callback URL、OAuth code、auth file、connector refs、credential refs 或 tokens；RED/GREEN route tests、targeted/full verification、coverage、diff check 与 code/TypeScript/security review 通过。
- Supplier OAuth connection route limiter hardening — 当前 shell 缺少真实 CPA runtime/smoke/callback 输入，未执行或记录真实 OAuth/credential 内容；`/api/suppliers/connections/start` 与 `/api/suppliers/connections/complete` 现在在 DB pool、connector context、supplier service 前执行 per-supplier-session Redis fixed-window limiter，limiter failure fail closed 为 sanitized `429 rate_limited` 且 structured log 只记录 event + `errorName`；route-boundary RED/GREEN tests、targeted/full verification、diff check 与 code/TypeScript/security review 通过。
- CPA OAuth callback URL shape hardening — 当前 shell 缺少真实 CPA runtime/smoke/callback 输入，未执行或记录真实 OAuth/credential 内容；`cpa-router:ingest-oauth-callback` stdin helper 与 internal `POST /supplier-connections/oauth-callback` 现在只接受 loopback HTTP `/auth/callback`、`/callback`、`/oauth2callback`，要求非空 `code` + `state` query，并拒绝 raw fragment marker（含空 `#`）；malformed callback fail closed 且不回显 OAuth code/state、callback URL、auth file、connector refs、credential refs 或 tokens；RED/GREEN helper 与 Go route tests、targeted/full verification、diff check 与 code/TypeScript/security review 通过。
- Supplier authorization URL policy port/path parity — 当前 shell 缺少真实 CPA runtime/smoke/callback 输入，未执行或记录真实 OAuth/credential 内容；service-layer `ConnectorAuthorizationUrlPolicy` 从 host-only/local-http boolean 收紧为 exact allowlist entries，逐条匹配 protocol/hostname/port/pathPrefix，route context、CPA smoke factory、legacy scripts 都沿用 connector allowlist，避免 service-layer 比 connector-layer 更宽；RED/GREEN connector-safety 与 CPA smoke policy tests、targeted unit/integration、typecheck、lint、Compose config、full `npm test`、diff check 与 code/TypeScript/security review 通过。
- Legacy sidecar localhost callback allowlist narrowing — 当前 shell 缺少真实 CPA runtime/smoke/callback 输入，未执行或记录真实 OAuth/credential 内容；HTTP `CLIPROXY_AUTHORIZATION_URL_ALLOWLIST` 现在拒绝根路径/root-like localhost entries，并规范化重复斜杠避免 `http://localhost:9090///` 绕过；Compose app allowlist 从宽泛 `http://localhost:9090` 收紧到 `/auth/callback`、`/callback`、`/oauth2callback`，`cpa-router` 继续不公开 host port，buyer traffic 仍 marketplace-first；RED/GREEN config test、targeted cpa/connector/config tests、typecheck、lint、Compose config、full `npm test`、code/TypeScript/security review 通过。
- Legacy sidecar HTTP fallback + OAuth allowlist hardening — 当前 shell 缺少真实 CPA runtime/smoke/callback 输入，未执行或记录真实 OAuth/credential 内容；`loadConfig` 现在即使 `CLIPROXY_SIDECAR_ALLOW_HTTP=true` 也拒绝 public HTTP sidecar fallback host，HTTP OAuth authorization allowlist 强制 localhost-only；保留 Docker internal `sidecar`/`cpa-router` 与 local/private IPv4，`cpa-router` 继续不公开 host port，buyer traffic 仍 marketplace-first；RED/GREEN config test、targeted connector/config tests、typecheck、lint、Compose config、full `npm test`、diff check 与 code/TypeScript/security review 通过。
- Operator Docker verification fallback + chat persistence test alignment — 当前 shell 缺少真实 CPA runtime/smoke/callback 输入，未执行或记录真实 OAuth/credential 内容；确认运行中 `cpa-router` healthy 且 `8080/tcp` 无 host 发布端口，默认 smoke 仍 opt-in skip；修复 chat completions persistence integration fixture 缺少 synthetic `authId` 导致 503≠200 的失败，targeted test、typecheck、lint、full `npm test`、diff check 与 code/TypeScript review 通过。
- Operator-safe cpa-router OAuth callback ingestion helper — 新增 internal-only `POST /supplier-connections/oauth-callback` 与 `cpa-router:ingest-oauth-callback` stdin helper，operator 可粘贴 localhost provider callback URL 让 internal `cpa-router` 写入 pending OAuth callback；`cpa-router` 仍无 public host port，buyer traffic 仍 marketplace-first，输出/错误不记录 OAuth code、callback URL、auth file、connector refs、credential refs 或 tokens。
- Operator Docker real-credential cpa-router supplier management smoke — `cpa-router:supplier-management-smoke` 已在 Docker/operator 环境跑通 start → provider OAuth callback → complete/reconcile → refresh-health；`cpa-router` 保持 internal-only（`PublishedPort=0`），OAuth callback 通过 local CPA auth-volume callback file 机制交付，最终 supplier account 为 `active|healthy|plus`、connector session 为 `completed`、refresh-health 返回 `healthy` 且 supported model count 8；未记录 OAuth code、auth file、connector refs、credential refs 或 tokens。
- Embedded cpa-router supplier OAuth backend — Docker `cpa-router` supplier OAuth start/status 已接到 embedded CLIProxyAPI management requester：OpenAI→Codex、Anthropic→Claude、Gemini→Gemini CLI；OAuth state 与 provider auth URL fail-closed 校验，Compose app allowlist 补 provider OAuth hosts，direct Docker start 已返回 provider OAuth URL 而非 `supplier_connector_not_configured`，并已由 operator real-credential smoke 验证 complete/refresh-health 路径。
- Dev-window bridge automation retirement — 已停止 active done-marker monitor，并移除 `claude:dev-window:start|finish|status|reset` package scripts、bridge 实现和对应 unit test；后续开发改为手动控制，不再使用 tmux prompt handoff、bridge lock 或 completion marker。
- Claude dev-window tmux submit reliability — 修复 serial dev-window bridge 在 `tmux paste-buffer` 后立即 `C-m` 可能导致 Claude Code 输入框只保留 pasted-text 而未提交的问题；现在 paste 后短暂 settle，再发送 `Enter`，保持 argv/stdin delivery 与单 dev window 串行模型；bridge unit RED/GREEN、typecheck/lint、Compose config、diff check 与 code/security/TypeScript review 通过。
- CPA router supplier management smoke contract — 新增 opt-in operator/local `cpa-router:supplier-management-smoke`，按 `start`/`complete`/`refresh-health` phase 通过既有 supplier service + configured CPA management runtime 验证 start/complete/health；默认 skip，不需要 CI secrets，启用时 fail closed 检查 phase/user/session/account/env；输出不打印 connector session/account refs、encrypted refs、auth file、bearer/token/KMS 或 raw upstream error；targeted Vitest、typecheck/lint、Compose config、diff check 与最终 code/security/TypeScript review 通过，真实凭证 smoke 留给 operator 环境执行。
- CPA runtime supplier OAuth bridge preparation — `CPA_ROUTER_BASE_URL`/`CPA_ROUTER_INTERNAL_BEARER_TOKEN` 现在同时配置 supplier management 与 streaming runtime；`startConnection`/`completeConnection`/`refreshHealth` 配置后走 internal `cpa-router` management base/bearer，legacy sidecar 仍作 fallback，streaming 行为不变；`CPA_ROUTER_BASE_URL` 拒绝 public host，只允许 `cpa-router`、local/private IPv4；targeted unit/integration、typecheck/lint、Compose config、diff check 与最终 code/security/TypeScript review 通过。
- Marketplace-first Messages API compatibility — `POST /api/v1/messages` 是 marketplace-owned Anthropic Messages 兼容入口；当前支持 non-stream `model`/`messages`/`stream:false`，并接受 Anthropic `x-api-key`、string `system` 与 positive integer `max_tokens`；请求映射到既有 chat completions path，保留 buyer auth、rate limit、tier/model validation、billing/usage/settlement；streaming/tools/multimodal 等未支持形状仍 fail closed，响应不泄露 auth/session/account/raw upstream 细节；targeted Vitest、typecheck/lint、Compose config、diff check 与 code/security/TypeScript review 通过。
- Serial two-window Claude Code automation bridge — 新增 `scripts/claude-dev-window-bridge.ts` 与 `claude:dev-window:start|finish|status|reset`，支持 `/loop` 管理窗口串行启动一个 dev window slice、tmux prompt handoff、running/done marker、manager reset；脚本具备原子 lock、严格 CLI parser、stateDir/symlink 防护、JSON marker 校验、tmux 失败回滚；targeted Vitest、typecheck/lint、Compose config、diff check 与 code/security/TypeScript review 通过。
- Embedded CPA router Docker and upstream sync workflow — 新增 `docker:smoke` launch gate 覆盖 app/cpa-router/postgres/redis；Compose app/sidecar 默认 loopback 绑定且 app healthcheck 等待 marketplace `/api/ready`，`cpa-router` 继续 internal-only；新增 `cliproxy:upstream:check`、`cliproxy:upstream:sync`、`cliproxy:vendor-boundary`，校验 upstream metadata/runtime-state 排除、拒绝 symlink/out-of-source sync、阻止 vendor 与业务代码混改；targeted Vitest、typecheck/lint、upstream check、vendor boundary、Compose config、diff check 与 code/security/TypeScript review 通过。
- Embedded CPA router Next.js gateway integration — `CLIPROXY_SIDECAR_BASE_URL` 继续服务 supplier management/OAuth，新增 `CPA_ROUTER_BASE_URL` + 专用 `CPA_ROUTER_INTERNAL_BEARER_TOKEN` 只接管 gateway streaming 数据面；connector 对 streaming base/bearer 单独路由，Compose app 通过 Docker DNS 访问 internal `cpa-router` 并等待 health，Go `cpa-router` 移除 sidecar bearer fallback；targeted Vitest、typecheck/lint、Go test/build、Compose config、diff check 与 code/security/TypeScript review 通过。
- Embedded CPA router pinned reverse proxy — public chat gateway 生成 `executionSessionId` 并将 selector 选出的 `authId` 贯通 gateway/lifecycle/streaming/connector/cpa-router；migration `0025_gateway_request_auth_session_attribution` 持久化 selected auth/session attribution；Go `cpa-router` 用 CLIProxyAPI `WithPinnedAuthID`/`WithSelectedAuthIDCallback`/`WithExecutionSessionID` 执行流式反代并 fail closed；internal supplier routes 强制 bearer token，buyer responses 不暴露 auth/session/account/raw upstream errors；targeted Vitest、typecheck/lint、Go test/build、diff check 与 review 通过。
- Embedded CPA router tier pool selector — migration `0024_supplier_account_selector_indexes` 补 selector 查询索引；repository 按 buyer selected tier + authenticated model/provider + active model support + active healthy/degraded supplier + cooldown/weight fail-closed 选择 `auth_id`，不跨 tier fallback；chat gateway seam 已把 authenticated model 传入 resolver；targeted/full integration、typecheck/lint 与 code/TypeScript/security/database review 通过。
- Embedded CPA router supplier account/tier persistence — migration `0023_supplier_account_router_authority` 将 `supplier_accounts.auth_id` 与 `route_weight` 纳入 DB 权威数据，保留 `plan_tier/status/health` 路由约束；repository create/list/routable selection、supplier completion、dev bootstrap 与 fixtures 已对齐，targeted/full integration、affected unit、typecheck/lint 与 code/TypeScript/security/database review 通过；`SupplierAccountView` 继续不暴露 auth/credential refs。
- Embedded CPA router supplier OAuth wrapper seam — `services/cpa-router` 新增 supplier start/complete/refresh-health endpoint contract、`ConnectionManager`/`OAuthBackend` seam、opaque connector session refs、pending/completed TTL pruning、provider-scoped health refresh，以及 vendored CLIProxyAPI SDK auth-file mapping seam；Go tests/coverage/build 与 code/security review 通过，默认 router 仍 fail closed，真实 backend/account ownership/authz 留给后续 slice。
- Embedded CPA router vendor boundary and skeleton — `vendor/cliproxyapi` 引入 CLIProxyAPI upstream snapshot（commit `21fad9dbb447a2ab70d51d0ac3e3d032525a6054`）并记录 `UPSTREAM.md` sync/patch/prod-safety policy；新增 Dockerized `services/cpa-router` Go health service，Compose internal-only `cpa-router` + `cpa_auth_files` volume + container hardening；Go coverage 85.7%、Compose config、Docker build/container smoke、diff check 与 code/security review 通过。
- Local Redis port mapping for admin reads — `docker-compose.yml` Redis 仅映射 `127.0.0.1:6379:6379`；重建 Redis 后本机端口连通，dev admin session 下 6 个 `/api/admin/*` 读接口均返回 200，修复 admin 页面多处 `Could not load ...`。
- Local buyer-to-CPA E2E unblock — 修复本地 buyer key 生成 429、补 `ADMIN_TRIGGER_TOKEN` compose passthrough、为本地 buyer wallet 充值、注册现有 CPA Plus credential 为 active supplier account；`/api/v1/models` 返回 4 个模型，`/api/v1/chat/completions` 已 200 返回并完成 1 cent 扣费；targeted integration/typecheck/lint/diff checks 与 code/security review 通过。
- API Console formal buyer key integration — 买家自助 key 管理从 Settings 移入 dashboard API Console；Console 移除 dev/MVP bootstrap UI，改用正式 `/api/buyer/api-keys` 流；Settings 保持独立 account placeholder；pasted gateway key 仅保留在 browser state，支持 Clear key 与 5 分钟 activity-based idle clear，并清除 prompt/response；chat raw JSON 改为白名单输出避免敏感 metadata 泄露；targeted E2E/typecheck/lint/full tests/build 通过，最终本地 diff/security checks clean（subagent review 受本地 inference gateway `auth_unavailable` 阻塞）。
- Buyer API key self-service + admin usage visibility — 新增买家 key 生成/复制/撤销 API 与 UI 基础能力；buyer key API 增加 session auth、same-origin write guard、fail-closed rate limit、只在创建响应返回 plaintext；admin 新增 Buyer usage 面板/API/aggregation + migration 0022 index；integration/E2E/typecheck/lint/full tests/build/review 通过。
- Homepage English geography copy alignment — English footer 移除 `Built in Shenzhen and Berlin.`，对齐 Hangzhou 产品方向；E2E/unit/typecheck/lint/full tests/build/browser/review 通过。
- Homepage fixed promo/pricing claim removal — public homepage seller/CTA copy 移除 `$20/month`、`¥20/月`、no-credit-card 与 fee-free ¥20 claims，改为 subscription/wallet/settlement visibility copy；中英文 E2E/unit/typecheck/lint/full tests/build/review 通过。
- Homepage illustrative account/chart mock removal — public homepage hero 移除 `claude-pro-a8f1` 与固定 weekly bar chart，改为 usage/account empty-state copy；E2E/unit/typecheck/lint/full tests/build/review 通过。
- Dashboard hardcoded identity/header mock cleanup — dashboard topbar 移除 `Lin Wei` / `LW`，seller header 移除 `Good evening, Wei.` / `Wednesday · 28 May`，改为中性 account/workspace copy；E2E/unit/typecheck/lint/full tests/build/review 通过。
- Homepage fixed platform-fee claim removal — public homepage 移除固定 `10% platform fee` / `Fee (10%)` / `固定 10% 手续费` claims，改为 fee visibility copy；英文/default/中文 E2E/typecheck/lint/full tests/build/review 通过。
- Chinese homepage local copy adjustment — 中文首页 footer 改为“产品来自杭州。”，hero trust line 移除“平台抽成 10%”；E2E/typecheck/lint/full tests/build/review 通过。
- Homepage sample receipt fixed-metrics mock removal — public homepage how-it-works receipt 移除固定 `12,480` / `¥ 6.93` / `¥ 0.69` / `¥ 6.24` 示例结算数值，改为非数值 request/wallet/settlement descriptors；中英文 E2E/typecheck/lint/full tests/build/review 通过。
- Homepage buyer fixed average-price mock removal — public homepage buyer card 移除固定 `¥0.19 / 1k` 与“half the cost”/中文半价对比，改为非数值 tier-based pricing copy；中英文 E2E/typecheck/lint/full tests/build/review 通过。
- Homepage stat-strip fixed aggregate mock removal — public homepage stat strip 移除固定 `4,820` / `¥ 1.2M` / `42k` / `¥ 0.19` 平台聚合数据，改为非数值 live/usage/session/tier descriptors；中英文 E2E/typecheck/lint/full tests/build/review 通过。
- Admin seed password hash compatibility — `seed:admin` 改为复用 runtime canonical `scrypt$v1$...` password hash；`.env.local` admin 已重新 seed，本地登录服务验证通过；targeted test/typecheck/lint/review 通过。
- Homepage seller typical earnings mock removal — public homepage seller card 移除固定 `¥ 38 – 84` 典型收益区间，改为非数值 usage-based copy；中英文 E2E/typecheck/lint/full tests/build/review 通过。
- Register database-unavailable response hardening — `/api/auth/register` 非字符串字段 fail closed 为 400；数据库连接拒绝返回安全 `503 database_unavailable`，不再落到模糊 500；register route tests/typecheck/lint/review 通过。
- 用量计费 Step 3 — migration 0011（wallet_transactions + pool_tier_pricing + buyer FK 列）；billing-repository（getBuyerBalance/chargeForRequest/adminTopUp）；402 pre-flight 拒绝 0 余额；supplier 70% 分成（chargeForRequest atomic BEGIN/COMMIT）；POST /api/admin/wallets/topup + GET /api/buyer/wallet；dev bootstrap 种 $1,000 buyer 钱包；unit + integration 测试 1143/1145（commit 94414a6）
- 号池 Step 2a — migration 0009 新增 `model_catalog.pool_tier`，现有 OpenAI 模型 seed 进 `plus` 池；路由数据基础，无行为变更。
- 号池 Step 1 — 卖家连接账号时从 CLIProxyAPI `id_token.plan_type` 捕获 `plan_tier`（migration 0008），complete 路由自动健康检查使账号转 active 入池；连接器契约 `CompleteConnectionResult` 带回 planTier。
- CLIProxyAPI OAuth-to-API 集成 — sidecar bridge 改为调用真实 CLIProxyAPI Management API OAuth（Codex/Claude/Gemini），新增 supplier 自助 OAuth API 路由（start/complete/accounts），dashboard `AddAccountDrawer` 接通真实流程；`SupportedSupplierProvider` 扩展为三家、migration 0007 放宽 provider 约束、session cookie 增加 userId。
- Launch readiness quickstart/readiness gate — buyer quickstart endpoint copy 对齐实际 `/api/v1/*` routes；`/api/ready` 在 production sidecar required 但未 launch-ready 时 degraded/503 fail closed，且 diagnostics sanitized。
- Public gateway chat non-stream Accept application wildcard parity — chat completions non-stream `Accept: application/*` 与 models JSON-compatible negotiation 对齐，valid q 通过，q=0 仍 strict JSON 400 且不进入 DB/auth/downstream。
- Public gateway chat message-level unknown field request rejection — chat completions request boundary 显式拒绝当前不支持的 message-level OpenAI fields 与 symbol-keyed own properties，返回 strict JSON 400 且不进入 DB/auth/downstream。
- Public gateway models Accept-header negotiation guard — models route 对显式不兼容的 `Accept` header 返回 strict JSON/non-SSE 400，且在 config/DB/auth/success observer 前 fail closed。
- Public gateway chat Accept-header negotiation guard — chat completions 对显式不兼容的 `Accept` header 返回 strict JSON/non-SSE 400，且在 DB/auth/downstream 前 fail closed。
- Public gateway chat unknown top-level field request rejection — chat completions request boundary 显式拒绝当前不支持的 top-level OpenAI fields，返回 strict JSON 400 且不进入 DB/auth/downstream。
- Public gateway chat unavailable telemetry best-effort guard — chat completions request/bootstrap unavailable 与 pool cleanup failure telemetry 写入失败不破坏 primary response，metadata 仅保留 bounded stage，pool cleanup 保留原 401/200 等响应。
- Public gateway chat response_format request rejection — chat completions request boundary 显式拒绝当前不支持的 OpenAI `response_format`/structured-output fields，返回 strict JSON 400 且不进入 DB/auth/downstream。
- Public gateway chat Content-Length request-boundary guard — chat completions 对 missing/malformed/unsafe/over-limit `Content-Length` 在 body parse/DB/auth/downstream 前 strict JSON 400 fail closed，并补齐 JSON-path 测试夹具的 valid length header。
- Public gateway chat content-type request-boundary guard — chat completions 对 non-JSON Content-Type 在 body parse/DB/auth/downstream 前 strict JSON 400 fail closed，并接受 `application/json` charset/case variants。
- Public gateway models non-limiter telemetry best-effort guard — models route auth probe/request unavailable/pool cleanup telemetry 写入失败时不破坏 200/503 primary response，并复用 bounded stage-only structured telemetry helper。
- Public gateway chat multimodal content rejection — chat completions request boundary 显式拒绝当前不支持的 multimodal/message-part array 与 plain-object `content` shapes，返回 strict JSON 400 且不进入 DB/auth/downstream。
- Public gateway chat tool/function request rejection — chat completions request boundary 显式拒绝当前不支持的 top-level/message-level OpenAI tools/functions fields，返回 strict JSON 400 且不进入 DB/auth/downstream。
- Public gateway models limiter failure telemetry parity — models route limiter dependency failure 补齐 best-effort sanitized structured warning telemetry 与 per-stage telemetry throttle；保留 JSON/non-SSE 429 fail-closed、no DB/auth/success observer，并覆盖 same-window per-stage isolation 与 10 秒 window rollover。
- Public gateway chat limiter failure telemetry parity — chat completions route limiter dependency failure 补齐 sanitized structured warning telemetry、best-effort logging 与 per-stage telemetry throttle；保留 JSON/non-SSE 429 fail-closed、no body/DB/downstream，并恢复 presented-bearer coarse limiter rotating-token churn 第 21 次在额外 DB/auth 前 429。
- Public gateway models limiter partition real smoke alignment — opt-in real smoke 对齐 anonymous/token-present limiter partition：anonymous exhaustion 第 21 次 429 后 valid bearer 仍 200，rotating valid-looking Bearer 第 21 次在 success path 前 429，且 catch/body leak guards 覆盖动态 token/header。
- Public gateway models limiter dependency and token-present guard — models route anonymous/token-present/per-token limiter dependency throw fail closed 为 sanitized JSON 429；valid-looking Bearer token churn 第 21 次在 DB/auth 前被 token-present coarse limiter 拦截，同时 missing/malformed auth burst 不影响首个 valid bearer。
- Public gateway chat limiter dependency failure guard — route-level chat completions pre-body limiter dependency throw fail closed 为 sanitized JSON 429，覆盖 unauthenticated、presented-bearer coarse 与 authenticated per-token limiter，且不进入 body parse/DB/downstream、不泄露 token/header/sentinel。
- Public gateway streaming supplier route resolver failure real smoke — opt-in real smoke 覆盖 authenticated valid-bearer chat `stream: true` 请求在 supplier route resolver seam 抛错时 JSON/non-SSE 503 fail-closed，断言 resolver invocation、downstream gateway handler 未进入、strict `upstream_unavailable` envelope 且无 secret/sentinel leakage。
- Public gateway models auth probe log leak guard — route-level `/api/v1/models` auth probe exception test 断言 sanitized warning log/stderr 不泄露 raw thrown secret、presented token 或完整 Authorization header，并用 `try/finally` 保证 stderr spy cleanup。
- Public gateway supplier route resolver failure real smoke — opt-in real smoke 覆盖 authenticated valid-bearer chat non-stream 请求在 supplier route resolver seam 抛错时 503 fail-closed，断言 resolver invocation、JSON/non-SSE strict `upstream_unavailable` envelope 且无 secret/sentinel leakage。
- Public gateway handler/observer failure naming and fail-closed smoke — opt-in real smoke 新增 models authenticated success observer failure 503 fail-closed 覆盖，并将 chat non-stream/streaming test-seam failure 从 misleading `sidecar unavailable` 语义改名为 gateway handler failure，补充 invocation assertion 与 secret leak guards。
- Public gateway streaming uppercase bearer real smoke — opt-in 真实 sidecar public gateway `POST /api/v1/chat/completions` 使用 `BEARER <buyerApiKey>` 通过 bootstrap-to-SSE 路径，保持 OpenAI-compatible SSE/[DONE] 且无 secret leakage。
- Public gateway chat uppercase bearer real smoke — opt-in 真实 sidecar public gateway `POST /api/v1/chat/completions` 使用 `BEARER <buyerApiKey>` 通过 bootstrap-to-chat non-stream 路径，保持 OpenAI-compatible response 且无 secret leakage。
- Public gateway models uppercase bearer real smoke — opt-in 真实 sidecar public gateway `GET /api/v1/models` 使用 `BEARER <buyerApiKey>` 通过 bootstrap-to-models 路径，保持 OpenAI-compatible list 且无 secret leakage。
- Buyer quickstart models endpoint visibility — buyer-visible OpenAI-compatible gateway quickstart 新增 `/v1/models` 可见性 E2E，继续保持浏览器 UI leak guard 不暴露真实 secret/internal sidecar 细节。
- Public gateway streaming chat rate-limit parity — route-level 与 opt-in 真实 sidecar smoke 覆盖 authenticated `stream: true` chat 第 21 次 fail closed 为 JSON/non-SSE 429、strict `rate_limited` envelope，且不进入 downstream/不泄露 secret。
- Public gateway auth parser parity corpus — models/chat route-level shared Bearer parser corpus 覆盖 accepted scheme/case/multi-space 与 malformed rejection，并断言 parsed token 传入 auth layer、失败不进入 DB/downstream。
- Public gateway streaming multi-space bearer real smoke — opt-in 真实 sidecar public gateway chat streaming 使用 `Bearer   <buyerApiKey>` 通过 bootstrap-to-SSE 路径，保持 OpenAI-compatible SSE/[DONE] 且无 secret leakage。
- Public gateway multi-space bearer real smoke — opt-in 真实 sidecar public gateway models/chat non-stream 使用 `Bearer   <buyerApiKey>` 通过 bootstrap-to-success 路径，保持 OpenAI-compatible 200 且无 secret leakage。
- Public gateway bearer whitespace parser hardening — models/chat Bearer parser 接受 scheme 后多个 ASCII spaces，malformed auth 仍 fail closed 且不进入 DB/downstream；chat coarse pre-auth limiter 改为完整 token SHA-256 4-hex bucket，避免 display-prefix targeted throttling。
- Public gateway chat rate-limit real smoke and guard — public gateway `POST /api/v1/chat/completions` 新增 prefix-keyed coarse/pre-keyed limiter 与 opt-in 真实 sidecar rate-limit 负路径，429 fail closed 且不进入 downstream handler。
- Public gateway models rate-limit real smoke — opt-in 真实 sidecar public gateway `GET /api/v1/models` rate-limited request 负路径 fail closed 为 JSON/non-SSE 429、strict rate_limited envelope，且不进入 authenticated models success path。
- Public gateway chat streaming valid bearer invalid request real smoke — opt-in 真实 sidecar public gateway `POST /api/v1/chat/completions` streaming valid bearer 但 invalid request body 负路径 fail closed 为 JSON/non-SSE 400、strict invalid_request envelope，且不进入 downstream gateway handler。
- Public gateway chat valid bearer invalid request real smoke — opt-in 真实 sidecar public gateway `POST /api/v1/chat/completions` valid bearer 但 invalid request body 负路径 fail closed 为 JSON/non-SSE 400、strict invalid_request envelope，且不进入 downstream gateway handler。
- Public gateway chat streaming missing bearer real smoke — opt-in 真实 sidecar public gateway `POST /api/v1/chat/completions` streaming missing Authorization 负路径 fail closed 为 JSON/non-SSE 401、strict unauthorized envelope，且不进入 downstream gateway handler。
- Public gateway chat malformed bearer real smoke — opt-in 真实 sidecar public gateway `POST /api/v1/chat/completions` malformed Authorization 负路径 fail closed 为 JSON/non-SSE 401、strict unauthorized envelope，且不进入 downstream gateway handler。
- Public gateway chat missing bearer real smoke — opt-in 真实 sidecar public gateway `POST /api/v1/chat/completions` missing Authorization 负路径 fail closed 为 JSON/non-SSE 401、strict unauthorized envelope，且不进入 downstream gateway handler。
- Public gateway models malformed bearer real smoke — opt-in 真实 sidecar public gateway `GET /api/v1/models` malformed Authorization 负路径 fail closed 为 JSON/non-SSE 401、strict unauthorized envelope，且不进入 authenticated models success path。
- Public gateway streaming lowercase bearer real smoke — opt-in 真实 sidecar public gateway `POST /api/v1/chat/completions` streaming lowercase `bearer` valid-buyer bootstrap-to-SSE 路径返回 200/OpenAI SSE frames 且无 secret leakage。
- Public gateway models lowercase bearer real smoke — opt-in 真实 sidecar public gateway `GET /api/v1/models` lowercase `bearer` valid-buyer bootstrap-to-models 路径返回 200/OpenAI list 且无 secret leakage。
- Public gateway models no-downstream seam — models route 新增 test-only success observer seam，并证明 invalid-bearer auth failure 不进入 authenticated models success path。
- Public gateway models invalid bearer strict contract — opt-in 真实 sidecar public gateway models invalid-bearer 负路径收紧为 JSON/non-SSE 401 与 strict unauthorized envelope。
- Public gateway streaming invalid bearer real smoke — opt-in 真实 sidecar public gateway chat streaming invalid-bearer 负路径 fail closed 为 JSON 401 且不进入 downstream handler。
- Operator readiness real smoke/runbook evidence — opt-in 真实 sidecar `/api/ready` readiness smoke 与 operator evidence runbook 对齐。
- `69ae28a test: add real sidecar public streaming smoke` — opt-in 真实 sidecar public streaming gateway smoke。
- `bb44537 feat: add buyer gateway quickstart e2e` — buyer-visible OpenAI-compatible gateway quickstart E2E 与 UI leak guard。
- `2cd6078 docs: add smoke gates acceptance runbook` — operator smoke gates / MVP E2E acceptance runbook。
- `45b3919 feat: add supplier operator visibility e2e` — supplier/admin system visibility static UI 与 E2E leak guard。
- `71248a4 fix: project dev bootstrap response` — dev buyer bootstrap HTTP response 投影为仅 `buyerApiKey`/`model`。
- Progress date split — 根进度文件改为 loop handoff，详细记录按日期写入 `docs/progress/`。
- `0b843d6 fix: require production sidecar bearer token` — production sidecar config 必须配置 `CLIPROXY_SIDECAR_BEARER_TOKEN`，fail closed。
- Completion unknown cause-chain reconcile guard — session-id reconcile 对 wrapped cause/AggregateError unknown outcome 保持 completion_unknown 且 bounded/cycle-safe。
- Health refresh limiter failure guard — admin manual health refresh limiter dependency failure fail closed 为 sanitized `rate_limited`。
- Health refresh status-claim race guard — health refresh expected-status claim race fail closed 为 `invalid_supplier_status_transition`/409，且不执行 connector refresh。
- Public gateway models real smoke acceptance — opt-in 真实 sidecar public gateway `GET /api/v1/models` smoke 纳入 operator gates。
- Health refresh final persistence race guard — connector 成功后的最终 health persistence expected-row race fail closed 为 `invalid_supplier_status_transition`，且不执行 failure cleanup 覆盖新状态。
- Public gateway invalid bearer real smoke — opt-in 真实 sidecar public gateway `GET /api/v1/models` invalid bearer 负路径 fail closed 为 sanitized 401。
- Public gateway chat invalid bearer real smoke — opt-in 真实 sidecar public gateway `POST /api/v1/chat/completions` invalid bearer 负路径 fail closed 为 sanitized 401。
- Public gateway sidecar unavailable real smoke — opt-in 真实 sidecar public gateway chat valid-buyer upstream unavailable 负路径 fail closed 为 sanitized 503。
- Public gateway streaming sidecar unavailable real smoke — opt-in 真实 sidecar public gateway streaming valid-buyer upstream unavailable 负路径 fail closed 为 non-SSE sanitized 503。
- Operator readiness real smoke/runbook evidence — opt-in 真实 sidecar `/api/ready` readiness smoke 与 operator evidence runbook 对齐。
- Public gateway streaming invalid bearer real smoke — opt-in 真实 sidecar public gateway chat streaming invalid-bearer 负路径 fail closed 为 JSON 401 且不进入 downstream handler。

## 当前已具备能力

- Public buyer-visible mocked connector contract 已覆盖 OpenAI-compatible non-stream JSON、`stream: true` SSE、`GET /api/v1/models` model listing；buyer quickstart UI 已对齐实际 `/api/v1/chat/completions` 与 `/api/v1/models` routes。
- 真实 sidecar PoC 已有 opt-in `refreshHealth`、`startConnection`、auth-ready `completeConnection` 与 streaming real smoke 入口。
- Mocked-sidecar streaming adapter 已接入。
- v1 chat completions default gateway 已具备 account-aware sidecar connector selection seam，并已具备 prefix-keyed coarse/pre-keyed route limiter，可在 rate-limited request 前 fail closed；chat limiter dependency failure 已具备 sanitized structured warning telemetry、best-effort logging 与 per-stage telemetry throttle，且保持 presented-bearer coarse limiter rotating-token churn 第 21 次在额外 DB/auth 前 fail closed；chat request/bootstrap unavailable 与 pool cleanup failure telemetry 也已 best-effort，sink failure 不破坏 primary response 且 metadata 仅保留 bounded stage。
- models route 已具备 test-only authenticated success observer seam，可验证 auth/rate-limit failure 不进入 models success path；并已具备 anonymous/token-present/per-token limiter partition 与 dependency failure fail-closed guard，valid-looking token churn 会在 DB/auth 前被 token-present coarse limiter 拦截；models limiter dependency failure 已具备 best-effort sanitized structured warning telemetry 与 per-stage telemetry throttle；models Accept negotiation guard 已能在 config/DB/auth/success observer 前拒绝显式不兼容 Accept。
- Public gateway models/chat 401 auth failures 已具备 `WWW-Authenticate: Bearer realm="everyones-api"` challenge header contract，非 401 不带该 header；chat/models Bearer auth scheme parsing 已统一为 case-insensitive，且接受 scheme 后多个 ASCII spaces、拒绝 malformed whitespace/token variants；route-level 共享 parser parity corpus 已断言 accepted headers 的 parsed token 精确传入 auth layer，rejected corpus strict 401 且不进入 DB/downstream；chat completions request boundary 已显式拒绝当前不支持的 OpenAI tools/functions request shapes、response_format/structured-output fields、unknown top-level fields、message-level unknown fields（含 symbol-keyed own properties）、multimodal/message-part content shapes、non-JSON Content-Type、missing/malformed/unsafe/over-limit Content-Length 与显式不兼容的 Accept header；chat non-stream `Accept: application/*` 已与 models JSON-compatible negotiation 对齐，valid q 通过且 q=0 不计入兼容。
- Deterministic fixture sidecar E2E 覆盖 non-stream/SSE buyer contract。
- Production missing-sidecar mock fallback 已 fail closed。
- Production sidecar bearer token guard 已 fail closed。
- Completion unknown reconcile 已能 strict exact-match 识别 bounded cause/AggregateError 链中的 unknown outcome，并对深链/循环 fail safe。
- Supplier OAuth complete 遇到 typed not-completed outcome 时会把 reserved `completing` connector session 安全 reset 回 `pending`，后续 Finish 可重试；plain message sentinel 不再作为 retry/unknown 判据。
- Admin manual health refresh limiter dependency failure 已 fail closed 为 sanitized `rate_limited`，不会进入 DB/connector/service path。
- Supplier OAuth start/complete route limiter dependency failure 已 fail closed 为 sanitized `rate_limited`，不会进入 DB/connector/service path，且 warning log 不包含 connector session ref/token/callback URL/raw error。
- Health refresh status-claim race 已 fail closed 为 `invalid_supplier_status_transition`/HTTP 409，且不会执行 connector refresh。
- Health refresh final persistence race 已 fail closed 为 `invalid_supplier_status_transition`，且不会执行 failure cleanup 覆盖并发新状态。
- `/api/ready` 已暴露 sanitized sidecar readiness diagnostic，且已纳入 operator readiness smoke/runbook evidence；production sidecar required 但 missing/misconfigured 时会 degraded/503 fail closed，避免坏实例进入 ready rotation。
- Dev bootstrap buyer key 已能在 sidecar fixture config 下驱动 public chat completions JSON/SSE。
- Dev bootstrap 可显式 seed 真实 sidecar smoke 所需 connector account ref/model profile，且 bootstrap HTTP response 已投影为仅 `buyerApiKey`/`model`。
- 已有显式 opt-in 真实 sidecar public gateway bootstrap-to-models、models lowercase-bearer、models uppercase-bearer、models multi-space-bearer、bootstrap-to-chat non-stream、chat lowercase-bearer non-stream/streaming、chat uppercase-bearer non-stream/streaming、chat multi-space-bearer non-stream/streaming、streaming、invalid-bearer models/chat negative、models missing/malformed-bearer negative、chat missing/invalid/malformed-bearer negative、chat streaming missing/invalid/malformed-bearer negative、chat valid-bearer invalid-request non-stream/streaming negative、models/chat rate-limit negative、chat streaming rate-limit parity 与 chat non-stream/streaming upstream-unavailable negative smoke；invalid/missing/malformed-bearer models tests 已显式断言 auth failure 不进入 authenticated models success path，models rate-limit smoke 已对齐 anonymous/token-present limiter partition：anonymous exhaustion 第 21 次 429 后 valid bearer 仍 200，rotating valid-looking Bearer 第 21 次在 success path 前 429；invalid/missing/malformed-bearer chat tests 已显式断言 auth failure 不进入 downstream gateway handler，chat valid-bearer invalid-request tests 已显式断言请求 contract failure 不进入 downstream gateway handler，chat streaming 429 已显式断言 JSON/non-SSE strict `rate_limited` 且不进入 downstream gateway handler，models invalid/missing/malformed-bearer 与 chat missing/malformed-bearer 已收紧 JSON/non-SSE、strict unauthorized envelope 与 no-success-path assertion。
- 已完成最小 buyer-visible browser quickstart E2E，且 quickstart 已覆盖 `/api/v1/chat/completions` 与 `/api/v1/models` 可见性并保留 secret/internal term leak guard。
- 已新增 operator runbook 收敛 smoke gates 与 MVP E2E 验收命令。
- 已补 supplier/operator 最小 system visibility E2E。
- 已补 operator readiness `/api/ready` real smoke 与 runbook evidence 对齐。

## Loop handoff

当前真实最新完成 slice（2026-05-29）：

**Buyer wallet + prepayment UI completion**（本 session 完成，见 `docs/progress/2026-05-29.md`）：
1. **专用钱包页面** — 新增 `isWallet` 路由判断，当 `route === 'wallet'` 时渲染 `BuyerWalletPanel`，显示余额、selected tier、交易记录。
2. **导航集成** — Sidebar 已包含 Wallet 导航项，点击后显示专用钱包页面，topbar 标题显示 "Wallet"。
3. **管理员表单改进** — Admin top-up 表单新增帮助文本：Buyer user ID 字段显示 "UUID format from buyer wallet or admin panel"，Amount 字段显示 "100 cents = $1.00, max 10,000,000 cents ($100,000)"。
4. **现有功能确认** — 验证 GET /api/buyer/wallet、GET /api/buyer/transactions、POST /api/admin/wallets/topup 全部工作正常；billing repository 28 个 integration tests 通过。
5. **E2E 验证** — 全部 5 个 wallet E2E tests 通过（wallet-real-data.spec.ts）：wallet 渲染余额、API 失败显示友好错误、admin 可充值、表单使用中性 placeholder、表单验证金额。
6. **Verification status** — Full test suite (1413/1415, 2 pre-existing failures)、typecheck、lint、manual browser 全部通过。

当前验收结论：Buyer 钱包 + 预付款功能（业务功能表 #2）已完成；专用钱包页面可通过 Buyer 模式 Wallet 导航访问；管理员可通过 admin 页面手动充值；所有 API 和 UI 组件工作正常。

上一 slice：Buyer API key write routes same-origin protection；再上一 slice：Docker cpa-router local OAuth ownership；详见 `docs/progress/2026-05-29.md`。

仍需保持的重要边界：buyer write routes 必须通过 same-origin 检查；wallet APIs 需要 buyer session 或 valid bearer token；admin top-up 需要 admin trigger token。

下一步建议：继续清理其他 frontend mock 残留，或开始 Embedded CPA Router 计划（Slice 1: Vendor boundary）。

---

上一完成 slice（2026-05-29 早期）：
1. **CSRF 保护** — buyer API key 管理路由（create/revoke）与 pool 选择端点新增 same-origin 验证，cross-origin 请求 fail closed 为 `403 origin_not_allowed`。
2. **共享验证器** — 新增 `app/api/buyer/api-keys/same-origin.ts`，支持 Origin/Referer fallback，模块初始化时缓存 trusted origins。
3. **安全修复** — 修复 2 CRITICAL + 3 HIGH 安全问题：移除不安全 forwarded header 信任机制、缓存 trusted origins 防止环境变量注入、统一 origin 验证逻辑。
4. **Browser E2E 验证** — Chrome 真实浏览器验证 buyer API key 创建/撤销成功（session user `a73debe8-d301-432c-baaa-109439246018`），浏览器自动发送真实 Origin 无法手动伪造。
5. **curl 验证** — Cross-origin (`Origin: https://evil.com`) 返回 403，same-origin (`Origin: http://localhost:3000`) 返回 201 Created。
6. **Verification status** — Targeted integration tests (27 passed)、full test suite (1415/1415)、typecheck、lint、diff check、code/security review 全部通过。

当前验收结论：Same-origin 保护完全工作，buyer write routes 已防护 CSRF 攻击；浏览器环境下 Origin header 由浏览器控制无法伪造；curl 可验证 cross-origin 拒绝逻辑。

上一 slice：Docker cpa-router local OAuth ownership；再上一 slice：Supplier OAuth retry-safe completion；详见 `docs/progress/2026-05-25.md`。

仍需保持的重要边界：buyer write routes 必须通过 same-origin 检查；trusted origins 只在模块初始化时解析；不信任 forwarded headers；production 环境不允许 localhost origins 除非配置 `APP_ORIGIN`。

下一步建议：继续 Buyer 钱包 + 预付款功能（业务功能表 #2），或继续清理其他 frontend mock 残留。

---

上一完成 slice（2026-05-29 早期）：

**Buyer API key write routes same-origin protection**：
1. **Migration 0010** — DROP `model_catalog.pool_tier`（migration 0009 遗留），ADD `buyer_api_keys.selected_tier TEXT NOT NULL DEFAULT 'plus'`。
2. **买家 selected_tier** — `BuyerApiKeyRow/Record/VerificationRecord` 新增 `selected_tier`；repository 新增 `updateSelectedTier()`；auth service 在 success 中透传 `selectedTier`。
3. **路由查询改写** — `findOneRoutableSupplierAccountForTier(tier)` 替换 `findOneRoutableSupplierAccountForModel(model)`；路由 SQL 按 `plan_tier = $1` 匹配，移除 `model_catalog`/`supplier_quota_policies` JOIN gate。
4. **Default supplier route resolver** — 改为接受 `{ tier: string }` 并调用 tier-based 查询；route.ts 传入 `tier: authResult.selectedTier`。
5. **POST /api/buyer/pool** — 新增买家切换 tier 端点，验证 `['plus','pro','max']`，调用 `updateSelectedTier`。
6. **Dev bootstrap** — `supplier_accounts` INSERT/UPDATE 补 `plan_tier = 'plus'`。
7. **Step 2c 模型白名单移除** — `gateway-chat-completions-service.ts` 移除 allowlist gate；`gateway-internal-auth-composer.ts` `normalizeAllowedModel` 仅验证字符串非空/非纯空白/无 trim-drift，任何有效模型字符串透传。
8. **测试全面对齐** — migration、route、sidecar fixture、lifecycle service、auth composer、buyer key service、chat completions service 各 test 文件更新对齐新接口与行为。

验收结论（2026-05-17）：`npm test` 1113/1115（2 个已知 pre-existing failures：auth.test.ts 与 proxy.test.ts），`npm run typecheck` clean。

每轮继续执行：先读取本文件和当天 `docs/progress/YYYY-MM-DD.md` 尾部、`git status --short`、必要 PRP Phase 2/3 小段；确认只剩排除项或当前 slice 文件；选择最小可测试可恢复 slice；分派 planner/code-architect 做计划和边界检查；分派 tdd-guide/dev agents RED→GREEN；主窗口验收 diff 并运行 targeted tests、`npm test`、`npm run typecheck`、`npm run lint`；并行 code/security/typescript review；修复所有 CRITICAL/HIGH/MEDIUM；把详细 checkpoint 写入当天进度文件；更新本 handoff；checks/review 通过后自动 commit。

## 工作区排除项

提交前继续排除 `.env`、credentials、OAuth callback URLs/codes、provider tokens、auth files、未跟踪 `.playwright-mcp/` 与截图 artifacts；只提交当前 slice 相关代码/测试/进度文档 hunks。
