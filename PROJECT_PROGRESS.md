# 项目进度

最后更新：2026-04-28

## 协作模式

- 管理窗口：跟踪项目进度、控制 scope、接收 dev/review 报告，并指示下一步。
- 开发窗口：实现切片、运行测试、自 review，并回报结果。
- Review/debug 窗口：独立审查计划和实现、验证修复、报告阻塞问题，不接管开发和管理。
- 每完成一个切片后，都要更新本文件，同步已完成项、未完成项、当前下一步和 deferred risks。

## 当前重点

为 quota marketplace MVP 接入 supplier connector。

当前项目正在从 mock/spike supplier connector，推进到真实 CLIProxyAPI sidecar 支撑的 supplier connection flow。

## 已完成切片

### 1. Supplier connector spike

状态：已合并

完成内容：

- 新增 supplier connector 边界和 contract。
- 新增 mock supplier connector 支持。
- 新增 supplier account/session repository 和 service 编排。
- 新增 supplier accounts 和 connector sessions 的数据库 migration 覆盖。
- 新增 session reservation/finalization/failure 状态机。
- 新增 connector authorization URL 和 CLIProxy sidecar 管理路径的安全检查。
- 新增 connector-originated error 脱敏，统一对外为 `supplier_connector_operation_failed`。
- 新增 connector safety、supplier service、connector contract、supplier schema migration 的单元和集成测试。

验证：

- `npm test` 通过。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- 最终 code/security/database/typescript review 通过，无 CRITICAL/HIGH/MEDIUM 问题。

### 2. CLIProxyAPI sidecar start connector

状态：已合并

完成内容：

- 新增 start-only CLIProxyAPI sidecar connector adapter。
- 保持 `SupplierConnector` interface 不变。
- 新增 typed env/config，用于 sidecar base URL、timeout、authorization allowlist 和可选 bearer token。
- 实现 `POST /supplier-connections/start`，包含 manual redirects、timeout、no retry、bounded response body 和 strict response schema validation。
- 对 sidecar base URL 和 authorization URL 规则执行 fail-closed 校验。
- 复用 connector safety 检查，阻止 management/dashboard/debug/metrics 路径公开。
- 保留 service 层 connector error 脱敏，对外统一为 `supplier_connector_operation_failed`。
- 明确不包含 `completeConnection`、`refreshHealth` 和 streaming。

验证：

- `npm test` 通过。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- Review/debug re-review 通过，无 CRITICAL/HIGH/MEDIUM 问题。

### 3. CLIProxyAPI sidecar complete connector

状态：已提交

Commit：`f12f357 feat: add CLIProxy sidecar completion adapter`

计划 scope：

- 只实现 `createCLIProxySidecarConnector().completeConnection(...)`。
- Endpoint：`POST /supplier-connections/complete`。
- Request body：

```json
{
  "supplierUserId": "string",
  "provider": "openai",
  "connectorSessionRef": "string"
}
```

- Response body：

```json
{
  "connectorAccountRef": "string",
  "encryptedCredentialRef": "string",
  "accountLabel": "string",
  "connectedAt": "ISO datetime"
}
```

- 将 response normalize 成 `CompleteConnectionResult`，并设置 `connectorType: "cliproxy_sidecar"`。
- 保持 no retry、manual redirects、timeout、bounded response body 和 generic adapter errors。
- 增加 strict response schema，并限制 `connectorAccountRef`、`encryptedCredentialRef`、`accountLabel` 字段长度。
- 继续在 service 层把 connector error 脱敏为 `supplier_connector_operation_failed`。

本切片不包含：

- Supplier callback API route。
- `refreshHealth`。
- Streaming。
- Schema migrations。
- Credential revoke/abort endpoint。
- Public supplier dashboard/API surface。
- Reconcile/idempotency workflow。

完成回报：

- `createCLIProxySidecarConnector().completeConnection(...)` 已实现 `POST /supplier-connections/complete`。
- 请求包含 `supplierUserId`、`provider`、`connectorSessionRef`。
- 响应 strict schema 校验并 normalize 为 `CompleteConnectionResult`，`connectorType` 固定为 `cliproxy_sidecar`。
- 保持 manual redirects、timeout、no retry、bounded 64KB body reader 和 generic adapter error。
- 新增 unit 覆盖 happy path、bearer token、normalization、non-2xx、3xx、invalid JSON、schema mismatch、unexpected keys、field length overflow、oversized body、timeout、no retry、secret/body non-leakage。
- 新增 integration 覆盖 DB finalization/public view redaction 和 failure marking/service redaction。

验证：

- `npm test` 通过，26 files / 141 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- 开发窗口 self-review：code review、TypeScript review、security review 无 remaining CRITICAL/HIGH/MEDIUM issues。
- 提交前 pre-commit checks：`npm test`、`npm run typecheck`、`npm run lint` 均通过。

Review/debug 结论：

- Adapter 实现符合 planned scope。
- Adapter-only implementation review 不 blocking，建议提交。
- 未发现 adapter-level CRITICAL/HIGH/MEDIUM 实现缺陷。
- 唯一需要明确的是 deferred operational risk：如果本 PR 会直接启用真实生产 completion，post-sidecar-success local failure/orphan/unknown completion 风险应视为 blocking；如果本 PR 只是 adapter-only MVP slice 且 PR 描述明确 deferred risks，则可接受。

## 进行中

### 4. Completion unknown / reconcile production-enablement slice

状态：已提交

Commit：`2b5678b feat: add completion unknown reconciliation flow`

完成内容：

- 新增 `0003_supplier_completion_unknown` migration，为既有 DB 更新 session status check constraint。
- 新增 `completion_unknown` connector session status。
- `completion_unknown` 不持有 active reservation token；普通 `reserveConnectorSession(...)` 不接受该状态。
- 新增 repository `markConnectorSessionCompletionUnknown(...)`，仅允许 matching active `completing` reservation 转为 `completion_unknown`，并清空 reservation fields。
- 新增 repository `reserveUnknownConnectorSession(...)`，作为 internal reconcile 专用 reservation 入口。
- 拆分 service `completeConnection(...)` error boundary：connector unknown 和 DB finalize failure 进入 `completion_unknown`；明确业务失败才进入 `failed`。
- 新增 internal service `reconcileConnectionCompletion(...)`，只处理 `completion_unknown` session，复用 idempotent `connector.completeConnection(...)` 完成本地 finalize。
- CLIProxy completion adapter 新增 `ConnectorCompletionUnknownError` 分类：timeout/abort/network dropped、request-sent 后 body read/oversized/invalid JSON/schema mismatch/unexpected keys 等 ambiguity 均进入 unknown。
- CLIProxy sidecar base URL 禁止 non-local plaintext HTTP，避免 bearer token 通过非本地 HTTP 传输。
- 明确 completion contract：同一 `connectorSessionRef` 的 completion 必须幂等，重复调用不得创建 duplicate sidecar/provider credential/account。
- 明确业务失败目前要求 sidecar 返回结构化 `{ "status": "failed", "reason": "completion_not_completed" }`；raw non-2xx body 不再 terminal failed。
- 保持 adapter no automatic retry，不存 sidecar credential refs 到 session，不向 public view / thrown error 泄露 connector refs、credential refs、sidecar body、bearer token、cleanup internals 或 session internals。

验证：

- `npm test` 通过，26 files / 162 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- 提交前 checks：`npm test`、`npm run typecheck`、`npm run lint` 均通过。

测试新增覆盖：

- timeout/abort/network ambiguity -> `completion_unknown`，不是 `failed`。
- raw non-2xx、invalid JSON、schema mismatch、unexpected keys、oversized body request-sent ambiguity -> unknown。
- sidecar success + DB finalize failure -> `completion_unknown`，不是 `failed`。
- 结构化明确业务失败仍 `failed`。
- ordinary reserve 拒绝 `completion_unknown`。
- stale reservation 不能 mark unknown 或覆盖 newer reservation。
- reconcile 成功：`completion_unknown` -> `completed`。
- reconcile ambiguous failure：保持 `completion_unknown`。
- public view / thrown error 不泄露 connectorAccountRef、encryptedCredentialRef、sidecar body、token、session internals。
- connector contract test 锁住同一 `connectorSessionRef` 重复 completion 返回同一 logical result。
- env config test 覆盖 non-local HTTP 拒绝、localhost/127.0.0.1/[::1] local HTTP 允许、HTTPS non-local 允许。

## 未开始 / 剩余切片

- Public supplier connection API routes，如果 frontend 或 sidecar flow 需要。
- OAuth/provider callback route，如果 control plane 必须接收 callback payload。
- Supplier account health refresh 的 scheduler/job 或 admin-only HTTP trigger（需要先设计 route-level admin guard）。
- Supplier connector streaming，如果产品 scope 需要。
- 用于 orphan sidecar credentials 的 credential cleanup/revoke/abort endpoint。
- 将 internal `reconcileConnectionCompletion(...)` 接到后续手动触发入口或 job（当前仍未做 public API / scheduler）。
- Supplier-facing UI/dashboard，用于 connection status 和 account management。
- 生产部署配置：sidecar base URL、allowlist、timeout、bearer token。

## Deferred risks

- Sidecar completion 必须基于 `connectorSessionRef` 幂等；否则 internal reconcile 复用 complete endpoint 仍可能创建 duplicate/orphan credentials。
- 如果 sidecar completion 成功但 DB finalization 失败，session 会进入 `completion_unknown`，但仍需要后续手动触发入口或 job 来调用 internal reconcile。
- 如果 adapter 在 sidecar 已成功后 timeout，session 会进入 `completion_unknown`，但用户 UX/status surface 仍待后续切片。
- Completion 是 side-effecting 操作，因此当前不计划自动 retry。
- 目前没有 cleanup/revoke endpoint。
- 目前没有 public callback route；当前工作仍在既有 service boundary 后面。
- Sidecar 返回的 `connectedAt` 会被校验，但持久化时 DB finalization time 仍是 source of truth。
- 过期 pending sessions 目前依赖 reservation/finalization guards；后续 UX 可能需要 cleanup/status job。
- `refreshHealthByAccountId(...)` 是 internal service method；如果后续暴露为 HTTP/API trigger，必须先补 route-level admin guard，避免按 account id 越权刷新任意 supplier account。

## 进行中

### 5. Manual reconcile service trigger

状态：已提交

Commit：`0926c60 feat: add manual completion reconcile trigger`

目标：

- 为 `completion_unknown` 增加最小手动 reconcile 触发入口，让 recovery path 可被后续 admin/API/job 调用。
- 当前项目没有成熟 `/api/admin` route-level guard，因此本切片不暴露 public HTTP endpoint。

批准 scope：

- 新增 internal service method `reconcileConnectionCompletionBySessionId({ connectorSessionId })` 或等价命名。
- 请求只接受 internal `connectorSessionId`，不得接受 `connectorSessionRef`、`supplierUserId`、`provider`、`connectorAccountRef`、`encryptedCredentialRef`。
- 新增 repository reserve-by-id 方法，只允许 `completion_unknown` 且 `expires_at > NOW()` 的 session 进入 reconcile reservation。
- service 从 session record 派生 `supplierUserId`、`provider`、`connectorSessionRef`，复用既有 `completeReservedConnection(...)` / equivalent logic。
- successful manual reconcile：`completion_unknown` -> `completed`。
- ambiguous failure：保持 `completion_unknown`。
- non-unknown session：拒绝，且 connector 不应被调用。
- 每次手动触发最多一次 connector completion call；不做 automatic retry loop。
- 返回 safe `SupplierAccountView`，不泄露 connector refs、credential refs、sidecar body、bearer token、reservation token 或 session internals。

本切片不做：

- 不新增 public `/api` endpoint。
- 不新增 `/admin/internal` endpoint。
- 不做 scheduler/job framework。
- 不做 supplier dashboard、streaming、cleanup/revoke endpoint。
- 不做 broad service/repository refactor。

实现进展：

- 已新增 `SupplierService.reconcileConnectionCompletionBySessionId({ connectorSessionId })`。
- 已新增 `SupplierRepository.reserveUnknownConnectorSessionById(connectorSessionId)`。
- 已补 unit/integration 覆盖 service derive behavior、non-unknown no connector call、ambiguous remains unknown、success completes、redaction 和 no automatic retry。

验证：

- `npm test -- tests/unit/supplier-service.test.ts` 通过，28 tests。
- `npm test -- tests/integration/supplier-connection-service.test.ts` 通过，23 tests。
- `npm test` 通过，26 files / 170 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- 提交前 checks：`npm test`、`npm run typecheck`、`npm run lint` 均通过。

### 6. CLIProxyAPI sidecar refreshHealth + manual health refresh service flow

状态：已提交

Commit：`c293bae feat: add sidecar supplier health refresh`

批准 scope：

- 实现 `createCLIProxySidecarConnector().refreshHealth(...)`。
- Endpoint：`POST /supplier-accounts/refresh-health`。
- Request body 只发送 `supplierAccountId`、`provider`、`connectorAccountRef`。
- Response 使用 strict schema validation，normalize 为 `RefreshHealthResult`。
- 保持 manual redirects、timeout、no retry、bounded 64KB body reader、generic adapter errors 和 optional bearer token header。
- 新增 internal service method `refreshHealthByAccountId({ supplierAccountId })`。
- service 只从 DB account record 派生 provider、supplier user context 和 connector account ref，不接受 caller 传入 connector refs、credential refs、provider 或 supplier user id。
- 更新 supplier account health，并返回 safe `SupplierAccountView`。
- 保持既有 user-scoped `refreshHealth({ supplierUserId, supplierAccountId })` 行为兼容。

本切片不做：

- 不新增 public/admin HTTP endpoint。
- 不做 scheduler/job framework。
- 不做 streaming。
- 不做 supplier dashboard/UI。
- 不做 cleanup/revoke endpoint。
- 不做 schema migration。
- 不做 broad service/repository refactor。

完成回报：

- CLIProxy sidecar `refreshHealth(...)` 已实现 `POST /supplier-accounts/refresh-health`。
- Adapter 使用 manual redirects、AbortController timeout、bounded body、strict schema、optional bearer token、generic `cliproxy_sidecar_refresh_health_failed`，且无 retry。
- 新增 `SupplierService.refreshHealthByAccountId({ supplierAccountId })`，只接受 internal account id，并从 DB 派生 connector inputs。
- Manual health refresh 成功后持久化 account health，并返回 `{ account: SupplierAccountView }` safe shape。
- 为避免 observability 序列化泄露 sidecar/parser/schema/body 细节，`startConnection` 和 `refreshHealth` generic adapter errors 不再挂 raw caught error `cause`。

测试新增覆盖：

- Adapter happy path normalization、bearer token、strict schema/unexpected keys、non-2xx、3xx、invalid JSON、oversized body、timeout、no retry、secret/body non-leakage。
- Service unit 覆盖 request shape、DB-derived connector inputs、missing account no connector call、non-refreshable status no connector call、connector failure redaction 和 safe failure state。
- Integration 覆盖 manual refresh-by-account-id success、missing account no connector call、status guard/race 和 redacted failure handling。

验证：

- `npm test -- tests/unit/cliproxy-sidecar-connector.test.ts` 通过，45 tests。
- `npm test -- tests/unit/supplier-service.test.ts` 通过，33 tests。
- `npm test -- tests/integration/supplier-connection-service.test.ts` 通过，26 tests。
- Targeted combined tests 通过，104 tests。
- `npm test` 通过，188 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm run test:coverage` 通过，statements 94.45%、branches 88.66%、functions 95.3%、lines 94.46%。

Review/debug 结论：

- Initial code review 和 TypeScript review 无 CRITICAL/HIGH/MEDIUM/LOW findings。
- Initial security review 无 CRITICAL/HIGH；发现 1 个 MEDIUM：raw error `cause` 可能被日志/observability 序列化泄露 sidecar/parser/schema/body 细节。
- Dev 已做最小修复：`startConnection` 和 `refreshHealth` 不再在 generic adapter error 上挂 raw caught error `cause`。
- Final security re-review 确认 previous MEDIUM resolved，无新 CRITICAL/HIGH/MEDIUM/LOW。
- Final code re-review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready to commit。
- Final TypeScript re-review 通过，无 CRITICAL/HIGH/MEDIUM，只有 non-blocking LOW：移除 `{ cause }` 降低内部 debug causality，但符合 fail-closed/redaction tradeoff，ready to commit。

### 7. Admin-only route guard boundary

状态：已提交

Commit：`32e5dc9 feat: add admin route guard boundary`

批准 scope：

- 新增 reusable admin route guard helper。
- 使用 server-to-server bearer token model，通过 dependency-injected `adminTriggerToken` 验证 `Authorization: Bearer <token>`。
- 所有 auth failure 对外统一返回 safe generic `unauthorized` envelope，避免泄露部署状态。
- missing/blank configured token、missing/malformed/non-Bearer/empty/wrong Authorization 均 fail-closed。
- 使用 timing-safe token comparison。
- 不泄露 request token、configured token、raw Authorization header、stack 或 cause。

本切片不做：

- 不新增 `/api/admin/...` endpoint。
- 不新增 manual reconcile endpoint。
- 不新增 manual health refresh endpoint。
- 不调用 connector/service。
- 不做 scheduler/job framework。
- 不做 streaming、dashboard/UI、cleanup/revoke、payment、deployment 或 broad refactor。

完成回报：

- 新增 `src/modules/admin/admin-route-guard.ts`。
- 新增 `verifyAdminRouteAuthorization({ authorizationHeader, adminTriggerToken })`。
- 返回 `{ ok: true }` 或 `{ ok: false, response: { success: false, data: null, error: 'unauthorized' } }`。
- 先按 TDD 实现 guard；security review 发现 distinct `admin_trigger_unavailable` 会泄露部署状态后，已最小修复为所有 auth failure 统一 `unauthorized`。

测试新增覆盖：

- Missing/blank configured token denied。
- Missing Authorization denied。
- Non-Bearer scheme denied。
- Malformed Bearer values denied。
- Wrong token denied。
- Matching token success。
- Case-insensitive `Bearer` scheme accepted。
- Denied response serialization 不包含 request token、configured token 或 raw Authorization header。

验证：

- `npm test -- tests/unit/admin-route-guard.test.ts` 通过，9 tests。
- `npm test` 通过，27 files / 197 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm run test:coverage` 通过，statements 94.69%、branches 89.27%、functions 95.42%、lines 94.70%。

Review/debug 结论：

- Initial code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Initial TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM，只有 non-blocking LOW：可选增加 compile-time union narrowing assertion。
- Initial security review 无 CRITICAL/HIGH；发现 1 个 MEDIUM：missing/blank configured token 返回 distinct `admin_trigger_unavailable` 泄露部署状态。
- Dev 已做最小修复：所有 auth failure 对外统一 `unauthorized`。
- Final security re-review 确认 previous MEDIUM resolved，无 CRITICAL/HIGH/MEDIUM/LOW，ready to commit。
- Final code re-review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready to commit。
- Final TypeScript re-review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready to commit。

### 8. Manual completion reconcile admin endpoint

状态：已提交

Commit：`db98769 feat: add admin completion reconcile endpoint`

批准 scope：

- 新增 `POST /api/admin/supplier-connector-sessions/reconcile-completion`。
- 使用已提交的 `verifyAdminRouteAuthorization` guard。
- `ADMIN_TRIGGER_TOKEN` 在 route wiring 中读取；missing/blank/mismatch/missing Bearer 均 fail-closed 为 `401 unauthorized`。
- Auth check 必须发生在 DB pool/client/service construction 前。
- Request body strict validation，只接受 `{ connectorSessionId }`，并要求 UUID 格式。
- Unauthorized / invalid / rate-limited request 不得调用 supplier service 或 connector。
- 通过 auth + validation 后只调用 `reconcileConnectionCompletionBySessionId({ connectorSessionId })`。
- Success response 必须通过 runtime safe allowlist/schema 重建，只返回 `{ account: SupplierAccountView }`。
- Error response 使用 safe envelope，不泄露 connector refs、credential refs、connectorSessionRef、reservation tokens、sidecar body、bearer/admin tokens、raw stack/cause 或 cleanup internals。
- 增加 minimal local bounded rate limiter 和 redacted audit hook。

本切片不做：

- 不新增 manual health refresh endpoint。
- 不做 scheduler/job framework。
- 不做 supplier dashboard/UI。
- 不做 streaming。
- 不做 cleanup/revoke endpoint。
- 不做 payment、deployment、push/PR。
- 不做 broad refactor。

完成回报：

- 新增 route：`app/api/admin/supplier-connector-sessions/reconcile-completion/route.ts`。
- 新增 testable handler：`src/modules/admin/admin-manual-completion-reconcile-handler.ts`。
- 新增 bounded local limiter：`src/modules/admin/admin-manual-reconcile-rate-limiter.ts`。
- Route 先执行 auth gate，auth 通过后才创建 DB pool/client/service graph。
- Handler strict-parse request，invalid JSON、missing field、invalid type、unknown keys、invalid UUID 均返回 `400 invalid_request`。
- Rate limit 返回 `429 rate_limited`，且不调用 service。
- Success response 使用 safe Zod schema allowlist，drop service output 中任何 extra/sensitive fields。
- Audit callback 覆盖 unauthorized、invalid request、rate-limited、success、failure；audit hook failure 会发出 sanitized `onAuditFailure` signal 且不影响请求路径。
- Rate limiter 使用 bounded mutable `Map`，支持 stale-key eviction、max entries cap、oldest-key eviction，并修复 existing-key-at-capacity 不应 evict unrelated key 的问题。

测试新增覆盖：

- Unit handler 覆盖 missing auth、missing env token、malformed body、unknown keys、invalid UUID、rate-limited、success safe response、adversarial service output redaction、service error mapping、audit events、audit failure sanitized signal。
- Unit limiter 覆盖 deny after threshold、stale-key eviction、max-entry cap/oldest eviction、existing-key update at capacity does not evict unrelated keys。
- Integration route 覆盖 missing auth、missing env token fail-closed、malformed JSON、unknown key、invalid UUID、actual route-level rate limit、happy path success、success redaction。

验证：

- Targeted unit handler tests 通过。
- Targeted unit limiter tests 通过。
- Targeted integration route tests 通过。
- `npm test` 通过，30 files / 221 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm run test:coverage` 通过，statements 94.81%、branches 88.47%、functions 95.4%、lines 94.82%。

Review/debug 结论：

- Initial review 发现 blocking issues：response redaction trust-based、auth 前分配 DB resource、connectorSessionId 格式校验不足、缺少 anti-replay/rate limit、缺少 audit/security logging。
- Dev 修复后 re-review 继续发现：audit hook failure silent catch、rate-limit state unbounded、limiter existing-key-at-capacity evicts unrelated key、429 error code 使用 `invalid_request`。
- Dev 已逐项最小修复并补测试。
- Final focused code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready to commit。
- Final focused security review 通过，无 CRITICAL/HIGH/MEDIUM，ready to commit。
- Final focused TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM，ready to commit。

### 9. Manual health refresh admin endpoint

状态：已提交

Commit：`d2c4917 feat: add admin health refresh endpoint`

批准 scope：

- 新增 `POST /api/admin/supplier-accounts/refresh-health`。
- 使用已提交的 `verifyAdminRouteAuthorization` guard。
- `ADMIN_TRIGGER_TOKEN` 在 route wiring 中读取；missing/blank/mismatch/missing Bearer 均 fail-closed 为 `401 unauthorized`。
- Auth、strict body validation 和 rate-limit preflight 必须发生在 DB pool/client/service/connector construction 前。
- Request body strict validation，只接受 `{ supplierAccountId }`，并要求 UUID 格式。
- Unauthorized / invalid / rate-limited request 不得调用 supplier service 或 connector。
- 通过 preflight 后只调用 `refreshHealthByAccountId({ supplierAccountId })`。
- Success response 必须通过 runtime safe allowlist/schema 重建，只返回 `{ account: SupplierAccountView }`。
- Error response 使用 safe envelope，不泄露 connector refs、credential refs、sidecar body、bearer/admin tokens、raw stack/cause 或 cleanup internals。
- 增加 minimal local bounded rate limiter 和 redacted audit hook。

本切片不做：

- 不新增 manual completion reconcile endpoint 变更。
- 不做 scheduler/job framework。
- 不做 supplier dashboard/UI。
- 不做 streaming。
- 不做 cleanup/revoke endpoint。
- 不做 payment、deployment、push/PR。
- 不做 broad refactor。

完成回报：

- 新增 route：`app/api/admin/supplier-accounts/refresh-health/route.ts`。
- 新增 testable handler：`src/modules/admin/admin-manual-health-refresh-handler.ts`。
- 新增 bounded local limiter：`src/modules/admin/admin-manual-health-refresh-rate-limiter.ts`。
- Route 先执行 preflight，preflight 包含 auth、strict JSON/body validation 和 rate-limit，全部通过后才创建 DB pool/client/service graph 和 connector。
- Handler strict-parse request，invalid JSON、missing field、invalid type、unknown keys、invalid UUID 均返回 `400 invalid_request`。
- Rate limit 返回 `429 rate_limited`，且不调用 service。
- Success response 使用 safe Zod schema allowlist，drop service output 中任何 extra/sensitive fields。
- Audit callback 覆盖 unauthorized、invalid request、rate-limited、success、failure；audit hook failure 会发出 sanitized `onAuditFailure` signal 且不影响请求路径。
- Rate limiter 使用 bounded mutable `Map`，支持 stale-key eviction、max entries cap、oldest-key eviction，并校验 runtime config positive finite integer invariants。

测试新增覆盖：

- Unit handler 覆盖 missing auth、missing env token、malformed body、unknown keys、invalid UUID、rate-limited、success safe response、adversarial service output redaction、service error mapping、audit events、audit failure sanitized signal。
- Unit limiter 覆盖 invalid config matrix、deny after threshold、stale-key eviction、max-entry cap/oldest eviction、existing-key update at capacity does not evict unrelated keys。
- Integration route 覆盖 missing auth、missing env token fail-closed、malformed JSON、unknown key、invalid UUID、actual route-level rate limit、happy path success、success redaction，并验证 invalid/rate-limited preflight failure 不分配 DB/connector。

验证：

- Targeted health endpoint tests 通过，32 tests。
- `npm test` 通过，33 files / 253 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm run test:coverage` 通过，statements 94.87%、branches 87.61%、functions 95.02%、lines 94.88%。

Review/debug 结论：

- Initial code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Initial security review 无 CRITICAL/HIGH；发现 2 个 MEDIUM：invalid/rate-limited authorized request 仍会先分配 DB/connector，以及 in-memory limiter 非 distributed 的 production residual risk；LOW 为 CSRF/browser misuse hardening 和 security scanner 环境限制。
- Initial TypeScript review 无 CRITICAL/HIGH；发现 1 个 MEDIUM：rate limiter runtime config 缺少 invariant validation。
- Dev 已做最小修复：preflight-before-DB/connector allocation，并为 limiter config 增加 fail-fast runtime validation；distributed limiter 保持 deferred production/deployment risk，不引入 Redis/external deps。
- Final code re-review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：route 中 audit logging dependency construction 重复，可后续清理。
- Final security re-review 通过，无 CRITICAL/HIGH/MEDIUM，确认 previous MEDIUM resolved，ready to commit。
- Final TypeScript re-review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：exported factory 可加显式 return type，ready to commit。

### 10. Supplier/account operations test hardening

状态：已提交，commit `348a171 test: harden supplier operations invariants`

批准 scope：

- Tests-only hardening slice。
- 只补充既有 supplier connector/account/admin guard 行为测试。
- 不新增 endpoint。
- 不改 auth model。
- 不做 schema/data migration。
- 不做 scheduler、dashboard、streaming、cleanup/revoke、payment、deployment 或 broad refactor。
- 不改生产代码，除非测试暴露不触发暂停条件的真实小 bug。

完成回报：

- `tests/unit/cliproxy-sidecar-connector.test.ts` 增加 `refreshHealth(...)` malformed schema shapes、303 redirect-like response 和 redaction/generic error hardening tests。
- `tests/unit/supplier-service.test.ts` 扩展 `reconcileConnectionCompletionBySessionId(...)` malformed id coverage，覆盖 non-UUID、empty、whitespace-only、UUID trailing whitespace，确认不会调用 repository reserve 或 connector completion，且返回 safe `supplier_connector_session_not_found`。
- `tests/unit/admin-route-guard.test.ts` 增加 configured token trim 和 Authorization header whitespace normalization invariants。
- 本切片无生产代码变更。

验证：

- Targeted hardening suites 通过，122 tests。
- `npm test` 通过，33 files / 262 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm run test:coverage` 通过，statements 94.87%、branches 87.61%、functions 95.02%、lines 94.88%。
- Modified unit suites 连续 3 次运行均通过。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready to commit。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：部分 redaction assertions 主要检查 error message 而不是完整 structured error object，可后续增强。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：一个 test 中对同一 operation 调用两次可能有轻微 determinism/readability 风险，可后续清理。

### 11. Supplier operations hardening test refinement

状态：已提交，commit `1f91092 test: refine supplier error redaction assertions`

批准 scope：

- Tests-only refinement slice。
- 只处理 Slice 10 review LOW 项。
- 不改生产代码、endpoint、auth model、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment 或 broad refactor。

完成回报：

- `tests/unit/cliproxy-sidecar-connector.test.ts` 中 `refreshHealth(...)` redirect-like redaction test 改为只调用一次 operation。
- 捕获 thrown error object，断言 generic `cliproxy_sidecar_refresh_health_failed` message。
- 序列化 name/message/stack/cause/enumerable props 后断言不包含 raw connector ref、raw credential ref、输入 connectorAccountRef、bearer token、raw secret 或 `kms://`。

验证：

- `npm test -- /Users/leo/everyones-api/tests/unit/cliproxy-sidecar-connector.test.ts` 通过，49 tests。
- `npm test` 通过，33 files / 262 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：`.gitignore` 和 `.claude/scheduled_tasks.lock` 仍需保持不提交。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：同样提醒 commit scope hygiene。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready to commit。

### 12. Admin manual reconcile rate limiter config validation

状态：已提交，commit `c92b358 fix: validate reconcile limiter configuration`

批准 scope：

- 非 endpoint、非 auth boundary consistency hardening slice。
- 为 `admin-manual-reconcile-rate-limiter` 补齐 runtime config validation，与 health refresh limiter 保持一致。
- 不改 endpoint、route、auth model、handler、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或 broad refactor。

完成回报：

- `src/modules/admin/admin-manual-reconcile-rate-limiter.ts` 在 factory 入口增加 fail-fast config validation。
- `windowMs`、`maxRequestsPerWindow`、`staleKeyTtlMs`、`maxEntries` 必须是 positive finite integer，否则抛出 generic `invalid_rate_limiter_configuration`。
- `tests/unit/admin-manual-reconcile-rate-limiter.test.ts` 增加 invalid config matrix，与 health refresh limiter 覆盖一致。
- RED：新增测试先失败，8 个 invalid config case 均显示 expected function to throw。
- GREEN：实现最小 validation 后 targeted tests 通过。

验证：

- `npm test -- tests/unit/admin-manual-reconcile-rate-limiter.test.ts tests/unit/admin-manual-health-refresh-rate-limiter.test.ts` 通过，24 tests。
- `npm test` 通过，33 files / 270 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready to commit。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready to commit。
- Security review 对本切片通过，无 CRITICAL/HIGH，确认 change-set security ready；指出 repo-wide MEDIUM：`postcss <8.5.10` via `next` dependency advisory、`eslint-plugin-security` 未安装导致 security lint coverage gap，均非本切片引入，记录为 deferred risk。

### 13. Admin manual rate limiter config validation consolidation

状态：已提交，commit `7e2ea38 refactor: share admin limiter config validation`

批准 scope：

- Behavior-preserving refactor only。
- 抽取 admin manual reconcile / health refresh rate limiter 重复 config validation。
- 不改 endpoint、route、auth model、handler、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 新增 `src/modules/admin/admin-manual-rate-limiter-config.ts`，导出 `AdminManualRateLimiterConfiguration` 和 `assertValidAdminManualRateLimiterConfiguration(...)`。
- `src/modules/admin/admin-manual-reconcile-rate-limiter.ts` 改为使用 shared validator，移除本地重复 validation helpers。
- `src/modules/admin/admin-manual-health-refresh-rate-limiter.ts` 改为使用 shared validator，移除本地重复 validation helpers。
- 测试文件无需修改；既有 limiter invalid config tests 保护行为。

验证：

- Baseline pre-change targeted limiter tests 通过，24 tests。
- Post-change `npm test -- tests/unit/admin-manual-reconcile-rate-limiter.test.ts tests/unit/admin-manual-health-refresh-rate-limiter.test.ts` 通过，24 tests。
- `npm test` 通过，33 files / 270 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：`.gitignore` 不属于本切片，需保持不提交。
- Security review 对本切片通过，无 CRITICAL/HIGH，确认 behavior-preserving refactor 保留相同 validation 规则和 generic error；指出 repo baseline MEDIUM `postcss <8.5.10` via `next` 以及 LOW `.claude/scheduled_tasks.lock`/security lint plugin gap，均非本切片引入。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready to commit。

### 14. Shared admin manual rate limiter config utility tests

状态：已提交，commit `fd45a4b test: cover admin limiter config validation`

批准 scope：

- Tests-only hardening slice。
- 为 Slice 13 新增 shared config utility 补直接单元测试。
- 不改生产代码、endpoint、route、auth model、handler、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或 broad refactor。

完成回报：

- 新增 `tests/unit/admin-manual-rate-limiter-config.test.ts`。
- 覆盖 valid config 不抛错。
- 覆盖 invalid config matrix：`windowMs` 0/NaN、`staleKeyTtlMs` 0/Infinity、`maxEntries` 0/1.5、`maxRequestsPerWindow` 0/-1。
- 本切片无生产代码变更。

验证：

- RED：新增测试前 targeted command 显示 no test files found，确认测试文件尚不存在。
- `npm test -- tests/unit/admin-manual-rate-limiter-config.test.ts` 通过，9 tests。
- `npm test -- tests/unit/admin-manual-rate-limiter-config.test.ts tests/unit/admin-manual-reconcile-rate-limiter.test.ts tests/unit/admin-manual-health-refresh-rate-limiter.test.ts` 通过，33 tests。
- `npm test` 通过，34 files / 279 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready to commit。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：工作区仍有 unrelated `.gitignore` 和 `.claude/scheduled_tasks.lock`，需保持不提交。
- Security review 对本切片通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：`.claude/scheduled_tasks.lock` metadata 不应提交，security lint plugin gap 仍为 tooling risk；existing `next`/`postcss` moderate audit issue 非本切片引入。

### 15. Admin manual in-memory sliding-window limiter consolidation

状态：已提交，commit `4bf27f5 refactor: share admin sliding window limiter`

批准 scope：

- Behavior-preserving refactor only。
- 抽取 admin manual reconcile / health refresh rate limiter 重复 in-memory sliding-window mechanics。
- 不改 endpoint、route、auth model、handler、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 新增 `src/modules/admin/admin-manual-in-memory-sliding-window-rate-limiter.ts`，集中实现 `shouldAllowByKey`、`reset`、`getEntryCount`、`hasEntry`。
- `src/modules/admin/admin-manual-reconcile-rate-limiter.ts` 保持 public API 不变，改为按 `connectorSessionId` 委托 shared limiter。
- `src/modules/admin/admin-manual-health-refresh-rate-limiter.ts` 保持 public API 不变，改为按 `supplierAccountId` 委托 shared limiter。
- 保留 stale-key eviction、max-entry bound、oldest-key eviction only on new-key insert、existing-key update 不驱逐 unrelated key、sliding-window filtering、deny path 更新 `lastSeenAt` 且不追加当前 timestamp。
- Review MEDIUM 修复：shared factory 内部也调用 `assertValidAdminManualRateLimiterConfiguration(...)`，防止未来直接调用绕过校验；wrapper 级 validation 保持不变。
- 测试文件无需修改；既有 limiter tests 保护行为。

验证：

- Baseline pre-change targeted limiter tests 通过，33 tests。
- Post-change `npm test -- tests/unit/admin-manual-reconcile-rate-limiter.test.ts tests/unit/admin-manual-health-refresh-rate-limiter.test.ts tests/unit/admin-manual-rate-limiter-config.test.ts` 通过，33 tests。
- 修复 MEDIUM 后 targeted limiter tests 再次通过，33 tests。
- `npm test` 通过，34 files / 279 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Initial code review 发现 MEDIUM：shared factory exported 且自身不校验 config，已修复。
- Final code re-review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：`.claude/scheduled_tasks.lock` 需保持不提交。
- Final security re-review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：security scan tooling gap 和 local lock metadata 均非本切片引入。
- Final TypeScript re-review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：wrapper 与 shared factory 双重校验是 harmless redundancy，ready to commit。

### 16. Shared admin manual sliding-window limiter tests

状态：已提交，commit `74ed30a test: cover admin sliding window limiter`

批准 scope：

- Tests-only hardening slice。
- 为 Slice 15 新增 shared sliding-window limiter 补直接单元测试。
- 不改生产代码、endpoint、route、auth model、handler、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或 broad refactor。

完成回报：

- 新增 `tests/unit/admin-manual-in-memory-sliding-window-rate-limiter.test.ts`。
- 覆盖 allow-until-deny、stale-key eviction、maxEntries oldest-key eviction、existing-key update at capacity 不驱逐 unrelated key、deny path 更新 `lastSeenAt` 且不追加 timestamp、`reset()`、`hasEntry()` / `getEntryCount()`、shared factory invalid config validation。
- 本切片无生产代码变更。

验证：

- `npm test -- tests/unit/admin-manual-in-memory-sliding-window-rate-limiter.test.ts` 通过，8 tests。
- `npm test -- tests/unit/admin-manual-in-memory-sliding-window-rate-limiter.test.ts tests/unit/admin-manual-reconcile-rate-limiter.test.ts tests/unit/admin-manual-health-refresh-rate-limiter.test.ts tests/unit/admin-manual-rate-limiter-config.test.ts` 通过，41 tests。
- `npm test` 通过，35 files / 287 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：`.gitignore` 和 `.claude/scheduled_tasks.lock` 为 out-of-scope workspace noise，需保持不提交。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready to commit。
- Security review 对本切片通过，无 CRITICAL/HIGH，确认 tests-only change 无新 attack surface；指出 existing `next`/`postcss` moderate audit issue、`.claude/scheduled_tasks.lock` metadata、security lint plugin gap 均非本切片引入。

### 17. Shared admin manual safe account response schema

状态：已完成，随本轮提交

批准 scope：

- Behavior-preserving refactor plus direct tests。
- 抽取 admin manual completion reconcile / health refresh handlers 重复的 safe supplier account response schema。
- 新增 shared schema 直接单元测试，覆盖 safe account view、unexpected sensitive fields stripping 和 invalid shape rejection。
- 不改 endpoint、route、auth model、handler request validation、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 新增 `src/modules/admin/admin-manual-safe-account-response.ts`。
- 导出 `adminManualSafeSupplierAccountViewSchema`、`adminManualSafeSupplierAccountSuccessDataSchema` 和 `AdminManualSafeSupplierAccountSuccessData`。
- `admin-manual-completion-reconcile-handler` 和 `admin-manual-health-refresh-handler` 改用 shared schema，移除重复 safe account schema 定义。
- 新增 `tests/unit/admin-manual-safe-account-response.test.ts` 直接覆盖 shared redaction allowlist。

验证：

- RED：`npm test -- tests/unit/admin-manual-safe-account-response.test.ts` 先因 shared module 不存在失败。
- Targeted tests：`npm test -- tests/unit/admin-manual-safe-account-response.test.ts tests/unit/admin-manual-completion-reconcile-handler.test.ts tests/unit/admin-manual-health-refresh-handler.test.ts` 通过，29 tests。
- `npm test` 通过，36 files / 290 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready。

### 18. Shared admin manual audit event helper

状态：已完成，随本轮提交

批准 scope：

- Behavior-preserving refactor plus direct tests。
- 抽取 admin manual completion reconcile / health refresh handlers 重复的 audit event + audit failure handling。
- 为 audit hook 增加 bounded fail-open timeout，避免 denial path 被 audit sink 阻塞。
- 补齐 completion reconcile route early unauthorized path 的 sanitized audit signal，同时保持未授权请求不分配 DB/connector/service 资源。
- 不改 endpoint URL、auth model、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或 broad refactor。

完成回报：

- 新增 `src/modules/admin/admin-manual-audit-event.ts`，集中导出 admin manual audit event types 和 `emitAdminManualAuditEvent(...)`。
- `emitAdminManualAuditEvent(...)` 对 audit hook 和 audit failure hook 使用 250ms bounded fail-open timeout，并在成功路径清理 timeout timer。
- audit failure event 只包含 sanitized action/result/target id/errorCode，不传播 raw thrown error、stack、cause 或 token/body。
- 当 audit failure hook 也失败或超时时，写入 sanitized stderr fallback telemetry `admin_manual_audit_failure_hook_failed`。
- `admin-manual-completion-reconcile-handler` 和 `admin-manual-health-refresh-handler` 改用 shared helper，移除重复 audit failure handling。
- `POST /api/admin/supplier-connector-sessions/reconcile-completion` 的 early unauthorized path 现在发出 sanitized audit signal，且仍在 DB pool/client/service/connector construction 前返回。
- 新增 `tests/unit/admin-manual-audit-event.test.ts` 直接覆盖 success、sanitized failure、blocked hook timeout、fallback telemetry non-leakage。
- 更新 `tests/integration/api-admin-reconcile-completion-route.test.ts` 覆盖 unauthorized audit non-leakage 且不分配 DB resources。

验证：

- RED：新增 `admin-manual-audit-event` 测试先因 shared module 不存在失败。
- RED：blocked audit hook timeout 测试先因现有实现会卡住失败。
- RED：completion reconcile route unauthorized audit 测试先因 stdout 无 audit call 失败。
- RED：fallback telemetry 测试先因 stderr 无 fallback signal 失败。
- Targeted tests：`npm test -- tests/unit/admin-manual-audit-event.test.ts tests/integration/api-admin-reconcile-completion-route.test.ts` 通过，12 tests。
- Targeted handler tests：`npm test -- tests/unit/admin-manual-audit-event.test.ts tests/unit/admin-manual-completion-reconcile-handler.test.ts tests/unit/admin-manual-health-refresh-handler.test.ts` 通过，31 tests。
- `npm test` 通过，37 files / 295 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Initial reviews 发现 MEDIUM：audit hooks 在 denial path 被 await 且无 timeout；已加 250ms bounded fail-open timeout 并补测试。
- Initial TypeScript review 发现 MEDIUM/HIGH：callback type intersection/unsafe failure event cast；已改为 generic audit dependency + fixed failure event type，移除 unsafe cast。
- Security review 发现 completion reconcile route early unauthorized audit blind spot；已补 sanitized audit signal，保持不分配 DB resources。
- Final code review 发现 audit failure hook 也失败时无 fallback telemetry；已补 sanitized stderr fallback。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready。

### 19. Shared admin manual response envelope helper

状态：已完成，随本轮提交

批准 scope：

- Behavior-preserving refactor plus direct tests。
- 抽取 admin manual completion reconcile / health refresh handlers 重复的 success/failure response envelope builder。
- 新增 shared helper 直接单元测试，覆盖 success envelope、failure envelope 和 frozen response invariant。
- 不改 endpoint、route、auth model、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 新增 `src/modules/admin/admin-manual-response-envelope.ts`。
- 导出 `AdminManualSuccessResponse`、`AdminManualFailureResponse`、`createAdminManualSuccessResponse(...)` 和 `createAdminManualFailureResponse(...)`。
- `admin-manual-completion-reconcile-handler` 和 `admin-manual-health-refresh-handler` 改用 shared envelope helper，移除重复 response object construction。
- 新增 `tests/unit/admin-manual-response-envelope.test.ts` 直接覆盖 shared helper。

验证：

- RED：`npm test -- tests/unit/admin-manual-response-envelope.test.ts` 先因 shared module 不存在失败。
- Targeted tests：`npm test -- tests/unit/admin-manual-response-envelope.test.ts tests/unit/admin-manual-completion-reconcile-handler.test.ts tests/unit/admin-manual-health-refresh-handler.test.ts` 通过，28 tests。
- `npm test` 通过，38 files / 297 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM，ready。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM，确认 auth、rate-limit、audit、redaction 行为未弱化。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM，ready。

### 20. Shared admin manual service error mapping helper

状态：已完成，随本轮提交

批准 scope：

- Behavior-preserving refactor plus direct tests。
- 抽取 admin manual completion reconcile / health refresh handlers 重复的 service error mapping。
- 新增 shared mapper 直接单元测试，覆盖 operation-specific not-found、shared status transition、generic connector failure fallback 和 frozen mapping invariant。
- 不改 endpoint、route、auth model、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 新增 `src/modules/admin/admin-manual-service-error-mapping.ts`。
- 导出 `mapAdminManualCompletionReconcileServiceError(...)`、`mapAdminManualHealthRefreshServiceError(...)` 和对应 error-code/result types。
- `admin-manual-completion-reconcile-handler` 和 `admin-manual-health-refresh-handler` 改用 shared mapper，移除重复本地 service error mapping 分支。
- 新增 `tests/unit/admin-manual-service-error-mapping.test.ts` 直接覆盖 shared mapper。

验证：

- RED：`npm test -- tests/unit/admin-manual-service-error-mapping.test.ts` 先因 shared module 不存在失败。
- Targeted tests：`npm test -- tests/unit/admin-manual-service-error-mapping.test.ts tests/unit/admin-manual-completion-reconcile-handler.test.ts tests/unit/admin-manual-health-refresh-handler.test.ts` 通过，32 tests。
- `npm test` 通过，39 files / 303 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，确认 auth、rate-limit、audit、redaction 行为未弱化。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW，ready。

### 21. Shared admin manual request body parser

状态：已完成，随本轮提交

批准 scope：

- Behavior-preserving refactor plus direct tests。
- 抽取 admin manual completion reconcile / health refresh handlers 重复的 strict JSON request body parsing 和 UUID field schema。
- 新增 shared parser 直接单元测试，覆盖 strict unknown-key rejection、malformed JSON、UUID validation 和 async Zod schema support。
- 不改 endpoint、route、auth model、rate-limit、audit、service call、response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 新增 `src/modules/admin/admin-manual-request-body.ts`。
- 导出 `createAdminManualUuidRequestBodySchema(...)` 和 `parseAdminManualJsonRequestBody(...)`。
- `admin-manual-completion-reconcile-handler` 和 `admin-manual-health-refresh-handler` 改用 shared parser，移除重复本地 JSON parse/schema validation 逻辑。
- Parser 使用 `safeParseAsync(...)`，避免 exported generic schema contract 与 async Zod schema 行为不一致。
- 新增 `tests/unit/admin-manual-request-body.test.ts` 直接覆盖 shared parser。

验证：

- RED：`npm test -- tests/unit/admin-manual-request-body.test.ts` 先因 shared module 不存在失败。
- Targeted tests：`npm test -- tests/unit/admin-manual-request-body.test.ts tests/unit/admin-manual-completion-reconcile-handler.test.ts tests/unit/admin-manual-health-refresh-handler.test.ts` 通过，32 tests。
- `npm test` 通过，40 files / 309 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Initial code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Initial security review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：`.claude/scheduled_tasks.lock` 需保持不提交。
- Initial TypeScript review 发现 HIGH：generic parser 使用 sync `safeParse(...)` 不支持 async schema；发现 MEDIUM：helper public signature 暴露 `z.core.$strict`。Dev 已改为 `safeParseAsync(...)` 并移除 public `z.core.$strict` annotation，同时补 async schema 回归测试。
- Final code re-review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security re-review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：`.claude/scheduled_tasks.lock` commit hygiene，需保持不提交。
- Final TypeScript re-review 确认 previous HIGH/MEDIUM resolved，无 CRITICAL/HIGH/MEDIUM/LOW。

### 22. Admin reconcile completion preflight hardening

状态：已完成，随本轮提交

批准 scope：

- 行为变化已由人工批准继续。
- 为 admin reconcile completion route 增加 DB allocation 前的 preflight hardening。
- 覆盖 unauthorized burst、authorized route burst、invalid/oversized body 在 DB pool/client/service 分配前返回。
- 保持 endpoint URL、success response schema、service execution semantics、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment 不变。

完成回报：

- `POST /api/admin/supplier-connector-sessions/reconcile-completion` 改为先执行 preflight，再创建 DB pool/client/connector/service。
- 新增 unauthorized failure sliding-window limiter，阻断 repeated invalid token requests 且不分配 DB resources。
- 新增 authorized route-level sliding-window limiter，使用 SHA-256 bearer token hash 作为 key，避免 raw token 进入 limiter key 或 logs。
- completion reconcile handler 拆分为 `preflightAdminManualCompletionReconcileRequest(...)` 与 `executeAdminManualCompletionReconcile(...)`。
- `parseAdminBearerAuthorization(...)` 从 admin route guard 导出供 route 构造 sanitized rate-limit key。
- `parseAdminManualJsonRequestBody(...)` 增加 65,536 byte bounded body read、declared content-length validation 和 declared/actual length mismatch rejection。
- 更新 integration/unit tests 覆盖 pre-DB rate limit、invalid request no-DB allocation、oversized/mismatched body rejection。

验证：

- Targeted tests：`npm test -- tests/unit/admin-manual-request-body.test.ts tests/integration/api-admin-reconcile-completion-route.test.ts` 通过，22 tests。
- `npm test` 通过，40 files / 318 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 该 slice 来源于 timed-out autopilot iteration；因触及 admin endpoint 权限/限流/request-boundary 行为，已暂停并获人工批准继续。
- Code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM，确认 auth boundary、pre-DB DoS controls、token hashing、audit logs 和 request body bounds 无阻断问题。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 23. Shared admin manual preflight handler helper

状态：已完成，随本轮提交

批准 scope：

- Behavior-preserving refactor plus direct tests。
- 抽取 admin manual completion reconcile / health refresh handlers 重复的 preflight-then-execute wrapper orchestration。
- 新增 shared helper 直接单元测试，覆盖 preflight failure short-circuit、success execute、preflight error propagation 和 execute error propagation。
- 不改 endpoint、route、auth model、rate-limit、request/response schema、audit、service call、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 新增 `src/modules/admin/admin-manual-preflight-handler.ts`。
- 导出 `AdminManualPreflightResult<Value>` 和 `createAdminManualPreflightHandler(...)`。
- `createAdminManualCompletionReconcileHandler(...)` 和 `createAdminManualHealthRefreshHandler(...)` 改用 shared helper，移除重复 preflight failure branch / execute branch orchestration。
- 新增 `tests/unit/admin-manual-preflight-handler.test.ts` 直接覆盖 helper contract。

验证：

- RED：`npm test -- tests/unit/admin-manual-preflight-handler.test.ts` 先因 shared module 不存在失败。
- Targeted tests：`npm test -- tests/unit/admin-manual-preflight-handler.test.ts tests/unit/admin-manual-completion-reconcile-handler.test.ts tests/unit/admin-manual-health-refresh-handler.test.ts` 通过，30 tests。
- `npm test` 通过，41 files / 322 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM，确认未改变 auth/denial/preflight-execute ordering。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 24. Shared admin manual route audit log helper

状态：已完成，随本轮提交

批准 scope：

- Behavior-preserving refactor plus direct tests。
- 抽取 manual completion reconcile / health refresh admin routes 重复的 structured audit stdout hook construction。
- 新增 shared helper 直接单元测试，覆盖 audit result log level mapping、route-specific target metadata allowlist 和 audit failure metadata。
- 不改 endpoint、route URL、auth model、rate-limit、request/response schema、audit event semantics、service call、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 新增 `src/modules/admin/admin-manual-route-audit-log.ts`。
- 导出 `getAdminManualAuditLogLevel(...)`、`createAdminManualRouteAuditHooks(...)` 和 required-callback `AdminManualRouteAuditHooks` 类型。
- `POST /api/admin/supplier-connector-sessions/reconcile-completion` 改用 `createAdminManualRouteAuditHooks('targetConnectorSessionId')`。
- `POST /api/admin/supplier-accounts/refresh-health` 改用 `createAdminManualRouteAuditHooks('targetSupplierAccountId')`。
- 新增 `tests/unit/admin-manual-route-audit-log.test.ts`，并在 review 后改为断言 unrelated target metadata key 不存在。

验证：

- RED：`npm test -- tests/unit/admin-manual-route-audit-log.test.ts` 先因 shared module 不存在失败。
- Targeted tests：`npm test -- tests/unit/admin-manual-route-audit-log.test.ts tests/integration/api-admin-reconcile-completion-route.test.ts tests/integration/api-admin-refresh-health-route.test.ts` 通过，19 tests。
- `npm test` 通过，42 files / 325 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Initial code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Initial security review 通过，无 CRITICAL/HIGH/MEDIUM，确认 auth/preflight ordering、denial path DB/connector allocation 和 audit log leak surface 未回退。
- Initial TypeScript review 发现 2 个 MEDIUM：helper return type 未表达 required callbacks、tests 只按 UUID value 断言 unrelated target 未泄露。Dev 已修复为 `AdminManualRouteAuditHooks` required callbacks，并改成 metadata key-level assertions。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 确认 previous MEDIUM resolved，无 CRITICAL/HIGH/MEDIUM。

### 25. Shared admin manual route rate limit config

状态：已完成，随本轮提交

批准 scope：

- Behavior-preserving refactor plus direct tests。
- 抽取 manual completion reconcile / health refresh admin routes 重复的 route-level rate-limit configuration constants。
- 新增 shared config 直接单元测试，覆盖默认 route limiter config、authorized-route limiter config 和 frozen runtime invariant。
- 不改 endpoint、route URL、auth model、rate-limit values/keys/ordering/semantics、request/response schema、audit、service call、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 新增 `src/modules/admin/admin-manual-route-rate-limit-config.ts`。
- 导出 `ADMIN_MANUAL_ROUTE_RATE_LIMIT_DEFAULTS`：`windowMs: 5_000`、`maxRequestsPerWindow: 3`、`staleKeyTtlMs: 60_000`、`maxEntries: 5_000`。
- 导出 `ADMIN_MANUAL_ROUTE_AUTHORIZED_RATE_LIMIT_CONFIG`：复用默认配置并将 `maxRequestsPerWindow` 保持为既有 authorized-route value `30`。
- `POST /api/admin/supplier-connector-sessions/reconcile-completion` 和 `POST /api/admin/supplier-accounts/refresh-health` 改用 shared config，移除重复本地常量。
- 新增 `tests/unit/admin-manual-route-rate-limit-config.test.ts` 直接覆盖 shared constants。

验证：

- RED：development subagent 先运行 `npm test -- tests/unit/admin-manual-route-rate-limit-config.test.ts`，因 shared module 不存在失败。
- Targeted tests：`npm test -- tests/unit/admin-manual-route-rate-limit-config.test.ts tests/integration/api-admin-reconcile-completion-route.test.ts tests/integration/api-admin-refresh-health-route.test.ts` 通过，19 tests。
- `npm test` 通过，43 files / 328 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Development 由 subagent 完成；主窗口仅做 manager/orchestrator 验收。
- Code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM，确认 auth/preflight ordering、denial path DB/connector allocation、limiter values/keys/semantics 和 token/log leak surface 未回退。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 26. Admin manual handler bounded body tests

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 为 admin manual completion reconcile / health refresh handlers 增加 direct unit coverage，锁住 shared bounded JSON body parser 在 handler boundary 的行为。
- 覆盖 declared oversized `content-length`、declared/actual content-length mismatch、无 `content-length` 时 actual oversized valid JSON body，均必须返回 `400 invalid_request` 且不调用 supplier service。
- 不改 production code、endpoint、route URL、auth model、rate-limit、audit、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/unit/admin-manual-completion-reconcile-handler.test.ts`，为 `connectorSessionId` handler 增加 bounded body boundary tests。
- 更新 `tests/unit/admin-manual-health-refresh-handler.test.ts`，为 `supplierAccountId` handler 增加 bounded body boundary tests。
- 测试使用 syntactically valid oversized JSON payload，避免 oversized case 被 malformed JSON path 假阳性覆盖。
- 测试使用 `TextEncoder` 计算 byte length，避免 string length 与 wire byte length 混淆。
- `createRequest(...)` helper 只允许设置 `contentLength`，避免任意 header override 混淆测试语义。

验证：

- Targeted tests：`npm test -- tests/unit/admin-manual-completion-reconcile-handler.test.ts tests/unit/admin-manual-health-refresh-handler.test.ts` 通过，32 tests。
- `npm test` 通过，43 files / 334 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Development 由 subagent 完成；主窗口仅做 manager/orchestrator 验收。
- Initial code review 发现 HIGH：oversized actual body case 使用 invalid JSON 会掩盖 body-size guard 回归。Dev 已改为 valid oversized JSON payload。
- Initial code review 发现 MEDIUM：重复 magic boundary value。Dev 已抽取 `MAX_REQUEST_BODY_BYTES` 和 `OVERSIZED_BODY_BYTES`。
- Initial TypeScript review 发现 MEDIUM：content-length mismatch 使用 string length 而非 byte length。Dev 已改用 `TextEncoder` byte length。
- Initial TypeScript review 发现 MEDIUM：test helper 支持任意 extra headers 可能覆盖 auth/content-type。Dev 已收窄为 `CreateRequestOptions { contentLength?: string }`。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 27. Admin health refresh route unauthorized audit test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 加强 `POST /api/admin/supplier-accounts/refresh-health` integration test 对 missing authorization denial path 的覆盖。
- 锁住 unauthorized response、sanitized audit emission、no DB allocation、no connector allocation 和 no service call invariant。
- 不改 production code、endpoint、route URL、auth model、rate-limit、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/integration/api-admin-refresh-health-route.test.ts`。
- Missing authorization test 现在捕获 stdout structured audit line，解析 route-scoped `admin_manual_health_refresh` audit entry，并断言 `metadata.result` / `errorCode` 为 `unauthorized`。
- Leak checks 只针对匹配到的 route audit entry，使用 lowercase normalized serialization，避免 unrelated stdout noise 造成假阳性/假阴性。
- Missing authorization 和 missing `ADMIN_TRIGGER_TOKEN` denial paths 均断言不创建 DB pool/client、不创建 unavailable/CLIProxy connector、不调用 `refreshHealthByAccountId(...)`。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-refresh-health-route.test.ts` 通过，7 tests。
- `npm test` 通过，43 files / 334 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning 由 planner/code-architect subagents 完成；主窗口选择 tests-only route audit/no-allocation regression slice。
- Development 由 subagent 完成；主窗口仅做 manager/orchestrator 验收。
- Initial code/security/typescript reviews 发现 MEDIUM：audit leak checks 大小写/范围不够严、positive audit assertion 过松、stdout chunking/global noise 可能造成 false positive/flakiness。Dev 已改为聚合 stdout chunks、解析 JSON lines、过滤 route audit entry，并将 leak checks scope 到 route entry。
- Final security review 发现 MEDIUM：missing `ADMIN_TRIGGER_TOKEN` unauthorized branch 未断言 connector allocation。Dev 已补 no connector allocation assertions。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 28. Admin completion reconcile missing-token audit test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 加强 `POST /api/admin/supplier-connector-sessions/reconcile-completion` integration test 对 missing `ADMIN_TRIGGER_TOKEN` denial path 的覆盖。
- 锁住 unauthorized response、sanitized audit emission、no DB allocation、no connector allocation 和 no service call invariant。
- 不改 production code、endpoint、route URL、auth model、rate-limit、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/integration/api-admin-reconcile-completion-route.test.ts`。
- Missing `ADMIN_TRIGGER_TOKEN` test 现在捕获 stdout structured audit line，解析 route-scoped `admin_manual_completion_reconcile` unauthorized audit entry。
- Audit JSON parsing 使用 `unknown` + local type guards，避免 direct cast 掩盖 shape mismatch。
- Leak checks 只针对匹配到的 unauthorized route audit entry，使用 lowercase normalized serialization，覆盖 token/auth/header/body/session/ref/stack/cause 关键词。
- Missing token denial path 断言不创建 DB pool/client、不创建 unavailable/CLIProxy connector、不调用 `reconcileConnectionCompletionBySessionId(...)`。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts` 通过，9 tests。
- `npm test` 通过，43 files / 334 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning 由 planner/code-architect subagents 完成；主窗口选择 tests-only completion reconcile missing-token audit/no-allocation parity slice。
- Development 由 subagent 完成；主窗口仅做 manager/orchestrator 验收。
- Initial TypeScript review 发现 MEDIUM：`JSON.parse(...) as ...` direct cast 绕过 parsed data narrowing。Dev 已改为 `unknown` + `isObjectRecord(...)` / `isUnauthorizedRouteAuditEntry(...)` type guards。
- Code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 29. Admin health refresh missing-token audit test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 加强 `POST /api/admin/supplier-accounts/refresh-health` integration test 对 missing `ADMIN_TRIGGER_TOKEN` denial path 的覆盖。
- 锁住 unauthorized response、sanitized audit emission、no DB allocation、no connector allocation 和 no service call invariant。
- 不改 production code、endpoint、route URL、auth model、rate-limit、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/integration/api-admin-refresh-health-route.test.ts`。
- Missing authorization 和 missing `ADMIN_TRIGGER_TOKEN` unauthorized tests 共享严格 stdout audit parsing helper。
- Audit JSON parsing 使用 `unknown` + sound type guards，要求 exact top-level keys、exact metadata keys、`level: warn`、route event、`timestamp` string、`result/errorCode: unauthorized`。
- 对捕获到的所有 `admin_manual_health_refresh` unauthorized audit entries 执行 exact safe-schema 和 forbidden substring 检查，避免单个安全 entry 掩盖其它 unsafe same-event log。
- 两个 denial paths 均断言不创建 DB pool/client、不创建 unavailable/CLIProxy connector、不调用 `refreshHealthByAccountId(...)`。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-refresh-health-route.test.ts` 通过，7 tests。
- `npm test` 通过，43 files / 334 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning 由 planner/code-architect subagents 完成；主窗口选择 tests-only health refresh missing-token audit/no-allocation parity slice。
- Development 由 subagent 完成；主窗口仅做 manager/orchestrator 验收。
- Initial security review 发现 MEDIUM：denylist-only sanitization 不够，应增加 schema-level allowlist。Dev 已改为 exact schema validation。
- Initial TypeScript review 发现 MEDIUM：`toHaveLength(1)` 对 stdout-derived audit entries 过于 brittle。Dev 已改为 count-agnostic matching，并最终覆盖所有同 event unauthorized entries。
- Re-review 发现 MEDIUM：type guard 未验证 `level`/`timestamp` 且只验证一个安全 entry。Dev 已修复为 sound type guard，并检查所有 same-event unauthorized entries。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：若未来 logger 切换到 stderr/其它 transport，stdout-only test 会有覆盖盲点。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 30. Admin completion reconcile unauthorized audit schema test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 加强 `POST /api/admin/supplier-connector-sessions/reconcile-completion` unauthorized denial path 的 audit schema / sanitization assertions。
- 锁住 unauthorized response、sanitized audit emission、no DB allocation、no connector allocation 和 no service call invariant。
- 不改 production code、endpoint、route URL、auth model、rate-limit、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/integration/api-admin-reconcile-completion-route.test.ts`。
- Missing authorization 和 missing `ADMIN_TRIGGER_TOKEN` unauthorized tests 共享严格 stdout audit parsing helper。
- Audit JSON parsing 使用 `unknown` + sound type guards，要求 exact top-level keys、exact metadata keys、`level: warn`、route event、`timestamp` string、`result/errorCode: unauthorized`。
- 对捕获到的所有 `admin_manual_completion_reconcile` unauthorized audit entries 执行 exact safe-schema 和 forbidden substring 检查，避免单个安全 entry 掩盖其它 unsafe same-event log。
- 两个 denial paths 均断言不创建 DB pool/client、不创建 unavailable/CLIProxy connector、不调用 `reconcileConnectionCompletionBySessionId(...)`。
- 本切片是 test-hardening GREEN on current production behavior，未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts` 通过，9 tests。
- `npm test` 通过，43 files / 334 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning 由 planner/code-architect subagents 完成；主窗口选择 tests-only completion reconcile unauthorized audit schema parity slice。
- Development 由 subagent 完成；主窗口仅做 manager/orchestrator 验收。
- Code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：stdout spy 是 global，parallelized runs 可能有轻微 test reliability/noise；denylist 需随未来 sensitive field 命名维护，但 exact schema 已降低风险。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 31. Admin health refresh rate-limited audit schema test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 加强 `POST /api/admin/supplier-accounts/refresh-health` authorized route-level `rate_limited` denial path 的 audit schema / sanitization assertions。
- 锁住 `429 rate_limited` response、sanitized audit emission、no DB allocation、no connector allocation 和 no service call invariant。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/integration/api-admin-refresh-health-route.test.ts`。
- Existing authorized rate-limit test 现在只在 denied request 上捕获 stdout，并在 denied request 前清空 DB/client/connector/service mock call counts。
- Rate-limited audit JSON parsing 使用 `unknown` + sound type guards，要求 exact top-level keys、`level: warn`、route event、`timestamp` string，并接受当前 contract 下的 metadata：`result/errorCode` 或 `result/targetSupplierAccountId/errorCode`。
- 对捕获到的所有 `admin_manual_health_refresh` `rate_limited` audit entries 执行 safe-schema 和 forbidden substring 检查，保留 targetSupplierAccountId 作为该 denial audit 的允许 contract field。
- Denied request 断言不创建 DB pool/client、不创建 unavailable/CLIProxy connector、不调用 `refreshHealthByAccountId(...)`。
- 本切片是 test-hardening GREEN on current production behavior，未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-refresh-health-route.test.ts` 通过，7 tests。
- `npm test` 通过，43 files / 334 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning 由 planner/code-architect subagents 完成；主窗口选择 tests-only health refresh rate-limited audit/no-allocation slice。
- Development 由 subagent 完成；主窗口仅做 manager/orchestrator 验收。
- Code review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：exact-key audit schema 可能在未来 benign field 添加时变 brittle；本 slice 以 strict log contract 为目标，暂不改。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：stdout spy 是 global，parallelized runs 可能有轻微 test reliability/noise；timestamp 只校验 string 而非 strict ISO。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 32. Admin completion reconcile rate-limited audit schema test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 加强 `POST /api/admin/supplier-connector-sessions/reconcile-completion` authorized route-level `rate_limited` denial path 的 audit schema / sanitization assertions。
- 锁住 `429 rate_limited` response、sanitized audit emission、no DB allocation、no connector allocation 和 no service call invariant。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/integration/api-admin-reconcile-completion-route.test.ts`。
- Existing authorized route-limit test 现在只在 denied request 上捕获 stdout，并在 denied request 前清空 DB/client/connector/service mock call counts。
- Rate-limited audit JSON parsing 使用 `unknown` + sound type guards，要求 exact top-level keys、`level: warn`、route event、`timestamp` string，并接受当前 contract 下的 metadata：`result/errorCode` 或 `result/targetConnectorSessionId/errorCode`。
- 对捕获到的所有 `admin_manual_completion_reconcile` `rate_limited` audit entries 执行 safe-schema 和 forbidden substring 检查，保留 `targetConnectorSessionId` 作为该 denial audit 的允许 contract field。
- Forbidden substrings 覆盖 auth/token/connector/credential/stack/cause/request body，以及 apikey/api-key/api_key、secret、password、sessiontoken/session-token/session_token、set-cookie/setcookie 等敏感变体。
- Denied request 断言不创建 DB pool/client、不创建 unavailable/CLIProxy connector、不调用 `reconcileConnectionCompletionBySessionId(...)`。
- 本切片是 test-hardening GREEN on current production behavior，未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts` 通过，9 tests。
- `npm test` 通过，43 files / 334 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning 由 planner/code-architect subagents 完成；主窗口选择 tests-only completion reconcile rate-limited audit/no-allocation parity slice。
- Development 由 subagent 完成；主窗口仅做 manager/orchestrator 验收。
- Initial security review 发现 MEDIUM：rate-limited audit denylist 缺少 apikey/secret/password/sessiontoken/set-cookie 等敏感变体。Dev 已扩展 forbidden substrings 并重新验证。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：exact-key audit schema 未来可能对 harmless audit enrichment 变 brittle；本 slice 以 strict log contract 为目标，暂不改。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：substring denylist 仍可能漏掉编码/非常规泄漏形态，但 strict schema 已降低风险。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM，只有 LOW：newline-delimited stdout JSON parsing 若 logger fragment chunks 可能有低概率 test brittleness。

### 33. Admin health refresh rate-limited audit denylist parity

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 对齐 `POST /api/admin/supplier-accounts/refresh-health` authorized route-level `rate_limited` audit sanitization denylist 与 completion reconcile route 的敏感变体覆盖。
- 仅扩展 forbidden substring assertions，保持现有 response、audit schema、no-allocation invariant 和 runtime behavior 不变。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/integration/api-admin-refresh-health-route.test.ts`。
- `FORBIDDEN_RATE_LIMITED_AUDIT_SUBSTRINGS` 新增 apikey/api-key/api_key、secret、password、sessiontoken/session-token/session_token、set-cookie/setcookie 等敏感变体。
- 保留当前 health refresh rate-limited audit contract 下允许的 `targetSupplierAccountId` metadata field；未把该 target field 加入 forbidden substring。
- 本切片是 test-only parity hardening，未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-refresh-health-route.test.ts` 通过，7 tests。
- `npm test` 通过，43 files / 334 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning 由 planner/code-architect subagents 完成；主窗口选择比新增 denial path 更小的 tests-only denylist parity slice。
- Development 由 subagent 完成；主窗口仅做 manager/orchestrator 验收。
- Code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 34. Admin completion reconcile invalid-request audit schema test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 加强 `POST /api/admin/supplier-connector-sessions/reconcile-completion` authorized `invalid_request` denial path 的 audit schema / sanitization / no-allocation assertions。
- 抽取 test-only audit log helper，减少 reconcile route integration test 内重复 parsing/sanitization helper，保持 endpoint behavior 不变。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/integration/api-admin-reconcile-completion-route.test.ts`。
- 新增 `tests/integration/helpers/audit-log-test-helpers.ts`，集中 stdout audit JSON collection、object/key guards、canonical UUID-like validation 和 sanitization assertions。
- Unknown body keys 的 `invalid_request` test 现在捕获 denied request stdout，要求 matching `admin_manual_completion_reconcile` audit entries 存在、`level: warn`、`timestamp` string、metadata 包含 `result/errorCode: invalid_request`，并允许当前 contract 下的 canonical UUID-like `targetConnectorSessionId`。
- 对 matching invalid_request audit entries 执行 forbidden substring 检查，并额外断言不包含诱饵敏感值 `sensitive-ref`、`sensitive-credential`、`expected-token`。
- Denied request 断言不创建 DB pool/client、不创建 unavailable/CLIProxy connector、不调用 `reconcileConnectionCompletionBySessionId(...)`。
- Reconcile integration test file 降到 800 行 guideline 以下；本切片未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts` 通过，10 tests。
- `npm test` 通过，43 files / 335 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning 由 planner/code-architect subagents 完成；主窗口选择 tests-only completion reconcile invalid_request audit/no-allocation hardening slice。
- Development 和 review-finding fixes 由 subagents 完成；主窗口仅做 manager/orchestrator 验收。
- Initial code/security review 发现 HIGH/MEDIUM：测试文件超过 800 行、invalid_request leakage detection 可能 false confidence、exact-key guard 偏 brittle、UUID guard 比 route/test accepted ID 格式更严格。均已通过 test helper extraction、required-key guard、canonical UUID-like validation 和 exact sensitive-value assertions 修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 35. Admin health refresh invalid-request audit schema test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 对齐 `POST /api/admin/supplier-accounts/refresh-health` authorized `invalid_request` denial path 与 completion reconcile route 的 audit schema / sanitization / no-allocation 覆盖。
- 复用 test-only audit helper，保持现有 endpoint behavior、response contract 和 runtime code 不变。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/integration/api-admin-refresh-health-route.test.ts`。
- Unknown body keys 的 `invalid_request` test 现在捕获 denied request stdout，要求 matching `admin_manual_health_refresh` audit entries 存在、strict exact-key entry/metadata shape、`level: warn`、`timestamp` string、metadata `result/errorCode: invalid_request`，并允许当前 contract 下 canonical UUID-like `targetSupplierAccountId`。
- 对 matching invalid_request audit entries 执行 forbidden substring 检查，并额外断言不包含诱饵敏感值 `sensitive-ref`、`sensitive-credential`、`expected-token`。
- Denied request 断言不创建 DB pool/client、不创建 unavailable/CLIProxy connector、不调用 `refreshHealthByAccountId(...)`。
- Unauthorized/rate_limited audit helper usage 也迁移到 shared test helper，但保留 strict exact-key audit shape。
- 本切片未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-refresh-health-route.test.ts` 通过，7 tests。
- `npm test` 通过，43 files / 335 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning 由 planner/code-architect subagents 完成；主窗口选择 tests-only health refresh invalid_request audit/no-allocation parity slice。
- Development 和 review-finding fix 由 subagents 完成；主窗口仅做 manager/orchestrator 验收。
- Initial code review 发现 MEDIUM：audit-entry shape guard 从 exact-key 被放宽为 required-key。已恢复 health route denial audit strict exact-key validation。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 36. Admin completion reconcile service-failure audit schema test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 加强 `POST /api/admin/supplier-connector-sessions/reconcile-completion` unexpected service failure path 的 safe failure envelope、audit schema 和 sanitization 覆盖。
- 保持现有 endpoint behavior、response contract 和 runtime code 不变。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/integration/api-admin-reconcile-completion-route.test.ts`。
- 新增 service failure test，模拟 `reconcileConnectionCompletionBySessionId(...)` 抛出包含 auth/token/api-key/secret/password/session/cookie/connector/credential/stack/cause/request-body 诱饵的 error。
- 断言 route 返回 safe `502` envelope：`{ success: false, data: null, error: 'supplier_connector_operation_failed' }`，且 response body 不包含敏感诱饵或 admin bearer token。
- 捕获当前请求 stdout，要求 matching `admin_manual_completion_reconcile` failed/failure audit entries 存在，entry 和 metadata 都通过 strict exact-key allowlist，`level: error`，`timestamp` string，`errorCode: supplier_connector_operation_failed`，可选 `targetConnectorSessionId` 必须是 canonical UUID-like。
- 对 matching audit entries 和 full captured stdout 都执行 forbidden substring / exact sensitive value 检查，避免非 matching log line 泄漏被忽略。
- 断言 failure path 只调用一次 `reconcileConnectionCompletionBySessionId(...)`，且参数只包含 internal `connectorSessionId`。
- 本切片未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts` 通过，11 tests。
- `npm test` 通过，43 files / 336 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning 由 planner/code-architect subagents 完成；主窗口选择 tests-only completion reconcile service-failure audit hardening slice。
- Development 和 review-finding fixes 由 subagents 完成；主窗口仅做 manager/orchestrator 验收。
- Initial code review 发现 HIGH：service-failure audit shape guard 使用 required-key 而非 exact-key validation。已改为 strict exact-key allowlist。
- Initial security review 发现 MEDIUM：leakage checks 只覆盖 filtered audit entries，且缺少 service single-call invariant。已增加 full stdout sanitization assertions 和 `toHaveBeenCalledTimes(1)`。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 37. Admin health refresh service-failure audit schema test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 对齐 `POST /api/admin/supplier-accounts/refresh-health` unexpected service failure path 与 completion reconcile route 的 safe failure envelope、audit schema、sanitization 和 resource cleanup 覆盖。
- 保持现有 endpoint behavior、response contract 和 runtime code 不变。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/integration/api-admin-refresh-health-route.test.ts`。
- 新增 service failure test，模拟 `refreshHealthByAccountId(...)` reject structured non-Error object，包含 message、stack、cause、headers、requestBody、sessionToken 等嵌套敏感诱饵。
- 断言 route 返回 safe `502` envelope：`{ success: false, data: null, error: 'supplier_connector_operation_failed' }`，且 response body 不包含敏感诱饵或 admin bearer token。
- 捕获当前请求 stdout，要求 matching `admin_manual_health_refresh` `failed` audit entries 存在，entry 和 metadata 都通过 strict exact-key allowlist，`level: error`，`timestamp` string，`errorCode: supplier_connector_operation_failed`，可选 `targetSupplierAccountId` 必须是 canonical UUID-like。
- 对 matching audit entries 和 full captured stdout 都执行 forbidden substring / exact sensitive value 检查，避免非 matching log line 泄漏被忽略。
- 断言 failure path 只调用一次 `refreshHealthByAccountId(...)`，且参数只包含 internal `supplierAccountId`。
- 断言 route failure path 创建一次 DB pool/client 和 unavailable connector、不创建 CLIProxy connector，并调用 `pool.end()` 一次释放资源。
- 本切片未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-refresh-health-route.test.ts` 通过，8 tests。
- `npm test` 通过，43 files / 337 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning 由 planner/code-architect subagents 完成；主窗口选择 tests-only health refresh service-failure audit parity slice。
- Development 和 review-finding fixes 由 subagents 完成；主窗口仅做 manager/orchestrator 验收。
- Initial security/code/TypeScript reviews 发现 MEDIUM：flat Error bait 缺少 structured leak vectors、audit result 同时接受 `failed`/`failure` 过宽、failure path cleanup 未断言。已改为 structured non-Error bait、canonical `failed` only，并补 `pool.end()` assertion。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 38. Admin completion reconcile success audit schema test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 加强 `POST /api/admin/supplier-connector-sessions/reconcile-completion` successful authorized path 的 audit schema、sanitization、single service-call 和 resource cleanup 覆盖。
- 保持现有 endpoint behavior、response contract 和 runtime code 不变。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/integration/api-admin-reconcile-completion-route.test.ts`。
- Existing success test 现在捕获 stdout，要求 matching `admin_manual_completion_reconcile` `succeeded` audit entries 存在。
- Success audit entry 使用 strict exact-key allowlist：top-level keys 为 `level/event/metadata/timestamp`，metadata keys 只能是 `result/targetConnectorSessionId`，不允许 success audit 携带 `errorCode`。
- 断言 `level: info`、`timestamp` string、`metadata.result: succeeded`、`targetConnectorSessionId` 为 canonical UUID-like 且包含当前请求 id。
- 对 matching audit entries 和 full captured stdout 执行 forbidden substring / exact sensitive value 检查，覆盖 auth/token/api-key/secret/password/session/cookie/connector/credential/stack/cause/request-body 变体，但允许目标 session id。
- 断言 success path 只调用一次 `reconcileConnectionCompletionBySessionId(...)`，且参数只包含 internal `connectorSessionId`。
- 断言 route success path 创建一次 DB pool/client 和 unavailable connector、不创建 CLIProxy connector，并调用 `pool.end()` 一次释放资源。
- 本切片未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts` 通过，11 tests。
- `npm test` 通过，43 files / 337 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning 由 planner/code-architect subagents 完成；主窗口选择 tests-only completion reconcile success audit hardening slice。
- Development 和 review-finding fixes 由 subagents 完成；主窗口仅做 manager/orchestrator 验收。
- Initial code/security/TypeScript reviews 发现 MEDIUM：success metadata 允许 `errorCode` 过宽、success audit denylist 比其它路径窄、success resource/service-call invariants 不完整。已收紧为 exact success metadata keys、扩展 denylist，并补 DB/connector/pool cleanup assertions。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 39. Admin health refresh success audit schema test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 加强 `POST /api/admin/supplier-accounts/refresh-health` successful authorized path 的 audit schema、sanitization、single service-call 和 resource cleanup 覆盖。
- 保持现有 endpoint behavior、response contract 和 runtime code 不变。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/integration/api-admin-refresh-health-route.test.ts`。
- 新增 `tests/integration/helpers/admin-refresh-health-route-test-helpers.ts`，抽取 health route integration test 的 audit schema、redaction 和 success fixture helpers，使 route test file 降至 537 行。
- Existing success test 现在捕获 stdout/stderr，要求 exactly one matching `admin_manual_health_refresh` `succeeded` audit entry。
- Success audit entry 使用 strict exact-key allowlist：top-level keys 为 `level/event/metadata/timestamp`，metadata keys 只能是 `result/targetSupplierAccountId`，不允许 success audit 携带 `errorCode`。
- 断言 `level: info`、`timestamp` string、`metadata.result: succeeded`、`targetSupplierAccountId` 为 canonical UUID-like 且等于当前请求 id。
- 对 matching audit entry、full captured stdout exact bait values、stderr exact/substr variants 和 response body 执行 sanitization checks，覆盖 auth/token/api-key/secret/password/session/cookie/connector/credential/stack/cause/request-body 变体，但允许目标 supplier account id 和 safe account fields。
- 断言 success path 只调用一次 `refreshHealthByAccountId(...)`，且参数只包含 internal `supplierAccountId`。
- 断言 route success path 创建一次 DB pool/client 和 unavailable connector、不创建 CLIProxy connector，并调用 `pool.end()` 一次释放资源。
- 本切片未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-refresh-health-route.test.ts` 通过，8 tests。
- `npm test` 通过，43 files / 337 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning 由 planner/code-architect subagents 完成；主窗口选择 tests-only health refresh success audit parity slice。
- Development 和 review-finding fixes 由 subagents 完成；主窗口仅做 manager/orchestrator 验收。
- Initial code/security/TypeScript reviews 发现 HIGH/MEDIUM：success test 过大、stdout broad substring check flaky、audit cardinality 不严格、response/stderr leak coverage 不完整、test file 超过 800 行。已通过 scoped exact-value checks、strict single audit entry assertion、response/stderr variant checks、helper extraction 和 file-size reduction 修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 40. Audit log test helper coverage

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 为 shared audit log integration test helpers 增加直接覆盖，锁定 stdout parsing、key-shape guards、UUID-like guard 和 redaction leak assertion behavior。
- 保持现有 endpoint behavior、response contract 和 runtime code 不变。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 新增 `tests/integration/helpers/audit-log-test-helpers.test.ts`。
- 覆盖 `collectAuditEntriesByEventAndResult(...)` 只收集 matching event 和 `metadata.result` 的 JSON object，并忽略 non-JSON、primitive、missing/invalid metadata 和 wrong result/event noise。
- 覆盖 `hasExactKeys(...)` 与 `hasRequiredKeys(...)` 对 extra/missing keys 的差异行为。
- 覆盖 `isCanonicalUuidLikeString(...)` 接受 canonical UUID-like 字符串并拒绝非字符串、长度/分隔符错误和普通字符串。
- 覆盖 `assertEntriesDoNotContainSubstrings(...)` case-insensitive leak detection。
- 覆盖 `assertEntriesDoNotContainExactValues(...)` 对 serialized entry 中 raw bait string containment 的 case-sensitive detection，包含完整值和嵌入 larger value 的场景，并允许 case-different value。
- 本切片未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/integration/helpers/audit-log-test-helpers.test.ts` 通过，7 tests。
- `npm test` 通过，44 files / 344 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning 由 planner/code-architect subagents 完成；主窗口选择 tests-only shared audit-log helper coverage slice。
- Development 由 tdd-guide subagent 完成；主窗口修正 review 指出的测试语义命名不清问题。
- Initial code review 发现 HIGH：`assertEntriesDoNotContainExactValues(...)` 测试标题可能暗示 true exact structural value semantics，但 helper 实际锁定 raw bait string containment。已重命名测试并补充 embedded raw bait string case，明确当前行为。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 41. Admin reconcile failure audit canonical result test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 加强 `POST /api/admin/supplier-connector-sessions/reconcile-completion` unexpected service failure path 的 audit result canonical semantics 和 pool cleanup 覆盖。
- 保持现有 endpoint behavior、response contract 和 runtime code 不变。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/integration/api-admin-reconcile-completion-route.test.ts`。
- Failure audit metadata 类型和 guard 现在只接受 canonical `result: failed`，不再接受 legacy/fallback `failure`。
- Failure path audit collection 只收集 `admin_manual_completion_reconcile` + `failed` entries。
- 保留 strict failure audit schema、safe error code、canonical target connector session id 和 sensitive leak checks。
- Failure path 注入 dedicated `pool.end` mock，并断言 `pool.end()` 调用一次，锁定异常路径资源释放。
- 本切片未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts` 通过，11 tests。
- `npm test` 通过，44 files / 344 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning 由 planner/code-architect subagents 完成；主窗口选择更小的 tests-only completion reconcile failure audit parity slice。
- Development 由 tdd-guide subagent 完成；结果为 GREEN-on-current-runtime，无需生产代码变更。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 42. Admin health refresh route helper direct coverage

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 为 `admin-refresh-health-route-test-helpers.ts` 增加直接单元覆盖，锁定 audit entry guards、success response redaction helper 和 captured output stringify helper 行为。
- 保持现有 endpoint behavior、response contract 和 runtime code 不变。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 新增 `tests/integration/helpers/admin-refresh-health-route-test-helpers.test.ts`。
- 覆盖 unauthorized/rate_limited/invalid_request/service_failure audit entry guards 的 exact-key、canonical target id、wrong result/errorCode 和 extra-key rejection。
- 覆盖 success response envelope/redaction helper 会拒绝 leaked connector reference fields。
- 覆盖 `stringifyCapturedOutput(...)` 按 captured write call 顺序拼接输出。
- 本切片未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/integration/helpers/admin-refresh-health-route-test-helpers.test.ts` 通过，8 tests。
- `npm test` 通过，45 files / 352 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，RED 为 new test file 不存在，GREEN 后 targeted tests 通过。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 43. Admin reconcile rate-limit connector short-circuit test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 加强 `POST /api/admin/supplier-connector-sessions/reconcile-completion` unauthorized rate-limit path 的 short-circuit resource invariant 覆盖。
- 保持现有 endpoint behavior、response contract 和 runtime code 不变。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/integration/api-admin-reconcile-completion-route.test.ts`。
- Existing unauthorized repeated-request rate-limit test 现在额外断言不会创建 unavailable supplier connector。
- 同一 test 额外断言不会创建 CLIProxy sidecar connector。
- 保留既有 no DB pool/client allocation 和 no service-call assertions。
- 本切片未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts` 通过，11 tests。
- `npm test` 通过，45 files / 352 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，结果为 GREEN-on-current-runtime，无需生产代码变更。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 44. Admin manual route rate limiter shared test cases

状态：已完成，随本轮提交

批准 scope：

- Tests-only refactor / behavior-preserving consolidation。
- 合并 admin manual health refresh 与 completion reconcile route rate limiter unit tests 中重复的配置校验、window limit、stale eviction、oldest eviction 和 capacity update cases。
- 保持现有 runtime behavior、rate-limit thresholds/keys/semantics 和 production code 不变。
- 不改 production code、endpoint、route URL、auth model、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 新增 `tests/unit/helpers/admin-manual-rate-limiter-shared-cases.ts`。
- 更新 `tests/unit/admin-manual-health-refresh-rate-limiter.test.ts` 使用 shared cases，并保留 supplier account id key fixtures。
- 更新 `tests/unit/admin-manual-reconcile-rate-limiter.test.ts` 使用 shared cases，并保留 connector session id key fixtures。
- Shared cases 继续覆盖 invalid configuration、max requests within window、stale key eviction、oldest active key eviction 和 updating existing key at max capacity。
- 本切片未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/unit/admin-manual-health-refresh-rate-limiter.test.ts tests/unit/admin-manual-reconcile-rate-limiter.test.ts` 通过，24 tests。
- `npm test` 通过，45 files / 352 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，baseline targeted tests 与 refactor 后 targeted tests 均通过。
- 主窗口做了极小格式修正，补齐两个 test file 尾部换行。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 45. Admin manual request body UTF-8 length test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 加强 admin manual JSON request body parser 对 UTF-8 byte length 与 declared content-length 不一致场景的覆盖。
- 保持现有 parser behavior、endpoint behavior、response contract 和 runtime code 不变。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/unit/admin-manual-request-body.test.ts`。
- 新增 multibyte payload case：body 使用 `JSON.stringify('é')`，declared `content-length` 使用 JS string length，实际 UTF-8 byte length 更大。
- 断言 parser 返回 `{ ok: false }`，锁定 byte-length validation boundary。
- 本切片未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/unit/admin-manual-request-body.test.ts` 通过，14 tests。
- `npm test` 通过，45 files / 355 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，baseline targeted tests 13/13，通过后新增测试为 GREEN-on-current-runtime。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 46. Admin manual audit failure empty metadata test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 加强 admin manual audit event helper 对 audit failure fallback payload 的 optional metadata omission 覆盖。
- 保持现有 audit behavior、endpoint behavior、response contract 和 runtime code 不变。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/unit/admin-manual-audit-event.test.ts`。
- 新增 `omits empty optional metadata in audit failure payload`。
- 覆盖当 `targetConnectorSessionId`、`targetSupplierAccountId` 和 `errorCode` 为空字符串时，audit failure hook payload 只保留 safe required fields。
- 本切片未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/unit/admin-manual-audit-event.test.ts` 通过，6 tests。
- `npm test` 通过，45 files / 355 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，baseline targeted tests 5/5，通过后新增测试为 GREEN-on-current-runtime。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 47. Admin health refresh missing auth rate limiter short-circuit test

状态：已完成，随本轮提交

批准 scope：

- Tests-only hardening。
- 加强 admin manual health refresh handler 在 missing authorization path 的 short-circuit 覆盖。
- 保持现有 handler behavior、endpoint behavior、response contract 和 runtime code 不变。
- 不改 production code、endpoint、route URL、auth model、rate-limit thresholds/keys/semantics、audit implementation、service call、request/response schema、schema/data migration、scheduler、dashboard、streaming、cleanup/revoke、payment、deployment、package files 或行为语义。

完成回报：

- 更新 `tests/unit/admin-manual-health-refresh-handler.test.ts`。
- 新增 `does not invoke rate limiter when authorization is missing`。
- 断言 missing auth 返回 401 unauthorized envelope。
- 断言 missing auth 不调用 `shouldAllowManualHealthRefreshRequest(...)`，且不调用 `refreshHealthByAccountId(...)`。
- 本切片未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/unit/admin-manual-health-refresh-handler.test.ts` 通过，17 tests。
- `npm test` 通过，45 files / 355 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，baseline targeted tests 16/16，通过后新增测试为 GREEN-on-current-runtime。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 48. Connector secret alias redaction hardening

状态：已完成，随本轮提交

批准 scope：

- Security/consistency hardening。
- 扩展 connector secret redaction 对常见 alias key 的覆盖。
- 保持 connector public API、endpoint behavior、schema/data migration、streaming runtime、payment、deployment 和 package files 不变。

完成回报：

- 更新 `src/modules/connector/connector-safety.ts`。
- 将 `api_key`、`x-api-key`、`x_api_key`、`authorizationHeader`、`clientSecret`、`access_token`、`idToken` 纳入 exact secret-key redaction。
- 更新 `tests/unit/connector-safety.test.ts`，覆盖新增 alias，并锁定 `tokenizationStatus` 这类非 secret key 不被 broad matching 误伤。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/connector-boundary.test.ts tests/integration/supplier-connector-contract.test.ts` 通过，16 tests。
- `npm test` 通过，45 files / 360 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 在 worktree 中完成，后续 security MEDIUM finding 由 subagent 修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 49. Unavailable connector boundary parity coverage

状态：已完成，随本轮提交

批准 scope：

- Tests-only adapter parity hardening。
- 加强 unavailable supplier connector 在 unsupported operations 上的 contract parity 覆盖。
- 保持 runtime code、connector API、endpoint behavior、schema/data migration、streaming implementation、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/connector-boundary.test.ts`。
- 覆盖 unavailable connector 的 `completeConnection(...)`、`refreshHealth(...)` 均返回 `supplier_connector_not_configured` unavailable result。
- 覆盖 unavailable connector 的 streaming request 返回空 event stream。
- 扩展 financial-truth boundary examples，覆盖 `buyerDebit`、`supplierCredit`、`platformFee`、`walletBalance`。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/connector-boundary.test.ts tests/integration/supplier-connector-contract.test.ts` 通过，16 tests。
- `npm test` 通过，45 files / 360 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 在 worktree 中完成，后续 security MEDIUM finding 由 subagent 修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 50. Supplier connector contract streaming leak assertions

状态：已完成，随本轮提交

批准 scope：

- Tests-only contract hardening。
- 加强 mock supplier connector streaming contract 对 deterministic lifecycle 和 serialized secret leakage 的覆盖。
- 保持 runtime code、connector API、endpoint behavior、schema/data migration、streaming implementation、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/integration/supplier-connector-contract.test.ts`。
- 新增 repeated streaming attempts deterministic lifecycle 覆盖，锁定 repeated stream 返回一致 event sequence。
- 将 serialized secret leak assertion 抽成测试内 helper，同时检查 secret key names 和 `token=...` / `secret=...` / `api_key=...` / `authorization=...` 这类 value leaks。
- 新增 helper 自测，证明 benign key 下的 secret-looking payload 会被测试捕获。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/connector-boundary.test.ts tests/integration/supplier-connector-contract.test.ts` 通过，16 tests。
- `npm test` 通过，45 files / 360 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 在 worktree 中完成，typecheck 阻塞由 subagent 修复为 `stream: true as const`，后续 security MEDIUM finding 由 subagent 修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 51. Admin manual AggregateError service mapping

状态：已完成，随本轮提交

批准 scope：

- Admin manual service error mapping consistency hardening。
- 支持从 `AggregateError` 中识别既有 known safe service error message。
- 保持 endpoint behavior、route auth、response envelope、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `src/modules/admin/admin-manual-service-error-mapping.ts`。
- 新增 `findKnownErrorMessage(...)`，以 cursor-index queue 遍历 nested `AggregateError`，避免 `shift()` O(n²) 问题。
- 更新 `tests/unit/admin-manual-service-error-mapping.test.ts`，覆盖 completion reconcile 和 health refresh 的 flat/nested AggregateError known-error mapping。

验证：

- Targeted tests：`npm test -- tests/unit/admin-manual-service-error-mapping.test.ts tests/unit/connector-boundary.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，65 tests。
- `npm test` 通过，45 files / 367 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，TypeScript MEDIUM finding 由 subagent 修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 52. Connector boundary iterative traversal hardening

状态：已完成，随本轮提交

批准 scope：

- Connector boundary security/consistency hardening。
- 防止 deep/cyclic connector result payload 在 financial-truth boundary 检查中触发 recursion overflow。
- 保持 connector public API、endpoint behavior、schema/data migration、streaming runtime、payment、deployment 和 package files 不变。

完成回报：

- 更新 `src/modules/connector/connector-boundary.ts`。
- 将 recursive traversal 改为 explicit stack + visited object set，保持 existing allowlist enforcement。
- 更新 `tests/unit/connector-boundary.test.ts`，覆盖 12,000 层 nested allowed payload 和 cyclic allowed payload 不触发 recursion overflow。

验证：

- Targeted tests：`npm test -- tests/unit/admin-manual-service-error-mapping.test.ts tests/unit/connector-boundary.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，65 tests。
- `npm test` 通过，45 files / 367 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 在 worktree 中完成，RED 覆盖 RangeError recursion overflow，GREEN 后合入主工作树。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 53. CLIProxy allowlist default port parity

状态：已完成，随本轮提交

批准 scope：

- CLIProxy sidecar connector allowlist consistency hardening。
- 让 default HTTP/HTTPS ports 在 allowlist entry 与 returned authorization URL 之间等价匹配。
- 保持 connector public API、endpoint behavior、schema/data migration、streaming runtime、payment、deployment 和 package files 不变。

完成回报：

- 更新 `src/modules/connector/cliproxy-sidecar-connector.ts`。
- 新增 allowlist port normalization：`https:443` 与 omitted port 等价，`http:80` 与 omitted port 等价。
- 更新 `tests/unit/cliproxy-sidecar-connector.test.ts`，覆盖 explicit/omitted HTTPS 443 等价、trailing slash pathPrefix normalization，以及 empty allowlist fail-closed。

验证：

- Targeted tests：`npm test -- tests/unit/admin-manual-service-error-mapping.test.ts tests/unit/connector-boundary.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，65 tests。
- `npm test` 通过，45 files / 367 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，RED 覆盖 explicit HTTPS 443 与 omitted port mismatch，GREEN 后合入主工作树。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 54. CLIProxy refresh health safeMessage redaction

状态：已完成，随本轮提交

批准 scope：

- CLIProxy sidecar connector health payload security/consistency hardening。
- Scrub secret-looking key/value pairs from sidecar-provided `safeMessage` before returning serialized connector results。
- 保持 connector public API、endpoint behavior、schema/data migration、streaming runtime、payment、deployment 和 package files 不变。

完成回报：

- 更新 `src/modules/connector/connector-safety.ts`，新增 `scrubSafeConnectorMessage(...)`，覆盖 token/secret/api key/authorization/cookie 等 key-value、quoted、JSON-ish、Bearer forms。
- 扩展 `redactConnectorSecrets(...)` structured secret aliases，覆盖 `refresh_token`、`client_secret`、`id_token`、`xApiKey` 等 variants，同时保持 `tokenizationStatus` 不被误红action。
- 更新 `src/modules/connector/cliproxy-sidecar-connector.ts`，在 `refreshHealth(...)` 返回前 scrub `safeMessage`。
- 更新 `tests/unit/connector-safety.test.ts`、`tests/unit/cliproxy-sidecar-connector.test.ts` 和 `tests/integration/supplier-connector-contract.test.ts`，覆盖 serialized output 不泄漏 raw secret-looking values。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/integration/supplier-connector-contract.test.ts tests/unit/admin-manual-service-error-mapping.test.ts tests/unit/connector-boundary.test.ts` 通过，84 tests。
- `npm test` 通过，45 files / 373 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，RED 覆盖 raw safeMessage secret-looking values 泄漏，GREEN 后进入 review gate。
- Security review 曾指出 safeMessage scrub coverage 不完整；后续由 subagent 扩展 regex 与测试覆盖 `apiKey`、`xApiKey`、`authorizationHeader`、`cookie`、snake-case aliases、quoted/JSON-ish/Bearer forms。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 55. Admin manual Error.cause service mapping

状态：已完成，随本轮提交

批准 scope：

- Admin manual supplier connector operation error mapping consistency hardening。
- 在不泄漏 raw upstream/sidecar error message 的前提下识别 `Error.cause` chain 中的 known internal service errors。
- 保持 endpoint 权限边界、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `src/modules/admin/admin-manual-service-error-mapping.ts`。
- `findKnownErrorMessage(...)` 现在遍历 `AggregateError.errors` 与 `Error.cause`，并使用 visited set 防止 cyclic causes 重复处理。
- 更新 `tests/unit/admin-manual-service-error-mapping.test.ts`，覆盖 nested `Error.cause` chain 和 `AggregateError` cause chain 中的 known error mapping。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/integration/supplier-connector-contract.test.ts tests/unit/admin-manual-service-error-mapping.test.ts tests/unit/connector-boundary.test.ts` 通过，84 tests。
- `npm test` 通过，45 files / 373 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，RED 覆盖 known service error only in cause chain 被 generic 502 吞掉，GREEN 后进入 review gate。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 56. Unavailable supplier connector immutability parity

状态：已完成，随本轮提交

批准 scope：

- Supplier connector unavailable adapter parity/test hardening。
- 锁定 unavailable result 的 stable shared reference 和 frozen immutable shape，防止 future mutation side effects。
- 保持 runtime source behavior、connector public API、endpoint behavior、schema/data migration、streaming runtime、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/connector-boundary.test.ts`。
- 新增 repeated `startConnection(...)`、`completeConnection(...)`、`refreshHealth(...)` 返回同一 frozen unavailable result 的断言。
- 新增 mutation attempt 不影响后续 unavailable result shape 的断言。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/integration/supplier-connector-contract.test.ts tests/unit/admin-manual-service-error-mapping.test.ts tests/unit/connector-boundary.test.ts` 通过，84 tests。
- `npm test` 通过，45 files / 373 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成。当前 runtime 已满足 immutable/stable unavailable result contract，因此该 slice 为 tests-only hardening。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 57. Connector boundary nested financial-truth coverage

状态：已完成，随本轮提交

批准 scope：

- Supplier connector boundary tests-only hardening。
- 覆盖 marketplace financial-truth keys 在 allowlisted nested object/array connector payload 中仍会被拒绝。
- 保持 runtime source behavior、connector public API、endpoint behavior、schema/data migration、streaming runtime、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/connector-boundary.test.ts`。
- 新增 nested `usage`、`messages`、`supportedModels` 路径下拒绝 `ledgerEntryId`、`amount`、`buyerDebit`、`supplierCredit`、`platformFee`、`walletBalance` 的断言。
- 新增无 forbidden financial keys 的 nested arrays allow-case，避免 boundary 过度拒绝合法 connector payload shape。
- Review 曾指出测试 wrapper keys 可能未在 allowlist、导致误通过；已由 subagent 修正为只使用 allowlisted wrapper/container keys。

验证：

- Targeted tests：`npm test -- tests/unit/connector-boundary.test.ts` 通过，10 tests。
- `npm test` 通过，45 files / 376 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 manager-only single-slice flow；slice 由独立 dev/TDD agent 完成，主窗口只验收 diff/checks/review/commit。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；其 lint 环境缺失由主窗口 `npm run lint` 通过补足验证。

### 58. Supplier account safe completion view coverage

状态：已完成，随本轮提交

批准 scope：

- Supplier account operations tests-only safety coverage。
- 覆盖 successful `completeConnection(...)` 返回的 account view 不泄漏 connector-private refs 或 raw credential values。
- 保持 runtime source behavior、connector public API、endpoint behavior、schema/data migration、streaming runtime、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/supplier-service.test.ts`。
- 新增 successful completion account view 断言，覆盖 serialized output 不包含 `connectorAccountRef`、`encryptedCredentialRef`、`connectorSessionRef`、`connectorSessionId`、completion reservation token、private connector account ref、raw credential value。
- 使用 explicit forbidden token loop 替代 brittle large regex，保持测试可维护性。
- 覆盖返回 account view frozen 且 repeated completion 返回 fresh object view。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/integration/supplier-connector-contract.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，99 tests。
- `npm test` 通过，45 files / 379 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- Review 曾指出 raw secret regex brittle；已由 subagent 改为 token list assertions。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 59. Mock connector completion idempotency contract coverage

状态：已完成，随本轮提交

批准 scope：

- Supplier connector contract tests-only parity/safety coverage。
- 覆盖 mock connector `completeConnection(...)` 在同一 supplier scope 下按 `connectorSessionRef` deterministic/idempotent，且 serialized contract output 不泄漏 secrets。
- 保持 runtime source behavior、connector public API、endpoint behavior、schema/data migration、streaming runtime、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/integration/supplier-connector-contract.test.ts`。
- 新增 repeated `completeConnection(...)` contract test，限定 same `supplierUserId`、provider、`connectorSessionRef` scope。
- 复用 `assertNoSerializedSecretLeak(...)` 检查 repeated completion aggregate serialization。
- Review 曾指出跨 supplierUserId idempotency assertion 可能正常化 cross-tenant replay；已移除 cross-caller equality expectation。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/integration/supplier-connector-contract.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，99 tests。
- `npm test` 通过，45 files / 379 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 60. CLIProxy completeConnection request body parity coverage

状态：已完成，随本轮提交

批准 scope：

- CLIProxy sidecar connector tests-only adapter parity/security coverage。
- 覆盖 `completeConnection(...)` 在 bearer token 配置前后保持 JSON request body shape，同时注入 expected JSON headers 和 authorization header。
- 保持 runtime source behavior、connector public API、endpoint behavior、schema/data migration、streaming runtime、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/cliproxy-sidecar-connector.test.ts`。
- 新增 focused `completeConnection(...)` request parity test：无 bearer 和有 bearer 情况都保持 parsed JSON body shape。
- 断言 JSON headers 仍包含 `accept: application/json` 和 `content-type: application/json`，bearer config 只增加 expected `authorization` header。
- Review 曾指出初版 table-driven test 过度重复、raw JSON string equality brittle、mock calls double-cast 绕过类型安全；已由 subagent 收敛为 focused test，改用 parsed object assertion 和 typed `vi.fn`。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/integration/supplier-connector-contract.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，99 tests。
- `npm test` 通过，45 files / 379 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 61. Mock supplier connector account-operation parity coverage

状态：已完成，随本轮提交

批准 scope：

- Mock supplier connector tests-only adapter parity coverage。
- 覆盖 mock `startConnection(...)`、`completeConnection(...)`、`refreshHealth(...)` 的 safe deterministic shapes 和 immutable results。
- 保持 runtime source behavior、connector public API、endpoint behavior、schema/data migration、streaming runtime、payment、deployment 和 package files 不变。

完成回报：

- 新增 `tests/unit/mock-supplier-connector.test.ts`。
- 覆盖 `startConnection(...)` 从 input 生成 deterministic mock session ref，并返回 frozen result。
- 覆盖 `completeConnection(...)` 返回 deterministic mock account/credential refs，不泄漏 supplier user request internals，并返回 frozen result。
- 覆盖 `refreshHealth(...)` 接受 request 但不泄漏 supplier account / connector account request internals，且 nested `supportedModels` 为 frozen array。
- 覆盖 repeated account operation 返回 equal-but-distinct frozen objects，避免 shared mutable result side effects。

验证：

- Targeted tests：`npm test -- tests/unit/mock-supplier-connector.test.ts tests/unit/admin-manual-request-body.test.ts tests/unit/admin-manual-service-error-mapping.test.ts` 通过，35 tests。
- `npm test` 通过，46 files / 390 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 62. Admin manual request parser boundary coverage

状态：已完成，随本轮提交

批准 scope：

- Admin manual JSON request body parser tests-only boundary coverage。
- 覆盖 `content-length` mismatch、strict object schema empty body、uppercase UUID value、wrong-case key 和 invalid UUID field inputs。
- 保持 runtime source behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/admin-manual-request-body.test.ts`。
- 覆盖 declared content length 小于、大于、为 0、以及 UTF-8 byte length 大于 string length 时均返回 generic `{ ok: false }`。
- 为 negative parser cases 增加 valid control，避免测试因非目标原因通过。
- 覆盖 strict object schema 拒绝 empty body，同时 UUID field schema 接受 uppercase UUID letters。
- 覆盖 missing、non-string、wrong-case key、empty、non-UUID 和 trailing-space UUID field values 均被拒绝。

验证：

- Targeted tests：`npm test -- tests/unit/mock-supplier-connector.test.ts tests/unit/admin-manual-request-body.test.ts tests/unit/admin-manual-service-error-mapping.test.ts` 通过，35 tests。
- `npm test` 通过，46 files / 390 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- Review 曾指出初版 negative tests 只断言 `{ ok: false }`，可能 pass for wrong reason；已由 subagent 增加 same-test valid controls。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 63. Admin manual service error mapping generic raw-token coverage

状态：已完成，随本轮提交

批准 scope：

- Admin manual service error mapping tests-only safety coverage。
- 覆盖 unknown raw sidecar/token-like thrown values、nested known errors、non-Error thrown values 和 cyclic error structures 的 safe mapping behavior。
- 保持 runtime source behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/admin-manual-service-error-mapping.test.ts`。
- 覆盖 unknown raw/token-like `Error`、`cause`、`AggregateError`、string、plain object、number、null、undefined 均映射为 generic `supplier_connector_operation_failed`。
- 覆盖 known service errors nested under mixed unknown causes/aggregates 时仍映射为对应 404 known error。
- 覆盖 cyclic `cause` 和 aggregate structures 不 hang，并在可达 known health error 时仍返回 expected known mapping。
- Review 曾指出初版 test name 使用 “redacts” 但断言实际验证 generic mapping；已重命名为准确的 mapping 行为描述。

验证：

- Targeted tests：`npm test -- tests/unit/mock-supplier-connector.test.ts tests/unit/admin-manual-request-body.test.ts tests/unit/admin-manual-service-error-mapping.test.ts` 通过，35 tests。
- `npm test` 通过，46 files / 390 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 64. Supplier account list view safety coverage

状态：已完成，随本轮提交

批准 scope：

- Supplier service tests-only account list view safety coverage。
- 覆盖 `SupplierService.listAccountViews(...)` 使用 caller supplier user id 查询 repository，并将多个 supplier account records 映射为 safe immutable account views。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/supplier-service.test.ts`。
- 新增 `listAccountViews(...)` multi-account safe view test。
- 断言 repository `listSupplierAccountsByUserId(...)` 使用传入的 supplier user id。
- 断言 serialized account views 不包含 connector-private keys/values：`connectorAccountRef`、`encryptedCredentialRef`、`connectorSessionId`、`completionReservationToken`、raw sidecar refs、raw credential refs、reservation tokens 和 `kms://` credential prefixes。
- 断言返回的每个 account view 为 frozen object。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts` 通过，38 tests。
- `npm test` 通过，46 files / 391 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮为 manager-only 单 slice；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- RED before GREEN 未观察到：新增测试首次运行即通过，说明现有行为已满足约束。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 65. Mock supplier connector repeated operation immutability coverage

状态：已完成，随本轮提交

批准 scope：

- Mock supplier connector tests-only account-operation immutability parity coverage。
- 扩展 repeated account operations 覆盖 `startConnection(...)`、`completeConnection(...)`、`refreshHealth(...)` 都返回 equal-but-distinct immutable results。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/mock-supplier-connector.test.ts`。
- 覆盖 repeated `completeConnection(...)` 与 `refreshHealth(...)` 和已有 repeated `startConnection(...)` 一致：结果 value-equal 但 object reference 不共享。
- 覆盖 repeated `refreshHealth(...)` 的 nested `supportedModels` arrays 均 frozen，且 array reference 不共享。

验证：

- Targeted tests：`npm test -- tests/unit/mock-supplier-connector.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts` 通过，99 tests。
- `npm test` 通过，46 files / 394 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- RED before GREEN 未观察到：新增测试首次运行即通过，说明现有行为已满足约束。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 66. CLIProxy refreshHealth supportedModels immutability coverage

状态：已完成，随本轮提交

批准 scope：

- CLIProxy sidecar connector tests-only refresh health response copy/default immutability coverage。
- 覆盖 `refreshHealth(...)` 在 sidecar response 省略 `supportedModels` 时返回 frozen empty array，以及 sidecar 返回 array 时 connector copy/freeze 后不受原 fixture 后续 mutation 影响。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/cliproxy-sidecar-connector.test.ts`。
- 新增 omitted `supportedModels` default frozen `[]` coverage。
- 新增 source response fixture mutation 后 result `supportedModels` 不变的 copy/freeze coverage。
- Review 曾指出初版 `JSON.parse` global spy cleanup 不是 exception-safe；已由 subagent 改为 `try/finally` restore。

验证：

- Targeted tests：`npm test -- tests/unit/mock-supplier-connector.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts` 通过，99 tests。
- `npm test` 通过，46 files / 394 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- RED before GREEN 未观察到：新增测试首次运行即通过，说明现有行为已满足约束。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 67. SupplierService refreshHealth safe checked-result coverage

状态：已完成，随本轮提交

批准 scope：

- Supplier service tests-only user-scoped refresh health checked-result safety coverage。
- 覆盖 `SupplierService.refreshHealth(...)` 返回 safe immutable checked result，copy/freeze `supportedModels`，保留安全公开字段，并避免序列化泄漏 connector-private refs / credential refs。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/supplier-service.test.ts`。
- 新增 user-scoped `refreshHealth(...)` checked-result test。
- 覆盖 connector refresh request 从 repository 派生 safe connector inputs，且 returned result 为 frozen object。
- 覆盖 returned `supportedModels` copy/freeze 后不受 connector fixture array 后续 mutation 影响。
- 断言 serialized result 不包含 `connectorAccountRef`、`encryptedCredentialRef`、`credentialRef`、raw connector refs 或 `kms://` credential values。

验证：

- Targeted tests：`npm test -- tests/unit/mock-supplier-connector.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts` 通过，99 tests。
- `npm test` 通过，46 files / 394 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- RED before GREEN 未观察到：新增测试首次运行即通过，说明现有行为已满足约束。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 68. Supplier account list view array immutability coverage

状态：已完成，随本轮提交

批准 scope：

- Supplier service account list view array immutability coverage。
- 覆盖 `SupplierService.listAccountViews(...)` 返回 frozen array wrapper，而不只是 frozen account view objects。
- 保持 connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/supplier-service.test.ts`。
- 更新 `src/modules/suppliers/supplier-service.ts`，对 `accounts.map(toSupplierAccountView)` 结果执行 `Object.freeze(...)`。
- TDD RED 已观察到：新增 `Object.isFrozen(views)` 断言先失败，显示返回 array wrapper 未冻结。
- GREEN 后 `listAccountViews(...)` 返回的 array wrapper 和每个 account view 均为 immutable/frozen。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，98 tests。
- `npm test` 通过，46 files / 397 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 69. CLIProxy refreshHealth failure no-leak coverage

状态：已完成，随本轮提交

批准 scope：

- CLIProxy sidecar connector tests-only refresh health failure/no-leak coverage。
- 覆盖 `refreshHealth(...)` 对 non-2xx raw response、invalid JSON response、schema mismatch response 均抛出 generic failure，且 error surface 不泄漏 token/account refs/raw secret-like content。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/cliproxy-sidecar-connector.test.ts`。
- 新增 `refreshHealth(...)` failure/no-leak table coverage：non-2xx token-like raw response、invalid JSON response、schema mismatch response。
- 断言 thrown message 精确为 `cliproxy_sidecar_refresh_health_failed`。
- 断言 serialized thrown error 不包含 `raw-secret`、raw account ref、request connector account ref、sidecar bearer token、token-like key/value、`connectorAccountRef=` 或 `kms://`。
- 断言失败路径不 retry，`fetch` 只调用一次。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，98 tests。
- `npm test` 通过，46 files / 397 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- RED before GREEN 未观察到：新增测试首次运行即通过，说明现有 behavior 已满足 generic/no-leak 约束。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 70. Manual refresh account view adversarial output redaction coverage

状态：已完成，随本轮提交

批准 scope：

- Supplier service tests-only manual refresh safe account view redaction coverage。
- 覆盖 `SupplierService.refreshHealthByAccountId(...)` 在 repository update output 含 adversarial sensitive fields 时，仍只返回 safe `SupplierAccountView`。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/supplier-service.test.ts`。
- 新增 manual refresh success response redaction test。
- 模拟 repository `updateSupplierHealth(...)` 返回包含 `connectorAccountRef`、`encryptedCredentialRef`、`connectorSessionId`、reservation-like values、raw sidecar refs、raw credential refs 和 `kms://` bait 的 adversarial record。
- 断言 returned `result.account` 只暴露 safe account view fields，不序列化泄漏 sensitive keys 或 raw sensitive values。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts` 通过，40 tests。
- `npm test` 通过，46 files / 398 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮为 manager-only 单 slice；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- RED before GREEN 未观察到：新增测试首次运行即通过，说明现有 safe-view mapping 已满足约束。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 71. CLIProxy startConnection contract and failure no-leak coverage

状态：已完成，随本轮提交

批准 scope：

- CLIProxy sidecar connector tests-only startConnection response contract/failure no-leak coverage。
- 覆盖 `startConnection(...)` 对 malformed sidecar response 和 raw failure body 均 fail closed，且 error surface 不泄漏 token/session refs/raw sidecar content。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/cliproxy-sidecar-connector.test.ts`。
- 新增 malformed `startConnection(...)` contract table coverage：empty `connectorSessionRef`、invalid `expiresAt`、unexpected response key。
- 新增 raw sidecar failure no-leak coverage，断言 thrown message 精确为 `cliproxy_sidecar_start_failed`。
- 断言 serialized thrown error 不包含 raw secret、raw session ref、sidecar bearer token、token-like key/value、`connectorSessionRef=` 或 `expiresAt=`。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts tests/unit/mock-supplier-connector.test.ts` 通过，109 tests。
- `npm test` 通过，46 files / 404 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- Scoped grep：`as never` 在本轮 scoped files 中无残留。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- RED before GREEN 未观察到：新增测试首次运行即通过，说明现有 adapter behavior 已满足 strict contract/no-leak 约束。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 72. Supplier manual refresh unavailable state preservation coverage

状态：已完成，随本轮提交

批准 scope：

- Supplier service tests-only manual health refresh unavailable connector state-preservation/redaction coverage。
- 覆盖 `SupplierService.refreshHealthByAccountId(...)` 在 connector 返回 typed unavailable 时，error update 保留既有 token refresh/cooldown state，且对外错误保持 generic。
- 顺手修复同文件既有 unavailable connector tests 的 unsafe `as never` test casts，保持 typed connector reason contract。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/supplier-service.test.ts`。
- 新增 manual refresh unavailable connector test：捕获 `updateSupplierHealth(...)` input，验证 `status: 'error'`、`healthState: 'unhealthy'`、`expectedStatus: 'health_checking'`，并保留 previous `lastTokenRefreshAt` / `cooldownUntil`。
- 断言 `refreshHealthByAccountId(...)` 抛出 `supplier_connector_operation_failed`，且不暴露 raw token/ref/sidecar wording。
- 将同文件既有 unavailable connector tests 中 `supplier_connector_not_configured token=raw-secret` unsafe casts 替换为 typed `supplier_connector_not_configured` reason。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts tests/unit/mock-supplier-connector.test.ts` 通过，109 tests。
- `npm test` 通过，46 files / 404 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- Scoped grep：`as never` 在本轮 scoped files 中无残留。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- 初次 TypeScript review 发现 unsafe `as never` cast；已由 dev/TDD subagent 最小修复，并重新通过 targeted/full/typecheck/lint 与三类复审。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 73. Mock supplier connector stream event defensive-copy coverage

状态：已完成，随本轮提交

批准 scope：

- Mock supplier connector minimal runtime/test slice for configured stream event defensive copying。
- 覆盖 `createMockSupplierConnector({ streamEvents })` 在 connector 创建后不受 caller-owned array/object mutation 影响。
- 保持 connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/mock-supplier-connector.test.ts`。
- 新增 `executeStreamingRequest(...)` configured stream events defensive-copy test：创建 connector 后修改原始 event object 并 push 新 event，断言 emitted events 仍为创建时 snapshot。
- 更新 `src/modules/connector/mock-supplier-connector.ts`，在 connector 创建时 clone/freeze stream event array 与每个 event object。
- 断言 emitted event object 不复用 caller-owned configured event object，且 emitted event object frozen。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts tests/unit/mock-supplier-connector.test.ts` 通过，109 tests。
- `npm test` 通过，46 files / 404 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- Scoped grep：`as never` 在本轮 scoped files 中无残留。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- RED before GREEN 已观察到：新增 defensive-copy test 初次失败，因为 post-construction mutation 会泄漏到 emitted stream events；实现 clone/freeze 后通过。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 74. CLIProxy refreshHealth request minimization coverage

状态：已完成，随本轮提交

批准 scope：

- CLIProxy sidecar connector tests-only refreshHealth request minimization coverage。
- 覆盖 `refreshHealth(...)` 即使 caller-owned request object 含 extra credential/token-like fields，也只向 sidecar 发送 approved request fields。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/cliproxy-sidecar-connector.test.ts`。
- 新增 refreshHealth request minimization test：构造类型安全的 request intersection，额外包含 `encryptedCredentialRef`、`bearerToken`、`accessToken` sentinel fields。
- 断言 sidecar request body 只包含 `supplierAccountId`、`provider`、`connectorAccountRef`。
- 修复初次验收中发现的 fetch mock tuple inference typecheck 问题，并移除 unsafe double cast review finding。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts tests/unit/mock-supplier-connector.test.ts` 通过，110 tests。
- `npm test` 通过，46 files / 405 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- RED before GREEN 未观察到：新增 test 首次通过，说明现有 adapter 已只发送 approved fields。
- TypeScript review 初次发现 unsafe double cast；已由 dev/TDD subagent 用 typed intersection 最小修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 75. Mock supplier connector account-operation request immutability coverage

状态：已完成，随本轮提交

批准 scope：

- Mock supplier connector tests-only account-operation caller-owned request immutability coverage。
- 覆盖 `startConnection(...)`、`completeConnection(...)`、`refreshHealth(...)` 不 mutate caller-owned request objects，同时继续验证 repeated outputs fresh/frozen。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/mock-supplier-connector.test.ts`。
- 将 repeated account operations test 扩展为 request immutability assertion：调用前 snapshot request objects，调用后断言 request objects 未变化。
- 保留既有 fresh object / frozen output / supportedModels frozen and distinct assertions。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts tests/unit/mock-supplier-connector.test.ts` 通过，110 tests。
- `npm test` 通过，46 files / 405 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- RED before GREEN 未观察到：新增/强化测试首次通过，说明现有 mock account operations 不 mutate caller-owned requests。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 76. Supplier manual refresh connector-call guard redaction coverage

状态：已完成，随本轮提交

批准 scope：

- Supplier service tests-only manual health refresh connector-call guard and safe failure coverage。
- 覆盖 `SupplierService.refreshHealthByAccountId(...)` 在 account missing / non-refreshable state 时不调用 connector，并保持 failure surface 不泄漏 connector refs/credential refs。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/supplier-service.test.ts`。
- 强化 missing account manual refresh test：捕获 rejection，断言 connector 未调用，error message 为 `supplier_account_not_found`，serialized error 不含 connector/credential refs。
- 强化 disabled account manual refresh test：在 repository record 中放入 private connector/credential refs，断言 connector 未调用，error message 为 `invalid_supplier_status_transition`，serialized error 不含 private values。
- 新增 `serializeRejectionForRedactionAssertions(...)` test helper，显式包含 Error `name`、`message`、`stack`、`cause` 和 enumerable props，避免 redaction assertion 因 `JSON.stringify(Error)` 返回 `{}` 而误通过。
- 将 realistic `sk-live`-looking test sentinel 替换为 clearly fake non-secret fixture，避免 secret scanner/DLP noise。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts tests/unit/mock-supplier-connector.test.ts` 通过，110 tests。
- `npm test` 通过，46 files / 405 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- Initial review 发现 two MEDIUM：`JSON.stringify(Error)` redaction false-confidence 和 realistic secret-like fixture；均已由 subagents 最小修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 77. CLIProxy completeConnection request minimization coverage

状态：已完成，随本轮提交

批准 scope：

- CLIProxy sidecar connector tests-only completeConnection request minimization coverage。
- 覆盖 `completeConnection(...)` 即使 caller-owned request object 含 extra credential/token/internal metadata fields，也只向 sidecar 发送 approved completion request fields。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/cliproxy-sidecar-connector.test.ts`。
- 新增 completeConnection request minimization test：构造类型安全的 request intersection，额外包含 connector account/credential/account label、token/secret-like fields、reservation/session/internal DB metadata fields。
- 断言 sidecar request body 精确等于 `supplierUserId`、`provider`、`connectorSessionRef`，并显式断言 extra fields 未发送。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts` 通过，65 tests。
- `npm test` 通过，46 files / 406 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮为 manager-only 单 slice；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- RED before GREEN 未观察到：新增 test 首次通过，说明现有 adapter 已只发送 approved completion fields。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 78. Supplier account view projection internal-leakage coverage

状态：已完成，随本轮提交

批准 scope：

- Supplier service tests-only account view projection safety coverage。
- 覆盖 `listAccountViews(...)` 返回 fresh/frozen snapshots，且不会暴露 provider credential raw fields 或 repository-only internal metadata。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/supplier-service.test.ts`。
- 新增 `listAccountViews returns fresh frozen snapshots without leaking provider credential internals` 单测。
- 使用 test-only extended type + `satisfies` 构造含 provider/internal extra fields 的 repository record，避免 unsafe assertion。
- 使用 immutable source snapshots 验证多次 projection 返回 fresh frozen view arrays/items，且 serialized views 不含 provider credential/internal field names 或 fixture values。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/unavailable-supplier-connector.test.ts` 通过，44 tests。
- `npm test` 通过，47 files / 409 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- Initial TypeScript review 发现 HIGH：test fixture 使用 unsafe assertion；已由 subagent 最小修复为 test-only type + `satisfies`。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 79. Unavailable supplier connector account-operation parity coverage

状态：已完成，随本轮提交

批准 scope：

- Unavailable supplier connector tests-only account-operation parity and safety coverage。
- 覆盖 unavailable connector 的 `startConnection(...)`、`completeConnection(...)`、`refreshHealth(...)` 和 `executeStreamingRequest(...)` 安全行为。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 新增 `tests/unit/unavailable-supplier-connector.test.ts`。
- 覆盖 account operations 返回 frozen safe unavailable shape，只包含 `status` 和 `reason`。
- 断言 caller-owned requests 不被 mutate，且 unavailable results/events 不泄漏 supplier/account/session/connector request internals。
- 覆盖 unavailable streaming request 不 emit events，并保持 caller-owned streaming request 不变。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/unavailable-supplier-connector.test.ts` 通过，44 tests。
- `npm test` 通过，47 files / 409 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- RED before GREEN 未观察到：新增 tests 首次通过，说明 existing unavailable connector 已满足 safe unavailable parity。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 80. CLIProxy startConnection request minimization coverage

状态：已完成，随本轮提交

批准 scope：

- CLIProxy sidecar connector tests-only startConnection request minimization and caller-owned request immutability coverage。
- 覆盖 `startConnection(...)` 即使 caller-owned request object 含 extra credential/token/internal fields，也只向 sidecar 发送 approved start request fields。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/cliproxy-sidecar-connector.test.ts`。
- 新增 `sends only approved startConnection request fields and does not mutate caller-owned request` 单测。
- 使用 typed intersection + frozen caller-owned request，断言 sidecar request body 精确等于 `supplierUserId` 和 `provider`，且不包含 credential/token/internal extras。
- 断言 caller-owned request 保持不变。

验证：

- Targeted/modified unit tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts` 通过，111 tests。
- `npm test` 通过，47 files / 413 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- RED before GREEN 未观察到：新增 test 首次通过，说明 existing CLIProxy adapter 已满足 start request minimization。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 81. Supplier service startConnection safe projection and guard ordering

状态：已完成，随本轮提交

批准 scope：

- Supplier service startConnection safe projection, redaction, and connector contract guard ordering coverage。
- 覆盖 `startConnection(...)` 面对 connector result adversarial extra fields 时，仅 persist/return approved started-session fields。
- 覆盖 connector start errors 保持 generic redacted failure surface。
- 保持 endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `src/modules/suppliers/supplier-service.ts` 和 `tests/unit/supplier-service.test.ts`。
- 新增 `toStartedConnectionView(...)`，对 started connector result 做 safe projection 后再持久化和返回。
- 保持 `assertConnectorResultHasNoFinancialTruth(result)` 在 raw connector result 上先执行，避免 projection 掩盖 connector contract violation。
- 新增 adversarial extra connector fields test，断言 persisted session input 和 returned result 不含 connector account/credential refs。
- 新增 financial-truth rejection test，断言 raw connector result 含 `amount` 时仍被拒绝。
- 新增 connector start error redaction test，断言 Error serialization 不泄漏 connector account/credential refs 或 `kms://`/secret-like fixture。

验证：

- Targeted/modified unit tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts` 通过，111 tests。
- `npm test` 通过，47 files / 413 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮使用 parallel dev fan-out；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- RED before GREEN 已确认：adversarial extra fields test 初始失败于 `connector_result_contains_marketplace_financial_truth`，随后通过最小 runtime projection 修复。
- Initial code review 发现 MEDIUM：financial-truth guard 一度运行在 projected result 上；已由 subagent 修复为先检查 raw result，并新增 `amount` rejection test。
- Security review 曾提出 `refreshHealthByAccountId(...)` 条件性 IDOR HIGH；二次 trace 验证当前仅 admin manual route 可达，且 route 经 `verifyAdminRouteAuthorization(...)` / `ADMIN_TRIGGER_TOKEN` 保护，不是当前 slice regression；若未来暴露给 supplier/public endpoint，需先做权限边界决策。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 82. Supplier user-scoped refresh cross-tenant denial coverage

状态：已完成，随本轮提交

批准 scope：

- Supplier service tests-only user-scoped health refresh tenant-boundary coverage。
- 覆盖 `refreshHealth({ supplierUserId, supplierAccountId })` 在 account 属于其他 supplier user 时，返回 generic denial 且不触发 connector/repository side effects。
- 保持 runtime source behavior、connector public API、endpoint behavior、endpoint permission boundary、schema/data migration、payment、deployment 和 package files 不变。

完成回报：

- 更新 `tests/unit/supplier-service.test.ts`。
- 加固 cross-tenant ownership denial test：repository 返回含 private connector/credential refs 的 other-supplier account 时，service 仍以 `supplier_account_not_found` 拒绝。
- 断言 `connector.refreshHealth(...)`、`repository.markSupplierHealthChecking(...)`、`repository.updateSupplierHealth(...)` 均未调用。
- 断言 serialized rejection 不包含 `connectorAccountRef`、`encryptedCredentialRef`、private sidecar ref 或 `kms://` credential ref。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts` 通过，45 tests。
- `npm test` 通过，47 files / 413 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮为 manager-only 单 slice；该 slice 由独立 dev/TDD agent 完成，主窗口统一验收。
- RED before GREEN 未观察到：加固后的 test 首次通过，说明 existing service 已满足 cross-tenant no-side-effect denial invariant。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 83. CLIProxy refreshHealth timestamp schema hardening

本轮 scope：

- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：补齐 CLIProxy sidecar `refreshHealth` response schema 的 timestamp validation 覆盖，确保 adapter 对 malformed health timestamp fail closed。

完成回报：

- 在 malformed refresh-health schema table 中新增 `lastTokenRefreshAt: 'not-a-timestamp'` case。
- 新增 `cooldownUntil: 'not-a-timestamp'` case。
- 保持 tests-only slice；现有实现已拒绝 malformed timestamp，无需 runtime 修改。

### 84. Supplier user-scoped refresh failure ordering/redaction coverage

本轮 scope：

- 文件：`tests/unit/supplier-service.test.ts`
- 目标：加固 supplier user-scoped `refreshHealth` 在 connector throw/unavailable 时的 generic failure、redaction 和 safe health-update ordering 覆盖。

完成回报：

- 新增 `test.each(['throws', 'unavailable'])` 覆盖 connector throw 与 unavailable 两类失败路径。
- 断言 lifecycle ordering 保持为：mark active → connector refresh → update `health_checking` to `error`。
- 断言 error update 保留先前 `lastTokenRefreshAt` / `cooldownUntil`，且返回 generic `supplier_connector_operation_failed`。
- 加固 serialized rejection redaction：不泄漏 `connectorAccountRef`、`encryptedCredentialRef`、private sidecar ref、`kms://` credential ref 或 fake credential sentinel。
- 修复 review finding：thrown error 使用同一个 `privateEncryptedCredentialRef` sentinel，避免 false-confidence redaction assertion。
- 修复 TypeScript review finding：`updateInputs` typing 从 `SupplierRepository['updateSupplierHealth']` input 派生，避免宽泛 `string` 状态字段。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts` 通过，2 files / 115 tests。
- `npm test` 通过，47 files / 417 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮为 manager-only parallel fan-out；两个 tests-only slices 由 dev/TDD subagents 完成，主窗口统一验收。
- RED before GREEN 未观察到：新增覆盖在现有实现上已通过，说明当前 adapter/service 已满足这些 invariants。
- 初轮 code review 的 redaction false-confidence MEDIUM 已由 subagent 修复并复审通过。
- 初轮 TypeScript review 的 broad string typing MEDIUM 已由 subagent 修复并复审通过。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 85. Connector safeMessage URL/query redaction parity

本轮 scope：

- 文件：`src/modules/connector/connector-safety.ts`
- 文件：`tests/unit/connector-safety.test.ts`
- 目标：加固 `scrubSafeConnectorMessage(...)` 对 URL/query-style secrets 和 connector-private refs 的 redaction parity。

完成回报：

- 新增 URL query secret redaction 覆盖：`access_token`、`api_key`、`token`、`authorization`。
- 保持 readable diagnostics：secret key names 与 safe query params（如 `state`、`scope`、`trace`）保留。
- 修复初轮 review finding：secret value capture 同时在 `&` 与 `,` 边界停止，避免 comma-delimited logs over-redaction。
- 扩展 safe message redaction key set：`connectorAccountRef`、`encryptedCredentialRef`、`credentialRef`。
- 替换一个 `sk-` 风格测试 fixture 为明显 fake sentinel，避免 secret scanner/DLP 噪音。

### 86. Supplier account view fresh frozen snapshot guard

本轮 scope：

- 文件：`tests/unit/supplier-service.test.ts`
- 目标：补齐 `listAccountViews(...)` defensive-copy/freeze regression guard，确保 returned public views 不被 caller mutation 影响后续 calls。

完成回报：

- 新增 listAccountViews fresh frozen snapshots test。
- 断言返回 list 与 view objects 均 frozen。
- 断言 `Reflect.set(...)` mutation attempt 失败，且不会污染后续 `listAccountViews(...)` call。
- 断言重复调用返回 fresh list/object identity。
- 修复 TypeScript review HIGH：移除将 public view cast 成 `SupplierAccountRecord` 的 unsafe cast，使用 inferred public view element type。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/supplier-service.test.ts` 通过，2 files / 59 tests。
- `npm test` 通过，47 files / 422 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮为 manager-only parallel fan-out；两个 slices 由 dev/TDD subagents 完成，主窗口统一验收。
- Connector redaction slice 观察到 RED before GREEN：URL query redaction 初始 truncation/边界行为不满足新增测试，随后最小 regex 修复通过。
- Account view snapshot slice 未观察到 RED：现有 service 已满足 fresh/frozen snapshot invariant，无 runtime 修改。
- 初轮 code/security/typescript review findings 已由 subagents 修复，包括 connector-private ref redaction、comma-delimited over-redaction、`sk-` fixture、unsafe public-view cast。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 87. Connector safeMessage cookie alias redaction parity

本轮 scope：

- 文件：`src/modules/connector/connector-safety.ts`
- 文件：`tests/unit/connector-safety.test.ts`
- 目标：加固 `scrubSafeConnectorMessage(...)` 与 `redactConnectorSecrets(...)` 对 cookie header aliases 的 redaction parity。

完成回报：

- 新增 safeMessage cookie alias 覆盖：`Set-Cookie`、`setcookie`、`SetCookie`、`cookie`。
- 新增 quoted colon syntax 覆盖，确保 JSON-like safeMessage 中的 cookie aliases 被 redacted。
- 新增 diagnostic preservation 覆盖：`lastSetCookie`、`setcookieCount` 等非敏感诊断字段不被误 redacted。
- 修复初轮 security review HIGH：结构化 metadata redaction 的 `secretKeyPattern` 现在覆盖 `set-cookie` / `setCookie` / `set_cookie` / `setcookie` aliases。
- 修复初轮 security review MEDIUM：移除 `safeMessageSecretPattern` negative lookbehind，改为 prefix-capture boundary，降低 runtime compatibility 风险。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts` 通过，1 file / 15 tests。
- `npm test` 通过，47 files / 426 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮为 manager-only 单 slice；dev/TDD subagent 完成实现，主窗口统一验收。
- RED before GREEN 已观察到：新增 structured `set-cookie` metadata test 在实现前失败，修复后通过。
- 初轮 security review 发现的 structured `set-cookie` leak HIGH 与 lookbehind compatibility MEDIUM 已由 subagent 修复并复审通过。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 88. Admin manual service error mapping safe traversal

本轮 scope：

- 文件：`src/modules/admin/admin-manual-service-error-mapping.ts`
- 文件：`tests/unit/admin-manual-service-error-mapping.test.ts`
- 目标：加固 admin manual service error mapping 对 nested `cause` / `AggregateError.errors` 的安全遍历，避免 hostile accessors 中断 mapping 或泄漏 connector internals。

完成回报：

- 新增 `AggregateError.errors` getter throwing 覆盖，断言 completion reconcile 与 health refresh error mapping 均不 throw。
- 新增 nested `cause` getter throwing 覆盖，断言 mapper 返回 generic `supplier_connector_operation_failed` fallback。
- Runtime 增加 safe readers：读取 `AggregateError.errors` 与 `Error.cause` 时 fail closed，无法读取时跳过 nested traversal。
- 替换 provider-like token fixtures 为 synthetic sentinel，降低 secret-scanner/DLP 噪音。

### 89. CLIProxy adapter empty/null/malformed body contract parity

本轮 scope：

- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：补齐 CLIProxy sidecar adapter 对 empty/null/malformed response bodies 的 fail-closed contract parity 覆盖。

完成回报：

- 新增 completion business failure empty body / null body / malformed payload 覆盖，断言 classify 为 `ConnectorCompletionUnknownError`。
- 扩展 `startConnection(...)` 2xx malformed response table，覆盖 empty 与 null body fail-closed。
- 扩展 `refreshHealth(...)` 2xx malformed response table，覆盖 empty 与 null body fail-closed。
- Runtime 无需修改：现有 CLIProxy adapter 已满足新增 contract parity tests。

验证：

- Targeted tests：`npm test -- tests/unit/admin-manual-service-error-mapping.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，2 files / 90 tests。
- `npm test` 通过，47 files / 435 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮为 manager-only parallel fan-out；两个 slices 由 dev/TDD subagents 完成，主窗口统一验收。
- Admin error mapping slice 观察到 RED before GREEN：throwing `errors` / `cause` accessors 初始会中断 traversal，safe readers 修复后通过。
- CLIProxy adapter slice 未观察到 RED：现有 adapter 已满足 empty/null/malformed body fail-closed contract。
- 初轮 security review MEDIUM：测试中存在 provider-like `sk-live` / `sk-prod` fixture；已由 subagent 替换为 synthetic sentinel 并复审通过。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 90. CLIProxy refreshHealth safeMessage malformed parity

本轮 scope：

- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：补齐 CLIProxy `refreshHealth(...)` 对 malformed `safeMessage` checked payload 的 fail-closed contract 覆盖。

完成回报：

- 新增 empty `safeMessage` 覆盖，断言 adapter failure 保持 generic/scrubbed。
- 新增 oversized `safeMessage` 覆盖，包含 token-like sentinel 并断言不泄漏。
- 新增 non-string `safeMessage` 覆盖，确保 schema validation fail-closed。
- Runtime 无需修改：现有 CLIProxy adapter 已满足新增 contract parity tests。

### 91. Admin refresh-health route CLIProxy selection parity

本轮 scope：

- 文件：`tests/integration/api-admin-refresh-health-route.test.ts`
- 目标：补齐 admin refresh-health route 在 `cliproxySidecar` config 存在时选择 CLIProxy connector 的 integration 覆盖，同时保持 admin-only gate 与 safe audit/response 行为。

完成回报：

- 将 `loadConfig` mock 改为 per-test 可配置，并在 `beforeEach` 恢复 unavailable 默认路径。
- 新增 CLIProxy config present success-path test。
- 断言 route 调用 `createCLIProxySidecarConnector` 且不调用 `createUnavailableSupplierConnector`。
- 复用 safe success envelope 与 audit redaction assertions，确保 connector selection parity 不改变对外安全行为。

### 92. Admin reconcile-completion route CLIProxy selection parity

本轮 scope：

- 文件：`tests/integration/api-admin-reconcile-completion-route.test.ts`
- 目标：补齐 admin reconcile-completion route 在 `cliproxySidecar` config 存在时选择 CLIProxy sidecar connector 的 integration 覆盖，同时保持现有 admin-only/rate-limit/audit 边界不变。

完成回报：

- 为 reconcile route test 设置默认 `loadConfig()` 返回 `cliproxySidecar: null`，保持既有 unavailable 默认路径。
- 新增 CLIProxy config present success-path test。
- 断言 route 返回 safe success envelope，调用 `createCLIProxySidecarConnector`，且不调用 `createUnavailableSupplierConnector`。
- Runtime 无需修改：现有 admin route 已满足 sidecar-preferred selection parity。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/integration/api-admin-refresh-health-route.test.ts tests/integration/api-admin-reconcile-completion-route.test.ts` 通过，3 files / 99 tests。
- `npm test` 通过，47 files / 440 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮为 manager-only parallel fan-out；三个 tests-only slices 由 dev/TDD subagents 完成，主窗口统一验收。
- RED before GREEN 未观察到：现有 implementation 已满足新增 CLIProxy safeMessage/schema 与 route connector selection invariants。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 93. Admin refresh-health CLIProxy config forwarding parity

本轮 scope：

- 文件：`tests/integration/api-admin-refresh-health-route.test.ts`
- 目标：加固 admin refresh-health route 在 `cliproxySidecar` config 存在时对 CLIProxy connector creation 的 exact config forwarding 覆盖。

完成回报：

- 将既有 CLIProxy success-path test 改为断言 exact sidecar config forwarding。
- 新增 `authorizationUrlAllowlist` fixture，并断言 `createCLIProxySidecarConnector` 接收到同一个 `cliproxySidecarConfig` object reference。
- 保持 safe success envelope、audit redaction、stderr leak checks、admin token gate 和 unavailable connector 未调用断言不变。
- Runtime 无需修改：现有 route 已满足 exact config forwarding invariant。

验证：

- Targeted integration run：`npm run test:integration -- tests/integration/api-admin-refresh-health-route.test.ts` 通过，15 files / 96 tests。
- `npm test` 通过，47 files / 440 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮为 manager-only 单 slice；dev/TDD subagent 完成测试调整，主窗口统一验收。
- RED before GREEN 已观察到：初始 asserted call shape 不匹配，修正为实际 `{ config: cliproxySidecarConfig }` 后 targeted test 通过。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 94. CLIProxy authorization URL allowlist edge-case parity

本轮 scope：

- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：补齐 CLIProxy `startConnection(...)` authorization URL allowlist 的安全边界回归覆盖。

完成回报：

- 新增 default HTTP port equivalence 覆盖：allowlist 显式 `:80` 与 response 省略 port、以及 allowlist 省略 port 与 response 显式 `:80` 均保持一致处理。
- 新增 strict protocol parity 覆盖：host/path 匹配但 `https:` allowlist 不接受 `http:` authorization URL。
- 新增 broad allowlist fail-closed 覆盖：`pathPrefix: '/'` 下仍拒绝 `/debug`、`/management`、`/metrics` 等 blocked public paths。
- Runtime 无需修改：现有 CLIProxy connector 已满足新增 allowlist invariants。

### 95. Admin refresh-health success envelope exact-shape guard

本轮 scope：

- 文件：`tests/integration/helpers/admin-refresh-health-route-test-helpers.ts`
- 文件：`tests/integration/helpers/admin-refresh-health-route-test-helpers.test.ts`
- 目标：加固 admin refresh-health success response helper，确保 safe success envelope 与 nested `data` shape 精确，避免额外 root/data keys 造成 false confidence。

完成回报：

- 新增 helper regression test：`assertSuccessResponseEnvelopeAndRedaction` 会拒绝带额外 root key（如 `meta`）的 success envelope。
- `assertSuccessResponseEnvelopeAndRedaction` 现在断言 root keys 精确为 `success` / `data` / `error`，并断言 `data` keys 精确为 `account`。
- 修复 TypeScript review MEDIUM：用 guard-based narrowing 替代 expect-after-cast narrowing，避免 unchecked casts 掩盖 narrowing drift。
- 保留既有 redaction/content assertions，不改变 route runtime 或权限/schema 边界。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/integration/api-admin-refresh-health-route.test.ts tests/integration/helpers/admin-refresh-health-route-test-helpers.test.ts` 通过，3 files / 102 tests。
- `npm test` 通过，47 files / 447 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮为 manager-only parallel fan-out；两个 slices 由 dev/TDD subagents 完成，主窗口统一验收。
- CLIProxy allowlist slice 未观察到 RED：现有 connector 已满足新增 default-port/protocol/blocked-path invariants。
- Admin refresh-health helper slice 观察到 RED before GREEN：extra envelope key regression test 初始未 throw，helper exact-shape guard 修复后通过。
- 初轮 TypeScript review MEDIUM（expect-based narrowing 后 unchecked cast）已由 subagent 修复，并经 targeted/full/typecheck/lint 与最终复审确认关闭。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 96. Admin reconcile-completion success envelope and stdout sanitization guard

本轮 scope：

- 文件：`tests/integration/api-admin-reconcile-completion-route.test.ts`
- 目标：加固 admin reconcile-completion success response contract 与 audit redaction 测试，避免额外 envelope keys 或非 audit-entry stdout 泄露造成 false confidence。

完成回报：

- Success route test 现在断言 root keys 精确为 `success` / `data` / `error`，并断言 nested `data` keys 精确为 `account`。
- 新增 `assertStdoutOutputIsSanitized(...)` helper，统一断言完整 captured stdout 不包含 forbidden substrings / exact values。
- 将完整 stdout sanitization 覆盖应用到 unauthorized、missing token env、invalid request、rate-limited、service failure、success audit 场景。
- 修复 security review MEDIUM：不再只检查 filtered audit entries，避免其它 stdout 行泄露敏感值时测试仍通过。
- Runtime 无需修改：现有 route response 与 audit logging 已满足加固后的安全 contract。

### 97. Admin manual service-error cleanup mapping parity

本轮 scope：

- 文件：`src/modules/admin/admin-manual-service-error-mapping.ts`
- 文件：`tests/unit/admin-manual-service-error-mapping.test.ts`
- 目标：确保 `supplier_cleanup_operation_failed` 在 admin manual completion reconcile / health refresh error mapping 中保持 safe generic 502 contract。

完成回报：

- `supplier_cleanup_operation_failed` 现在纳入 completion reconcile 与 health refresh known-message traversal。
- 该错误统一映射为 `{ status: 502, error: 'supplier_connector_operation_failed' }`，避免向 admin API response 暴露 cleanup 内部细节。
- 新增 top-level cleanup failure 覆盖，确认其优先于 nested known causes 映射为 generic 502。
- 新增 nested `AggregateError` tree 覆盖，确认深层 cleanup failure 也映射为 generic 502。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts tests/unit/admin-manual-service-error-mapping.test.ts` 通过，2 files / 29 tests。
- `npm test` 通过，47 files / 449 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮为 manager-only parallel fan-out；两个 slices 由 dev/TDD subagents 完成，security MEDIUM 修复也由 subagent 完成，主窗口统一验收。
- Reconcile success envelope slice 未观察到 RED：现有 runtime 已满足 exact-shape contract；测试加固为 regression guard。
- Cleanup mapping slice 观察到 RED before GREEN：top-level cleanup failure 初始会被 nested known cause 覆盖，加入 cleanup mapping 后通过。
- 初轮 security review MEDIUM（只检查 filtered audit entries、未检查完整 stdout）已由 subagent 修复，并经 targeted/full/typecheck/lint 与最终复审确认关闭。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 98. Admin manual handler nested service-error safe envelope parity

本轮 scope：

- 文件：`tests/unit/admin-manual-health-refresh-handler.test.ts`
- 文件：`tests/unit/admin-manual-completion-reconcile-handler.test.ts`
- 目标：在 handler 层补齐 nested `Error.cause` / `AggregateError` service failure 的 safe error envelope 回归覆盖。

完成回报：

- Health refresh handler 新增 nested service error 覆盖：从 cause + aggregate tree 中识别 `supplier_account_not_found`，返回 `404` 与 `{ success: false, data: null, error: 'supplier_account_not_found' }`。
- Completion reconcile handler 新增 nested service error 覆盖：从 cause + aggregate tree 中识别 `supplier_connector_session_not_found`，返回 `404` 与 `{ success: false, data: null, error: 'supplier_connector_session_not_found' }`。
- 两个 handler 测试均断言 serialized response 不泄露 synthetic token/ref/credential-like strings 或敏感字段名。
- Runtime 无需修改：现有 handler + mapping behavior 已满足新增 regression guards。

验证：

- Targeted tests：`npm test -- tests/unit/admin-manual-health-refresh-handler.test.ts tests/unit/admin-manual-completion-reconcile-handler.test.ts tests/unit/admin-manual-service-error-mapping.test.ts` 通过，3 files / 52 tests。
- `npm test` 通过，47 files / 451 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮为 manager-only single slice；dev/TDD subagent 完成测试加固，主窗口统一验收。
- RED 未观察到：现有 runtime 已满足 nested service-error safe envelope contract；新增测试作为 regression guards。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 99. Admin reconcile-completion exact CLIProxy config forwarding parity

本轮 scope：

- 文件：`tests/integration/api-admin-reconcile-completion-route.test.ts`
- 目标：加固 admin reconcile-completion route 的 CLIProxy sidecar config forwarding 测试，确保与 refresh-health route 保持同等严格度。

完成回报：

- Reconcile route 现在断言 `createCLIProxySidecarConnector` 接收到的 `.config` 与 `loadConfig().cliproxySidecar` 是同一对象实例。
- 新增 `authorizationUrlAllowlist` identity 断言，确认 allowlist array 与首个 allowlist entry 均按原对象透传。
- 保留结构化 `toEqual` 断言，辅助捕获 allowlist 值漂移。
- Runtime 无需修改：现有 route 已满足 exact config forwarding contract。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts tests/integration/api-admin-refresh-health-route.test.ts` 通过，2 files / 24 tests。
- `npm test` 通过，47 files / 454 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 未观察到：现有 runtime 已满足 stricter identity assertions；新增测试作为 regression guard。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 100. Admin refresh-health request-size boundary parity

本轮 scope：

- 文件：`tests/integration/api-admin-refresh-health-route.test.ts`
- 目标：补齐 admin refresh-health route 的 request-size boundary coverage，确保 oversized/mismatched request body 在 route 层 fail closed。

完成回报：

- 新增 oversized declared `content-length` 覆盖：返回 `400 invalid_request`，不分配 DB/connector，不调用 `refreshHealthByAccountId`。
- 新增 declared/actual `content-length` mismatch 覆盖：返回 `400 invalid_request`，不分配资源。
- 新增 missing `content-length` 但 actual body oversized 覆盖：返回 `400 invalid_request`，不分配资源。
- 抽出 invalid-request audit assertion helper，复用既有 sanitized audit checks，并保持未知 body key 测试覆盖。
- Runtime 无需修改：现有 route 已满足新增 request-size fail-closed regression guards。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts tests/integration/api-admin-refresh-health-route.test.ts` 通过，2 files / 24 tests。
- `npm test` 通过，47 files / 454 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 未观察到：现有 runtime 已满足 request-size boundary invariants；新增测试作为 regression guards。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 101. Admin refresh-health exact CLIProxy config forwarding identity

本轮 scope：

- 文件：`tests/integration/api-admin-refresh-health-route.test.ts`
- 目标：加固 admin refresh-health route 的 CLIProxy sidecar config forwarding 测试，补齐 allowlist identity 断言。

完成回报：

- Refresh-health route 现在使用 frozen `cliproxySidecarConfig` 与 frozen `authorizationUrlAllowlist` fixture。
- 新增 `createCLIProxySidecarConnector` call args 断言，确认 `{ config: cliproxySidecarConfig }` 结构和值保持一致。
- 新增 `.config`、`authorizationUrlAllowlist`、首个 allowlist entry 的 object identity 断言，防止 config clone/transform drift。
- Runtime 无需修改：现有 route 已满足 exact config forwarding contract。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-refresh-health-route.test.ts tests/unit/admin-manual-health-refresh-handler.test.ts tests/unit/admin-manual-completion-reconcile-handler.test.ts tests/unit/admin-manual-service-error-mapping.test.ts` 通过，4 files / 66 tests。
- `npm test` 通过，47 files / 456 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 未观察到：现有 runtime 已满足 stricter config identity assertions；新增测试作为 regression guard。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 102. Admin manual handler cleanup-operation safe 502 parity

本轮 scope：

- 文件：`tests/unit/admin-manual-health-refresh-handler.test.ts`
- 文件：`tests/unit/admin-manual-completion-reconcile-handler.test.ts`
- 目标：在 handler 层补齐 nested `supplier_cleanup_operation_failed` 的 safe generic 502 envelope 回归覆盖。

完成回报：

- Health refresh handler 新增 nested cleanup failure 覆盖：从 cause + aggregate tree 中识别 cleanup failure，并返回 `502` 与 `{ success: false, data: null, error: 'supplier_connector_operation_failed' }`。
- Completion reconcile handler 新增同等 nested cleanup failure 覆盖，确认 completion operation 也保持 generic connector failure contract。
- 两个 handler 测试均断言 serialized response 不泄露 cleanup/internal sidecar/token/ref/credential/stack/cause details。
- Runtime 无需修改：现有 handler + mapping behavior 已满足新增 regression guards。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-refresh-health-route.test.ts tests/unit/admin-manual-health-refresh-handler.test.ts tests/unit/admin-manual-completion-reconcile-handler.test.ts tests/unit/admin-manual-service-error-mapping.test.ts` 通过，4 files / 66 tests。
- `npm test` 通过，47 files / 456 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 未观察到：现有 runtime 已满足 nested cleanup failure safe 502 contract；新增测试作为 regression guard。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 103. Admin refresh-health CLIProxy bearer token forwarding parity

本轮 scope：

- 文件：`tests/integration/api-admin-refresh-health-route.test.ts`
- 目标：加固 admin refresh-health route 的 CLIProxy sidecar bearer token forwarding contract，并确认 token 不外泄。

完成回报：

- Refresh-health route config forwarding test 现在使用 synthetic `bearerToken` fixture：`synthetic-sidecar-bearer-token`。
- 新增 `createCLIProxySidecarConnector` call args 断言，确认 `.config.bearerToken` 原样透传。
- 新增 response JSON、captured stdout audit output、captured stderr output 的 non-leak assertions，确认 bearer token 不出现在外部输出中。
- Runtime 无需修改：现有 route 已满足 bearer token forwarding 与 redaction contract。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-refresh-health-route.test.ts` 通过，1 file / 12 tests。
- `npm test` 通过，47 files / 456 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本轮为 manager-only single slice；dev/TDD subagent 完成测试加固，主窗口统一验收。
- RED 未观察到：现有 runtime 已满足 bearer token forwarding contract；新增测试作为 regression guard。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 104. Admin reconcile-completion request-size boundary parity

本轮 scope：

- 文件：`tests/integration/api-admin-reconcile-completion-route.test.ts`
- 目标：补齐 admin reconcile-completion route 的 request-size boundary parity，确保 invalid request fail-closed 且不提前分配 DB/connector/service 资源。

完成回报：

- 新增 oversized declared `content-length`、declared/actual `content-length` mismatch、无 `content-length` oversized body 三类边界测试。
- 所有新增 invalid request 场景均断言 `400` safe envelope：`{ success: false, data: null, error: 'invalid_request' }`。
- 新增/强化 no-allocation 断言，确认 invalid request 不调用 DB pool/client、unavailable connector、CLIProxy sidecar connector 或 reconcile service。
- 新增 sanitized invalid-request audit 断言，确认 audit output 不泄漏 token/ref/credential 等敏感值。
- Runtime 无需修改：现有 route 已满足 request-size fail-closed contract。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts tests/unit/config.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，3 files / 124 tests。
- `npm test` 通过，47 files / 464 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 未观察到：现有 runtime 已满足 reconcile request-size boundary contract；新增测试作为 regression guard。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 初次发现 headers mock cast HIGH，但该 finding 属于并行 slice C 的测试修复；修复后 final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 105. CLIProxy env bearer-token config contract

本轮 scope：

- 文件：`tests/unit/config.test.ts`
- 目标：加固 `CLIPROXY_SIDECAR_BEARER_TOKEN` env config contract，确认 token set/unset 行为不影响既有 sidecar parsing。

完成回报：

- 新增 env var set 场景，确认 `config.cliproxySidecar.bearerToken` 原样读取 synthetic bearer token。
- 新增 env var unset 场景，确认 `bearerToken` 为 `undefined` 且 `baseUrl`、`timeoutMs`、`authorizationUrlAllowlist` parsing 保持不变。
- Runtime 无需修改：现有 config loader 已满足 bearer-token config contract。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts tests/unit/config.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，3 files / 124 tests。
- `npm test` 通过，47 files / 464 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 未观察到：现有 config loader 已满足 env bearer-token contract；新增测试作为 regression guard。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 106. CLIProxy sidecar connector bearer header contract

本轮 scope：

- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：加固 CLIProxy sidecar connector 的 bearer header contract 与 request body minimization/immutability。

完成回报：

- `startConnection`、`completeConnection`、`refreshHealth` 均新增 configured `bearerToken` 场景，确认发送 `Authorization: Bearer <token>` 且保留 JSON request headers。
- 同三类操作新增 missing bearer token 场景，使用 `Headers` normalization 断言不发送 `authorization` header，避免 unsafe `HeadersInit` cast。
- 强化 `refreshHealth` request safety：冻结 caller-owned request，确认只发送 approved body fields，且不 mutate caller-owned request。
- Runtime 无需修改：现有 CLIProxy sidecar connector 已满足 bearer header 与 body minimization contract。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts tests/unit/config.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，3 files / 124 tests。
- `npm test` 通过，47 files / 464 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 未观察到：现有 connector runtime 已满足 bearer header/body minimization contract；新增测试作为 regression guard。
- Final TypeScript review 初次发现 `RequestInit.headers` unsafe cast HIGH；已由 subagent 改为 `new Headers(init?.headers)` + `headers.get(...)` 断言并重新验证。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 107. Admin reconcile-completion CLIProxy bearer token forwarding parity

本轮 scope：

- 文件：`tests/integration/api-admin-reconcile-completion-route.test.ts`
- 目标：补齐 admin reconcile-completion route 的 CLIProxy sidecar bearer token forwarding parity，并确认 token 不外泄。

完成回报：

- Reconcile-completion route config forwarding test 现在使用 synthetic `bearerToken` fixture：`synthetic-sidecar-bearer-token`。
- 新增 `createCLIProxySidecarConnector` call args 断言，确认 exact `{ config: cliproxySidecarConfig }` 与 `.config.bearerToken` 原样透传。
- 保留 `authorizationUrlAllowlist` identity 断言，并新增 response JSON、captured stdout audit output、captured stderr output 的 bearer token non-leak assertions。
- Runtime 无需修改：现有 route 已满足 bearer token forwarding 与 redaction contract。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，2 files / 105 tests。
- `npm test` 通过，47 files / 467 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 未观察到：现有 runtime 已满足 reconcile route bearer token forwarding contract；新增测试作为 regression guard。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 108. CLIProxy sidecar whitespace bearer token guard

本轮 scope：

- 文件：`src/modules/connector/cliproxy-sidecar-connector.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：防止 direct CLIProxy sidecar connector config 中 blank/whitespace-only `bearerToken` 生成无效 `Authorization` header。

完成回报：

- 新增 `startConnection`、`completeConnection`、`refreshHealth` 三类 whitespace-only bearer token 测试，均断言保留 JSON request headers 且不发送 `authorization` header。
- `createHeaders` 现在对 `config.bearerToken` 做 `trim()`，仅在 trimmed token 非空时发送 `Authorization: Bearer <token>`。
- 未改变 env config parser semantics；本 slice 仅在 connector header emission 边界做防御性 normalization。

验证：

- Targeted tests：`npm test -- tests/integration/api-admin-reconcile-completion-route.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，2 files / 105 tests。
- `npm test` 通过，47 files / 467 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：新增 whitespace-only bearer token tests 初次失败，runtime 会发送 `Bearer`/空白 token header。
- GREEN：最小 runtime guard 后 targeted tests 与全量 checks 均通过。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 109. CLIProxy sidecar bearer token env trim validation

本轮 scope：

- 文件：`src/config/env.ts`
- 文件：`tests/unit/config.test.ts`
- 目标：收紧 `CLIPROXY_SIDECAR_BEARER_TOKEN` env parser，避免 whitespace-only token 被当作有效 secret，并规范 surrounding whitespace。

完成回报：

- `CLIPROXY_SIDECAR_BEARER_TOKEN` schema 现在使用 `z.string().trim().min(1).optional()`。
- 非空 token 会 trim 后进入 `cliproxySidecar.bearerToken`。
- whitespace-only token 会 fail fast 为 invalid environment configuration，避免 silent blank auth 或保留误输入空白。

验证：

- Targeted tests：`npm test -- tests/unit/config.test.ts tests/unit/connector-safety.test.ts` 通过，2 files / 41 tests。
- `npm test` 通过，47 files / 471 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：surrounding whitespace 被保留，whitespace-only token 未 fail fast。
- GREEN：最小 env schema trim guard 后 targeted tests 与全量 checks 均通过。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 110. Connector safety hyphenated secret alias redaction

本轮 scope：

- 文件：`src/modules/connector/connector-safety.ts`
- 文件：`tests/unit/connector-safety.test.ts`
- 目标：补齐 connector safety 对 hyphenated secret aliases 的 redaction parity，覆盖 safe message 与 structured metadata 两条路径。

完成回报：

- `scrubSafeConnectorMessage(...)` 现在 redacts `client-secret`、`refresh-token`、`id-token` 等 hyphenated aliases，包含 quoted 与 unquoted message forms。
- `redactConnectorSecrets(...)` 的 structured object redaction 也覆盖同一组 hyphenated secret keys，避免 metadata 泄漏。
- Secret alias 来源被集中到 shared frozen alias arrays，并用 escaped alternation 生成 regex，降低 quoted/unquoted matcher 漂移风险。

验证：

- Targeted tests：`npm test -- tests/unit/config.test.ts tests/unit/connector-safety.test.ts` 通过，2 files / 41 tests。
- `npm test` 通过，47 files / 471 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：hyphenated safe-message aliases 与 structured object aliases 初次未完整 redacted。
- 初次 security review 发现 structured object hyphenated aliases 泄漏 HIGH；已由 subagent 最小修复并复验。
- 初次 TypeScript review 发现 safe-message regex alias duplication drift risk MEDIUM；已由 subagent 集中 alias source 并复验。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 111. Connector safety connector-private hyphenated alias redaction

本轮 scope：

- 文件：`src/modules/connector/connector-safety.ts`
- 文件：`tests/unit/connector-safety.test.ts`
- 目标：补齐 `connector-account-ref`、`encrypted-credential-ref`、`credential-ref` 等 connector-private hyphenated aliases 的 safe-message redaction，并避免 hyphenated key superset 被误 redacted。

完成回报：

- `scrubSafeConnectorMessage(...)` 现在 redacts connector-private hyphenated aliases 的 plain 与 quoted forms。
- Safe-message token boundary 现在把 hyphen 视为 key identity 的一部分，避免 `connector-account-ref-count`、`internal-connector-account-ref` 等非 secret diagnostics 被 partial match redacted。
- 保留既有 camelCase/snake_case connector private aliases 和 prior secret aliases redaction 行为。

验证：

- Targeted tests：`npm test -- tests/unit/config.test.ts tests/unit/connector-safety.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，3 files / 146 tests。
- `npm test` 通过，47 files / 486 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：connector-private hyphenated aliases 初次未 redacted；review fix RED 已观察到 hyphenated alias supersets 被 over-redacted。
- 初次 TypeScript review 发现 hyphenated key supersets over-redaction MEDIUM；已由 subagent 收紧 boundary 并复验。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 112. CLIProxy authorization allowlist blocked path fail-fast

本轮 scope：

- 文件：`src/config/env.ts`
- 文件：`tests/unit/config.test.ts`
- 目标：在 env config boundary reject 指向 CLIProxy public/admin/diagnostic blocked paths 的 authorization URL allowlist entries，避免危险 misconfiguration 通过启动校验。

完成回报：

- `CLIPROXY_AUTHORIZATION_URL_ALLOWLIST` parser 现在 reject `/api/management`、`/management`、`/dashboard`、`/debug`、`/metrics` exact 与 nested path prefixes。
- Config blocked path policy 与 connector runtime blocked public sidecar prefixes 对齐，修复 startup validation/runtime policy drift。
- 保留既有 URL scheme、credentials/query/hash、本地 HTTP dev allowlist 等 parser 行为。

验证：

- Targeted tests：`npm test -- tests/unit/config.test.ts tests/unit/connector-safety.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，3 files / 146 tests。
- `npm test` 通过，47 files / 486 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：blocked allowlist path entries 初次未 fail fast；review fix RED 已观察到 `/management` 与 `/debug` drift。
- 初次 security review 发现 config/runtime blocked prefix drift MEDIUM；已由 subagent 扩展 blocked prefixes 并复验。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 113. CLIProxy unsupported streaming immutability regression

本轮 scope：

- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：补齐 `executeStreamingRequest(...)` unsupported streaming guard 的 immutability regression coverage，确认不启动 streaming runtime。

完成回报：

- 新增 regression test，断言 `executeStreamingRequest(...)` reject `cliproxy_sidecar_operation_not_supported`。
- 测试冻结 caller-owned request 与 nested messages，确认 unsupported streaming path 不 mutate 输入 payload。
- Runtime 已满足 contract，本 slice 仅增加覆盖，不实现 streaming runtime。

验证：

- Targeted tests：`npm test -- tests/unit/config.test.ts tests/unit/connector-safety.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，3 files / 146 tests。
- `npm test` 通过，47 files / 486 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 未观察到：现有 runtime 已立即抛出 unsupported streaming error 且不 mutate request；新增测试作为 regression guard。
- 未触发 streaming runtime 实现或 public/admin endpoint boundary。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 114. Connector safety encoded URL secret redaction

本轮 scope：

- 文件：`src/modules/connector/connector-safety.ts`
- 文件：`tests/unit/connector-safety.test.ts`
- 目标：补齐 safe connector message 对 URL query/fragment secret forms 的 redaction，覆盖 mixed-case aliases 与 URL-encoded separators。

完成回报：

- `scrubSafeConnectorMessage(...)` 现在额外 redacts encoded URL key/value forms，例如 `%3FAccess_Token%3D...`。
- 保留 plain text secret matcher，并通过第二个 encoded URL matcher 做组合 redaction，避免扩大普通诊断字段误伤面。
- 新增测试覆盖 fragment secret、encoded query secret，以及 `tokenizationStatus`/`access_token_missing` 等 safe diagnostics 不被误 redacted。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/mock-supplier-connector.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，3 files / 124 tests。
- `npm test` 通过，47 files / 493 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：encoded query form `Access_Token%3D...` 初次未 redacted。
- GREEN：最小 encoded URL matcher 后 targeted tests 与全量 checks 均通过。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 115. Mock supplier connector deep stream event immutability

本轮 scope：

- 文件：`src/modules/connector/mock-supplier-connector.ts`
- 文件：`tests/unit/mock-supplier-connector.test.ts`
- 目标：让 mock supplier connector 的 configured stream events 在 connector 创建后不受 caller 后续 nested mutation 影响。

完成回报：

- `createMockSupplierConnector(...)` 现在对 configured `streamEvents` 做 deep-copy/deep-freeze，覆盖 nested objects/arrays。
- 新增测试验证创建 connector 后修改原始 `usage_received.usage` 不会污染 emitted events。
- 保留既有 emitted event shape 与 frozen output contract；未实现 real streaming runtime。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/mock-supplier-connector.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，3 files / 124 tests。
- `npm test` 通过，47 files / 493 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：connector 创建后 mutation 原始 nested `usage` 会泄漏到 emitted events。
- GREEN：最小 deep-copy/deep-freeze guard 后 targeted tests 与全量 checks 均通过。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 116. CLIProxy sidecar direct allowlist config validation

本轮 scope：

- 文件：`src/modules/connector/cliproxy-sidecar-connector.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：收紧 direct CLIProxy sidecar connector config 的 `authorizationUrlAllowlist` normalization boundary，拒绝无效 hostname、port 与 path prefix forms。

完成回报：

- `normalizeAllowlistEntry(...)` 现在 fail-fast reject blank hostname、非法 hostname shape、non-numeric/out-of-range port，以及包含 query/hash 的 pathPrefix。
- Port normalization 会 trim、检查 1..65535，并继续省略默认 `https:443` / `http:80`。
- Hostname/pathPrefix normalization 保持 immutable output，不改变 env config 或 admin route 行为。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/mock-supplier-connector.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，3 files / 124 tests。
- `npm test` 通过，47 files / 493 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：blank hostname、non-numeric port、包含 query 的 pathPrefix 初次未被拒绝。
- GREEN：最小 direct config boundary validation 后 targeted tests 与全量 checks 均通过。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 117. CLIProxy sidecar timeoutMs platform-safe validation

本轮 scope：

- 文件：`src/modules/connector/cliproxy-sidecar-connector.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：收紧 direct CLIProxy sidecar connector config 的 `timeoutMs` boundary，拒绝无效或超过平台 timer 上限的 timeout。

完成回报：

- `normalizeConfig(...)` 现在通过 `normalizeTimeoutMs(...)` 统一校验 direct config timeout。
- `timeoutMs` 必须是 finite positive integer，且不超过 `2_147_483_647`，避免 Node/platform timer overflow 或 clamp 破坏 timeout 语义。
- 新增参数化测试覆盖 `0`、负数、非整数、`NaN`、`Infinity` 和超过平台上限的值。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts tests/integration/supplier-connector-contract.test.ts tests/unit/unavailable-supplier-connector.test.ts` 通过，4 files / 160 tests。
- `npm test` 通过，47 files / 501 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：invalid timeout values 初次被 direct sidecar config 接受。
- TypeScript review 初次发现 oversized timeout 缺少平台安全上限；已由修复 subagent 加上 `2_147_483_647` 上限并复验。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 118. Supplier manual refresh snapshot immutability regression

本轮 scope：

- 文件：`tests/unit/supplier-service.test.ts`
- 目标：补齐 `refreshHealthByAccountId(...)` manual refresh safe account view 的 repeated-call snapshot immutability regression coverage。

完成回报：

- 新增测试验证 repeated manual refresh 返回 equal but distinct frozen response/account snapshots。
- 测试覆盖 caller 后续 mutation repository 内部 `internalLedger` 不会泄漏到 returned safe account view。
- 既有 runtime 已满足该安全 contract，本 slice 无生产代码变更。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts tests/integration/supplier-connector-contract.test.ts tests/unit/unavailable-supplier-connector.test.ts` 通过，4 files / 160 tests。
- `npm test` 通过，47 files / 501 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 未观察到：现有 `refreshHealthByAccountId(...)` 行为已经满足 snapshot immutability 与 safe-view contract。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 119. Cross-adapter account-operation contract parity

本轮 scope：

- 文件：`tests/integration/supplier-connector-contract.test.ts`
- 目标：补齐 mock 与 CLIProxy sidecar adapters 在 account operation contract 上的 keyset parity 与 secret-safe payload regression coverage。

完成回报：

- 新增 integration contract matrix，覆盖 mock/sidecar 的 `startConnection(...)`、`completeConnection(...)` 与 `refreshHealth(...)`。
- 测试验证三个 operation result keysets 保持一致，并对 serialized payload 执行 secret leak guard。
- `refreshHealth(...)` 结果额外验证不回显 request supplier account id 或 connector account ref。
- TypeScript review 后将 operation iteration 从 `Object.entries(...)` + key cast 改为 typed tuple，避免 string-to-key assertion 弱化类型安全。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts tests/integration/supplier-connector-contract.test.ts tests/unit/unavailable-supplier-connector.test.ts` 通过，4 files / 160 tests。
- `npm test` 通过，47 files / 501 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：初版 secret-pattern assertion 对 mock connector session echo 过于宽泛；随后收敛到实际 account-operation parity/safety contract。
- TypeScript review 初次发现 `Object.entries(...)` + string-to-key assertion；已由修复 subagent 改成 typed tuple 并复验。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 120. Connector safeMessage encoded alias redaction hardening

本轮 scope：

- 文件：`src/modules/connector/connector-safety.ts`
- 文件：`tests/unit/connector-safety.test.ts`
- 目标：收紧 connector safeMessage redaction，覆盖 percent-encoded / double-encoded secret aliases 与 connector-private snake_case refs。

完成回报：

- `scrubSafeConnectorMessage(...)` 现在对 encoded key/value pairs 使用 typed replacement function，并对 alias key 做最多 5 步 bounded decode 后再匹配 secret alias set。
- 新增 snake_case connector-private aliases：`connector_account_ref`、`encrypted_credential_ref`、`credential_ref`。
- 新增 tests 覆盖 percent-encoded alias names、double-encoded query/fragment aliases、snake_case private refs 的 plain/quoted/encoded/double-encoded forms。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts` 通过，3 files / 186 tests。
- `npm test` 通过，47 files / 514 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：percent-encoded alias names、double-encoded aliases、snake_case connector-private refs 初次未全部 redacted。
- Review 过程中修复了 double-encoded bypass、snake_case private ref gap，以及 replace callback implicit-any typing 问题。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 121. CLIProxy sidecar refreshHealth output contract hardening

本轮 scope：

- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：补齐 CLIProxy sidecar `refreshHealth(...)` output immutability 与 safeMessage scrub contract regression coverage。

完成回报：

- 新增 tests 验证 `refreshHealth(...)` checked result object is frozen。
- 新增 tests 验证 `supportedModels` 返回 frozen copy，且不受 sidecar response source array 后续 mutation 影响。
- 新增 tests 验证 sidecar response 的 token-like `safeMessage` 会在 connector output 中 scrub。
- 既有 runtime 已满足该 contract，本 slice 无生产代码变更。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts` 通过，3 files / 186 tests。
- `npm test` 通过，47 files / 514 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 未观察到：现有 sidecar `refreshHealth(...)` output 已满足 frozen output、frozen copied `supportedModels` 与 safeMessage scrub contract。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 122. Supplier reconcile exact completion_unknown mapping

本轮 scope：

- 文件：`src/modules/suppliers/supplier-service.ts`
- 文件：`tests/unit/supplier-service.test.ts`
- 目标：让 `reconcileConnectionCompletionBySessionId(...)` 对 trusted exact equivalent completion_unknown outcomes 保持 completion_unknown，同时避免 substring-based 误分类 definitive failures。

完成回报：

- `completeReservedConnection(...)` 现在通过 `isConnectorCompletionUnknownOutcome(...)` 统一识别 `ConnectorCompletionUnknownError` 与 exact message `supplier_connector_completion_unknown`。
- 新增 tests 验证 exact equivalent unknown outcome 会进入 `markConnectorSessionCompletionUnknown(...)`，而包含该 token 且带 internal refs 的 extended error text 会走 definitive failure path。
- Negative test 同时验证 rejection serialization 不泄漏 connector session ref 或 reservation token。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts` 通过，3 files / 186 tests。
- `npm test` 通过，47 files / 514 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：exact equivalent unknown completion outcome 初次未进入 completion_unknown mapping。
- Security review 初次发现 substring fallback 过宽；已收紧为 exact message equality 并增加 negative extended-message test。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 123. CLIProxy sidecar whitespace safeMessage normalization

本轮 scope：

- 文件：`src/modules/connector/cliproxy-sidecar-connector.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：让 CLIProxy sidecar `refreshHealth(...)` 对 whitespace-only 或带外围空白的 `safeMessage` 做一致 normalization。

完成回报：

- `refreshHealth(...)` 现在对 sidecar `safeMessage` 先执行 `scrubSafeConnectorMessage(...)`，再 `trim()`。
- Whitespace-only `safeMessage` 不再出现在 connector output 中。
- 带外围空白且包含 token-like 内容的 `safeMessage` 会保留 redaction 后的 trimmed message。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/config.test.ts tests/unit/connector-boundary.test.ts` 通过，3 files / 152 tests。
- `npm test` 通过，47 files / 519 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：whitespace-only `safeMessage` 初次未 omit，scrubbed message 初次未 trim。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 124. CLIProxy authorization allowlist default-port canonicalization

本轮 scope：

- 文件：`src/config/env.ts`
- 文件：`tests/unit/config.test.ts`
- 目标：让 env `CLIPROXY_AUTHORIZATION_URL_ALLOWLIST` parser 与 direct sidecar allowlist normalization 在默认端口 canonicalization 上保持一致。

完成回报：

- `parseAuthorizationUrlAllowlistEntry(...)` 现在通过 `canonicalizeDefaultPort(...)` 省略 `https:443` 与 `http:80`。
- 新增 tests 覆盖 `https://connect.example.com:443/oauth` 和 non-production `http://localhost:80/connect` 输出均不带 `port`。
- 既有 URL parser 已实际 canonicalize 默认端口；本 slice 将该行为显式化并锁定 regression coverage。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/config.test.ts tests/unit/connector-boundary.test.ts` 通过，3 files / 152 tests。
- `npm test` 通过，47 files / 519 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 未观察到：当前 URL parser 已有效省略 explicit default ports。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 125. Connector boundary non-plain object fail-closed

本轮 scope：

- 文件：`src/modules/connector/connector-boundary.ts`
- 文件：`tests/unit/connector-boundary.test.ts`
- 目标：让 connector boundary traversal 对 allowed-looking keys 下的 non-plain object instances fail closed，避免实例对象绕过 key allowlist。

完成回报：

- `assertAllowedConnectorKeys(...)` 现在在 `Object.entries(...)` 前确认对象是 plain object 或 null-prototype object。
- Arrays 继续按 item traversal；primitives 继续跳过；`Date`、`URL`、`Map`、`Error` 等 non-plain instances 会 fail closed。
- 新增 tests 覆盖 allowed-looking keys 中嵌入 non-plain instances 时抛出既有 `connector_result_contains_marketplace_financial_truth`。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/config.test.ts tests/unit/connector-boundary.test.ts` 通过，3 files / 152 tests。
- `npm test` 通过，47 files / 519 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：non-plain object instances 初次未 fail closed。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 126. Supplier refresh safeMessage sanitization parity

本轮 scope：

- 文件：`src/modules/suppliers/supplier-service.ts`
- 文件：`tests/unit/supplier-service.test.ts`
- 目标：让 user-scoped 与 manager/manual supplier health refresh 路径都在 service boundary 返回 redacted `safeMessage`，避免 connector token/API key/private ref 泄漏。

完成回报：

- `toRefreshHealthView(...)` 现在统一调用 `scrubSafeConnectorMessage(...)`，`refreshHealth(...)` 和 `refreshHealthByAccountId(...)` 共用 sanitized result。
- `refreshHealthByAccountId(...)` 的 public return type 新增 `RefreshHealthByAccountIdResult`，显式包含 optional sanitized `safeMessage`。
- 新增/强化 tests 覆盖 user-scoped refresh 与 manual refresh 均返回 redacted `safeMessage`，且 serialized response 不包含 raw token、API key、connector account ref。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/connector-boundary.test.ts` 通过，3 files / 175 tests。
- `npm test` 通过，47 files / 527 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagents 完成，主窗口统一验收。
- RED 已观察到：manual refresh 初始未返回 sanitized `safeMessage`；final security review 又发现 user-scoped `refreshHealth` 也需要 service-level scrub。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 127. CLIProxy sidecar JSON content-type fail-closed

本轮 scope：

- 文件：`src/modules/connector/cliproxy-sidecar-connector.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：让 CLIProxy sidecar 2xx response 在 JSON parse 前先验证 `content-type`，避免 valid JSON body 搭配 non-JSON media type 被接受。

完成回报：

- 新增 `parseJsonResponseBody(response, body)`，所有 start/complete/refresh sidecar JSON parse path 先调用 `assertJsonContentType(...)`。
- `assertJsonContentType(...)` 只接受 `application/json` 或 `application/json;...`，拒绝 `text/plain` 与 `application/jsonp`。
- 新增 tests 覆盖 start/complete/refresh 的 `text/plain` 2xx JSON body fail closed，并覆盖 `application/jsonp` regression。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/connector-boundary.test.ts` 通过，3 files / 175 tests。
- `npm test` 通过，47 files / 527 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagents 完成，主窗口统一验收。
- RED 已观察到：valid JSON body with `text/plain` content-type 初始被接受。
- 初次 review MEDIUM 指出 `startsWith('application/json')` 会误收 `application/jsonp`；已修复为严格 media type gate。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 128. Connector boundary accessor descriptor fail-closed

本轮 scope：

- 文件：`src/modules/connector/connector-boundary.ts`
- 文件：`tests/unit/connector-boundary.test.ts`
- 目标：让 connector boundary traversal 在读取 untrusted connector payload property value 前拒绝 accessor descriptors，避免 getter side effects 或 getter-hidden forbidden data。

完成回报：

- `assertAllowedConnectorKeys(...)` 现在先通过 `Object.getOwnPropertyDescriptors(...)` 取得 descriptors，再拒绝任何 getter/setter accessor。
- Arrays 改为遍历 enumerable data descriptors；plain/null-prototype objects 继续执行 key allowlist 与 nested traversal。
- 新增 fail-closed helper 复用既有 `connector_result_contains_marketplace_financial_truth` error，prototype/descriptor 读取异常也统一 fail closed。
- 新增 tests 覆盖 throwing getters、getter-returned nested marketplace-like truth，以及 getter side-effect counter 不会被调用。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/connector-boundary.test.ts` 通过，3 files / 175 tests。
- `npm test` 通过，47 files / 527 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagents 完成，主窗口统一验收。
- RED 已观察到：throwing getter 初始泄漏原始 `upstream_getter_failed`；初次 review 进一步指出 getter side effects 应在 value access 前 fail closed。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 129. Supplier manual refresh ID and safeMessage normalization

本轮 scope：

- 文件：`src/modules/suppliers/supplier-service.ts`
- 文件：`tests/unit/supplier-service.test.ts`
- 目标：让 manual supplier health refresh 在 malformed internal account id 输入时 fail fast，且 user/manual refresh 都省略 whitespace-only sanitized `safeMessage`。

完成回报：

- `refreshHealthByAccountId(...)` 现在先用 UUID-shaped guard 校验 lookup id；`''`、空白、非 UUID、尾随空格 UUID 均抛出通用 `supplier_account_not_found`。
- malformed id 在 repository/connector 前 fail fast，避免不必要 DB lookup 和 connector side effect。
- `toRefreshHealthView(...)` 现在通过 `normalizeSafeMessage(...)` 统一 scrub，并在 scrub 后为空白时省略 `safeMessage`。
- 更新 tests 覆盖 malformed id 不调用 repository/connector，以及 `refreshHealth(...)` 和 `refreshHealthByAccountId(...)` whitespace-only `safeMessage` omission。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，2 files / 168 tests。
- `npm test` 通过，47 files / 534 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：malformed id 初始会到达 repository；whitespace-only `safeMessage` 初始未统一省略。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 130. CLIProxy sidecar bearer token CRLF validation

本轮 scope：

- 文件：`src/modules/connector/cliproxy-sidecar-connector.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：让 direct sidecar config 在 bearer token 含 CR/LF 时 fail closed，避免 header injection 风险。

完成回报：

- `normalizeConfig(...)` 现在通过 `normalizeBearerToken(...)` 处理 direct `bearerToken`。
- `normalizeBearerToken(...)` 在 token 包含 `\r` 或 `\n` 时抛出既有 `cliproxy_sidecar_config_invalid`。
- 保留原有 whitespace-only bearer token 不发送 auth header 行为，tests 改为使用 space/tab-only fixture，避免与 CR/LF rejection 语义冲突。
- 新增 regression test 覆盖 `abc\r\nx:y` 被拒绝。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，2 files / 168 tests。
- `npm test` 通过，47 files / 534 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：CR/LF bearer token 初始未被拒绝。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 131. CLIProxy env bearer token CRLF parity

本轮 scope：

- 文件：`src/config/env.ts`
- 文件：`tests/unit/config.test.ts`
- 目标：让 env boundary 与 direct sidecar config 一致拒绝 `CLIPROXY_SIDECAR_BEARER_TOKEN` 中的 CR/LF，避免 header injection token 通过环境配置进入 runtime。

完成回报：

- `CLIPROXY_SIDECAR_BEARER_TOKEN` schema 保留 `.trim().min(1)` 行为，并新增 CR/LF refine validation。
- 新增 config test 覆盖 `abc\r\nx:y` 会走既有 generic `Invalid environment configuration` failure path。
- 保持 valid surrounding whitespace trimming 与 whitespace-only rejection 语义不变。

验证：

- Targeted tests：`npm test -- tests/unit/config.test.ts tests/unit/supplier-service.test.ts tests/unit/unavailable-supplier-connector.test.ts tests/unit/connector-boundary.test.ts` 通过，4 files / 113 tests。
- `npm test` 通过，47 files / 537 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：env CR/LF bearer token 初始未被拒绝。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 132. Completion safe account view adversarial projection coverage

本轮 scope：

- 文件：`tests/unit/supplier-service.test.ts`
- 目标：锁定 `completeConnection(...)` 对 repository finalize 输出的 safe account projection，即使 repository 返回带 connector/private 字段的 adversarial account-like object，也不能泄漏到 `SupplierAccountView`。

完成回报：

- 新增 test 覆盖 `completeConnection(...)` finalize output 携带 `connectorAccountRef`、`encryptedCredentialRef`、`credentialRef`、`connectorSessionRef`、raw token text、`kms://` bait 时，返回 account 仍是 frozen safe view。
- 断言返回 keyset 只包含 safe `SupplierAccountView` 字段，serialized JSON 不包含 private field names 或 private values。
- TypeScript review 初次发现 unsafe `as SupplierAccountRecord` cast；已改为 `satisfies SupplierAccountRecord` base fixture，再 immutable spread extra adversarial fields，保留 required-field structural checks。

验证：

- Targeted tests：`npm test -- tests/unit/config.test.ts tests/unit/supplier-service.test.ts tests/unit/unavailable-supplier-connector.test.ts tests/unit/connector-boundary.test.ts` 通过，4 files / 113 tests。
- `npm test` 通过，47 files / 537 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 未观察到：现有 `toSupplierAccountView(...)` 已正确投影；本 slice 为 regression coverage。
- 初次 TypeScript review 发现 HIGH unsafe cast，已由 subagent 修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 133. Unavailable connector fresh snapshot consistency

本轮 scope：

- 文件：`src/modules/connector/unavailable-supplier-connector.ts`
- 文件：`tests/unit/unavailable-supplier-connector.test.ts`
- 文件：`tests/unit/connector-boundary.test.ts`
- 目标：让 unavailable supplier connector 的 account operations 返回 equal but distinct fresh frozen unavailable result snapshots，避免 shared-reference coupling。

完成回报：

- 用 `createUnavailableResult()` 替代 shared singleton unavailable result。
- `startConnection(...)`、`completeConnection(...)`、`refreshHealth(...)` 每次调用都返回新的 frozen `{ status: 'unavailable', reason: 'supplier_connector_not_configured' }`。
- 新增 unavailable connector test 覆盖 repeated/mixed method calls 的 equal shape、fresh references、frozen shape、无 request leakage。
- 更新旧 connector-boundary tests：从 stable reference contract 改为 fresh snapshot contract，同时保留 frozen/equal/safe keyset/mutation attempt assertions。

验证：

- Targeted tests：`npm test -- tests/unit/config.test.ts tests/unit/supplier-service.test.ts tests/unit/unavailable-supplier-connector.test.ts tests/unit/connector-boundary.test.ts` 通过，4 files / 113 tests。
- `npm test` 通过，47 files / 537 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：new fresh snapshot test 初始因 singleton reference 失败；全量测试也暴露旧 connector-boundary stable reference assertions，需要同步更新 contract。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 134. CLIProxy sidecar authorization URL and allowlist whitespace hardening

本轮 scope：

- 文件：`src/modules/connector/cliproxy-sidecar-connector.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：让 CLIProxy sidecar authorization allowlist 对 pathPrefix whitespace 和 authorization URL embedded userinfo fail closed，避免视觉歧义、host/userinfo 混淆和凭证泄漏风险。

完成回报：

- direct sidecar config 的 allowlist `pathPrefix` 现在拒绝 leading/trailing whitespace。
- authorization URL validation 现在在 allowlist matching 前拒绝 `username` 或 `password` userinfo。
- 新增测试覆盖 `pathPrefix: ' /oauth'`、`pathPrefix: '/oauth '`、`https://user:pass@connect.example.com/oauth/start`、`https://user@connect.example.com/oauth/start`。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts tests/unit/mock-supplier-connector.test.ts tests/integration/supplier-connector-contract.test.ts` 通过，4 files / 193 tests。
- `npm test` 通过，47 files / 546 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagents 完成，主窗口统一验收。
- RED 已观察到：pathPrefix whitespace 和 authorization URL userinfo cases 初始未 fail closed。
- 初次 security review 发现 MEDIUM：authorization URL userinfo 未显式拒绝；已由 subagent 修复并复验。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 135. Supplier completion provider and connectorType fail-closed guard

本轮 scope：

- 文件：`src/modules/suppliers/supplier-service.ts`
- 文件：`tests/unit/supplier-service.test.ts`
- 目标：completion boundary 对 connector 返回的 provider 和 connectorType 做 fail-closed 校验，防止错 provider 或非 sidecar connector result 被 finalize 成 supplier account。

完成回报：

- `completeReservedConnection(...)` 在 `assertConnectorResultHasNoFinancialTruth(...)` 后校验：`result.provider === request.provider` 且 `result.connectorType === 'cliproxy_sidecar'`。
- mismatch 时通过 `markConnectorSessionFailed(...)` 标记 reservation failed，并抛出 `supplier_connector_operation_failed`。
- 新增 provider mismatch 和 connectorType mismatch tests，确认不会调用 `finalizeConnection(...)`，不会标记 completion_unknown。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts tests/unit/mock-supplier-connector.test.ts tests/integration/supplier-connector-contract.test.ts` 通过，4 files / 193 tests。
- `npm test` 通过，47 files / 546 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：mismatched provider / connectorType 初始会 resolve/finalize，而不是 fail closed。
- TypeScript review 关注的 malformed connectorType test cast 已限定在 test-only trust-boundary simulation，并通过最终复审。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 136. Mock connector completion refs request-distinct without raw identifier leakage

本轮 scope：

- 文件：`src/modules/connector/mock-supplier-connector.ts`
- 文件：`tests/unit/mock-supplier-connector.test.ts`
- 文件：`tests/integration/supplier-connector-contract.test.ts`
- 目标：mock connector `completeConnection(...)` 保持 deterministic/request-distinct parity，同时不把 raw supplierUserId 或 connectorSessionRef echo 到 serialized completion refs。

完成回报：

- `completeConnection(...)` 现在用 Node `crypto.createHash('sha256')` 从 `supplierUserId|provider|connectorSessionRef` 生成 16-char stable token。
- `connectorAccountRef` / `encryptedCredentialRef` 使用 token：保持 same request deterministic、different session distinct，且不包含 raw request identifiers。
- 更新 unit/integration contract tests 覆盖 deterministic refs、different connectorSessionRef distinct refs、serialized payload 不包含 raw supplierUserId / connectorSessionRef。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts tests/unit/mock-supplier-connector.test.ts tests/integration/supplier-connector-contract.test.ts` 通过，4 files / 193 tests。
- `npm test` 通过，47 files / 546 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：旧实现 echo raw `connectorSessionRef`；初次 constant-ref 修复又触发 review MEDIUM（全局常量弱化 multi-session fidelity）。
- 已改为 request-distinct one-way token refs，并同步 stale unit expectations。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 137. Supplier connector session-ref blank input fail-closed

本轮 scope：

- 文件：`src/modules/suppliers/supplier-service.ts`
- 文件：`tests/unit/supplier-service.test.ts`
- 目标：`completeConnection(...)` 和 `reconcileConnectionCompletion(...)` 对 blank/whitespace-only `connectorSessionRef` 在 repository/connector call 前 fail closed。

完成回报：

- 新增 `assertValidConnectorSessionRef(...)`，对 trim 后为空的 session ref 抛出既有安全错误 `supplier_connector_session_not_found`。
- `completeConnection(...)` 和 `reconcileConnectionCompletion(...)` 在 reserve lookup 前调用该 guard。
- 新增 unit tests 覆盖 `''`、`'   '`、`'\n\t'`，确认不会调用 repository reserve 或 connector completion。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，2 files / 183 tests。
- `npm test` 通过，47 files / 554 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：blank/whitespace session refs 初始会进入 reserve/connector 路径。
- Security review 仅提出 LOW defense-in-depth（未来可考虑 length/canonicalization），无阻塞。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 138. Sidecar completion empty/null body ambiguity coverage

本轮 scope：

- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：显式 codify CLIProxy sidecar `completeConnection(...)` 对 2xx empty body 和 JSON `null` body 的 completion ambiguity contract。

完成回报：

- 在 completion ambiguity test matrix 中新增 `empty 2xx body` 和 `null 2xx body` cases。
- 现有 production behavior 已正确把这些情况映射为 `ConnectorCompletionUnknownError` / `supplier_connector_completion_unknown` 风格的 ambiguity path，无需 production change。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，2 files / 183 tests。
- `npm test` 通过，47 files / 554 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 未观察到：现有实现已正确处理 empty/null 2xx body，本 slice 为 explicit regression coverage。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 139. Mock startConnection session refs avoid raw supplier id leakage

本轮 scope：

- 文件：`src/modules/connector/mock-supplier-connector.ts`
- 文件：`tests/unit/mock-supplier-connector.test.ts`
- 文件：`tests/integration/supplier-connector-contract.test.ts`
- 目标：mock connector `startConnection(...)` 保持 deterministic/request-distinct parity，同时不把 raw `supplierUserId` echo 到 serialized `connectorSessionRef`。

完成回报：

- `startConnection(...)` 现在用 Node `crypto.createHash('sha256')` 从 `supplierUserId|provider|connectionNonce` 生成 16-char stable token。
- `connectorSessionRef` 使用 `mock-session:<token>`，same request + nonce deterministic，不同 supplier 或 nonce distinct。
- 更新 unit/integration contract tests 覆盖 non-PII session ref、重复调用稳定、supplier/nonce 变化 distinct。

验证：

- Targeted tests：`npm test -- tests/unit/mock-supplier-connector.test.ts tests/integration/supplier-connector-contract.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/connector-safety.test.ts` 通过，4 files / 174 tests。
- `npm test` 通过，47 files / 562 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：旧 mock start ref echo raw `supplierUserId`。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 140. CLIProxy sidecar start connectorSessionRef boundary hardening

本轮 scope：

- 文件：`src/modules/connector/cliproxy-sidecar-connector.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：sidecar `startConnection(...)` response boundary 对 `connectorSessionRef` 做 fail-closed validation，避免 blank、oversized、control-character refs 进入后续状态流。

完成回报：

- `startResponseSchema.connectorSessionRef` 现在要求 non-empty、trim 后非空、最大 `connectorRefMaxLength`，并拒绝 ASCII control chars。
- 新增 tests 覆盖 whitespace-only、overlong、CR/LF/control-char `connectorSessionRef`。
- failure 仍保持 generic `cliproxy_sidecar_start_failed`，测试确认不泄漏 raw sidecar body、token、response field names 或 injected content。

验证：

- Targeted tests：`npm test -- tests/unit/mock-supplier-connector.test.ts tests/integration/supplier-connector-contract.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/connector-safety.test.ts` 通过，4 files / 174 tests。
- `npm test` 通过，47 files / 562 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：whitespace/overlong/control-char connectorSessionRef 初始未全部 fail closed。
- 初次 security/typescript review 发现 MEDIUM：start response `connectorSessionRef` 缺少长度和控制字符约束；已由 subagent 修复并复验。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 141. Connector safeMessage account-operation alias redaction

本轮 scope：

- 文件：`src/modules/connector/connector-safety.ts`
- 文件：`tests/unit/connector-safety.test.ts`
- 目标：扩大 `scrubSafeConnectorMessage(...)` 对 supplier account-operation internals 的 redaction coverage，避免 `connectorSessionRef` 和 completion reservation token aliases 泄漏。

完成回报：

- `safeMessageOnlySecretAliases` 新增 camelCase / snake_case / hyphen-case aliases：`connectorSessionRef`、`connector_session_ref`、`connector-session-ref`、`completionReservationToken`、`completion_reservation_token`、`completion-reservation-token`。
- 新增 tests 覆盖 plain safe message aliases、URL-encoded callback fragments，以及 superset alias names 不被过度 redacted。

验证：

- Targeted tests：`npm test -- tests/unit/mock-supplier-connector.test.ts tests/integration/supplier-connector-contract.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/connector-safety.test.ts` 通过，4 files / 174 tests。
- `npm test` 通过，47 files / 562 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 parallel dev/TDD subagent 完成，主窗口统一验收。
- RED 已观察到：新增 account-operation aliases 初始未全部 redacted。
- Review LOW note：encoded decode depth 仍为有限防 DoS 设计，非本 slice 阻塞项。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 142. Supplier connector session-ref malformed input fail-closed

本轮 scope：

- 文件：`src/modules/suppliers/supplier-service.ts`
- 文件：`tests/unit/supplier-service.test.ts`
- 目标：`completeConnection(...)` 与 `reconcileConnectionCompletion(...)` 在 repository reserve / connector call 前 fail closed 拒绝 malformed `connectorSessionRef`。

完成回报：

- `assertValidConnectorSessionRef(...)` 新增最大长度 `512` 限制。
- `connectorSessionRef` 现在拒绝 Unicode control / format / line-separator / paragraph-separator chars：`\p{Cc}`、`\p{Cf}`、`\p{Zl}`、`\p{Zp}`。
- 新增 tests 覆盖 overlong、CR/LF、U+202E、U+2028 refs，确认 repository 和 connector 均未被调用。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/connector-safety.test.ts` 通过，3 files / 240 tests。
- `npm test` 通过，47 files / 581 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 已观察到：malformed Unicode refs 初始会进入 repository guard path。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 143. CLIProxy sidecar completion response text boundary hardening

本轮 scope：

- 文件：`src/modules/connector/cliproxy-sidecar-connector.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：sidecar `startConnection(...)` / `completeConnection(...)` response boundary 对 connector refs 与 account label 做一致的 fail-closed text validation，避免 malformed refs/labels 进入 supplier account state。

完成回报：

- 新增 `disallowedSidecarResponseTextCharsRegex = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u`，覆盖 ASCII controls、Unicode format controls、line separators、paragraph separators。
- `startResponseSchema.connectorSessionRef` 复用该规则，拒绝 Unicode bidi / separator controls。
- `completeResponseSchema.connectorAccountRef`、`encryptedCredentialRef`、`accountLabel` 现在要求 non-empty、trim 后非空、长度上限，并拒绝上述 disallowed Unicode text chars。
- 新增 tests 覆盖 whitespace-only、overlong、CR/LF、accountLabel malformed、U+202E、U+2028；completion 2xx malformed payload 仍保持 `ConnectorCompletionUnknownError` ambiguity semantics，start failure 仍保持 generic `cliproxy_sidecar_start_failed`，并确认不泄漏 raw body/token/field names。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/connector-safety.test.ts` 通过，3 files / 240 tests。
- `npm test` 通过，47 files / 581 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagents 完成，主窗口统一验收。
- RED 已观察到：malformed refs/labels 初始会被 accepted 或 resolved，而非 fail closed / completion_unknown。
- 初次 security review 发现 MEDIUM：`accountLabel` 与 Unicode control handling 不完整；已由 subagents 修复并复验。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 144. Shared connector authorization URL userinfo deny

本轮 scope：

- 文件：`src/modules/connector/connector-safety.ts`
- 文件：`tests/unit/connector-safety.test.ts`
- 目标：shared authorization URL safety layer 对 embedded userinfo 做统一 fail-closed 拒绝，而不只依赖 CLIProxy sidecar adapter 私有检查。

完成回报：

- `assertSafeConnectorAuthorizationUrl(...)` 在 host/protocol policy 判断前解析并拒绝 `username` 或 `password` 非空的 URL。
- 新增 tests 覆盖 `https://user:pass@connect.example.com/oauth` 与 `https://user@connect.example.com/oauth`，均抛出 `supplier_connector_authorization_url_not_allowed`。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/connector-safety.test.ts` 通过，3 files / 240 tests。
- `npm test` 通过，47 files / 581 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 已观察到：shared safety layer 初始未拒绝 allowlisted host 上的 embedded userinfo。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 145. Supplier refresh safeMessage split-alias redaction hardening

本轮 scope：

- 文件：`src/modules/suppliers/supplier-service.ts`
- 文件：`tests/unit/supplier-service.test.ts`
- 目标：`refreshHealthByAccountId(...)` 输出 `safeMessage` 前对 connector 返回的边界 control/format chars 与 split secret aliases 做 fail-closed normalization/redaction，避免 token / credential / connector ref 通过 Unicode 或空格拆分绕过 redaction。

完成回报：

- `normalizeSafeMessage(...)` 先做边界 cleanup，再分别执行原始 scrub 与 detection-only split-alias canonicalization；只有 detection pass 发现额外 redaction 时才返回 detection-normalized scrubbed 文本。
- 新增 canonical alias map，覆盖 `token`、`api_key`、`access_token`、`refresh_token`、`authorization`、`set-cookie`、`x_api_key` 以及 connector/account credential ref aliases。
- 新增 tests 覆盖 control/format-only message omission、边界 control/format cleanup、Unicode format char split、Unicode space separator split、ASCII-space split、literal `[redacted]` 分支绕过、broader ASCII/Unicode split aliases。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/integration/supplier-connector-contract.test.ts` 通过，3 files / 238 tests。
- `npm test` 通过，47 files / 603 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagents 完成，主窗口统一验收。
- RED 已观察到：split aliases 初始可通过 Unicode format chars、Unicode separators、ASCII spaces，以及 broader alias set 绕过 redaction。
- 初次复审发现 HIGH/MEDIUM：normalization 顺序、全局字符删除、Unicode/ASCII split aliases、alias-set coverage 不完整；已由 subagents 修复并复验。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 146. CLIProxy sidecar response content-type fail-closed parity coverage

本轮 scope：

- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：补齐 sidecar `startConnection(...)` / `completeConnection(...)` / `refreshHealth(...)` 对 2xx valid JSON 但缺失或非 JSON `content-type` 的 fail-closed parity 覆盖。

完成回报：

- Completion failure matrix 新增 valid JSON body with missing `content-type` 与 `application/jsonp`，确认 request-sent completion ambiguity 仍走 `ConnectorCompletionUnknownError`。
- Start failure matrix 新增 valid JSON body with missing `content-type`，确认仍抛 generic `cliproxy_sidecar_start_failed`。
- Refresh failure matrix 新增 valid JSON body with missing `content-type`，确认仍抛 generic `cliproxy_sidecar_refresh_health_failed`。
- 本 slice 仅增加行为覆盖，未修改 runtime adapter code。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/integration/supplier-connector-contract.test.ts` 通过，3 files / 238 tests。
- `npm test` 通过，47 files / 603 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 已观察到：缺失 `content-type` 的 valid JSON response 初始未被对应 failure matrix 覆盖。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 147. Supplier connector contract keyset and immutability guards

本轮 scope：

- 文件：`tests/integration/supplier-connector-contract.test.ts`
- 目标：补齐 mock / sidecar / unavailable connectors 的 deterministic keyset、fresh frozen result snapshot、nested model-array immutability 与 no raw internals contract coverage。

完成回报：

- Mock `startConnection(...)` 新增 fresh/equal/not-same/frozen/keyset/no request internals assertions。
- Mock `completeConnection(...)` 新增 fresh/equal/not-same/frozen/keyset/no request internals assertions。
- Mock 与 sidecar `refreshHealth(...)` 新增 fresh/equal/not-same/frozen/keyset、`supportedModels` frozen、无 raw account refs assertions。
- Unavailable connector start/complete/refresh 新增 deterministic unavailable shape、exact keyset 与 frozen assertions。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/integration/supplier-connector-contract.test.ts` 通过，3 files / 238 tests。
- `npm test` 通过，47 files / 603 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 已观察到：contract suite 初始未覆盖 result keyset/frozen snapshot parity。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 148. CLIProxy refresh supportedModels text hardening

本轮 scope：

- 文件：`src/modules/connector/cliproxy-sidecar-connector.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：sidecar `refreshHealth(...)` response 的 `supportedModels` entries fail closed 拒绝 blank / overlong / malformed Unicode text，避免不可信 model names 进入 supplier account safe view。

完成回报：

- 新增 `supportedModelMaxLength = 256`。
- `refreshHealthResponseSchema.supportedModels` 每个 item 现在要求 non-empty、trim 后非空、长度上限，并拒绝 `\p{Cc}` / `\p{Cf}` / `\p{Zl}` / `\p{Zp}`。
- 新增 tests 覆盖 blank entry、overlong entry、Unicode line separator entry，并确认失败仍使用 generic `cliproxy_sidecar_refresh_health_failed` 且不泄漏 raw model/secret bait。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts tests/integration/supplier-connection-service.test.ts` 通过，3 files / 256 tests。
- `npm test` 通过，47 files / 611 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 已观察到：blank / overlong / Unicode separator `supportedModels` entries 初始被 accepted。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 149. Supplier account unit safe view redaction contract

本轮 scope：

- 文件：`tests/unit/supplier-service.test.ts`
- 目标：补齐 `toSupplierAccountView(...)` safe output contract，锁定 view 不泄漏 private connector refs、credential refs、token-like/request-internal fields，并保持 frozen snapshot。

完成回报：

- 新增 adversarial `SupplierAccountRecord` characterization test。
- 覆盖 `connectorAccountRef`、`encryptedCredentialRef`、raw connector/credential refs、access/refresh token bait、authorization header、request headers/body 等字段和值不出现在 serialized safe view。
- 确认返回 view 为 frozen snapshot。
- 本 slice 为 test-only coverage，现有 runtime 行为已满足 contract。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts tests/integration/supplier-connection-service.test.ts` 通过，3 files / 256 tests。
- `npm test` 通过，47 files / 611 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 未出现：新增 test 作为 characterization coverage 首次即通过。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 150. Supplier connection integration view redaction parity

本轮 scope：

- 文件：`tests/integration/supplier-connection-service.test.ts`
- 目标：补齐 integration coverage，确认 private connector refs / credential refs 已持久化在 DB 私有列时，service-facing list / refresh views 仍不泄漏这些私有值或 session/reservation/token bait。

完成回报：

- 新增 integration test：完成连接后直接查询 DB，确认 `connector_account_ref` 与 `encrypted_credential_ref` 私有列保存 raw refs。
- 同一测试验证 `listAccountViews(...)` 与 `refreshHealthByAccountId(...)` 返回的 serialized safe views 不包含 raw private refs、credential refs、session refs、reservation token、bearer/token bait。
- 验证 connector `safeMessage` 中的敏感字段通过 `[redacted]` 形式输出，允许 sanitized key names 但禁止 raw secret-like values。
- 本 slice 为 test-only coverage，未修改 runtime code。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts tests/integration/supplier-connection-service.test.ts` 通过，3 files / 256 tests。
- `npm test` 通过，47 files / 611 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 已观察到：初始新增 assertion 过宽，会误伤 benign `lastTokenRefreshAt` 与允许的 scrubbed key names；已收窄为 raw leak vectors 后通过。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 151. Structured connector-private redaction parity

本轮 scope：

- 文件：`src/modules/connector/connector-safety.ts`
- 文件：`tests/unit/connector-safety.test.ts`
- 目标：`redactConnectorSecrets(...)` structured metadata redaction 与 safeMessage connector-private aliases 保持一致，避免 nested objects/arrays 中的 connector refs / credential refs / reservation tokens 泄漏。

完成回报：

- `connectorSecretAliases` 新增 exact connector-private aliases：`connectorAccountRef`、`encryptedCredentialRef`、`credentialRef`、`connectorSessionRef`、`completionReservationToken` 及 snake_case / kebab-case variants。
- 新增 tests 覆盖 nested object/array 中 exact aliases 均 redacted。
- 新增 tests 确认 superset diagnostic keys（如 `connectorAccountRefCount`、`credential_ref_hash`）保持可见，避免过度 redaction。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts` 通过，3 files / 282 tests。
- `npm test` 通过，47 files / 628 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 已观察到：structured nested/array connector-private aliases 初始未被 redacted。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 152. CLIProxy allowlist protocol and local-http fail-fast

本轮 scope：

- 文件：`src/modules/connector/cliproxy-sidecar-connector.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：authorization URL allowlist runtime config fail closed；拒绝 invalid protocol，并只允许 local loopback plain HTTP。

完成回报：

- 新增 runtime-invalid protocol tests，覆盖 `ftp:` 与 `javascript:` 通过 `unknown` bypass 时仍被拒绝。
- 新增 non-local HTTPS allowlist acceptance test，确认明确配置的远端 HTTPS 仍可用。
- 新增 local HTTP allowlist tests，覆盖 `localhost`、`127.0.0.1`、`[::1]`、`::1`。
- 新增 non-local HTTP rejection tests，覆盖 `connect.example.com` 与 `internal.connect.example.com`。
- `normalizeAllowlistEntry(...)` 先规范 protocol/host/path，再对 `http:` 执行 local-only gate；`::1` 统一规范为 `[::1]`。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts` 通过，3 files / 282 tests。
- `npm test` 通过，47 files / 628 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 已观察到：runtime-invalid allowlist protocol 与 non-local plain HTTP allowlist 初始未 fail closed。
- Security review MEDIUM 已修复：connector authorization URL allowlist 不再允许 non-local plaintext HTTP。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 153. Supplier completion result text validation fail-closed

本轮 scope：

- 文件：`src/modules/suppliers/supplier-service.ts`
- 文件：`tests/unit/supplier-service.test.ts`
- 目标：supplier service boundary 对 successful connector completion payload 做 defense-in-depth validation；malformed connector refs / credential refs / labels fail closed，不进入 finalize，也不误标 `completion_unknown`。

完成回报：

- `completeReservedConnection(...)` 在 `finalizeConnection(...)` 前验证 `connectorAccountRef`、`encryptedCredentialRef`、`accountLabel`。
- 新增 max length / blank / control-format-line-separator checks，失败统一通过 `failConnectorSession(...)` 清理并返回 `supplier_connector_operation_failed`。
- `assertConnectorResultHasNoFinancialTruth(...)` 失败也改为通过 failed-session cleanup 返回 safe connector error。
- 新增 tests 覆盖 blank ref、overlong credential ref、line separator label、runtime non-string `null` / number / object fields。
- HIGH review finding 已修复：runtime bypass 不再抛出 `TypeError` 留下 completing session，而是 fail closed 并避免 `completion_unknown`。

验证：

- Targeted tests：`npm test -- tests/unit/connector-safety.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/supplier-service.test.ts` 通过，3 files / 282 tests。
- `npm test` 通过，47 files / 628 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 已观察到：malformed successful completion payload 初始可能进入 finalize 或 runtime throw。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 154. Supplier start result validation fail-closed

本轮 scope：

- 文件：`src/modules/suppliers/supplier-service.ts`
- 文件：`tests/unit/supplier-service.test.ts`
- 目标：supplier service 在持久化 pending connector session 前，对 successful connector start payload 做 defense-in-depth validation。

完成回报：

- `startConnection(...)` 现在先验证 safe started result，再执行 authorization URL policy 和 `createConnectorSession(...)`。
- 新增 connectorSessionRef runtime hardening：blank、overlong、control/format/line/paragraph separator 均 fail closed。
- 新增 expiresAt runtime hardening：拒绝 invalid timestamp 与 calendar-invalid overflow（如 `2026-02-30T00:00:00Z`），接受 1-9 位 fractional seconds 与 `Z`/offset 格式。
- 验证 malformed started payload 不会调用 `createConnectorSession(...)`， outward error 保持 `supplier_connector_operation_failed` 且不泄漏 raw malformed value。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/connector-boundary.test.ts` 通过，3 files / 273 tests。
- `npm test` 通过，47 files / 643 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 已观察到：malformed start payload 初始仍可能进入 session creation；calendar-invalid timestamp 与 valid fractional precision review cases 已通过 TDD 修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 155. CLIProxy start authorizationUrl payload quality hardening

本轮 scope：

- 文件：`src/modules/connector/cliproxy-sidecar-connector.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：sidecar start response 的 `authorizationUrl` 在返回 service 前执行 payload quality fail-closed checks，避免 abusive URL text 进入后续流程。

完成回报：

- `startResponseSchema.authorizationUrl` 新增 8192 长度上限和 control/format/line/paragraph separator 拒绝。
- 新增 tests 覆盖 overlong URL、Unicode format control、line separator、paragraph separator 均 fail closed，错误保持 `cliproxy_sidecar_start_failed` 且不泄漏 raw URL 或 bearer token。
- 新增 test 验证约 7k chars 的 allowlisted realistic OAuth URL 可通过，修复 review 中 4096 cap 可能过度阻断的问题。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/connector-boundary.test.ts` 通过，3 files / 273 tests。
- `npm test` 通过，47 files / 643 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 已观察到：abusive `authorizationUrl` 初始未被 schema quality gate 拒绝；4096 cap 对 realistic long URL 初始过度阻断。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 156. Connector boundary symbol-key fail-closed

本轮 scope：

- 文件：`src/modules/connector/connector-boundary.ts`
- 文件：`tests/unit/connector-boundary.test.ts`
- 目标：connector result boundary 对 symbol-keyed own properties fail closed，关闭非 string key 隐藏 payload surface。

完成回报：

- `assertAllowedConnectorKeys(...)` traversal 在 descriptor/accessor 检查后新增 symbol-key own property 检查。
- `assertNoSymbolKeys(...)` 对任何 own symbol key 或 symbol introspection failure 均抛出 `connector_result_contains_marketplace_financial_truth`。
- 新增 unit test 覆盖 connector payload 携带 enumerable symbol-keyed own property 时 fail closed。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/connector-boundary.test.ts` 通过，3 files / 273 tests。
- `npm test` 通过，47 files / 643 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 已观察到：symbol-keyed own properties 初始未被 connector boundary 拒绝。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 157. CLIProxy refreshHealth safeMessage character fail-closed

本轮 scope：

- 文件：`src/modules/connector/cliproxy-sidecar-connector.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：sidecar refreshHealth response 的 `safeMessage` 在 connector boundary 拒绝 control/format/line/paragraph separator chars，避免异常文本进入 service safe view。

完成回报：

- `refreshHealthResponseSchema.safeMessage` 新增 `\p{Cc}` / `\p{Cf}` / `\p{Zl}` / `\p{Zp}` fail-closed refinement。
- 新增 tests 覆盖 CRLF、U+2028、U+2029、U+202E 均返回 generic `cliproxy_sidecar_refresh_health_failed`。
- 错误序列化断言确认不泄漏 raw safeMessage、bearer token、connector account ref。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/connector-safety.test.ts tests/unit/supplier-service.test.ts` 通过，3 files / 312 tests。
- `npm test` 通过，47 files / 659 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 已观察到：refreshHealth `safeMessage` 初始允许 disallowed chars。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 158. Completion reservation time redaction parity

本轮 scope：

- 文件：`src/modules/connector/connector-safety.ts`
- 文件：`tests/unit/connector-safety.test.ts`
- 文件：`src/modules/suppliers/supplier-service.ts`
- 文件：`tests/unit/supplier-service.test.ts`
- 目标：将 `completionReservedUntil` 作为 account-operation internal metadata，与 reservation token/session ref 等 connector-private aliases 保持 redaction parity。

完成回报：

- `redactConnectorSecrets(...)` structured alias set 新增 `completionReservedUntil`、`completion_reserved_until`、`completion-reserved-until`。
- `scrubSafeConnectorMessage(...)` alias set 同步新增以上 variants，覆盖 plain 与 encoded callback fragments。
- `safeMessageSplitAliasCanonicalEntries` 同步新增以上 variants，修复 split/Unicode-obfuscated alias path 的 review blocker。
- 新增 tests 覆盖 nested/array structured metadata、superset diagnostic keys、plain/encoded safeMessage、ASCII 与 Unicode split-alias redaction parity。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/connector-safety.test.ts tests/unit/supplier-service.test.ts` 通过，3 files / 312 tests。
- `npm test` 通过，47 files / 659 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 已观察到：`completionReservedUntil` 初始未在 structured/safeMessage/split-alias paths 全部 redacted。
- Security/TypeScript MEDIUM review blocker 已修复：service split-alias canonical list 与 connector-safety aliases 同步。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 159. User-scoped refreshHealth account id fail-fast

本轮 scope：

- 文件：`src/modules/suppliers/supplier-service.ts`
- 文件：`tests/unit/supplier-service.test.ts`
- 目标：user-scoped `refreshHealth(...)` 对明显 malformed `supplierAccountId` 在 repository/connector 调用前 fail fast。

完成回报：

- `refreshHealth(...)` 开始处调用 `assertValidSupplierAccountIdForUserScopedLookup(...)`。
- 新增 boundary checks：blank、trim drift、control/format/line/paragraph separator chars、超过 256 chars 均返回 `supplier_account_not_found`。
- 保留当前内部 ID 兼容性：`supplier-account-1` 与 UUID 格式仍进入 repository lookup，由 ownership/not-found 逻辑处理。
- 新增 tests 验证 malformed IDs 不调用 repository，也不调用 connector；valid existing formats 不被 fail-fast 误伤。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts tests/unit/connector-safety.test.ts tests/unit/supplier-service.test.ts` 通过，3 files / 312 tests。
- `npm test` 通过，47 files / 659 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- RED 已观察到：malformed account id 初始会进入 repository lookup。
- Code review MEDIUM 已修复：user-scoped account id guard 不再只检查 blank/outer whitespace。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 160. Supplier streaming connector-path acceptance slice

本轮 scope：

- 文件：`src/modules/suppliers/supplier-streaming-service.ts`
- 文件：`tests/unit/supplier-streaming-service.test.ts`
- 目标：切到 PRP Phase 2 验收链路，用 mocked connector 证明一次 supplier streaming request 可通过 connector path 执行并产出可用于 request-attempt finalization 的安全 lifecycle events。

完成回报：

- 新增 internal `createSupplierStreamingService(...)`，按 supplier ownership 解析 account，构造 frozen connector request，并调用 `connector.executeStreamingRequest(...)`。
- streaming 输出重建为 frozen safe events，覆盖 `first_token`、`chunk`、`usage_received`、`completed`、`upstream_failed`，并剥离 connector refs、credential refs、session/reservation internals。
- request/messages 在 repository await 前 snapshot，避免 caller-owned mutable messages 经 async gap 篡改 connector input。
- 增加 trust-boundary guards：request 字段、malformed connector events、raw connector iterator errors、timestamp/upstream request id/failure code/chunk delta primitive fields 均 fail closed 或 redacted。
- chunk delta 允许正常 LLM 多行文本空白（`\n`、`\r`、`\t`），同时继续拒绝 NUL/ESC、format controls、line/paragraph separators 和 overlong payloads。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-streaming-service.test.ts` 通过，1 file / 28 tests。
- `npm test` 通过，48 files / 687 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagents 完成，主窗口统一验收。
- RED 已观察到：缺少 streaming service、message snapshot immutability、malformed events、raw connector errors、primitive leakage guards、多行 chunk 兼容性等路径均曾失败。
- Code/security/TypeScript review 中发现的所有 CRITICAL/HIGH/MEDIUM 均已交由 subagent 修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 161. Gateway lifecycle persistence skeleton

本轮 scope：

- 文件：`src/modules/database/migrations.ts`
- 文件：`src/modules/suppliers/supplier-repository.ts`
- 文件：`src/modules/suppliers/supplier-gateway-lifecycle-service.ts`
- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 文件：`tests/integration/migration.test.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 文件：`tests/unit/supplier-service.test.ts`
- 目标：沿 PRP Phase 3 验收链路新增 internal-only gateway request / route attempt / usage event lifecycle skeleton，用 mocked supplier streaming path 验证 started/routed/first_token/completed/upstream_failed 持久化。

完成回报：

- 新增 `0004_gateway_lifecycle_skeleton` migration，创建 `gateway_requests`、`route_attempts`、`usage_events`。
- `gateway_requests` 通过 composite FK 约束 `(supplier_account_id, supplier_user_id, provider)`，防止 account ownership/provider mismatch。
- `SupplierRepository` 新增 gateway/route/usage lifecycle 写入方法，terminal update 使用 `RETURNING id` guard 避免 silent no-op。
- 新增 internal `createSupplierGatewayLifecycleService(...)`，在 supplier ownership 校验后串接 existing supplier streaming service，并持久化 request_started、routed、first_token、usage_received、completed、upstream_failed events。
- first_token 只持久化一次；successful stream 将 gateway/route 标为 completed；emitted upstream_failed 和 thrown stream iteration 均标为 upstream_failed。
- stream iteration catch path 对 terminal failure persistence 做 best-effort，不向 caller 泄露 raw connector/repository/DB error，统一抛出 `supplier_connector_operation_failed`。
- usage payload 对 upstream request id、failure code、safe message 和 usage numbers 做最小 allowlist/sanitize/cap。
- 本切片不新增 public `/v1` route、buyer API key CRUD、ledger/finalizer、真实 sidecar/凭证、支付、部署或 admin/public 权限边界。

验证：

- RED 已观察到：新增 lifecycle integration test 初始因缺少 service/module 失败。
- Targeted tests：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts tests/integration/migration.test.ts` 通过，2 files / 8 tests。
- `npm test` 通过，49 files / 692 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagents 完成，主窗口统一验收。
- Code/security/TypeScript review 中发现的 CRITICAL/HIGH/MEDIUM 均已交由 subagent 修复。
- 修复内容包括 mid-stream throw terminalization、terminal persistence failure generic rethrow、payload sanitization、terminal update row-count guards、DB ownership composite FK 和 deterministic lifecycle test ordering。
- Final focused TypeScript re-review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final focused security re-review 通过，无 CRITICAL/HIGH/MEDIUM。

### 162. Internal client_aborted lifecycle capture

本轮 scope：

- 文件：`src/modules/database/migrations.ts`
- 文件：`src/modules/suppliers/supplier-repository.ts`
- 文件：`src/modules/suppliers/supplier-gateway-lifecycle-service.ts`
- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 文件：`tests/integration/migration.test.ts`
- 文件：`tests/integration/migration-rollback.test.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 文件：`tests/unit/supplier-service.test.ts`
- 目标：沿 PRP Phase 3 验收链路新增 internal-only `client_aborted` lifecycle capture，用 mocked streaming early-close 验证 gateway/route/usage terminal persistence。

完成回报：

- 新增 `0005_gateway_lifecycle_client_aborted` migration，将 `gateway_requests.status`、`route_attempts.status` 和 `usage_events.event_type` 扩展为允许 `client_aborted`。
- `0005` 起为 lifecycle terminal CHECK 使用显式 constraint 名称，并兼容清理 0004 的 auto-generated constraint names。
- `0005` rollback 不再删除 `client_aborted` usage history，而是 remap 为 legacy `upstream_failed` 并保留 `legacyEventType: clientAborted` payload marker。
- `SupplierRepository` 新增 `abortGatewayRequest(...)` 和 `abortRouteAttempt(...)`，使用 parameterized SQL 与 `RETURNING id` guard。
- `createSupplierGatewayLifecycleService(...)` 在 consumer early close 且尚无 terminal state 时 best-effort 持久化 `client_aborted` usage event，并将 gateway/route 标为 `client_aborted`。
- early close 与 stream throw、natural non-terminal stream exhaustion 区分处理；clean abort 不转换为 `supplier_connector_operation_failed`。
- abort persistence 失败不会向 caller 泄露 raw repository/DB error，并新增 structured warning telemetry 供 audit/observability 使用。
- 本切片不新增 public `/v1` route、buyer API key CRUD、ledger/finalizer、真实 sidecar/凭证、支付、部署或 admin/public 权限边界。

验证：

- RED 已观察到：新增 `client_aborted` lifecycle/migration tests 初始因 schema/service 未支持而失败。
- Targeted tests：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts tests/integration/migration.test.ts tests/integration/migration-rollback.test.ts` 通过，3 files / 14 tests。
- `npm test` 通过，49 files / 696 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagents 完成，主窗口统一验收。
- Code/security/TypeScript/database review 中发现的 CRITICAL/HIGH/MEDIUM 均已交由 subagent 修复。
- 修复内容包括 natural stream exhaustion 不误记 `client_aborted`、abort persistence failure telemetry、rollback history preservation、显式 CHECK constraint names 和 abort failure test 覆盖。
- Final code re-review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security re-review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript re-review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final database re-review 通过，无 CRITICAL/HIGH/MEDIUM；仅剩 constraint-name drift LOW note，非本 slice 阻塞项。

### 163. Internal chat completions request contract skeleton

本轮 scope：

- 文件：`src/modules/gateway/gateway-chat-completions-request-contract.ts`
- 文件：`tests/unit/gateway-chat-completions-request-contract.test.ts`
- 目标：沿 PRP Phase 3 验收链路新增 OpenAI-compatible `/v1/chat/completions` internal request contract skeleton，不挂载 public route、不实现 buyer auth、不触碰 DB/供应商调用。

完成回报：

- 新增 internal `normalizeGatewayChatCompletionsRequest(...)`，解析 unknown raw body 并归一化最小 chat completions request contract。
- 支持 MVP 字段：`model`、`messages`、可选 `stream`；message role 限定为 `system`、`user`、`assistant`，content 为 string。
- 对 model/content 做 trim；`stream` 缺省为 `false`；保留 message order；返回结构和 message 对象均 freeze。
- 增加 named limits：model length、messages count、content length，并覆盖 exact max boundary 与 over-limit rejection。
- 错误路径返回稳定 internal error codes，不回显 raw request body。
- trust-boundary hardening：仅接受 `Object.prototype` 或 null-prototype JSON-like objects，并要求 `model`、`messages`、`stream`、message `role/content` 为 own properties，拒绝 inherited prototype-chain values。
- 本切片不新增 `app/api/v1/chat/completions/route.ts`、buyer API key/auth、DB migration、supplier/sidecar call、ledger/finalizer、支付、部署或 public/admin 权限边界决策。

验证：

- RED 已观察到：新增 unit tests 初始因缺少 `@/modules/gateway/gateway-chat-completions-request-contract` module 失败；review-fix 阶段 inherited property tests 初始失败。
- Targeted tests：`npm test -- tests/unit/gateway-chat-completions-request-contract.test.ts` 通过，1 file / 13 tests。
- `npm test` 通过，50 files / 709 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- Code/security/TypeScript review 中发现的 CRITICAL/HIGH/MEDIUM 均已交由 subagent 修复。
- 修复内容包括 prototype-chain own-property hardening 和 exact max-boundary positive tests。
- Final code re-review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security re-review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript re-review 通过，无 CRITICAL/HIGH/MEDIUM。

### 164. Internal chat completions gateway service adapter

本轮 scope：

- 文件：`src/modules/gateway/gateway-chat-completions-service.ts`
- 文件：`tests/unit/gateway-chat-completions-service.test.ts`
- 目标：沿 PRP Phase 3 验收链路新增 internal-only gateway service adapter skeleton，把 chat completions request contract 接到 supplier gateway lifecycle service，不挂载 public route、不实现 buyer auth、不触碰 DB/真实供应商调用。

完成回报：

- 新增 `createGatewayChatCompletionsService(...)` internal adapter，组合 `normalizeGatewayChatCompletionsRequest(...)` 与注入的 `SupplierGatewayLifecycleService.executeInternalStreamingRequest(...)`。
- Invalid request body 返回 frozen `{ ok: false, errorCode }`，且不会调用 lifecycle service。
- Valid request 使用 normalized `model/messages` 和 internal supplier IDs 委托 lifecycle service，并保留返回的 stream identity。
- 对 `supplierUserId` 和 `supplierAccountId` 增加 fail-closed 本地不变量校验：非空、无 trim drift、仅允许 alphanumeric/underscore/hyphen，避免 caller-owned internal ID 透传造成身份上下文混淆。
- Unit tests 覆盖 invalid request、blank ID、trim-drift ID、malformed ID、valid delegation、caller-owned raw body mutation 不影响 delegated normalized messages。
- 本切片不新增 `app/api/v1/chat/completions/route.ts`、buyer API key/auth、DB migration、supplier/sidecar startup、ledger/finalizer、支付、部署或 public/admin 权限边界决策。

验证：

- RED 已观察到：新增 gateway adapter tests 初始因缺少 module 失败；security review-fix 阶段 invalid internal ID tests 初始失败。
- Targeted tests：`npm test -- tests/unit/gateway-chat-completions-service.test.ts` 通过，1 file / 6 tests。
- `npm test` 通过，51 files / 715 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- Initial code/TypeScript review 无 CRITICAL/HIGH/MEDIUM；initial security review 发现 MEDIUM：caller-supplied supplier IDs 缺少本地 invariant checks。
- MEDIUM 已交由 subagent 修复，新增 fail-closed internal ID validation 与 unit coverage。
- Final code re-review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security re-review 通过，无 CRITICAL/HIGH/MEDIUM，确认上一轮 MEDIUM 已解决。
- Final TypeScript re-review 通过，无 CRITICAL/HIGH/MEDIUM。

### 165. Internal mocked gateway streaming integration

本轮 scope：

- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 目标：沿 PRP Phase 3 验收链路新增 tests-only internal mocked streaming integration，证明 gateway chat completions adapter 能组合现有 lifecycle service、supplier streaming service 和 mock connector 完成单供应商 streaming path。

完成回报：

- 新增 integration test，通过 `createGatewayChatCompletionsService(...)` 调用 valid chat completions raw body，并经由 real `SupplierGatewayLifecycleService`、`SupplierStreamingService` 和 mocked connector 产出 stream events。
- 验证 mocked connector 的 `first_token`、两个 `chunk`、`usage_received`、`completed` events 被 gateway adapter 返回的 stream 消费到。
- 验证 lifecycle persistence 记录 completed gateway/route state，并写入 `request_started`、`routed`、`first_token`、`usage_received`、`completed` usage events。
- 新增 invalid gateway request integration test，确认 raw body invalid 时返回 parse error，且不会创建 `gateway_requests`、`route_attempts`、`usage_events` rows。
- 顺手修复同文件既有 unsafe `unknown -> Error` test casts，改为本地 `toError(...)` narrowing helper，以满足 TypeScript review。
- 本切片未修改 production code；不新增 public `/v1/chat/completions` route、buyer auth/API key、DB migration、ledger/finalizer、真实 sidecar/凭证、支付、部署或 public/admin 权限边界决策。

验证：

- Composition-proof tests 作为 tests-only slice 在现有实现上直接 GREEN；review-fix 后 targeted tests 继续通过。
- Targeted tests：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts` 通过，1 file / 9 tests。
- `npm test` 通过，51 files / 717 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- Initial code/security review 无 CRITICAL/HIGH/MEDIUM。
- Initial TypeScript review 发现 HIGH：同文件既有 `error as Error` casts 未做 unknown narrowing。已交由 subagent 修复为 `toError(...)` helper。
- Final code re-review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security re-review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript re-review 通过，无 CRITICAL/HIGH/MEDIUM。

### 166. Internal gateway model rejection guard

本轮 scope：

- 文件：`src/modules/gateway/gateway-chat-completions-model-allowlist.ts`
- 文件：`src/modules/gateway/gateway-chat-completions-service.ts`
- 文件：`tests/unit/gateway-chat-completions-service.test.ts`
- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 目标：沿 PRP Phase 3 验收链路新增 internal-only model allowlist/rejection guard，覆盖 disallowed model gateway test，不触碰 public route、buyer auth、schema 或产品化 catalog 管理。

完成回报：

- 新增 internal beta model allowlist helper，允许 PRP 已确认 beta scope：`gpt-5.5`、`gpt-5.4`、`gpt-5.3-codex`、`gpt-5.3-codex-spark`。
- `createGatewayChatCompletionsService(...)` 在 request normalization 与 internal supplier ID 校验后、lifecycle/connector invocation 前执行 fail-closed model guard。
- Disallowed normalized model 返回 frozen `{ ok: false, errorCode: 'gateway_chat_completions_model_not_allowed' }`，且不会调用 lifecycle service。
- Unit tests 覆盖 disallowed model rejection、allowed beta model delegation、invalid internal ID rejection 使用 allowed model 以避免测试互相遮蔽。
- Integration test 覆盖 disallowed model 时不会创建 `gateway_requests`、`route_attempts`、`usage_events` rows。
- 本切片不新增 `GET /v1/models`、public `/v1/chat/completions` route、buyer API key/auth、DB migration、admin-managed catalog、pricing、ledger/finalizer、真实 sidecar/凭证、支付或部署。

验证：

- RED 已观察到：新增 disallowed-model unit/integration tests 初始失败。
- Targeted tests：`npm test -- tests/unit/gateway-chat-completions-service.test.ts tests/integration/supplier-gateway-lifecycle-service.test.ts` 通过，2 files / 17 tests。
- `npm test` 通过，51 files / 719 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- Diff 验收时发现 unit test object literal formatting 被意外拼接，已交由 subagent 做 formatting-only cleanup。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 167. Internal buyer API key crypto primitives

本轮 scope：

- 文件：`src/modules/buyer-keys/buyer-api-key-primitives.ts`
- 文件：`tests/unit/buyer-api-key-primitives.test.ts`
- 目标：沿 PRP Phase 3 buyer gateway skeleton 验收链路新增 internal-only buyer API key crypto primitives，不新增 route、auth middleware、DB schema、public/admin 权限边界或真实凭证处理。

完成回报：

- 新增 `createBuyerApiKeyMaterial()`，生成一次性 plaintext key、display prefix 和 salted one-way hash。
- Plaintext key 使用 `eak_` prefix；display prefix 只暴露固定短前缀，不包含完整 key。
- Stored hash 使用 versioned/self-describing format：`scrypt$v1$N=16384,r=8,p=1,dkLen=64$<salt>$<derivedKey>`。
- `verifyBuyerApiKey(...)` 使用 async Node `crypto.scrypt`，避免同步 KDF 阻塞 event loop。
- Verify path fail-closed：严格校验 hash parts、version、params、base64url salt、固定 salt encoded length、derived key length；malformed/tampered hash 返回 false 且不 throw。
- 使用 `timingSafeEqual(...)` 比较 derived key；不把 plaintext key 写入 hash 或 prefix。
- 本切片不新增 buyer API key DB table/repository、HTTP route、Bearer auth middleware、rate limit、scope/cap policy、ledger/finalizer、payment 或 public/admin 权限边界。

验证：

- RED 已观察到：async API expectation、tampered derived length、oversized/invalid salt tests 在旧实现上失败。
- Targeted tests：`npm test -- tests/unit/buyer-api-key-primitives.test.ts tests/unit/gateway-lifecycle-transition-guard.test.ts tests/unit/gateway-stream-event-mapper.test.ts` 通过，3 files / 30 tests。
- `npm test` 通过，54 files / 749 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- Code/security/TypeScript review findings 已全部交由 subagents 修复，包括 untrusted derived length、hash metadata、sync KDF event-loop blocking、unbounded salt 等问题。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 168. Internal gateway lifecycle transition guard

本轮 scope：

- 文件：`src/modules/gateway/gateway-lifecycle-transition-guard.ts`
- 文件：`tests/unit/gateway-lifecycle-transition-guard.test.ts`
- 目标：沿 PRP Phase 3 gateway lifecycle skeleton 验收链路新增 pure lifecycle transition guard，不接 DB/service，不新增 public route、buyer auth、ledger/finalizer、schema migration 或真实 sidecar。

完成回报：

- 新增 `GatewayLifecycleEvent` literal union 和 `evaluateGatewayLifecycleTransition(...)` pure guard。
- 覆盖 normal progression：`request_started -> routed -> first_token -> usage_received -> completed`。
- 覆盖 pre-first-token upstream failure 与 retry：fresh `upstream_failed` 后只允许 `retried`，且 retry state 按 latest failure/retry sequence 判断，不再使用 history-global includes。
- 覆盖 retry after `first_token` 拒绝，避免 partial-stream failover。
- 覆盖 terminal behavior：`client_aborted`、`finalized` 后拒绝后续事件；`completed` 后只允许 `finalized`，拒绝 routed/first_token/usage/upstream_failed/client_aborted/retried 等 regression。
- Result objects 均 frozen，便于后续 service boundary 安全复用。
- 本切片不修改既有 lifecycle persistence service，不新增 HTTP route、DB migration、ledger billing policy 或 public/admin 权限边界。

验证：

- RED 已观察到：post-completed regression、fresh upstream failure after retry 等测试在旧实现上失败。
- Targeted tests：`npm test -- tests/unit/buyer-api-key-primitives.test.ts tests/unit/gateway-lifecycle-transition-guard.test.ts tests/unit/gateway-stream-event-mapper.test.ts` 通过，3 files / 30 tests。
- `npm test` 通过，54 files / 749 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- Code/security/TypeScript review findings 已全部交由 subagents 修复，包括 `client_aborted` after completed、post-completed non-terminal regression、fresh upstream failure after retry sequence bug。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 169. Internal gateway stream event mapper

本轮 scope：

- 文件：`src/modules/gateway/gateway-stream-event-mapper.ts`
- 文件：`tests/unit/gateway-stream-event-mapper.test.ts`
- 目标：沿 PRP Phase 3 streaming gateway skeleton 验收链路新增 pure stream event mapper，将 connector stream events 映射为安全 internal gateway frames，不新增 public SSE/OpenAI response contract、HTTP route、真实 sidecar、DB/schema 或 ledger billing policy。

完成回报：

- 新增 `mapGatewayStreamEvent(...)`，将 connector `chunk` 映射为 frozen `{ type: 'delta', delta }`，将 `completed` 映射为 frozen `{ type: 'done' }`。
- `upstream_failed` 和 malformed/unknown inputs 均 fail-closed 为 frozen redacted `{ type: 'error', errorCode: 'gateway_upstream_failed' }`，不泄露 `failureCode`、`safeMessage`、stack details 或 extra fields。
- `first_token`、`usage_received` 等 persistence-only known events 返回 `null`，保留给 lifecycle persistence 而不下发给 gateway stream frame。
- Runtime narrowing 不使用 unsafe cast/`any`；chunk `delta` 必须为 string。
- 增加 64 KiB UTF-8 byte-length delta 上限，oversized ASCII 或 multibyte delta 均 fail-closed，避免单帧 payload 放大。
- 本切片不定义 public streaming wire format、不实现 `/v1/chat/completions` route、不接 buyer auth、ledger/finalizer、真实 sidecar 或部署配置。

验证：

- RED 已观察到：malformed chunk、unknown string event、oversized delta、UTF-8 byte-length over-budget tests 在旧实现上失败。
- Targeted tests：`npm test -- tests/unit/buyer-api-key-primitives.test.ts tests/unit/gateway-lifecycle-transition-guard.test.ts tests/unit/gateway-stream-event-mapper.test.ts` 通过，3 files / 30 tests。
- `npm test` 通过，54 files / 749 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- Code/security/TypeScript review findings 已全部交由 subagents 修复，包括 unsafe runtime narrowing、unknown string fail-open、unbounded delta、UTF-16 code-unit vs UTF-8 byte-length limit。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 170. Internal gateway chat completions safe stream frames

本轮 scope：

- 文件：`src/modules/gateway/gateway-chat-completions-service.ts`
- 文件：`tests/unit/gateway-chat-completions-service.test.ts`
- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 目标：将已完成的 `mapGatewayStreamEvent(...)` 接入 internal gateway chat completions adapter，让 internal service caller 收到安全 gateway stream frames，而不是 raw connector/lifecycle events；不新增 public route、buyer auth、schema migration、payment/ledger、真实 sidecar 或部署配置。

完成回报：

- `GatewayChatCompletionsServiceResult` 成功分支现在返回 `AsyncIterable<InternalGatewayStreamFrame>`。
- Adapter 对 lifecycle raw stream 逐项调用 `mapGatewayStreamEvent(...)`：`chunk` -> `{ type: 'delta', delta }`，`completed` -> `{ type: 'done' }`，`upstream_failed`/malformed/unknown -> redacted `{ type: 'error', errorCode: 'gateway_upstream_failed' }`。
- `first_token`、`usage_received` 等 persistence-only events 被过滤，不进入 returned gateway stream frames；lifecycle DB persistence 路径仍由 integration test 验证。
- 增加 `MAX_RAW_LIFECYCLE_STREAM_EVENTS = 10_000` raw-event budget，超过后只 yield 一个 redacted safe error frame 并停止，避免 misbehaving upstream 导致无限转发/resource pinning。
- Gateway adapter dependency boundary 改为 lifecycle-like service returning `AsyncIterable<unknown>`，同时复用真实 lifecycle request input type；测试中 malformed stream 可按 `unknown` 诚实建模，不再将 unknown fixture 伪装为 `ConnectorStreamEvent`。
- Unit/integration tests 覆盖 chunk/completed mapping、persistence-only filtering、upstream failure redaction、malformed/unknown fail-closed、raw event budget stop，以及 mocked connector lifecycle composition path 的 safe frames + DB lifecycle persistence。

验证：

- RED 已观察到：新增 adapter stream mapping tests 在旧实现上失败，integration test 也暴露旧断言仍期待 raw connector events。
- Targeted tests：`npm test -- tests/unit/gateway-chat-completions-service.test.ts tests/integration/supplier-gateway-lifecycle-service.test.ts tests/unit/gateway-stream-event-mapper.test.ts` 通过，3 files / 32 tests。
- `grep -n "as AsyncIterable<ConnectorStreamEvent>" tests/unit/gateway-chat-completions-service.test.ts` 无匹配。
- `npm test` 通过，54 files / 753 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD/build-fix subagents 完成，主窗口统一验收。
- Code/security/TypeScript review findings 已全部交由 subagents 修复，包括 unbounded stream forwarding、unsafe test stream casts、过宽 `unknown[]` frame collectors。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 171. Internal gateway lifecycle telemetry query seam

本轮 scope：

- 文件：`src/modules/suppliers/supplier-repository.ts`
- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 文件：`tests/unit/supplier-service.test.ts`
- 目标：为 Phase 3 basic request lifecycle / route_attempt / usage_event 验收增加 internal read-only repository query seam，让内部测试/服务可按 gateway request id 查询 persisted route attempts 和 usage events；不新增 schema migration、public route、buyer auth、ledger/finalizer、真实 sidecar 或部署配置。

完成回报：

- 新增 `SupplierRouteAttemptTelemetryRecord` / `SupplierUsageEventTelemetryRecord` 及对应 literal union event/status types。
- `SupplierRepository` 新增 `listRouteAttemptsByGatewayRequestId(...)` 和 `listUsageEventsByGatewayRequestId(...)`。
- 查询使用参数化 `$1`，只返回 telemetry metadata（ids、status/event type、timestamps、connector type），不返回 payload、connector refs、credentials、failureCode、safeMessage 或 raw internals。
- 返回值为 frozen readonly arrays + frozen records；timestamp 经 `toIsoString(...)` 统一。
- 查询排序确定性：route attempts 按 `created_at, id`；usage events 按 `created_at` + lifecycle event precedence + `id`。
- 现有 migrations 已包含匹配查询形态的索引：`idx_route_attempts_gateway_request_created` 和 `idx_usage_events_gateway_request_created`，无需本轮 schema 变更。
- mocked connector/lifecycle integration test 改用 repository seam 验证 route attempt 与 usage events；unit test mock repositories 仅补齐新增接口。

验证：

- RED 已观察到：新增 integration test 在旧 repository 上失败，报 `repository.listRouteAttemptsByGatewayRequestId is not a function`。
- Targeted tests：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts tests/unit/supplier-service.test.ts tests/unit/cliproxy-sidecar-connector.test.ts` 通过，3 files / 284 tests。
- `npm run typecheck` 通过。
- `npm test` 通过，54 files / 753 tests。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- Database review 提示若缺少复合索引会有 MEDIUM 性能风险；主窗口核对 migrations 后确认既有索引已覆盖，无需 schema 变更。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 172. Internal gateway chat completions rejection-code seam

本轮 scope：

- 文件：`src/modules/gateway/gateway-chat-completions-request-contract.ts`
- 文件：`src/modules/gateway/gateway-chat-completions-service.ts`
- 文件：`tests/unit/gateway-chat-completions-request-contract.test.ts`
- 文件：`tests/unit/gateway-chat-completions-service.test.ts`
- 目标：为 internal gateway chat completions adapter 增加有限、可枚举、可测试的 request rejection code seam，并补齐 lifecycle invocation/iteration failure 的 redacted safe failure handling；不新增 public route、buyer auth、schema migration、payment/ledger、真实 sidecar 或部署配置。

完成回报：

- `gateway-chat-completions-request-contract` 导出 frozen canonical `GATEWAY_CHAT_COMPLETIONS_PARSE_ERROR_CODES`，`GatewayChatCompletionsParseErrorCode` 由 const list 派生，避免 service 侧重复维护 parse error literals。
- `gateway-chat-completions-service` 导出 frozen `GATEWAY_INTERNAL_CHAT_COMPLETIONS_REJECTION_CODES`，组合 canonical parse codes 与 internal-only rejection codes。
- `GatewayChatCompletionsServiceResult` 的失败分支从宽泛 `string` 收窄为 `GatewayInternalChatCompletionsRejectionCode`。
- `executeInternalStreamingRequest(...)` 同步抛错时返回 frozen `{ ok: false, errorCode: 'gateway_upstream_failed' }`，不暴露 thrown error message。
- lifecycle async iterator 抛错时只 yield 一个 redacted `{ type: 'error', errorCode: 'gateway_upstream_failed' }` frame 并停止，不暴露 thrown error message。
- 新增 optional `emitDiagnostic(...)` seam，在 sync invocation failure 和 async iterator failure 时发出最小内部诊断事件；diagnostic payload 不包含 thrown error message。
- Tests 覆盖 canonical parse code list、internal rejection code list 的 frozen/finite/unique/string-only 属性、sync invocation failure redaction + diagnostic、iterator failure redaction + diagnostic。

验证：

- RED 已观察到：新增 rejection-code/diagnostic tests 在旧实现上失败。
- Targeted tests：`npm test -- tests/unit/gateway-chat-completions-service.test.ts tests/unit/gateway-chat-completions-request-contract.test.ts` 通过，2 files / 28 tests。
- `npm test` 通过，54 files / 757 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- Code/security/TypeScript review findings 已全部交由 subagent 修复，包括 duplicated parse error literals、unsafe test cast、sync lifecycle invocation throw redaction、async iterator throw redaction，以及 caught upstream failures 缺少内部诊断信号。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；仅保留 LOW note：diagnostic 中的 internal supplier ids 后续可考虑 hash/tokenize 降低 observability sink 敏感度。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 173. Internal gateway buyer API key verifier seam

本轮 scope：

- 文件：`src/modules/gateway/gateway-buyer-api-key-verifier.ts`
- 文件：`tests/unit/gateway-buyer-api-key-verifier.test.ts`
- 目标：为 Phase 3 buyer gateway auth 增加纯 internal、gateway-facing 的 API key verification seam，复用现有 buyer key hash primitive，并输出有限 typed rejection result；不新增 `/v1` public route、不定义 HTTP/OpenAI error contract、不触碰 schema migration、payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 frozen `GATEWAY_BUYER_API_KEY_REJECTION_CODES`，包含 missing、malformed、hash_missing、invalid 四类 internal rejection code，并由 const list 派生 `GatewayBuyerApiKeyRejectionCode`。
- 新增 `VerifyGatewayBuyerApiKeyInput`，在 gateway boundary 使用 `unknown` 接收 `presentedKey` / `storedHash`，显式收窄后才调用 `verifyBuyerApiKey(...)`。
- 新增 `VerifyGatewayBuyerApiKeyResult`，返回 frozen `{ ok: true }` 或 frozen `{ ok: false, errorCode }`，调用方无需捕获 primitive 异常。
- 输入校验覆盖 missing/null/undefined/blank、non-string、trim-drift、缺少 `eak_` prefix、prefix-only key、missing/blank/non-string/trim-drift hash。
- wrong key、tampered hash 和 primitive throw/reject 均 fail closed 为 `gateway_buyer_api_key_invalid`，不暴露 key/hash 细节。
- Tests 覆盖 rejection code list 的 frozen/finite/unique/string-only 属性、valid generated material 成功路径、presented key/hash boundary failures、wrong key/tampered hash invalid 路径。

验证：

- RED 已观察到：新增 verifier test 在旧实现上失败，报找不到 `@/modules/gateway/gateway-buyer-api-key-verifier`。
- Targeted tests：`npm test -- tests/unit/gateway-buyer-api-key-verifier.test.ts tests/unit/buyer-api-key-primitives.test.ts` 通过，2 files / 14 tests。
- `npm test` 通过，55 files / 763 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- Scope 已从可能触及 public 401/OpenAI response contract 的 gateway preflight route 收窄为 internal-only verifier seam，避免权限边界暂停条件。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 174. Internal gateway auth composer seam

本轮 scope：

- 文件：`src/modules/gateway/gateway-internal-auth-composer.ts`
- 文件：`tests/unit/gateway-internal-auth-composer.test.ts`
- 目标：为 Phase 3 buyer gateway auth 增加纯 internal auth composition seam，组合已完成的 buyer API key verifier 与 chat completions model allowlist，输出有限 typed internal auth result；不新增 `/v1` public route、不定义 HTTP/OpenAI error contract、不触碰 schema migration、payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 frozen `GATEWAY_INTERNAL_AUTH_REJECTION_CODES`，组合 buyer verifier rejection codes 与 internal-only `gateway_buyer_api_key_inactive`、`gateway_auth_model_not_allowed`。
- 新增 `ComposeGatewayInternalAuthInput`，在 internal gateway boundary 使用 `unknown` 接收 `presentedKey`、`storedHash`、`buyerApiKeyStatus`、`model`。
- 新增 `ComposeGatewayInternalAuthResult`，成功返回 frozen `{ ok: true, model }`，失败返回 frozen `{ ok: false, errorCode }`。
- Status 校验要求 exactly `active`；revoked/disabled/inactive/non-string/blank/trim-drift 均 fail closed 为 `gateway_buyer_api_key_inactive`。
- Model 校验要求 non-blank/no-trim-drift string 且通过 existing chat completions allowlist；否则返回 `gateway_auth_model_not_allowed`。
- Key/hash 校验委托 `verifyGatewayBuyerApiKey(...)`，missing/malformed/hash_missing/invalid 等有限 code 透传到 auth composer result。
- Verifier throw/reject path fail closed 为 `gateway_buyer_api_key_invalid`，并通过 optional `emitDiagnostic(...)` 发出 redacted frozen diagnostic `{ code: 'gateway_internal_auth_verifier_failed', verifierStatus: 'threw' }`，不包含 key/hash/error/message。
- Tests 覆盖 rejection code list 的 frozen/finite/unique/string-only 属性、成功路径、buyer verifier code 透传、status/model boundary failures、tampered hash、verifier throw diagnostic redaction。

验证：

- RED 已观察到：新增 composer test 在旧实现上失败，报找不到 `@/modules/gateway/gateway-internal-auth-composer`；diagnostic test 在未支持 injection 前失败。
- Targeted tests：`npm test -- tests/unit/gateway-internal-auth-composer.test.ts tests/unit/gateway-buyer-api-key-verifier.test.ts tests/unit/buyer-api-key-primitives.test.ts` 通过，3 files / 21 tests。
- `npm test` 通过，56 files / 770 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收。
- Scope 保持 internal-only，未修改 route/app/api、gateway chat service、DB schema、connector payload、HTTP status 或 OpenAI response contract。
- Initial TypeScript review 的 MEDIUM（verifier catch 缺少内部诊断）已由 subagent 修复并重新验证。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；仅保留 LOW note：`emitDiagnostic` 若自身抛错，后续可考虑 nested guard，避免诊断 sink 影响 auth fallback。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 175. Internal gateway telemetry read seam hardening

本轮 scope：

- 文件：`tests/integration/supplier-repository-gateway-telemetry-read-seam.test.ts`
- 目标：为 Phase 3 route_attempt / usage_event 内部 read seam 增加 test-only 验收覆盖，验证 repository telemetry 查询只返回指定 gateway request 的安全、冻结、确定性记录；不修改 production code、不新增 public route/HTTP contract、不触碰 schema migration、payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 PGlite integration test 覆盖 unknown gateway request id 返回 frozen empty arrays。
- 覆盖 interleaved gateway A/B route attempts，断言只返回 gateway A records、按当前 seam 顺序返回 expected ids/statuses、array 与每条 record 均 frozen。
- 覆盖 interleaved gateway A/B usage events，断言只返回 gateway A records、按当前 seam 顺序返回 expected ids/event types、array 与每条 record 均 frozen。
- 新增 all-record private/raw field guard，逐条断言 telemetry records 不暴露 `payload`、`rawPayload`、`raw_payload`、`raw`、connector account/session refs 或 encrypted credential refs 的 camelCase/snake_case 变体。
- 测试 fixture 显式关闭每个 PGlite database，避免 integration test handle leak；移除了不稳定的 created_at tie-case 假设，仅验证当前 repository seam 可稳定表达的行为。

验证：

- RED 已观察到：新增 test 文件在旧工作树下首次 targeted run 报 “No test files found”。
- Targeted tests：`npm test -- tests/integration/supplier-repository-gateway-telemetry-read-seam.test.ts` 通过，1 file / 3 tests。
- `npm test` 通过，57 files / 773 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD subagent 完成，主窗口统一验收；production repository/query/schema 未改动。
- Initial TypeScript/code/database/security review 中关于 PGlite teardown、non-null assertion、all-record frozen/private-field assertions、raw/private field variants 的 HIGH/MEDIUM/MEDIUM findings 已由 subagents 修复并重新验证。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM；仅保留 LOW scope hygiene note：`.gitignore`、`package.json` 等本地改动需继续排除提交。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final database review 通过，无 CRITICAL/HIGH/MEDIUM。

### 176. Internal mocked connector streaming contract hardening

本轮 scope：

- 文件：`src/modules/connector/mock-supplier-connector.ts`
- 文件：`tests/integration/supplier-connector-contract.test.ts`
- 目标：为 Phase 2 supplier connector spike / Phase 3 gateway skeleton 之间的 internal mocked streaming contract 增加 OpenAI-like sequence 验收，验证 mock connector 输出安全、确定性、冻结且跨 attempt 无共享对象身份；不新增 public route/HTTP/SSE/OpenAI response contract、不触碰 schema migration、payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 internal OpenAI-like mocked streaming sequence test，覆盖 `first_token`、多个 `chunk`、`usage_received`、`completed` 的顺序与 chunk 文本组装。
- 测试断言序列化 stream events 不泄露 `supplierAccountId`、`connectorAccountRef`、prompt content、secret-looking payload，且不包含 `buyerDebit`、`supplierCredit`、`platformFee`、`wallet`、`ledger` 等 financial truth 字段。
- 测试断言 repeated attempts 按值相等但 array、event object、nested usage object 均不共享身份，并验证 event/usage snapshots 均 frozen。
- 测试断言各 event type 的 keyset 保持有限：`first_token`、`chunk`、`usage_received`、`completed` 只暴露当前 internal contract 所需字段。
- Mock connector 将原 generic deep copy helper 收窄为 event-specific `copyStreamEventSnapshot(...)` / `copyUsageSnapshot(...)`，按 `ConnectorStreamEvent` discriminated union 显式复制并冻结快照。
- `executeStreamingRequest(...)` 每次 yield fresh frozen event snapshot；`copyStreamEventSnapshot(...)` 使用 exhaustive switch 与 `never` guard，避免未来新增 event variant 被静默降级成其他事件。

验证：

- RED/contract gap 已观察到：review 指出旧 mock connector 会跨 repeated streaming attempts 复用同一 frozen event object，无法证明 attempt-level object identity isolation。
- Targeted tests：`npm test -- tests/integration/supplier-connector-contract.test.ts` 通过，1 file / 17 tests。
- `npm test` 通过，57 files / 774 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 TDD/development subagents 完成，主窗口统一验收；scope 保持 internal-only，未修改 route/app/api、DB schema、payment/ledger、credential handling、real sidecar startup 或 deployment config。
- Initial code review 的 MEDIUM（缺少 repeated attempt object identity isolation 与 per-event keyset assertions）已由 subagent 修复并重新验证。
- Initial TypeScript review 的 HIGH/MEDIUM（unsafe test cast、generic deep copy helper cast back to `T`）已由 subagent 修复并重新验证。
- Final code review 对目标 slice 无 CRITICAL/HIGH；仅保留 MEDIUM scope-control warning：工作树仍有 `.gitignore`、`package.json` 等无关本地改动，已通过本 slice 白名单 staging 排除。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 177. Internal gateway auth composer consumer seam

本轮 scope：

- 文件：`src/modules/gateway/gateway-chat-completions-service.ts`
- 文件：`tests/unit/gateway-chat-completions-service.test.ts`
- 目标：为 Phase 3 buyer gateway skeleton 增加纯 internal authenticated chat completions seam，让现有 `composeGatewayInternalAuth(...)` 在 gateway chat completions lifecycle 前被消费；不新增 public `/v1` route、不定义 HTTP/OpenAI response contract、不触碰 schema migration、payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 `handleInternalAuthenticatedRequest(...)` internal entrypoint，接收现有 internal request body / supplier ids 以及 `presentedKey`、`storedHash`、`buyerApiKeyStatus`，在 lifecycle/connector 前执行 auth preflight。
- 新增 optional `authenticateInternalRequest` DI seam，默认使用 `composeGatewayInternalAuth(...)`，便于 unit test 验证 auth success/rejection/throw 行为且不开放 public route。
- 抽出 internal `runLifecycleRequest(...)`，让原 `handleInternalRequest(...)` 与 authenticated path 共享 lifecycle invocation、stream mapping、invocation failure diagnostic 与 safe fallback。
- Authenticated path 在 parse、supplier id 校验、service-level model allowlist gate 均通过后才调用 auth；auth rejection/throw 均 fail closed 为 frozen `{ ok: false, errorCode: 'gateway_internal_auth_rejected' }`，且不启动 lifecycle/connector。
- 新增 safe diagnostic `{ code: 'gateway_internal_auth_invocation_failed' }` 覆盖 auth hook throw path，不包含 key/hash/error/message/supplier ids。
- Tests 覆盖 authenticated disallowed model 在 auth/lifecycle 前被拒绝、auth success 只 delegate lifecycle 一次、auth rejection 不调用 lifecycle、auth hook throw 不泄露 sensitive message 且不调用 lifecycle。

验证：

- RED 已观察到：新增 authenticated entrypoint tests 首次 targeted run 报 `service.handleInternalAuthenticatedRequest is not a function`；后续 disallowed-model regression test 在修复前观察到返回 `ok: true` stream 而非 expected rejection。
- Targeted tests：`npm test -- tests/unit/gateway-chat-completions-service.test.ts tests/unit/gateway-internal-auth-composer.test.ts tests/unit/gateway-buyer-api-key-verifier.test.ts` 通过，3 files / 31 tests。
- `npm test` 通过，57 files / 778 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 planner/code-architect 确认最小安全范围，TDD/development subagents 完成实现，主窗口统一验收。
- Scope 保持 internal-only，未修改 route/app/api、HTTP status、OpenAI response shape、DB schema/migration、payment/ledger、credential storage、real sidecar/account 或 deployment config。
- Initial code/security review 发现 HIGH：authenticated path 缺少 service-level model allowlist gate；已由 subagent 添加 regression test 与最小修复，重新验证通过。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM；仅保留 staging hygiene note：`.gitignore`、`package.json`、`.claude/*` 本地改动需继续排除提交。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 178. Internal authenticated gateway streaming integration hardening

本轮 scope：

- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 目标：为 Phase 3 buyer gateway skeleton 增加 test-only internal authenticated streaming integration 验收，证明 `handleInternalAuthenticatedRequest(...)` 能在 mocked connector、real lifecycle service、real repository seams 下完成安全 streaming/lifecycle persistence；不新增 public `/v1` route、不定义 HTTP/OpenAI response contract、不触碰 schema migration、payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 positive integration test，通过 `createGatewayChatCompletionsService(...).handleInternalAuthenticatedRequest(...)` 走 internal authenticated path，并使用 mocked connector + real `createSupplierGatewayLifecycleService(...)` + repository seams。
- Positive path 断言返回 frames 仅为 safe internal gateway frames：`delta` / `done`，不泄露 `upstreamRequestId`、`usage_received`、`presentedKey`、`storedHash` 或测试 key/hash 原值。
- Positive path 断言 lifecycle 持久化完成：`gateway_requests` 状态为 `completed`，route attempt 状态为 `completed`，usage events 顺序为 `request_started`、`routed`、`first_token`、`usage_received`、`completed`。
- 新增 negative integration test，auth rejection 返回 frozen-safe `{ ok: false, errorCode: 'gateway_internal_auth_rejected' }`，并断言 streaming execution boundary 未被调用。
- Negative path 断言 auth rejection 后无 lifecycle DB side effects：`gateway_requests`、`route_attempts`、`usage_events` 均为 0，且 serialized rejected result 不泄露 key/hash 原值或 raw auth composer error code。

验证：

- RED 已观察到：positive authenticated integration test 首次使用默认 auth 输入时返回 `gatewayResult.ok === false`；随后保持 test-only 范围，改为注入 internal auth stub 以专注验证 authenticated gateway-to-lifecycle integration。
- Targeted tests：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts tests/unit/gateway-chat-completions-service.test.ts tests/unit/gateway-internal-auth-composer.test.ts tests/unit/buyer-api-key-primitives.test.ts` 通过，4 files / 45 tests。
- `npm test` 通过，57 files / 780 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 planner/code-architect 确认最小安全范围，TDD/development subagent 完成 test-only 实现，主窗口统一验收。
- Scope 保持 internal-only/test-only，未修改 production code、route/app/api、HTTP status、OpenAI response shape、DB schema/migration、payment/ledger、credential storage、real sidecar/account 或 deployment config。
- Initial code review 发现 MEDIUM：auth rejection test 需显式断言 connector/streaming execution boundary 未被调用，并需断言 key/hash/raw auth error 不泄露；已由 subagent 修复并重新验证。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM；仅保留 staging hygiene note：`.gitignore`、`package.json`、`.claude/*` 本地改动需继续排除提交。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 179. Internal authenticated gateway auth-throw integration hardening

本轮 scope：

- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 目标：为 Phase 3 buyer gateway skeleton 增加 test-only internal authenticated auth-throw integration 验收，证明 `handleInternalAuthenticatedRequest(...)` 在 auth seam 抛出含敏感 bait 的异常时 fail closed，且不启动 lifecycle/connector、不持久化 gateway/route/usage rows、不泄露 key/hash/error detail；不新增 public `/v1` route、不定义 HTTP/OpenAI response contract、不触碰 schema migration、payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 authenticated auth-throw integration test，使用 real `createSupplierRepository(...)`、real `createSupplierGatewayLifecycleService(...)` 与 internal gateway service，同时在 `streamingService.executeStreamingRequest` 边界设置 spy。
- Auth seam 注入 `authenticateInternalRequest` throw path，异常 message 包含 synthetic `presentedKey`、`storedHash` 与 raw internal auth detail bait。
- 测试断言返回结果为 safe `{ ok: false, errorCode: 'gateway_internal_auth_rejected' }`，auth seam 被调用一次，streaming execution boundary 未被调用。
- 测试断言 auth throw 后无 lifecycle DB side effects：`gateway_requests`、`route_attempts`、`usage_events` 均为 0。
- 测试断言 serialized rejected result 不包含 `presentedKey`、`storedHash`、bait key/hash 原值、thrown message 或 raw internal auth detail。

验证：

- 本 slice 为 test-hardening GREEN-on-current-runtime：新增 auth-throw integration test 在当前 runtime 首次 targeted run 即通过，未修改 production code。
- Targeted tests：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts tests/unit/gateway-chat-completions-service.test.ts tests/unit/gateway-internal-auth-composer.test.ts` 通过，3 files / 38 tests。
- `npm test` 通过，57 files / 781 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 planner/code-architect 分析后收窄为最小 test-only authenticated auth-throw integration hardening，TDD/development subagent 完成实现，主窗口统一验收。
- Scope 保持 internal-only/test-only，未修改 production code、route/app/api、HTTP status、OpenAI response shape、DB schema/migration、payment/ledger、credential storage、real sidecar/account 或 deployment config。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 180. Internal telemetry read seam consumer acceptance

本轮 scope：

- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 目标：为 Phase 3 buyer gateway skeleton 增加 test-only internal telemetry consumer 验收，证明 internal authenticated gateway streaming request 产生的 `gateway_request_id` 可被内部消费者通过 `listRouteAttemptsByGatewayRequestId(...)` 与 `listUsageEventsByGatewayRequestId(...)` 安全读取，并验证过滤、terminal consistency 与敏感字段不泄露；不新增 public `/v1` route、不定义 HTTP/OpenAI response contract、不触碰 schema migration、payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 internal telemetry read seam acceptance test，使用 mocked connector、real `createSupplierRepository(...)`、real `createSupplierGatewayLifecycleService(...)`、internal gateway service 与 stubbed auth boundary。
- 测试先执行 internal authenticated streaming request 并消费 safe frames，再从 `gateway_requests` 获取目标 `gateway_request_id`，随后插入 unrelated gateway/route/usage bait rows 验证 read seams 只返回目标 request telemetry。
- 测试断言 route attempt 仅包含目标 `gateway_request_id` 且状态为 `completed`，usage events 顺序为 `request_started`、`routed`、`first_token`、`usage_received`、`completed`。
- 测试断言 terminal consistency：仅一个 `completed` terminal event、terminal event 位于最后，且不与 `upstream_failed` 或 `client_aborted` 共存。
- 测试断言 raw target `usage_events` payload 与 repository projection 均不包含 `presentedKey`、`storedHash`、bait key/hash、raw prompt content 或 supplier account/user IDs，同时保留非密的 operational upstream request metadata。
- 顺手收敛同一测试文件内既有 test fixture：将 seeded connector authorization URL 从 HTTP fixture 改为 HTTPS fixture，并用 filtered `vi.spyOn(process.stderr, 'write')` + `finally` restore 替换直接覆写 `process.stderr.write`，降低 test-only stderr capture 风险。

验证：

- 本 slice 为 test-hardening GREEN-on-current-runtime：新增 telemetry read seam acceptance test 在当前 runtime 首次 targeted run 即通过，未修改 production code。
- Targeted tests：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts` 通过，1 file / 14 tests。
- `npm test` 通过，57 files / 782 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 planner/code-architect 分析后选择 route_attempt / usage_event query seam 的内部消费者验收，TDD/development subagents 完成 test-only 实现与 MEDIUM review finding 修复，主窗口统一验收。
- Scope 保持 internal-only/test-only，未修改 production code、route/app/api、HTTP status、OpenAI response shape、DB schema/migration、payment/ledger、credential storage、real sidecar/account 或 deployment config。
- Initial review 发现 MEDIUM false-confidence 风险：auth seam stub 可能被误读为真实 verifier 覆盖、敏感字段检查偏窄、terminal consistency 断言不够强；已通过重命名 stubbed auth boundary、增加 auth seam delegation、raw DB payload 检查、prompt/key/hash/ID leakage 检查、single terminal/last terminal/no conflicting terminal assertions 修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW note：新增 acceptance test 较大，可未来按行为拆分。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW note：stderr spy 仍是 process-scope test seam，但已过滤并在 finally restore。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 181. Authenticated gateway pre-first-token connector failure telemetry

本轮 scope：

- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 目标：为 Phase 2/3 connector streaming integration 增加 test-only internal authenticated pre-first-token failure telemetry 验收，证明 internal authenticated gateway path 在 connector stream 未发出 `first_token` / chunk 前抛出含敏感 bait 的异常时，只暴露 safe generic failure frame，并持久化一致的 `upstream_failed` lifecycle telemetry；不新增 public `/v1` route、不定义 HTTP/OpenAI response contract、不触碰 schema migration、payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 `collectGatewayFrames(...)` test helper，用 `InternalGatewayStreamFrame` 类型收集 internal gateway stream，避免把 gateway frame 误当作 connector event。
- 新增 authenticated gateway pre-first-token connector throw integration test，使用 real repository/lifecycle、stubbed auth boundary 与 test-only streaming service，在 connector stream 开始前抛出包含 key/hash/prompt/connectorRef/bearer bait 的异常。
- 测试断言 gateway service 返回 ok stream，stream 内容为 safe `{ type: 'error', errorCode: 'gateway_upstream_failed' }`，不抛 raw connector error。
- 测试断言 `gateway_requests` 与 `route_attempts` 终态为 `upstream_failed`。
- 测试断言 `usage_events` 顺序为 `request_started`、`routed`、`upstream_failed`，且不包含 `first_token`、`completed` 或 `client_aborted`。
- 测试断言 serialized stream outcome 与 telemetry 不泄露 `presentedKey`、`storedHash`、bait key/hash、prompt bait、connector ref、`upstreamRequestId`、stack/cause 或 sidecar/admin/bearer bait。

验证：

- RED 已观察到：初始测试将 internal gateway stream 期望为 throw path，但当前 runtime 返回 safe error frame；随后调整为匹配 internal gateway contract 的 safe frame 断言。
- Targeted tests：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts` 通过，1 file / 15 tests。
- `npm test` 通过，57 files / 783 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 planner/code-architect 分析后选择 connector streaming pre-first-token failure telemetry 验收，TDD/development subagent 完成 test-only 实现，build-error-resolver 修复 TypeScript collector 类型错误，主窗口统一验收。
- Scope 保持 internal-only/test-only，未修改 production code、route/app/api、HTTP status、OpenAI response shape、DB schema/migration、payment/ledger、credential storage、real sidecar/account 或 deployment config。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW note：`collectGatewayFrames(...)` 与 `collectEvents(...)` collector 逻辑可未来合并为泛型 helper。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW note：redaction substring assertions 可未来替换为更强 schema allowlist assertions。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 182. Authenticated gateway post-first-token client abort telemetry

本轮 scope：

- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 目标：为 Phase 2/3 connector streaming integration 增加 test-only internal authenticated post-first-token client abort telemetry 验收，证明 internal authenticated gateway path 在已产生首个 safe delta frame 后 consumer 提前关闭 stream 时，会持久化一致的 `client_aborted` lifecycle telemetry，且不泄露 key/hash/prompt/connector/upstream metadata；不新增 public `/v1` route、不定义 HTTP/OpenAI response contract、不触碰 schema migration、payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 authenticated gateway client-abort integration test，使用 mocked connector、real `createSupplierRepository(...)`、real `createSupplierStreamingService(...)`、real `createSupplierGatewayLifecycleService(...)`、internal gateway service 与 stubbed auth boundary。
- 测试先通过 internal authenticated gateway path 获取 stream，消费首个 safe `{ type: 'delta', delta: 'safe-first' }` frame 后调用 async iterator `return()` 模拟 consumer 提前停止。
- 新增 `waitForClientAbortedPersistence(...)` test helper，在 iterator close 后用 bounded polling 等待 `gateway_requests.status = client_aborted` 与 `usage_events` 中的 `client_aborted` terminal event 出现，修复 review 发现的异步落库竞态风险。
- 测试断言 `gateway_requests` 与 `route_attempts` 终态为 `client_aborted`。
- 测试断言 `usage_events` 顺序为 `request_started`、`routed`、`first_token`、`client_aborted`，且不包含 `completed` 或 `upstream_failed`。
- 测试断言 serialized first frame 与 telemetry 不包含 `presentedKey`、`storedHash`、bait key/hash、raw prompt、connector ref、upstream request id、`upstreamRequestId`、bearer、stack 或 cause。

验证：

- Targeted tests：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts` 通过，1 file / 16 tests。
- `npm test` 通过，57 files / 784 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 planner/code-architect 方向收敛为 authenticated post-first-token client abort telemetry 验收，TDD/development subagent 完成 test-only 实现并修复 MEDIUM review finding，主窗口统一验收。
- Scope 保持 internal-only/test-only，未修改 production code、route/app/api、HTTP status、OpenAI response shape、DB schema/migration、payment/ledger、credential storage、real sidecar/account 或 deployment config。
- Initial code review 发现 MEDIUM reliability 风险：`iterator.return()` 后立即断言 DB telemetry 可能与 abort persistence 异步落库竞态；已通过 bounded polling helper 等待 terminal persistence 修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW note：polling helper 当前依赖 isolated test DB 的首行/全局 count，未来可按 `gatewayRequestId` 收窄。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW observations：helper SQL 为固定 test SQL，synthetic bait 用于 non-leak regression guard。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW note：可未来显式断言 iterator `return` function 存在。

### 183. Routed usage event attempt skeleton metadata

本轮 scope：

- 文件：`src/modules/suppliers/supplier-gateway-lifecycle-service.ts`
- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 目标：为 Phase 2/3 request-attempt/usage telemetry seam 增加最小 internal-only routed event payload skeleton，在既有 `usage_events.event_type = 'routed'` JSONB payload 中持久化固定 first-attempt metadata，为后续 retry/routing finalization 留出稳定内部读 seam；不新增 schema migration、不实现 retry/routing 产品逻辑、不新增 public/admin route、不定义 HTTP/OpenAI response contract、不触碰 payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 在 lifecycle service 写入既有 `routed` usage event 时，将 payload 从空对象扩展为 frozen minimal skeleton：`attemptNumber: 1`、`routeReason: 'initial_attempt'`、`retryEligible: true`。
- 在 successful internal streamed lifecycle integration test 中读取 `usage_events.payload`，断言 `routed` event 包含上述固定 first-attempt skeleton，同时保持原有 event 顺序：`request_started`、`routed`、`first_token`、`usage_received`、`completed`。
- TDD RED 已观察到：新增 payload 断言时当前 runtime 返回 `{}`；实现 lifecycle payload 后 targeted test 转绿。
- Scope 保持在现有 JSONB payload 与 integration assertion 内，未增加新表/字段/约束，也未引入真实 retry、多供应商路由、产品策略或外部 API contract。

验证：

- Targeted tests：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts` 通过，1 file / 16 tests。
- `npm test` 通过，57 files / 784 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 code-architect 规划为 minimal routed-event payload skeleton，TDD/development subagent 完成 RED→GREEN 实现，主窗口统一验收。
- Scope 保持 internal-only/minimal production seam，未修改 route/app/api、HTTP status、OpenAI response shape、DB schema/migration、payment/ledger、credential storage、real sidecar/account 或 deployment config。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW note：exact payload assertion 会把内部 DB event shape 固化为 contract，当前与 stable minimal payload 目标一致。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM/LOW；payload 为静态非敏 metadata，不含 supplier/buyer/account/upstream/request body/tokens/PII，也不引入 injection surface。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW notes：未来可用 `as const`/named payload type 固化 literal type，并可先显式断言 routed event 存在以改善测试失败信息。

### 184. Upstream failed usage event attempt skeleton metadata

本轮 scope：

- 文件：`src/modules/suppliers/supplier-gateway-lifecycle-service.ts`
- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 目标：为 Phase 2/3 request-attempt/usage telemetry seam 增加最小 internal-only `upstream_failed` event payload skeleton，在既有 `usage_events.event_type = 'upstream_failed'` JSONB payload 中持久化 first-attempt metadata，并保持 connector-emitted failure 与 lifecycle catch-path synthetic failure 一致；不新增 schema migration、不实现 retry/routing 产品逻辑、不新增 public/admin route、不定义 HTTP/OpenAI response contract、不触碰 payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 在 connector-emitted `upstream_failed` lifecycle branch 中，为 payload 增加 `attemptNumber: 1`、`routeReason: 'initial_attempt'`、`retryEligible: event.retryable && !event.afterFirstToken`，保留既有 `retryable`、`afterFirstToken`、`failureCode`、`safeMessage` 字段。
- 在 stream iteration catch-path synthetic `upstream_failed` persistence 中，为 payload 增加同样的 first-attempt skeleton，并固定 `retryEligible: false`，保持与 `retryable: false` 和 no retry orchestration 一致。
- 在 `persists upstream failure lifecycle without completed event` integration test 中断言 connector-emitted `upstream_failed` payload 包含 skeleton metadata 与既有 sanitized failure fields。
- 在 `marks gateway and route upstream_failed when stream throws mid-stream and rethrows generic error` integration test 中断言 synthetic catch-path `upstream_failed` payload 包含 skeleton metadata 与 synthetic failure fields。
- TDD RED 已观察到：新增 payload assertions 时当前 runtime 缺少 metadata；补齐 lifecycle payload 后 targeted lifecycle integration 转绿。
- Scope 保持在现有 JSONB payload 与 integration assertions 内，未增加新表/字段/约束，也未引入真实 retry、多供应商路由、产品策略或外部 API contract。

验证：

- Targeted tests：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts` 通过，1 file / 16 tests。
- `npm test` 通过，57 files / 784 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 code-architect 规划为 upstream_failed first-attempt metadata skeleton，TDD/development subagent 完成 connector-emitted path 的 RED→GREEN 后，主窗口发现 catch-path synthetic `upstream_failed` 一致性缺口并让同一 subagent 补齐；主窗口统一验收。
- Scope 保持 internal-only/minimal production seam，未修改 route/app/api、HTTP status、OpenAI response shape、DB schema/migration、payment/ledger、credential storage、real sidecar/account 或 deployment config。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW note：`safeMessage` 仍依赖 upstream safe contract 且本 slice 未扩大该风险。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW notes：未来可抽 shared constant/type 降低 repeated literal drift，test row payload 可用更窄 JSON payload type 提升 compile-time guarantee。

### 185. Usage telemetry read seam sensitive payload guard

本轮 scope：

- 文件：`tests/integration/supplier-repository-gateway-telemetry-read-seam.test.ts`
- 目标：为 Phase 2/3 request-attempt/usage telemetry internal read seam 增加 test-only 验收，证明 `listUsageEventsByGatewayRequestId(...)` 对既有 allowed `upstream_failed` 与 `client_aborted` persisted usage events 只返回 filtered telemetry metadata，不暴露 JSONB payload、connector/private refs 或敏感 bait values；不修改 production code、不新增 schema migration、不新增 public/admin route、不定义 HTTP/OpenAI response contract、不触碰 payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 integration test seed 两个同一 gateway 的 allowed failure/abort usage events，并在 JSONB payload 内放入 synthetic sensitive bait：`presentedKey`、`storedHash`、`prompt`、`bearer`、`upstreamRequestId`、`safeMessage`、`connectorRef` 等。
- 新增跨 gateway `upstream_failed` scoped data，断言 read seam 只返回目标 `gatewayRequestId` 的 records，并保持 deterministic ID/event type ordering。
- 复用 frozen/private-field helper，断言返回 array 与 record 均 frozen，且不包含 `payload`、raw payload、connector session/account refs、credential refs 等 private field variants。
- 对 `JSON.stringify(usageEventsA)` 增加 payload key 与 bait value non-leak assertions，覆盖 failure/abort read seam 的 serialized consumer safety boundary。
- 本 slice 为 test-only acceptance；当前 production read contract 已满足该安全边界，因此未修改 repository implementation。

验证：

- Targeted tests：`npm test -- tests/integration/supplier-repository-gateway-telemetry-read-seam.test.ts` 通过，1 file / 4 tests。
- `npm test` 通过，57 files / 785 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由上一轮 rejected `retried` schema-risk proposal 收敛为 no-schema/test-only read seam guard；TDD/development subagent 添加验收测试，主窗口统一验收。
- Scope 保持 internal-only/test-only，未修改 production code、route/app/api、HTTP status、OpenAI response shape、DB schema/migration、payment/ledger、credential storage、real sidecar/account 或 deployment config。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW；确认测试覆盖 scoping、ordering、frozen records、private fields 与 bait value non-leak。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；确认未引入真实 secrets、credential usage、外部调用、public/admin exposure、schema risk 或敏感输出泄漏。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；确认 test-only change type-safe、deterministic，并符合 immutable patterns。

### 186. Supplier streaming upstream request id type guard

本轮 scope：

- 文件：`src/modules/suppliers/supplier-streaming-service.ts`
- 文件：`tests/unit/supplier-streaming-service.test.ts`
- 目标：为 Phase 2 supplier connector stream event capture contract 增加最小 internal-only hardening，确保 connector 在 `first_token.upstreamRequestId` 返回非 string hostile value 时，streaming service fail-open redacts 为 `[redacted]`，而不是把整条 stream 转成 generic connector failure；不新增 schema migration、不修改 public/admin route、不定义 HTTP/OpenAI response contract、不触碰 payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 unit test 覆盖 non-string `upstreamRequestId` 的 `first_token` event，断言 stream 正常返回单个 sanitized `first_token`，且 `upstreamRequestId` 为 `[redacted]`。
- TDD RED 已观察到：新增测试初始失败，当前 runtime 对 non-string `upstreamRequestId` fail-closed 为 `supplier_connector_operation_failed`。
- 将 `sanitizeUpstreamRequestId` 入参从 `string` 收窄前置改为 `unknown`，非 string 直接返回 `[redacted]`；既有 string trim、长度和 allowlist pattern 校验保持不变。
- Scope 限定在 connector stream event sanitizer 与单元测试，不改变 lifecycle persistence、gateway response mapping、schema/type union、retry/routing 或外部 API contract。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-streaming-service.test.ts -t "upstreamRequestId"` 通过，1 file / 2 tests matched。
- `npm test` 通过，57 files / 786 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 tdd-guide 子代理识别为 connector streaming first_token sanitizer 缺口并完成 RED→GREEN；主窗口统一验收。
- Scope 保持 internal-only/minimal production hardening，未修改 route/app/api、HTTP status、OpenAI response shape、DB schema/migration、payment/ledger、credential storage、real sidecar/account 或 deployment config。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM；确认测试覆盖 stream path 中的 fail-open redaction 行为。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；确认非 string hostile upstream id 不会传播到返回事件，也不扩大 credential/public/admin/schema/payment/sidecar 风险。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；确认 `unknown` 入参加 runtime narrowing 更符合边界防御，测试中的 `as unknown as string` 用于模拟 hostile connector data 可接受。

### 187. Authenticated gateway auth-approved canonical model guard

本轮 scope：

- 文件：`src/modules/gateway/gateway-chat-completions-service.ts`
- 文件：`tests/unit/gateway-chat-completions-service.test.ts`
- 目标：为 Phase 3 internal authenticated gateway skeleton 增加最小 auth/model seam hardening，确保 authenticated entrypoint 在 auth success 后使用 auth-approved canonical model 进入 lifecycle，同时对 auth 返回 model 再做 allowlist re-validation；不新增 schema migration、不修改 public/admin route、不定义 HTTP/OpenAI response contract、不触碰 payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 unit test 覆盖 auth 返回 disallowed model 的 failure path，断言返回 `gateway_chat_completions_model_not_allowed`、结果 frozen，且不调用 lifecycle。
- 新增 unit test 覆盖 auth-approved canonical model delegation，断言 request body model 先被 normalize 后交给 auth，而 lifecycle 使用 auth success 返回的 canonical model。
- TDD RED 已观察到：canonical model 测试初始失败，因为 lifecycle 使用 parsed request model；security review 后追加 disallowed auth-returned model guard，防止 misconfigured/buggy auth composer 绕过 model policy。
- `handleInternalAuthenticatedRequest(...)` 在 auth success 后先 re-check `isGatewayChatCompletionsModelAllowed(authResult.model)`，不通过则 fail closed；通过后调用 `runLifecycleRequest(input, authResult.model, parseResult.value.messages)`。
- Scope 限定在 internal authenticated service seam 与单元测试，不改变 lifecycle persistence、connector invocation contract、route/app/api、schema/type union、retry/routing 或外部 API contract。

验证：

- Targeted tests：`npm test -- tests/unit/gateway-chat-completions-service.test.ts -t "auth-returned disallowed model|auth-approved canonical model|delegates once on auth success"` 通过，1 file / 3 tests matched。
- `npm test` 通过，57 files / 788 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 planner/code-architect 收敛为 no-schema/internal-only auth model seam；tdd-guide 子代理完成 RED→GREEN，主窗口统一验收。
- 初轮 security review 发现 MEDIUM：auth success 返回 model 未在 service seam 再次 allowlist 校验，理论上 misconfigured/buggy auth dependency 可造成 model policy bypass；已由 TDD fix 关闭。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM；确认 canonical model delegation 与 disallowed auth-returned model fail-closed 行为由 tests 覆盖。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；确认 MEDIUM 已关闭，且未引入 credential/public/admin/schema/payment/sidecar 风险。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；确认 dependency return type 与 service seam runtime guard 保持 type-safe、immutable。

### 188. Authenticated gateway lifecycle failure test-only guard

本轮 scope：

- 文件：`tests/unit/gateway-chat-completions-service.test.ts`
- 目标：为 Phase 3 internal authenticated gateway skeleton 增加 test-only acceptance coverage，证明 auth success 后 lifecycle invocation throw 与 lifecycle stream iteration throw 都会 fail closed / emit safe error frame，且不会把敏感 exception detail 暴露给 caller；不修改 production code、schema migration、public/admin route、HTTP/OpenAI response contract、payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 unit test 覆盖 `handleInternalAuthenticatedRequest(...)` 在 auth success 后 lifecycle invocation throw 的路径，断言返回 frozen `{ ok: false, errorCode: 'gateway_upstream_failed' }`，并只 emit safe diagnostic metadata。
- 新增 unit test 覆盖 auth success 后 lifecycle stream iteration throw 的路径，断言已产生的 safe delta 可继续输出，随后只输出 `{ type: 'error', errorCode: 'gateway_upstream_failed' }`，且 response frames 不包含敏感 thrown message。
- TDD 子代理发现既有 production service 已满足目标；新增测试首次运行即通过，因此本 slice 为 test-only guard，不改 runtime behavior。
- Scope 限定在 internal authenticated gateway unit tests，不改变 lifecycle persistence、connector invocation contract、route/app/api、schema/type union、retry/routing 或外部 API contract。

验证：

- Targeted tests：`npm test -- tests/unit/gateway-chat-completions-service.test.ts -t "internal authenticated entrypoint fails closed with safe rejection when lifecycle invocation throws after auth success|internal authenticated entrypoint emits one safe error frame when lifecycle stream iteration throws after auth success"` 通过，1 file / 2 tests matched。
- `npm test` 通过，57 files / 790 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 code-architect 规划为 no-schema/internal-only lifecycle failure guard；tdd-guide 子代理添加 test-only coverage，主窗口统一验收。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW note 指出 `gateway-chat-completions-service.test.ts` 已超过 800 行，后续可考虑拆分 authenticated/internal lifecycle tests。
- Final security review 澄清通过，无 CRITICAL/HIGH/MEDIUM，且无需变更；确认 synthetic test literals 非真实 secrets，既有 canonical model test 已覆盖 request model 不覆盖 auth-approved model。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；确认 async iterator throw path、`satisfies` typing、immutable result checks 和 Vitest assertions 均可接受。

### 189. Supplier telemetry read seam gateway id validation

本轮 scope：

- 文件：`src/modules/suppliers/supplier-repository.ts`
- 文件：`tests/integration/supplier-repository-telemetry-read-input-validation.test.ts`
- 目标：为 Phase 3 route_attempt / usage_event internal telemetry read seams 增加最小 input validation guard，确保 `listRouteAttemptsByGatewayRequestId(...)` 与 `listUsageEventsByGatewayRequestId(...)` 对 malformed `gatewayRequestId` fail fast，不进入 DB query；不新增 schema migration、不修改 public/admin route、不定义 HTTP/OpenAI response contract、不触碰 payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 focused integration test file 覆盖 telemetry read seam input validation，避免继续膨胀已超过 800 行的 gateway chat completions unit suite。
- 新增测试证明 project UUID-like `gatewayRequestId` fixture 仍被接受并到达 repository `query`，保持与现有 supplier/admin UUID-like 约定兼容。
- 新增测试证明 malformed `gatewayRequestId` 在 route attempts 与 usage events 两个 read seam 中都会抛出 deterministic safe error `supplier_repository_invalid_gateway_request_id`，且不会调用 DB query。
- 在 supplier repository 的两个 telemetry read methods 入口添加 `assertGatewayRequestId(...)`，使用明确命名的 `PROJECT_UUID_LIKE_PATTERN`，避免 version/variant-specific canonical UUID regex 破坏现有 fixtures。
- 初版 guard 过严导致既有 telemetry read seam integration tests 失败；已由 TDD fix 放宽为项目 UUID-like contract，并补充 accept-path coverage。
- 初版 test mock 触发 `DatabaseClient['query']` generic typecheck issue；已改为 typed `DatabaseClient['query']` wrapper + Vitest spy assertions，移除 unsound double-cast。

验证：

- Targeted tests：`npm test -- tests/integration/supplier-repository-telemetry-read-input-validation.test.ts` 通过，1 file / 4 tests。
- Regression targeted tests：`npm test -- tests/integration/supplier-repository-gateway-telemetry-read-seam.test.ts` 通过，1 file / 4 tests。
- `npm test` 通过，58 files / 794 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 code-architect 规划为 no-schema/internal-only telemetry read seam input validation；tdd-guide 子代理完成 RED→GREEN，主窗口统一验收。
- 初轮验证发现 strict canonical UUID regex 破坏既有 UUID-like fixtures；已修正为项目 UUID-like pattern 并用 tests 固化兼容性。
- 初轮 TypeScript review 发现 test helper double-cast MEDIUM；已替换为 typed query wrapper，final TypeScript review 无 CRITICAL/HIGH/MEDIUM/LOW。
- 初轮 security review 提醒 UUID contract drift MEDIUM；已通过命名和测试明确 project UUID-like contract，final security review 无 CRITICAL/HIGH/MEDIUM/LOW 且无需变更。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW；确认 validation 在 DB query 前执行，参数化 SQL 不变。

### 190. Gateway lifecycle stream event-limit diagnostic

本轮 scope：

- 文件：`src/modules/gateway/gateway-chat-completions-service.ts`
- 文件：`tests/unit/gateway-chat-completions-service.test.ts`
- 目标：为 Phase 3 internal gateway streaming error/observability seam 增加最小 diagnostic hardening，确保 lifecycle stream 超过 raw event limit 时仍返回 safe `gateway_upstream_failed` frame，同时 emit deterministic constant-only diagnostic；不新增 schema migration、不修改 public/admin route、不定义 HTTP/OpenAI response contract、不触碰 retry/finalized/payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 在 `GatewayLifecycleDiagnostic` union 中新增 `gateway_lifecycle_stream_event_limit_exceeded` 诊断码。
- 在 `mapLifecycleStreamToInternalFrames(...)` 的 `consumedRawEventCount > MAX_RAW_LIFECYCLE_STREAM_EVENTS` 分支中，在 yield safe error frame 前 emit frozen diagnostic object。
- 新增 focused unit test 覆盖 internal authenticated stream 超过 raw lifecycle event limit 的路径，断言只输出 `{ type: 'error', errorCode: 'gateway_upstream_failed' }`，并 emit 一次 deterministic diagnostic。
- 测试同时断言 diagnostic calls 不包含 hostile/upstream id bait（`upstream-auth-*`），确保新增 observability signal 不扩大敏感信息泄漏面。
- 初始 planner 提议的 `retried` transition slice 被主窗口拒绝并要求重规划，因为 retry/finalized/payment semantics 属于暂停风险区域；本 slice 改为 internal-only event-limit diagnostic，不触碰该边界。

验证：

- Targeted tests：`npm test -- tests/unit/gateway-chat-completions-service.test.ts -t "internal authenticated entrypoint emits diagnostic when lifecycle stream exceeds raw event limit"` 通过，1 file / 1 test matched。
- `npm test` 通过，58 files / 795 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 code-architect 在重规划后收敛为 no-schema/internal-only stream event-limit diagnostic；tdd-guide 子代理完成 RED→GREEN，主窗口统一验收。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW；确认 constant-only diagnostic 与 safe error frame 行为保持一致。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW note 建议避免 stringification-based leak assertion、可用命名常量提升测试可读性，非阻塞。
- Final security review 澄清通过，无 CRITICAL/HIGH/MEDIUM 需要本 slice 代码变更；早先 diagnostic amplification note 降级为模块外 operational consideration。

### 191. Supplier gateway telemetry consumer timeline

本轮 scope：

- 文件：`src/modules/suppliers/supplier-gateway-telemetry-consumer.ts`
- 文件：`tests/unit/supplier-gateway-telemetry-consumer.test.ts`
- 目标：为 Phase 3 internal route_attempt / usage_event read seam 增加最小消费者验收，将既有 repository telemetry read seams 合成为 deterministic safe timeline；不新增 schema migration、不修改 DB write/query SQL、不新增 public/admin route、不触碰 auth 权限边界、retry/finalized/payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 `createSupplierGatewayTelemetryConsumer(...)`，通过 dependency seam 调用 `listRouteAttemptsByGatewayRequestId(...)` 与 `listUsageEventsByGatewayRequestId(...)`，并按 gateway request id 返回 internal timeline。
- Timeline entry 仅保留既有 telemetry record 中的安全字段：route attempt 的 id/gatewayRequestId/status/connectorType/routedAt/completedAt/failedAt，以及 usage event 的 id/gatewayRequestId/eventType/routeAttemptId/occurredAt。
- 输出 array 与每个 entry 均 frozen；空 repository 结果返回 frozen empty array。
- 新增 deterministic ordering：按 routed/occurred timestamp，再按 kind，再按 id 稳定排序。
- 新增小型 internal max guard，超过 `MAX_TIMELINE_RECORDS` 时保留前 5 条并追加 frozen `{ kind: 'truncated', omittedCount }` marker，避免内部消费者无界处理。
- 新增 focused unit tests 覆盖 seam 调用次数、排序、immutability、安全字段白名单、空结果与 truncation marker。

验证：

- RED：`npm run test:unit -- "/Users/leo/everyones-api/tests/unit/supplier-gateway-telemetry-consumer.test.ts"` 初始失败，原因是 consumer module 不存在。
- Targeted tests：`npm test -- tests/unit/supplier-gateway-telemetry-consumer.test.ts` 通过，1 file / 3 tests。
- Regression targeted tests：`npm test -- tests/integration/supplier-repository-gateway-telemetry-read-seam.test.ts` 通过，1 file / 4 tests。
- `npm test` 通过，59 files / 798 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 code-architect 规划为 no-schema/internal-only telemetry consumer；tdd-guide 子代理完成 RED→GREEN，主窗口统一验收。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW note 建议 consumer 边界可选增加 gatewayRequestId format validation，非阻塞，因为 repository seam 已负责 read input validation 且本 slice 不直接构造 SQL。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW notes 建议用结构化 key assertion 替代 stringification leak check、可导出 dependency type 提升 API clarity，非阻塞。

### 192. Supplier gateway telemetry consumer id validation

本轮 scope：

- 文件：`src/modules/suppliers/supplier-gateway-telemetry-consumer.ts`
- 文件：`tests/unit/supplier-gateway-telemetry-consumer.test.ts`
- 目标：为 Phase 3 internal telemetry consumer 增加 gatewayRequestId boundary validation，确保 malformed / blank / whitespace-padded id 在调用 repository read seams 前 fail fast；不新增 schema migration、不修改 SQL/query、不新增 public/admin route、不触碰 auth 权限边界、retry/finalized/payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 在 consumer boundary 新增 `PROJECT_UUID_LIKE_GATEWAY_REQUEST_ID_PATTERN`，沿用项目 UUID-like contract（8-4-4-4-12 hex groups，不强制 RFC version/variant）。
- 新增 deterministic safe error `supplier_gateway_telemetry_consumer_invalid_gateway_request_id`。
- `listTimelineByGatewayRequestId(...)` 在调用 `listRouteAttemptsByGatewayRequestId(...)` 和 `listUsageEventsByGatewayRequestId(...)` 前执行 validation。
- 新增 unit tests 覆盖 malformed id、blank/whitespace-only id、leading/trailing whitespace-padded UUID-like id 均拒绝且不调用任何 repository seam。
- 保持 project UUID-like accept path、deterministic timeline ordering、immutability 与 truncation marker 行为不变。

验证：

- RED：TDD 子代理新增 padded UUID-like input test 后，`npm test -- tests/unit/supplier-gateway-telemetry-consumer.test.ts` 失败，证明原实现 trim 后会错误接受 padded id。
- Targeted tests：`npm test -- tests/unit/supplier-gateway-telemetry-consumer.test.ts` 通过，1 file / 6 tests。
- Regression targeted tests：`npm test -- tests/integration/supplier-repository-telemetry-read-input-validation.test.ts` 通过，1 file / 4 tests。
- `npm test` 通过，59 files / 801 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 code-architect 规划为 no-schema/internal-only telemetry consumer boundary hardening；tdd-guide 子代理完成 RED→GREEN，主窗口发现 padded id gap 后退回同代理补充 RED→GREEN 修正。
- 初轮 TypeScript review 标记 regex contract ambiguity 为 MEDIUM；已通过 `PROJECT_UUID_LIKE_GATEWAY_REQUEST_ID_PATTERN` 命名和 accept-path test title 明确 project UUID-like contract，final TypeScript review 确认 MEDIUM resolved 且无 CRITICAL/HIGH/MEDIUM/LOW。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；确认 invalid input 在 repository seams 前 fail fast，且 deterministic error 不泄露敏感信息。

### 193. Supplier gateway telemetry consumer ordering hardening

本轮 scope：

- 文件：`tests/unit/supplier-gateway-telemetry-consumer.test.ts`
- 目标：为 Phase 3 internal telemetry consumer 增加 test-only ordering/truncation acceptance hardening，覆盖同 timestamp 下 kind/id tie-break、truncation marker omittedCount 与 frozen output；不修改 production code、不新增 schema migration、不修改 SQL/query、不新增 public/admin route、不触碰 auth 权限边界、retry/finalized/payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 unit test 覆盖同 timestamp mixed route_attempt / usage_event entry 按 kind 再按 id deterministic ordering。
- 新增 unit test 覆盖同 kind、同 timestamp 的 usage_event entries 按 lexical id deterministic ordering。
- 新增 unit test 覆盖 mixed tied entries 超过 internal max 时仍追加 frozen `{ kind: 'truncated', omittedCount: 1 }` marker。
- 新增 unit test 覆盖 tied timestamp 场景下输出 array 与每个 entry 均保持 frozen。
- 本 slice 为 test-only hardening；`src/modules/suppliers/supplier-gateway-telemetry-consumer.ts` 未变更。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-gateway-telemetry-consumer.test.ts` 通过，1 file / 10 tests。
- Regression targeted tests：`npm test -- tests/integration/supplier-repository-gateway-telemetry-read-seam.test.ts` 通过，1 file / 4 tests。
- `npm test` 通过，59 files / 805 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 planner 重新收敛为 no-schema/test-only telemetry consumer ordering hardening；development/TDD 子代理完成 RED→GREEN，主窗口统一验收。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；确认 test-only 变更不引入 runtime attack surface，且继续覆盖 safe telemetry field exposure intent。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW；代理局部环境未找到 eslint binary，但主窗口此前 `npm run lint` 已通过。

### 194. Supplier gateway telemetry consumer usage event ordering parity

本轮 scope：

- 文件：`src/modules/suppliers/supplier-gateway-telemetry-consumer.ts`
- 文件：`tests/unit/supplier-gateway-telemetry-consumer.test.ts`
- 目标：让 internal telemetry consumer 在同 timestamp、同 kind 的 `usage_event` timeline entries 上与既有 repository read seam lifecycle ordering 保持一致：`request_started`、`routed`、`first_token`、`usage_received`、`completed`、`upstream_failed`、`client_aborted`，再按 id fallback；不新增 schema migration、不修改 SQL/query、不新增 public/admin route、不触碰 auth 权限边界、retry/finalized/payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 `USAGE_EVENT_LIFECYCLE_ORDER`，以 `Readonly<Record<SupplierUsageEventType, number>>` 显式覆盖当前安全 telemetry usage event union。
- 在 `compareTimelineEntries(...)` 中保留既有 timestamp → kind 排序后，只对 same-kind `usage_event` tie 追加 lifecycle rank 比较，再 fallback 到 id。
- 更新 focused unit test：同 timestamp 下 `request_started` 即使 id lexically later 也排在 `completed` 前；同 eventType 的 `completed` entries 继续按 lexical id fallback。
- 保持 route_attempt / usage_event mixed ordering、truncation marker、frozen output、gatewayRequestId boundary validation 与 safe field whitelist 行为不变。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-gateway-telemetry-consumer.test.ts` 通过，1 file / 10 tests。
- Regression targeted tests：`npm test -- tests/integration/supplier-repository-gateway-telemetry-read-seam.test.ts` 通过，1 file / 4 tests。
- `npm test` 通过，59 files / 805 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 code-architect 规划为 no-schema/internal-only consumer read-model ordering parity；tdd-guide 子代理完成 RED→GREEN，主窗口发现 id fallback 断言缺口后退回同代理补强覆盖。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；确认仅为 internal in-memory ordering，不扩大 input surface、endpoint exposure 或 sensitive field exposure。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW note 表示代理局部环境未找到 eslint binary，主窗口 `npm run lint` 已通过。

### 195. Supplier repository usage event read ordering coverage

本轮 scope：

- 文件：`tests/integration/supplier-repository-gateway-telemetry-read-seam.test.ts`
- 目标：为既有 repository `usage_events` telemetry read seam 增加 test-only deterministic ordering coverage，证明同 `occurred_at` / `created_at` tie 下仍按既有 lifecycle rank 再按 id fallback；不修改 production code、不新增 schema migration、不修改 SQL/query、不新增 public/admin route、不触碰 auth 权限边界、retry/retried/finalized/payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 integration test 构造单个 gateway request / route attempt，并写入既有 safe event types：`request_started`、`routed`、`usage_received`、`completed`。
- 通过参数化 test DB `UPDATE usage_events SET created_at = $2 WHERE gateway_request_id = $1` 制造同 `created_at` tie，同时复用相同 `occurred_at`，避免改变 production read seam 排序语义。
- 断言 read seam 输出先按 lifecycle rank 返回 `request_started`、`routed`、`usage_received`、`completed`，并在同 eventType 的 `completed` rows 中按 lexical id fallback。
- 初始 TDD 版本曾尝试把 production ORDER BY primary key 从 `created_at` 改为 `occurred_at`；full test 暴露该变更会破坏 lifecycle integration 既有语义，已退回子代理撤销 production diff，最终提交为 test-only coverage。

验证：

- Targeted tests：`npm test -- tests/integration/supplier-repository-gateway-telemetry-read-seam.test.ts` 通过，1 file / 5 tests。
- Regression targeted tests：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts` 通过，1 file / 16 tests。
- Related unit regression：`npm test -- tests/unit/supplier-gateway-telemetry-consumer.test.ts` 通过，1 file / 10 tests。
- `npm test` 通过，59 files / 806 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 code-architect 重规划为 no-schema/test-only read seam ordering coverage；此前 `retried` usage event skeleton 规划因触碰 retry/retried 暂停边界被拒绝。
- 主窗口在 full test 中发现 production `occurred_at` ORDER BY 回归，退回 TDD 子代理修复为 test-only；最终 lifecycle regression clean。
- 初轮 code review 的 MEDIUM 仅指出 `.gitignore` / `package.json` 本地排除项仍在工作区；这些文件不会 stage/commit，不属于本 slice。LOW test-title note 已通过重命名测试标题修正。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；确认 test DB UPDATE 参数化且不扩大 runtime attack surface。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 196. Gateway lifecycle terminal-first-wins hardening

本轮 scope：

- 文件：`src/modules/suppliers/supplier-gateway-lifecycle-service.ts`
- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 目标：为 Phase 3 internal gateway lifecycle 增加 malformed connector stream terminal-state hardening，确保 terminal event 之后的异常后续事件不会覆盖 gateway/route terminal state、不会追加矛盾 terminal usage event，也不会继续向 caller emit；不新增 schema migration、不修改 public/admin route、不触碰 auth 权限边界、retry/retried/finalized/payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 integration test 覆盖 mocked connector stream `first_token` → `completed` → late `upstream_failed` 的 malformed sequence。
- 测试断言 emitted lifecycle events 只包含 `first_token` 与 `completed`，late `upstream_failed` 不会透出给 caller。
- 测试断言 `gateway_requests` 与 `route_attempts` 保持 `completed`，`usage_events` 只包含 `request_started`、`routed`、`first_token`、`completed`，不会追加 late `upstream_failed`。
- 在 lifecycle stream loop 中对已进入 terminal state 的后续 connector event 直接 `break`，实现 terminal-first-wins 并避免继续消费 malformed / potentially unbounded post-terminal stream。
- 初版实现使用 `continue` 忽略 post-terminal persistence mutation；TypeScript review 标记可能继续消费 malformed infinite stream 为 MEDIUM，已改为 `break` 并补 emitted sequence assertion。

验证：

- RED：TDD 子代理新增 malformed post-terminal `upstream_failed` test 后，targeted lifecycle suite 失败并暴露 late failure path 问题。
- Targeted tests：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts` 通过，1 file / 17 tests。
- `npm test` 通过，59 files / 807 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 code-architect / Explore agents 规划为 no-schema/internal-only lifecycle terminal-state hardening；避开 `retryEligible` / `retried` 等暂停边界。
- Development 由 tdd-guide 子代理完成 RED→GREEN；主窗口统一验收并运行 targeted/full checks。
- 初轮 code review 通过；security review 仅 LOW observability note，非阻塞；TypeScript review 的 MEDIUM 已通过 terminal 后 `break` 修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 197. Gateway lifecycle late iterator throw terminal preservation

本轮 scope：

- 文件：`src/modules/suppliers/supplier-gateway-lifecycle-service.ts`
- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 目标：为 Phase 3 internal gateway lifecycle 增加 terminal 后 iterator pull throw hardening，确保 connector 已 emit 并持久化 terminal event 后，如果下一次 async iterator pull 才抛错，不会把已完成请求改写成 generic connector failure，也不会追加矛盾 `upstream_failed` usage event；不新增 schema migration、不修改 public/admin route、不触碰 auth 权限边界、retry/retried/finalized/payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 integration test 覆盖 streamingService stub 先 yield `first_token`、yield `completed`，随后在下一次 iterator pull 时抛出 `late_pull_failure_after_completed`。
- 测试断言 caller 只收到 `first_token` 与 `completed`，不会收到或 rethrow late pull failure。
- 测试断言 `gateway_requests` 与 `route_attempts` 保持 `completed`，`usage_events` 只包含 `request_started`、`routed`、`first_token`、`completed`，不会追加 `upstream_failed`。
- 调整 lifecycle stream catch path：只有在尚未进入 terminal state 时才执行 best-effort `upstream_failed` persistence 并抛出 safe `supplier_connector_operation_failed`；terminal state 已持久化后吞掉 late iterator pull throw，保持 terminal-first-wins。
- 保持 pre-terminal stream throw 行为不变：仍写入 safe `upstream_failed` 并向 caller 抛 generic connector error。

验证：

- RED：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts -t "keeps completed terminal state when iterator throws on pull after completed"` 初始失败并抛 `supplier_connector_operation_failed`。
- Targeted tests：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts` 通过，1 file / 18 tests。
- `npm test` 通过，59 files / 808 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 Explore agent 识别为真实 RED-first no-schema/internal-only lifecycle hardening；code-architect 对其它候选判断为需要用户边界决定。
- Development 由 tdd-guide 子代理完成 RED→GREEN；主窗口统一验收并运行 targeted/full checks。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW observability note：post-terminal iterator failures 被有意吞掉但当前不额外记录。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；同样仅 LOW observability note，非阻塞。

### 198. Internal authenticated gateway default auth verifier acceptance

本轮 scope：

- 文件：`tests/integration/supplier-gateway-lifecycle-service.test.ts`
- 目标：为 Phase 3 internal gateway skeleton 增加 default internal auth composer/verifier acceptance coverage，证明真实生成的 buyer API key material 可通过 `composeGatewayInternalAuth` → `verifyGatewayBuyerApiKey` → `verifyBuyerApiKey` 串联到 mocked connector streaming 与 lifecycle persistence；不新增 schema migration、不修改 public/admin route、不触碰 buyer key CRUD/public permission boundary、retry/retried/finalized/payment/ledger、真实凭证、真实 sidecar 或部署配置。

完成回报：

- 新增 integration test 使用 `createBuyerApiKeyMaterial()` 生成内存态 plaintext/hash，并创建不注入 `authenticateInternalRequest` stub 的 gateway service，覆盖默认 auth composer/verifier 路径。
- Valid key path 断言 internal authenticated gateway 返回 safe `delta`/`done` frames，`gateway_requests` 与 `route_attempts` 持久化为 `completed`，`usage_events` 为 `request_started`、`routed`、`first_token`、`usage_received`、`completed`。
- Valid key path 额外断言 frames、route attempt read seam、usage event read seam 不泄露 plaintext key、stored hash 或 upstream request id。
- Invalid key path 断言返回 generic `gateway_internal_auth_rejected`，connector streaming 不执行，且不创建 `gateway_requests`、`route_attempts`、`usage_events` lifecycle rows。
- 本 slice 为 test-only acceptance coverage；新增测试后未观察到 RED，说明 production 行为已具备，保留该覆盖以关闭 stubbed-auth 与真实 verifier 之间的验收缺口。

验证：

- Targeted tests：`npm test -- tests/integration/supplier-gateway-lifecycle-service.test.ts` 通过，1 file / 20 tests。
- `npm test` 通过，59 files / 810 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 code-architect / planner agents 规划为 no-schema/internal-only mocked connector acceptance；避免 public `/v1`、buyer key persistence/CRUD、schema migration、retry/finalized/payment/ledger、真实 sidecar/account/credentials 边界。
- Development 由 tdd-guide 子代理完成；初始 review notes 中可落地项已修复：增强 persisted read seam 非泄露断言，并把 invalid-key connector spy 改为 forwarding wrapper，避免方法绑定脆弱性。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW notes 指向既有日志脱敏覆盖缺口和 synthetic secret-like test bait false-positive 风险，非本 slice 阻塞。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 199. Telemetry consumer gateway request id seam guard

本轮 scope：

- 文件：`src/modules/suppliers/supplier-gateway-telemetry-consumer.ts`
- 文件：`tests/unit/supplier-gateway-telemetry-consumer.test.ts`
- 目标：为 Phase 3 internal telemetry consumer 增加 seam-boundary fail-closed guard，确保 repository read seam 若回归并返回非请求 `gatewayRequestId` 的 `route_attempt` / `usage_event` records，consumer 不会拼出跨请求 timeline；不新增 telemetry kind/alias、不修改 schema/query/public route、不触碰 retry/retried/finalized/payment/ledger、真实 sidecar/account/credentials 或 gateway frame contract。

完成回报：

- 新增 route attempt mismatch unit test：repository seam 返回 requested id 与 foreign id 混合记录时，consumer 以 deterministic `supplier_gateway_telemetry_consumer_gateway_request_id_mismatch` 失败。
- 新增 usage event mismatch unit test：usage seam 返回 foreign `gatewayRequestId` 时同样 fail closed。
- 两个测试均断言 seam 仍只以 requested id 调用一次，避免误读为多请求聚合行为。
- 在 seam fetch 之后、mapping/sorting/truncation 之前新增 `validateRecordGatewayRequestIds(...)`，对 `routeAttempts` 与 `usageEvents` 的 `gatewayRequestId` 做严格等值校验。
- 保持现有 `route_attempt` / `usage_event` / `truncated` timeline contract、排序、truncation、frozen output 与 safe field whitelist 行为不变。

验证：

- RED：TDD 子代理新增两个 mismatch tests 后，targeted telemetry consumer suite 失败并暴露当前 consumer 会接受跨请求 seam rows。
- Targeted tests：`npm test -- tests/unit/supplier-gateway-telemetry-consumer.test.ts` 通过，1 file / 12 tests。
- `npm test` 通过，59 files / 812 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 本 slice 由 code-architect 规划为 no-schema/internal-only seam guard；planner 提出的 `completeConnection` adversarial projection 候选已被现有 unit tests 覆盖，因此未采用。
- Development 由 tdd-guide 子代理完成 RED→GREEN；主窗口统一验收 diff 并运行 targeted/full checks。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW notes 指向未来 ID format 兼容性与上层 observability，非本 slice 阻塞。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。

## 当前下一步

继续沿 PRP Phase 3 验收链路推进；当前已覆盖 internal authenticated gateway + default verifier + mocked connector lifecycle acceptance，以及 telemetry consumer 对 repository read seam 的 `gatewayRequestId` fail-closed guard。下一步若继续自动化，只能选择不改变语义的 test-only/internal-only seam coverage；更有价值的下一阶段需要用户先决定 public `/v1/chat/completions` / `/v1/models` 边界、buyer API key persistence/CRUD、schema migration、retry/finalized/payment/ledger 或真实 sidecar/account PoC 中开放哪一条。

Deferred risks：

- Admin manual trigger rate limiter 当前为 in-memory per-process，不是 distributed limiter；多实例部署或严格全局限流需要 Redis/shared limiter 或 gateway-level control。
- `safeMessage` normalization alias set 与 shared scrubber alias set 需要后续保持同步；当前 review 仅 LOW note，非本 slice 阻塞项。
- Sidecar `safeMessage` schema-level control/format filtering、bearer token config-time trimming、authorization URL canonical decoded path comparison 为 security review LOW notes，非本轮阻塞项。
- Gateway lifecycle skeleton 目前仍是 internal-only/mock-backed；public `/v1/chat/completions` route、buyer API key auth、ledger finalizer 和 real sidecar streaming 仍待后续切片。
- Static beta model allowlist 目前为 internal code constant；admin-managed/public model catalog、pricing、model visibility 和 `/v1/models` response contract 仍需后续产品/API 边界决策。
- `0005_gateway_lifecycle_client_aborted` 已降低 constraint-name fragility，但 arbitrary manual schema drift 仍可能带来 LOW 级 migration drift friction。

注意：`.gitignore`、`.claude/scheduled_tasks.lock`、`.claude/worktrees/`、`package.json` autopilot scripts 仍为会话前/本 slice 外工作区改动；均不属于本 slice，后续提交前需继续排除。

### 200. Buyer API key persistence foundation

本轮 scope：

- 文件：`src/modules/database/migrations.ts`
- 文件：`src/modules/buyer-keys/buyer-api-key-repository.ts`
- 文件：`tests/integration/migration.test.ts`
- 文件：`tests/integration/buyer-api-key-repository.test.ts`
- 目标：在用户开放 Phase 2/3 边界后，先完成 buyer API key persistence 的最小 foundation，为后续 public `/v1/chat/completions` auth binding 和 MVP E2E 链路提供 DB-backed key source；本 slice 不做 public route、CRUD UI、ledger/payment、real sidecar/account/credentials。

完成回报：

- 新增 `0006_buyer_api_keys` migration，创建 `buyer_api_keys` 表并绑定 active buyer role membership。
- 表约束覆盖 `active` / `revoked` / `disabled` status、revoked 状态与 `revoked_at` 一致性、`key_prefix` 格式、`key_hash` scrypt-v1 形态、`key_hash` unique。
- 新增 active `key_prefix` partial unique index，避免 auth lookup 在相同 active prefix 下返回错误 hash row。
- 新增最小 repository：`createBuyerApiKey` 返回 safe DTO，不暴露 `keyHash`；`findActiveForVerificationByPrefix` 只为 auth verification 返回 hash-bearing DTO。
- Repository 使用参数化 SQL、frozen records、显式 row mapper；timestamp parse failure 会抛出带 column context 的 deterministic repository error。
- 新增 integration tests 覆盖 safe create、verification lookup、revoked/disabled/missing lookup、active prefix uniqueness、prefix/hash format guards、duplicate hash、invalid status、buyer-role FK、timestamp error context。

验证：

- RED：TDD 子代理先写 migration/repository tests，初始因表/repository 不存在失败；后续 review findings 的 tests 也分别先暴露 active prefix ambiguity、format guard 缺失、DTO hash leakage、timestamp context 缺失。
- Targeted tests：`npm test -- tests/integration/migration.test.ts tests/integration/buyer-api-key-repository.test.ts` 通过，2 files / 11 tests。
- `npm test` 通过，60 files / 818 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 初轮 code review 发现 HIGH：active `key_prefix` lookup ambiguity；已通过 partial unique index 和 targeted test 修复。
- 初轮 security review 发现 MEDIUM：hash/prefix DB guard 与 hash DTO 暴露面；已通过 DB CHECKs、safe/verification DTO split 修复。
- 初轮 TypeScript review 发现 MEDIUM：timestamp error context 与 input union invariant；已通过 column-qualified timestamp error 和 discriminated `CreateBuyerApiKeyInput` 修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

### 201. Buyer key DB auth binding

本轮 scope：

- 文件：`src/modules/gateway/gateway-buyer-key-db-auth-service.ts`
- 文件：`tests/unit/gateway-buyer-key-db-auth-service.test.ts`
- 目标：完成 buyer API key persistence foundation 之后的最小 auth binding，接收 presented plaintext buyer key 和 model，从 key 派生 display prefix，查 `buyer_api_keys` verification record，并复用既有 internal auth composer/verifier 完成 hash/status/model 校验；本 slice 不做 public `/v1/chat/completions` route、buyer key CRUD、ledger/payment、real sidecar/account/credentials。

完成回报：

- 新增 `createGatewayBuyerKeyDbAuthService(...)`，服务边界接收 `unknown` request，成功时返回 frozen `{ ok: true, model, buyerApiKeyId, buyerUserId }`。
- 对 malformed top-level input、hostile getters、invalid `presentedKey`、invalid `model`、repository miss、hash mismatch、disallowed model、prefix derivation failure、repository throw、internal composer throw 全部 fail closed，返回统一 frozen `gateway_buyer_key_auth_rejected`。
- `presentedKey` 先做 `eak_` prefix、最大长度和 allowlist 字符校验，再派生 display prefix；`model` 先做非空 trimmed、最大长度和 model name allowlist 校验。
- DB lookup 仅通过 `buyerApiKeyRepository.findActiveForVerificationByPrefix(...)` 完成，不在 service 内拼 SQL。
- Hash/status/model 验证委托 `composeGatewayInternalAuth(...)`，避免重复实现 buyer key verifier 逻辑。
- Reporter 回调只接收固定 frozen diagnostic code object；caller-visible failure 不暴露 diagnostic、plaintext key、stored hash 或 raw error message。
- Reporter throw 与 fallback reporter throw 都被隔离，不能打破 auth fail-closed 行为。
- 新增 unit tests 覆盖 valid success、repository miss、malformed input、model boundary、hash mismatch、disallowed model、DB throw、reporter throw/fallback、composer throw、hostile getters、invalid key boundary、fallback reporter throw、prefix derivation throw。

验证：

- Targeted tests：`npm test -- tests/unit/gateway-buyer-key-db-auth-service.test.ts` 通过，1 file / 14 tests。
- `npm test` 通过，61 files / 832 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 初轮 code/security/typescript review 发现并已修复 fail-closed composer exception、reporter throw、raw Error 泄露、caller-visible diagnostic 泄露、prefix derivation exception、malformed request/hostile getter、boundary validation 与 presentedKey charset allowlist 等问题。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 202. Public chat completions route shell

本轮 scope：

- 文件：`app/api/v1/chat/completions/route.ts`
- 文件：`tests/integration/api-v1-chat-completions-route.test.ts`
- 目标：新增 public `/v1/chat/completions` route shell，绑定 DB-backed buyer key auth service，并保留窄的 supplier route resolver / gateway handler seam；本 slice 不发明真实 marketplace routing/supplier selection，不做 SSE streaming、不做 `/v1/models`、buyer key CRUD、ledger/payment/finalizer、真实 sidecar/account/credentials。

完成回报：

- 新增 `POST /api/v1/chat/completions` route shell，先解析 `Authorization: Bearer <token>`，缺失或 malformed 时返回 sanitized `401 unauthorized`，且不分配 DB。
- 使用既有 `normalizeGatewayChatCompletionsRequest(...)` 在 DB 分配前校验 chat completions body；invalid JSON、非对象、缺失/非法 `messages` 等返回 sanitized `400 invalid_request`，且不分配 DB。
- Valid preflight 后通过 `loadConfig`、`createDatabasePool`、`withDatabaseClient`、`createBuyerApiKeyRepository` 和 `createGatewayBuyerKeyDbAuthService` 执行 DB-backed buyer key auth。
- Auth reject 返回 sanitized `401 unauthorized`；`loadConfig`、pool creation、`withDatabaseClient`、resolver、gateway handler、`pool.end()` failure 均映射为 sanitized `503 upstream_unavailable`，不泄露 bearer/plaintext key/hash/raw error。
- 默认 supplier resolver 返回 unavailable，避免在本 slice 发明真实 supplier selection；测试环境可注入 resolver 与 gateway handler，用于证明 route shell 会把 buyer identity、supplier ids、raw body 和 presented key 交给下一层 seam。
- Resolver 输出增加 runtime guard，要求 `supplierUserId` / `supplierAccountId` 为非空 trim-stable internal-safe string；malformed resolver output fail closed 且不调用 gateway handler。
- Test injection hooks 仅在 `NODE_ENV=test` 可用，生产环境调用会抛出并不改变 route behavior。

验证：

- Targeted tests：`npm test -- tests/integration/api-v1-chat-completions-route.test.ts` 通过，1 file / 15 tests。
- `npm test` 通过，62 files / 847 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 初轮 code/security review 发现并已修复 bootstrap/DB cleanup error 可能逃逸 sanitized envelope、resolver output 未校验、test hook 全局 mutation 风险。
- 额外硬化修复：去除 malformed resolver test 的 unsafe cast，并覆盖 `pool.end()` throw 的 sanitized 503 行为。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 203. Mocked connector route integration

本轮 scope：

- 文件：`app/api/v1/chat/completions/route.ts`
- 文件：`tests/integration/api-v1-chat-completions-route.test.ts`
- 目标：把 public `/v1/chat/completions` route shell 的默认 gateway handler 接到既有 internal mocked connector / lifecycle path，用于 mocked-connector MVP E2E 验证；继续保留 supplier resolver seam，不发明真实 marketplace routing/supplier selection，不做真实 sidecar/account/credentials、ledger/payment/finalizer、buyer key CRUD 或 OpenAI/SSE wire contract。

完成回报：

- 默认 gateway handler 现在使用同一个 DB client 组合 `createSupplierRepository`、`createMockSupplierConnector`、`createSupplierStreamingService`、`createSupplierGatewayLifecycleService` 和 `createGatewayChatCompletionsService`，并调用既有 `handleInternalRequest(...)`。
- Public route 在 supplier resolver 成功后会消费 internal gateway stream 到完成，并返回最小安全 JSON envelope：`{ success: true, data: { frames }, error: null }`。
- Response frames 只允许安全 DTO：`delta` / `done`；`error` frame、未知 frame shape、超过 `MAX_GATEWAY_FRAME_COUNT` 均 fail closed，映射为 sanitized `503 upstream_unavailable`。
- Gateway handler 输入不再携带 raw bearer key，避免把 buyer plaintext key 传播到 lifecycle/gateway seam。
- 默认 supplier resolver 仍返回 `null` 并 fail closed；只有测试环境注入 resolver 时才会进入 mocked connector lifecycle path。
- 新增/恢复 integration 覆盖：默认 resolver null、resolver throw、默认 mocked connector handler 成功并触发生命周期持久化调用、supplier account missing/mismatched sanitized 503、原有 injected handler 与 test hook guard 回归。

验证：

- Targeted tests：`npm test -- tests/integration/api-v1-chat-completions-route.test.ts` 通过，1 file / 17 tests。
- `npm test` 通过，62 files / 849 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 初轮 code/security/typescript review 发现并已修复 raw bearer key 继续传入 gateway handler、frames 无界累积、external frame contract 为 `unknown[]`、test handler mock 未受类型约束等 MEDIUM 问题。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final TypeScript review scoped code 通过，无 CRITICAL/HIGH/MEDIUM/LOW；其直接调用全局 `eslint` 的环境阻塞不适用，主窗口按项目命令 `npm run lint` 已通过。

### 204. Lifecycle persistence E2E harness

本轮 scope：

- 文件：`tests/integration/api-v1-chat-completions-route-persistence.test.ts`
- 目标：新增 public route 到真实 DB-backed lifecycle persistence 的 integration harness，证明 buyer key auth、supplier resolver seam、默认 mocked connector gateway handler、supplier lifecycle service 和 supplier repository 可以在 PGlite 迁移库中串通；本 slice 不引入真实 marketplace routing/supplier selection，不做真实 sidecar/account/credentials、ledger/payment/finalizer、buyer key CRUD 或 OpenAI/SSE wire contract。

完成回报：

- 新增 PGlite integration harness，执行真实 migrations，并通过真实 buyer API key repository 创建可验证 buyer key。
- 测试仅 mock config 与 database pool/client 边界，让 public route 在测试中使用同一个 PGlite database；未注入 gateway handler，确保走默认 mocked connector/lifecycle path。
- Seed active buyer、supplier connector session 与 active supplier account，并通过 test-only supplier resolver 指向该 supplier account。
- 调用 `POST /api/v1/chat/completions` 后断言 response 为 sanitized success envelope，包含 `done` frame，且不泄露 buyer plaintext key、buyer key hash、supplier credential ref 或 upstream request id variants。
- 直接查询 `gateway_requests` 并通过 supplier repository read seams 验证 route attempt completed，usage events 顺序为 `request_started`、`routed`、`first_token`、`completed`，且无 `upstream_failed` / `client_aborted`。
- Harness 增加 response JSON runtime narrowing、集中 PGlite-to-`DatabaseClient` cast、可选 PGlite cleanup，并继续断言 route pool cleanup。

验证：

- Targeted tests：`npm test -- tests/integration/api-v1-chat-completions-route-persistence.test.ts` 通过，1 file / 1 test。
- `npm test` 通过，63 files / 850 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 初轮 code/security/typescript review 发现并已修复 response JSON 未 runtime narrow、重复 PGlite cast、upstream id leak assertion 过窄、PGlite 未显式 cleanup 等问题。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；仅保留 test-only hardcoded secret 与 static SQL seeding 的 LOW/non-blocking note。

### 205. Default mocked supplier routing

本轮 scope：

- 文件：`app/api/v1/chat/completions/route.ts`
- 文件：`src/modules/suppliers/default-supplier-route-resolver.ts`
- 文件：`src/modules/suppliers/supplier-repository.ts`
- 文件：`tests/integration/api-v1-chat-completions-route-persistence.test.ts`
- 文件：`tests/unit/cliproxy-sidecar-connector.test.ts`
- 文件：`tests/unit/supplier-service.test.ts`
- 目标：让 public `/v1/chat/completions` 在无 test hook resolver 时，也能通过 DB-backed default resolver 选择一个显式 opt-in 的 mocked supplier account，完成 mocked-connector MVP E2E；继续不做真实 sidecar/account/credentials、OpenAI wire contract、buyer-specific contract/quota accounting、marketplace scoring 或 `/v1/models`。

完成回报：

- 新增 `resolveDefaultSupplierRoute(...)`，默认 resolver 使用当前 DB client 和 supplier repository 查询 routable supplier account；测试注入 resolver 仍优先于默认 resolver。
- Supplier repository 新增 `findOneRoutableSupplierAccountForModel(...)`，只选择 provider/model 匹配、model active、supplier user active 且具备 supplier role、account active 且 health 为 `healthy` / `degraded` 的账户。
- 默认路由要求 supplier 明确 marketplace opt-in：存在 active `supplier_quota_policies`、`sellable_percentage > 0`，且 `model_allowlist` 包含 requested model，避免任意 active supplier account 被全局路由。
- Query 使用 `EXISTS` 避免存在性检查 join 放大；选择策略显式为 healthy 优先，再按 `created_at`、`id` 稳定排序。
- Integration harness 新增默认 resolver 无注入成功、无候选 fail-closed 503、多候选 healthy 优先、model allowlist / sellable percentage gating 覆盖；现有 injected resolver lifecycle persistence 覆盖保留。
- 更新 unit test repository doubles，补齐新 repository method，避免影响 cliproxy sidecar connector 与 supplier service 单测。

验证：

- Targeted tests：`npm test -- tests/integration/api-v1-chat-completions-route-persistence.test.ts` 通过，1 file / 5 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm test` 通过，63 files / 854 tests。

Review/debug 结论：

- 初轮 security review 发现 global active supplier routing HIGH；已修复为 active quota policy + sellable percentage + model allowlist 显式 opt-in。
- 初轮 code/database review 发现多候选选择策略与覆盖不足、join shape 放大风险；已修复为 healthy-first 稳定排序、补多候选/allowlist tests，并改用 `EXISTS`。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；确认此前 HIGH 已解决。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM，仅 supplier role id hardcoded LOW note。
- Final database review 确认 query correctness / JSONB containment / row multiplication 风险通过；仅记录项目既有 RLS/service-only DB access 假设与未来 routing index tuning，不在本 slice 引入大迁移。

### 206. Non-stream OpenAI chat JSON contract

本轮 scope：

- 文件：`app/api/v1/chat/completions/route.ts`
- 文件：`src/modules/gateway/gateway-openai-chat-completion-formatter.ts`
- 文件：`tests/unit/gateway-openai-chat-completion-formatter.test.ts`
- 文件：`tests/integration/api-v1-chat-completions-route.test.ts`
- 文件：`tests/integration/api-v1-chat-completions-route-persistence.test.ts`
- 目标：为 mocked-connector MVP E2E 的 buyer-visible contract 增加 OpenAI-compatible non-stream JSON response；继续暂不做 SSE streaming、`/v1/models`、buyer key CRUD、ledger/payment/finalizer、真实 sidecar/account/credentials 或 quota accounting。

完成回报：

- 新增 `createOpenAiChatCompletionResponse(...)` pure formatter，将 internal gateway `delta` / `done` frames 聚合为 OpenAI-compatible `chat.completion` JSON。
- Non-stream route success 现在返回 `{ id, object: 'chat.completion', created, model, choices, usage }`，其中 assistant content 由 `delta` frames 聚合，usage 默认安全零值。
- `stream: true` 路径暂时保留既有 `{ success, data, error }` internal envelope，避免在本 slice 同时引入 SSE wire contract。
- Non-stream formatter 对 assistant content 聚合设置 `128 * 1024` 上限；超限、缺失 gateway data 或 malformed frames 均映射为 sanitized `503 upstream_unavailable`。
- Route integration 和 PGlite persistence harness 已更新为断言 OpenAI JSON contract，同时继续验证 lifecycle persistence、pool cleanup 和 buyer key/hash/credential/upstream id 不泄露。

验证：

- Targeted tests：`npm test -- tests/unit/gateway-openai-chat-completion-formatter.test.ts tests/integration/api-v1-chat-completions-route.test.ts tests/integration/api-v1-chat-completions-route-persistence.test.ts` 通过，3 files / 28 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm test` 通过，64 files / 860 tests。

Review/debug 结论：

- 初轮 code review 发现 non-stream `gatewayResult.data === null` 会被合成为 200 empty completion 的 MEDIUM；已改为 fail-closed 503 并新增 regression test。
- 初轮 TypeScript review 发现 formatter tuple cast 和 persistence response guard narrowing 不足；已改为 compiler-checked typed tuple，并强化 runtime guard 覆盖 choice/message/usage shape。
- 初轮 security review 发现 unbounded delta aggregation MEDIUM；已增加 assistant content bound、unit overflow test 和 route-level sanitized 503 regression。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 207. OpenAI chat SSE wire contract

本轮 scope：

- 文件：`app/api/v1/chat/completions/route.ts`
- 文件：`src/modules/gateway/gateway-openai-chat-completion-formatter.ts`
- 文件：`tests/unit/gateway-openai-chat-completion-formatter.test.ts`
- 文件：`tests/integration/api-v1-chat-completions-route.test.ts`
- 目标：为 mocked-connector MVP E2E 的 buyer-visible contract 增加 `stream: true` OpenAI-compatible SSE response；继续暂不做真实 incremental upstream/network streaming、`/v1/models`、buyer key CRUD、ledger/payment/finalizer、真实 sidecar/account/credentials、quota accounting 或 marketplace scoring。

完成回报：

- `stream: true` success path 现在返回 `text/event-stream; charset=utf-8`，以 OpenAI `chat.completion.chunk` SSE events 输出 role chunk、content delta chunks、final stop chunk 和 `data: [DONE]`。
- SSE 使用同一个 stable `chatcmpl_*` id 和 created timestamp；non-stream JSON path 继续保持既有 OpenAI `chat.completion` contract。
- 新增 `createOpenAiChatCompletionSseEvents(...)`、`OpenAiChatCompletionChunk` 类型和共享 `MAX_OPENAI_ASSISTANT_CONTENT_LENGTH` 上限。
- Default gateway frame collection 现在在收集阶段也按共享 128 KiB assistant content cap fail closed，避免只靠 formatter 后置限制。
- SSE response 使用 `ReadableStream<Uint8Array>` 逐 event enqueue，避免 `join('')` 额外整串 materialization；本 slice 仍是 buffered frames → SSE output，不声称真实上游增量 streaming。
- Route integration test 结构化解析 SSE `data:` events，复用 formatter chunk 类型并通过 runtime guard narrowing 断言 role/content/done/[DONE] 顺序；新增 default collector overflow sanitized 503 coverage。

验证：

- RED：TDD 子代理先新增 SSE formatter / route tests，targeted tests 因 formatter export 缺失和 stream route 仍返回 internal envelope 失败。
- Targeted tests：`npm test -- tests/unit/gateway-openai-chat-completion-formatter.test.ts tests/integration/api-v1-chat-completions-route.test.ts tests/integration/api-v1-chat-completions-route-persistence.test.ts` 通过，3 files / 32 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm test` 通过，64 files / 864 tests。

Review/debug 结论：

- 初轮 security review 发现 collector 只按 frame count 限制、SSE `join('')` 二次 materialization 等 HIGH/MEDIUM；已通过 collect 阶段共享 content cap、ReadableStream 输出和 default collector overflow regression 修复。
- 初轮 TypeScript review 发现 SSE chunk contract runtime-only、integration test substring-only；已通过 exported typed chunk tuple、无 cast typed choices、结构化 SSE parsing 和 source type reuse 修复。
- 初轮 TypeScript 复审又发现 test-only `as SseChunk` 和 duplicated chunk type HIGH/MEDIUM；已改为导入 `OpenAiChatCompletionChunk` 并用 runtime guard control-flow narrowing，无 unsafe return cast。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；仅保留 SSE proxy hardening headers LOW note 和环境无法执行 npm audit/security plugin 的 process note。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 208. OpenAI models listing contract

本轮 scope：

- 文件：`app/api/v1/models/route.ts`
- 文件：`src/modules/gateway/gateway-chat-completions-model-allowlist.ts`
- 文件：`tests/integration/api-v1-models-route.test.ts`
- 目标：为 mocked-connector MVP E2E 的 buyer-visible contract 增加 OpenAI-compatible `GET /api/v1/models` model listing；继续暂不做 buyer key CRUD/bootstrap UX、ledger/payment/finalizer、真实 sidecar/account/credentials、quota accounting 或 marketplace scoring。

完成回报：

- 新增 public `GET /api/v1/models` route，成功响应返回 OpenAI-compatible `{ object: 'list', data: [...] }`，失败保持 `{ success, data, error }` envelope。
- Route 复用 DB-backed buyer API key auth service，对每个 allowlisted model 并发探测授权，只返回当前 buyer key 实际可用且仍在 allowlist 内的 normalized model，并去重。
- Missing/malformed auth、无授权模型、infra failure、rate limit 分别 fail closed 为 `401 unauthorized`、`401 unauthorized`、`503 upstream_unavailable`、`429 rate_limited`。
- 新增全局 pre-DB limiter 与 per-token/per-anonymous limiter：token limiter 使用 SHA-256 token key，anonymous 使用固定 route key，不信任 `x-forwarded-for` / `x-real-ip`；token rotation 不再能绕过 pre-DB 限流触发无界 DB fan-out。
- Per-model auth probe throw 只影响该候选模型，并输出 sanitized `api_v1_models_auth_probe_failed` warning；route-level request/pool cleanup failure 也只输出 stage-only structured diagnostics，不记录 raw token、raw error、DB URL、buyer id 或 secrets。
- Allowlist module 增加 literal-preserving getter 与 `GatewayChatCompletionsAllowedModel` type guard，供 route 和 tests 复用。

验证：

- RED：TDD 子代理先新增 `/v1/models` route contract、entitlement filtering、rate limit、cleanup/error-path tests；初始实现缺失或行为不匹配时 targeted tests 失败。
- Targeted tests：`npm test -- tests/integration/api-v1-models-route.test.ts` 通过，1 file / 16 tests。
- `npm test` 通过，65 files / 880 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 初轮 code/security review 发现用单个 sentinel model 鉴权后返回全 allowlist 会过度暴露 model entitlement；已改为 per-allowlisted-model 探测、只返回 authenticated normalized models、无授权则 401。
- 初轮 review 发现 per-probe throw、pool cleanup failure 和 bare catch 诊断不足；已改为 per-probe fail-closed + sanitized warning、pool cleanup warning 不覆盖成功响应、request infra failure sanitized 503。
- Security review 发现 token-only limiter 可被随机 Bearer token rotation 绕过并触发 DB fan-out，且 anonymous limiter 信任可伪造 forwarding headers；已增加 global pre-DB limiter、固定 anonymous key 和对应 regression tests。
- TypeScript review 发现 per-probe catch 仍是 silent failure；已新增 sanitized `api_v1_models_auth_probe_failed` warning，并在 integration test 中锁定不走 route-level unavailable error。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 209. Dev buyer bootstrap harness

本轮 scope：

- 文件：`app/api/auth/dev-buyer-bootstrap/route.ts`
- 文件：`src/modules/auth/dev-buyer-bootstrap-service.ts`
- 文件：`tests/integration/api-auth-dev-buyer-bootstrap.test.ts`
- 目标：为 mocked-connector MVP E2E 增加 dev/test-only buyer key + supplier fixture bootstrap harness，让本地验收可直接取得 plaintext `eak_*` buyer key 并调用既有 public OpenAI-compatible routes；继续暂不做 production buyer key CRUD UX、真实 sidecar/account/credentials PoC、ledger/payment/finalizer、quota accounting 或 marketplace scoring。

完成回报：

- 新增 `POST /api/auth/dev-buyer-bootstrap` dev/test-only route；除 `NODE_ENV` 外还必须显式设置 `DEV_BUYER_BOOTSTRAP_ENABLED=true`，并提供非空 `DEV_BUYER_BOOTSTRAP_TOKEN` 与匹配的 `x-dev-buyer-bootstrap-token` header，否则统一返回 `404 { error: 'not_found' }`。
- 成功响应返回 plaintext buyer API key、buyer/supplier fixture id 和 allowlisted model，并为所有 200/404/503 响应设置 `Cache-Control: no-store, max-age=0` 与 `Pragma: no-cache`，避免本地凭证响应被缓存。
- Bootstrap service 在事务内创建确定性 buyer/supplier users、roles、supplier connector session、supplier account 和 active quota policy，并为 `gpt-5.5` 生成 fresh active buyer API key。
- Repeated bootstrap calls 会在 deterministic buyer row lock 下 revoke 旧的同名 active bootstrap keys 后再 create 新 key，避免并发 key rotation 留下多个 active key 或返回已被撤销的 key。
- Route/request、pool cleanup 和 rollback failure paths 均 fail closed；structured logs 只包含 stage/event，不记录 plaintext key、raw token、raw error、DB URL、buyer id 或 credentials。
- Integration coverage 证明 bootstrap 返回的最新 key 可直接调用 `GET /api/v1/models` 和 `POST /api/v1/chat/completions`，旧 bootstrap key 在 rotation 后变为 401。

验证：

- RED：TDD 子代理先新增 dev bootstrap route/service integration contract、public models/chat E2E ergonomics、rotation 和 transaction/rollback tests；初始缺失实现时 targeted tests 失败。
- Targeted tests：`npm test -- tests/integration/api-auth-dev-buyer-bootstrap.test.ts` 通过，1 file / 9 tests。
- `npm test` 通过，66 files / 889 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 初轮 security/code review 发现仅靠 `NODE_ENV` gate、tokenless enabled route、plaintext key response 缺少 anti-cache、key sprawl、rotation race 等 CRITICAL/HIGH/MEDIUM；已通过强制 flag+token、no-store/no-cache、事务 row lock、revoke/create serialization 和 repeated-call regression 修复。
- 初轮 review 发现 rollback failure 可能掩盖原始 create failure；已用 nested rollback catch 保留原始错误，并新增 regression test。
- TypeScript review 发现 PGlite 直接 cast 较脆弱；已改为最小 query wrapper 后再适配 `DatabaseClient`。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；仅保留 non-constant-time local token compare 与无单独 brute-force throttling LOW notes。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 210. Bootstrap streaming smoke flow

本轮 scope：

- 文件：`src/modules/connector/mock-supplier-connector.ts`
- 文件：`tests/integration/api-auth-dev-buyer-bootstrap.test.ts`
- 文件：`tests/integration/supplier-connector-contract.test.ts`
- 目标：补齐 dev/test bootstrap-acquired buyer key 的完整 mocked-connector buyer-visible smoke flow，使同一条本地验收链覆盖 `GET /v1/models`、non-stream chat completions 和 `stream: true` SSE chat completions；继续暂不做 package script、真实 sidecar/account/credentials PoC、ledger/payment/finalizer、quota accounting 或 marketplace scoring。

完成回报：

- Bootstrap integration test 新增 streaming chat completions smoke coverage：使用 bootstrap 返回的 plaintext buyer key 调用 public `POST /api/v1/chat/completions` with `stream: true`，结构化解析 SSE `data:` events。
- 新 smoke test 断言 OpenAI-compatible SSE contract：HTTP 200、`text/event-stream` content type、role delta chunk、至少一个 content delta chunk、terminal `finish_reason: 'stop'` chunk，以及最终 `data: [DONE]`。
- 新 smoke test 对完整 SSE body 增加敏感值负断言，确保不包含 issued buyer API key、bootstrap token 或 raw `Authorization` header。
- Mock supplier connector default streaming events 现在在 `first_token` 与 `completed` 之间输出 deterministic content `chunk`，使默认 mocked streaming path 能产生真实 buyer-visible content delta，而不是只有 role/stop shell。
- Supplier connector contract test 已同步锁定 deterministic stream sequence `first_token` → `chunk` → `completed`，并断言默认 chunk delta 为 `mock response`。

验证：

- RED：TDD 子代理先新增 bootstrap-acquired-key streaming smoke test；初始失败暴露 default mocked stream 没有 content delta。
- Targeted tests：`npm test -- tests/integration/api-auth-dev-buyer-bootstrap.test.ts` 通过，1 file / 10 tests。
- Related route tests：`npm test -- tests/integration/api-auth-dev-buyer-bootstrap.test.ts tests/integration/api-v1-chat-completions-route.test.ts tests/integration/api-v1-chat-completions-route-persistence.test.ts tests/integration/api-v1-models-route.test.ts` 通过，4 files / 52 tests。
- Contract regression：`npm test -- tests/integration/supplier-connector-contract.test.ts tests/integration/api-auth-dev-buyer-bootstrap.test.ts` 通过，2 files / 27 tests。
- `npm test` 通过，66 files / 890 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 初轮 security review 发现 streaming smoke test 未显式断言 SSE body 不泄露 buyer key/bootstrap token/Authorization header 的 MEDIUM；已新增完整 body 负断言修复。
- 初轮 code review 发现 `isStreamChunk` 对 delta shape 过严、会拒绝合法 OpenAI-compatible combined/additional delta fields 的 MEDIUM；已放宽为只校验本 slice 必需 invariant，并保留 role/content 类型 guard。
- Full suite 首次失败暴露 `supplier-connector-contract.test.ts` 仍期待旧的 default stream sequence；已更新 contract test 期望并新增 deterministic chunk delta assertion。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM/LOW。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 代码层面无 CRITICAL/HIGH/MEDIUM；主窗口最终 `npm run typecheck` 与 `npm run lint` 均通过，解除 reviewer 本地 ESLint 不可用的流程阻塞。

### 211. CLIProxy sidecar refresh-health real smoke

本轮 scope：

- 文件：`tests/integration/cliproxy-sidecar-real-smoke.test.ts`
- 目标：补齐真实 CLIProxy sidecar/account/credentials PoC 的最小安全验收入口：仅新增 skipped-by-default、显式 opt-in 的本地 real smoke test，覆盖 `refreshHealth` checked result；不做运行时 wiring、DB schema、package script、真实凭据提交、ledger/payment/finalizer、quota accounting 或 marketplace scoring。

完成回报：

- 新增 `CLIProxy sidecar real smoke` integration test：默认不触发任何网络请求，只有 `CLIPROXY_SIDECAR_SMOKE=1` 时才读取真实本地 sidecar 配置并执行 `refreshHealth`。
- Enabled smoke preflight 现在要求 `CLIPROXY_SIDECAR_BASE_URL`、`CLIPROXY_SIDECAR_SUPPLIER_ACCOUNT_ID`、`CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF` 均非空；缺失时 fail fast，避免显式启用后静默通过。
- Base URL 在 connector 调用前执行 loopback-only preflight，仅允许 `http:`/`https:` 与 `localhost`、`127.0.0.1`、`::1` loopback host，避免误打远端 sidecar endpoint。
- Smoke result 验证 checked-only contract：`status: checked`、合法 health state、frozen non-empty supported model strings、可解析 `checkedAt`。
- Sensitive-output guard 覆盖成功结果和 thrown-error path：不会在 assertion/error message 中直接暴露 bearer token、connector account ref、supplier account id、token-like 字段或 `kms://` URI。

验证：

- Targeted tests：`npm test -- tests/integration/cliproxy-sidecar-real-smoke.test.ts` 通过，1 file / 4 tests。
- `npm test` 通过，67 files / 894 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 初轮 TypeScript validation 发现 `RefreshHealthResult` checked-only fields 未先按 `status === 'checked'` narrowing；已补 runtime guard 后再访问 `healthState`、`supportedModels`、`checkedAt`。
- 初轮 code/security review 发现 enabled smoke env 缺失会静默通过、base URL 可误指向非 loopback endpoint、raw env values 可能出现在 failure output；已通过 fail-fast env guard、loopback preflight、generic sensitive-value assertions 修复。
- 复审发现 `refreshHealth` 或后续 assertions thrown error path 仍可能在 sanitization assertions 前泄露 raw env values；已新增 thrown-error sanitization wrapper 修复。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM；仅保留 `shouldRunSmoke` thin wrapper LOW note。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；仅保留 exact-match thrown-error redaction LOW note。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；仅保留 early-return skip reporting LOW note。

### 212. CLIProxy sidecar start-connection real smoke

本轮 scope：

- 文件：`tests/integration/cliproxy-sidecar-real-smoke.test.ts`
- 目标：在 checkpoint 211 的 real sidecar `refreshHealth` smoke 基础上，补齐真实 CLIProxy sidecar `startConnection` 的最小 opt-in 本地验收入口；继续不做 `completeConnection`、运行时 wiring、DB schema、package script、真实凭据提交、ledger/payment/finalizer、quota accounting 或 marketplace scoring。

完成回报：

- Existing real sidecar smoke env 新增 `CLIPROXY_SIDECAR_SUPPLIER_USER_ID` 和 `CLIPROXY_SIDECAR_PROVIDER` guard；provider 当前仅允许空值或 `openai`，enabled smoke 下其他值 fail fast。
- 新增 start-specific fail-fast guard：enabled start smoke 要求 base URL、supplier user id 与 provider 配置有效，避免显式启用后缺少 supplier user id 仍静默通过。
- 新增 `startConnection real smoke`：默认关闭时不发网络请求；enabled 时先做 loopback-only base URL preflight，再调用 `createCLIProxySidecarConnector().startConnection({ supplierUserId, provider })`。
- Start smoke 验证 `status: started`、`connectorType: cliproxy_sidecar`、provider parity、非空且可解析的 `authorizationUrl`、非空 `connectorSessionRef`、可解析 `expiresAt`。
- Sensitive-output guard 已适配合法 started payload：允许精确 JSON key `authorizationUrl`，但继续拦截其他 authorization/auth token-like fields、bearer token、supplier user id 与 `kms://`；`connectorSessionRef` 作为合法返回字段保留在 payload 中，但会在 thrown-error path 中 redaction。
- `completeConnection` 本轮明确 defer：该路径通常依赖人工/provider 授权完成，不适合作为默认 green 的 opt-in local smoke；后续需单独用 explicit auth-ready env 或 fixture sidecar 模式推进。

验证：

- Targeted tests：`npm test -- tests/integration/cliproxy-sidecar-real-smoke.test.ts` 通过，1 file / 6 tests。
- `npm test` 通过，67 files / 896 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 初轮 implementation agent 未产生文件变更；主窗口读取 connector start/complete contract 后重新以 start-only scope 分派。
- 初轮 security/TypeScript review 发现为允许 `authorizationUrl` 而全局移除 `authorization` detection 会弱化泄漏检测的 MEDIUM；已改为只在 pattern scan 前精确 normalize `"authorizationUrl":` key，保留 authorization/token-like 检测。
- Final code review 发现 serialized started result 中断言自身 `connectorSessionRef` 不存在会导致 enabled smoke 必然失败的 HIGH；已移除该自相矛盾 payload assertion，并保留 thrown-error redaction。
- Final code review 通过，无 CRITICAL/HIGH/MEDIUM；仅保留 provider env 当前只 validate 但返回值 hardcode `openai` 的 LOW note。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM；仅保留 exact-match error redaction 无法覆盖 transformed secret variants 的 LOW note。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；仅保留 early-return skip reporting LOW note。

### 213. CLIProxy sidecar complete-connection auth-ready real smoke

本轮 scope：

- 文件：`tests/integration/cliproxy-sidecar-real-smoke.test.ts`
- 目标：在已有 `refreshHealth` 与 `startConnection` opt-in real smoke 基础上，补齐 `completeConnection` 的最小 auth-ready 本地验收入口；继续不做运行时 wiring、DB schema、package script、真实凭据提交、ledger/payment/finalizer、quota accounting 或 marketplace scoring。

完成回报：

- 新增 complete-specific 二级 gate：只有 `CLIPROXY_SIDECAR_SMOKE=1` 且 `CLIPROXY_SIDECAR_COMPLETE_SMOKE_AUTH_READY=1` 时才执行 `completeConnection` real smoke；默认关闭时不发网络请求。
- 新增 `CLIPROXY_SIDECAR_COMPLETE_CONNECTOR_SESSION_REF` env 输入，要求由外部准备已完成 provider 授权的 connector session；本 smoke 不链式调用 `startConnection`，避免人工授权窗口导致默认 flaky。
- Complete smoke enabled preflight 要求 base URL、supplier user id、complete connector session ref 与 provider 配置完整；base URL 继续限定 loopback-only，并新增拒绝 URL userinfo。
- Complete smoke 验证 connected result contract：`status: connected`、provider parity、`connectorType: cliproxy_sidecar`、非空 `connectorAccountRef`、非空 `encryptedCredentialRef`、非空 `accountLabel`、可解析 `connectedAt`。
- Sensitive-output guard 覆盖 success payload 与 thrown-error path：成功结果不得包含 bearer token、supplier user id、complete session ref、token/auth-like fields 或 `kms://`；error sanitization 现在同时 redacts exact known values、token/auth-like patterns 与 `kms://...` URI patterns，并在 complete catch path 纳入已知 account/credential refs。

验证：

- Targeted tests：`npm test -- tests/integration/cliproxy-sidecar-real-smoke.test.ts` 通过，1 file / 11 tests。
- `npm test` 通过，67 files / 901 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Planning/code-architecture 明确 `completeConnection` 不应从同一 smoke test 链式依赖 `startConnection`，因为 provider 授权通常需要外部人工/fixture 完成；本轮采用 explicit auth-ready env gate 与预授权 session ref。
- 初轮 security review 发现 thrown-error sanitization 只有 exact-value redaction，仍可能泄露 token-like/auth field names 或 `kms://` URI 的 MEDIUM；已补 pattern-level redaction 与 guard test。
- 初轮 security review 另有 base URL userinfo hardening LOW；已在 loopback preflight 中拒绝 username/password。
- Final code review、security review、TypeScript review 均通过，无 CRITICAL/HIGH/MEDIUM；仅测试名与实际断言不一致的 LOW 已在提交前修正。

### 214. CLIProxy sidecar streaming adapter mocked-sidecar acceptance

本轮 scope：

- 文件：`src/modules/connector/cliproxy-sidecar-connector.ts`、`tests/unit/cliproxy-sidecar-connector.test.ts`
- 目标：推进 PRP Phase 2 Task 7 的最小可测试验收：在不改 buyer route、不改 DB、不改 package script、不提交真实凭据的前提下，让 CLIProxy sidecar connector 具备 mocked-sidecar streaming adapter 能力。

完成回报：

- `executeStreamingRequest` 不再返回 unsupported；现在通过 `POST /supplier-chat/completions/stream` 调用 sidecar，并只发送 approved fields：`supplierAccountId`、`connectorAccountRef`、`provider`、`model`、拷贝后的 `messages`、`stream: true`。
- Streaming response 采用 JSONL/NDJSON contract，接受 `application/x-ndjson`、`application/jsonl`、`application/ndjson` 及参数；content type 在 body read 前校验，redirect 继续 `manual`，timeout 继续走 `AbortController`。
- Adapter 现在增量读取 `ReadableStream`，按完整行解析并立即 yield normalized `ConnectorStreamEvent`，保留 total body bound，并新增 per-line bound，避免首 token 被全量 buffering 阻塞。
- Sidecar event schema 使用严格 zod discriminated union；`first_token`、`chunk`、`usage_received`、`completed`、`upstream_failed` 均显式 normalize/freeze，`usage` 深冻结。
- Streaming failure path 统一 fail closed 为 `cliproxy_sidecar_streaming_failed`，不透出 raw sidecar payload、bearer token、supplier account id 或 connector account ref；`chunk.delta` 也拒绝控制/格式字符。

验证：

- Targeted tests：`npm test -- tests/unit/cliproxy-sidecar-connector.test.ts` 通过，1 file / 163 tests。
- `npm test` 通过，67 files / 907 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 初轮 code review 发现 content type 兼容性 HIGH：只接受 `application/x-ndjson` 与 `application/jsonl` 会拒绝常见 `application/ndjson`；已补兼容并新增测试。
- 初轮 code/TypeScript review 发现 streaming adapter 实际全量 buffering 后再 yield 的 HIGH；已改为 async generator 增量解析，并新增测试证明 first event 在第二 chunk 释放前可 resolve。
- 初轮 security review 发现 `chunk.delta` 未应用控制/格式字符 hardening 的 MEDIUM；已补 schema refine 与 fail-closed 测试。
- 初轮 TypeScript review 发现 non-usage 分支用 broad `as ConnectorStreamEvent` 的 MEDIUM；已改为每个 union 分支显式 normalize。
- Final code review、security review、TypeScript review 均通过，无 CRITICAL/HIGH/MEDIUM；security 仅保留非 streaming JSON path content-type fail-late 的 LOW 后续硬化建议。

### 215. CLIProxy sidecar streaming real-smoke gated acceptance

本轮 scope：

- 文件：`tests/integration/cliproxy-sidecar-real-smoke.test.ts`
- 目标：在已有 mocked-sidecar streaming adapter、`refreshHealth`、`startConnection` 与 auth-ready `completeConnection` real smoke 基础上，补齐真实 sidecar `executeStreamingRequest` 的最小 opt-in smoke 验收；继续不改 buyer route、不改 DB、不改 package script、不提交真实凭据、不接 ledger/payment/finalizer 或 marketplace scoring。

完成回报：

- 新增 streaming-specific 二级 gate：只有 `CLIPROXY_SIDECAR_SMOKE=1` 且 `CLIPROXY_SIDECAR_STREAM_SMOKE=1` 时才执行真实 streaming smoke；默认关闭时不发网络请求。
- 新增 `CLIPROXY_SIDECAR_STREAM_MODEL` env 输入；enabled streaming smoke 要求 base URL、supplier account id、connector account ref、stream model 与 provider 配置完整。
- Streaming smoke 复用 loopback-only preflight 与 URL userinfo 拒绝策略，构造最小 `executeStreamingRequest({ provider: 'openai', stream: true })` 请求。
- Stream collection 增加 event count 上限与外层 no-yield timeout，避免 sidecar 无事件或无限事件导致测试挂死。
- 使用 `ConnectorStreamEvent[]` 与 discriminated-union exhaustive `switch` 验证 `first_token`、`chunk`、`usage_received`、`completed`、`upstream_failed`；要求至少一个 success signal 与 `completed`，并将任何 `upstream_failed` 视为 smoke failure。
- Sensitive-output guard 覆盖 serialized events、`upstream_failed.safeMessage` 与 thrown-error path，拒绝 bearer token、supplier account id、connector account ref、token/auth-like patterns 与 `kms://` URI 泄漏。

验证：

- Targeted tests：`npm test -- tests/integration/cliproxy-sidecar-real-smoke.test.ts` 通过，1 file / 14 tests。
- `npm test` 通过，67 files / 910 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 初轮 TypeScript review 发现 streaming smoke 用 broad casts 与 partial branch validation 的 HIGH/MEDIUM；已改为导入 `ConnectorStreamEvent` 并用 exhaustive discriminated switch 验证。
- 初轮 code review 发现 `upstream_failed` 事件可能被当作 sanitized success 的 HIGH；已改为 fail on upstream failure，并要求 `completed` 与 first-token/chunk success signal。
- 初轮 code/security review 发现 no-yield stream 无外层 timeout 的 MEDIUM；已补 `setTimeout` 包裹 collection，保留 event-count 与 elapsed-time guard。
- 初轮 security review 发现 exhaustive default error 与 `safeMessage` exact-value checks 存在泄漏缺口的 MEDIUM；已改为常量 default error，并在 `safeMessage` 上补 exact known-value assertions。
- Final code review、security review、TypeScript review 均通过，无 CRITICAL/HIGH/MEDIUM。

### 216. V1 chat completions account-aware connector selector

本轮 scope：

- 文件：`app/api/v1/chat/completions/route.ts`、`src/modules/connector/supplier-connector-runtime.ts`、`tests/unit/supplier-connector-runtime.test.ts`、`tests/integration/api-v1-chat-completions-route.test.ts`
- 目标：将 sidecar connector selection 接入 public v1 chat completions default gateway composition seam；继续不改 DB schema、不改 package script、不提交真实凭据、不接 ledger/payment/finalizer 或 marketplace scoring。

完成回报：

- 新增 `resolveSupplierConnectorFactory` runtime selector：默认或 `cliproxySidecar` config 缺失时返回 mock connector；只有 `connectorType: 'cliproxy_sidecar'` 且 `config.cliproxySidecar` 非空时才构造 `createCLIProxySidecarConnector({ config })`。
- V1 chat completions default gateway handler 不再硬编码 `createMockSupplierConnector()`；现在在 buyer auth 与 supplier route resolution 之后读取 routed supplier account，并按 account `connectorType` + loaded config 选择 connector。
- Default handler 对 supplier account missing/mismatched 继续 fail closed 为 generic `upstream_unavailable`，避免泄露 account 或 connector internals。
- Route integration tests 覆盖 null sidecar config 继续用 mock、sidecar config + `cliproxy_sidecar` account 使用 sidecar factory，并保留 OpenAI-compatible non-stream/SSE contract 与 lifecycle persistence 覆盖。
- Unit tests 覆盖 selector default mock、sidecar config without account connector type 仍 mock、explicit mock runtime fallback、explicit `cliproxy_sidecar` sidecar selection。
- 测试 helper 已收紧为 `SupplierConnector` 与 `SupplierRepository` 派生类型，避免 partial/ad-hoc mocks 随接口 drift 静默失效。

验证：

- Targeted tests：`npm test -- tests/unit/supplier-connector-runtime.test.ts tests/integration/api-v1-chat-completions-route.test.ts` 通过，2 files / 27 tests。
- `npm test` 通过，68 files / 916 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- 初轮 code review 发现 global-only connector selection 的 MEDIUM：sidecar config 一旦存在会无视 account connector type；已改为 route 读取 supplier account 并把 `supplierAccount.connectorType` 传入 selector，selector 仅对 `cliproxy_sidecar` + sidecar config 启用 sidecar。
- 初轮 TypeScript review 发现 connector factory/repository mocks 类型过松的 MEDIUM；已改为 `SupplierConnector` helper、`AppConfig` helper、`SupplierRepository` 派生 account/repository helper，并替换最后一个 ad-hoc missing-account repository mock。
- 中途 typecheck 发现 null sidecar config narrowing 与 impossible `'mock'` repository account test data；已改为显式 null guard，并把 mock fallback 交给 selector unit test 覆盖。
- Final code review、security review、TypeScript review 均通过，无 CRITICAL/HIGH/MEDIUM；security 仅保留 mock fallback production policy 的 LOW operational footgun note。

### 217. V1 chat completions sidecar fixture E2E acceptance

本轮 scope：

- 文件：`tests/integration/api-v1-chat-completions-sidecar-fixture.test.ts`、`tests/integration/helpers/sidecar-fixture-server.ts`
- 目标：补 deterministic fixture sidecar / dev-config E2E acceptance，证明 public v1 chat completions default gateway 在 `cliproxy_sidecar` account + sidecar config 下会穿过真实 CLIProxy sidecar connector path，而不是 mock supplier connector；继续不改生产 runtime、DB schema、package script、真实凭据、ledger/payment/finalizer 或 marketplace scoring。

完成回报：

- 新增 in-process loopback sidecar fixture server：仅监听 `127.0.0.1`，暴露 `/supplier-chat/completions/stream`，按真实 sidecar NDJSON stream protocol 输出 deterministic `first_token`、`chunk`、`usage_received`、`completed` 事件。
- 新增 public v1 chat completions fixture integration：mock `loadConfig()` 指向 fixture base URL，route resolver 返回 `cliproxy_sidecar` supplier account，断言 `createCLIProxySidecarConnector` 被使用且 `createMockSupplierConnector` 未被调用。
- 覆盖 non-stream OpenAI-compatible JSON：fixture sidecar chunks 被聚合为 assistant message `hello sidecar`，响应保持 `chat.completion` shape。
- 覆盖 `stream: true` OpenAI-compatible SSE：响应 content type 为 `text/event-stream`，包含 chunk object、fixture delta 与 `[DONE]`。
- 覆盖 malformed fixture stream fail-closed：fixture 输出 non-secret sentinel 与 malformed NDJSON 时，public route 返回 generic `503 upstream_unavailable` envelope，且不泄漏 raw sentinel 或 malformed line。
- Review 修复后 fixture handler 对 read/parse failure 返回 deterministic `400 invalid_payload`，JSON parsing 从 `unknown` narrow，不再使用 unsafe parse assertion 或冗余 `AddressInfo` cast。

验证：

- RED：初次 `npm test -- tests/integration/api-v1-chat-completions-sidecar-fixture.test.ts` 失败，原因是新 suite 使用了不在请求 allowlist 中的 `gpt-4.1`；已改为现有允许模型 `gpt-5.5`。
- Targeted tests：`npm test -- tests/integration/api-v1-chat-completions-sidecar-fixture.test.ts` 通过，1 file / 3 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm test` 通过，69 files / 919 tests。

Review/debug 结论：

- 初轮 code/TypeScript review 发现 fixture server async handler 对 `readBody`/`JSON.parse` 缺少 deterministic error handling 的 HIGH；已改为 local try/catch 并返回 controlled `400 invalid_payload`。
- 初轮 TypeScript review 发现 `JSON.parse(...) as ...` 与 redundant `AddressInfo` cast 的 MEDIUM；已改为 `unknown` + plain-object narrowing，并移除 cast。
- 初轮 code review 发现 malformed fixture sentinel 命名过像 secret 的 MEDIUM；已改为 clearly non-secret `fixture_non_secret_sentinel_should_not_leak` 并保留 non-leak assertion。
- Final code review、security review、TypeScript review 均通过，无 CRITICAL/HIGH/MEDIUM。

### 218. Production sidecar missing-config mock-fallback guard

本轮 scope：

- 文件：`src/modules/connector/supplier-connector-runtime.ts`、`tests/unit/supplier-connector-runtime.test.ts`、`tests/integration/api-v1-chat-completions-route.test.ts`
- 目标：补 production-like runtime 的 mock-fallback policy guard，避免 routed `cliproxy_sidecar` supplier account 在 `cliproxySidecar` config 缺失时静默降级到 mock connector；继续不改 DB schema、package script、真实凭据、ledger/payment/finalizer 或 marketplace scoring。

完成回报：

- `resolveSupplierConnectorFactory` 新增 production missing-sidecar guard：当 `connectorType === 'cliproxy_sidecar'`、`config.cliproxySidecar === null` 且 `config.nodeEnv === 'production'` 时抛出 generic `supplier_connector_not_configured`，并且不实例化 mock 或 sidecar factory。
- 保留既有 dev/test ergonomics：`connectorType` omitted 仍默认 mock，explicit `mock` 仍走 mock，non-production `cliproxy_sidecar` + missing sidecar config 仍允许 mock fallback，已有 fixture/local acceptance 不受影响。
- Route integration 覆盖 authenticated public v1 chat completions 在 production + routed sidecar account + null sidecar config 下 fail closed 为 generic `503 upstream_unavailable`，并断言 mock/sidecar connector factory 均未调用、pool 仍关闭。
- Unit tests 覆盖 non-production sidecar-missing fallback 与 production sidecar-missing throw/no-factory-call 行为。

验证：

- RED：初次 `npm test -- tests/unit/supplier-connector-runtime.test.ts tests/integration/api-v1-chat-completions-route.test.ts` 失败，unit 未 throw 且 integration 返回 200，证明 guard 测试先失败。
- Targeted tests：`npm test -- tests/unit/supplier-connector-runtime.test.ts tests/integration/api-v1-chat-completions-route.test.ts` 通过，2 files / 30 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm test` 通过，69 files / 922 tests。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM；确认 production missing-sidecar guard 防止 silent downgrade，non-production fallback 与 route 503 行为符合预期。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM；确认不泄漏 config/account details、不绕过 auth/routing，public error 仍为 generic `upstream_unavailable`。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；确认 narrowing、mock typing、async correctness 与 assertion/any hygiene 均可接受。

### 219. Operational readiness sidecar diagnostic

本轮 scope：

- 文件：`app/api/ready/route.ts`、`src/modules/connector/supplier-connector-runtime.ts`、`src/modules/health/health.ts`、`src/modules/health/readiness.ts`、`tests/unit/supplier-connector-runtime.test.ts`、`tests/unit/readiness.test.ts`、`tests/unit/health.test.ts`、`tests/integration/api-ready.test.ts`
- 目标：在 existing `/api/ready` 暴露非敏感 supplier connector sidecar readiness diagnostic，帮助 MVP E2E/operator 区分 non-production mock fallback、production missing-sidecar fail-closed 与 sidecar configured；同时保持 public readiness 不泄漏 raw dependency/config/connector internals。

完成回报：

- 新增 `SupplierConnectorSidecarReadiness` enum-like union：`mock_fallback_allowed`、`sidecar_config_missing_fail_closed`、`sidecar_configured`。
- 新增 `classifySupplierConnectorReadiness(config)`，复用 production missing-sidecar policy 语义：sidecar config present 为 configured，production missing config 为 fail-closed，non-production missing config 为 mock fallback allowed。
- `getReadiness()` 在 database/redis readiness 基础上附加 `supplierConnector.sidecarReadiness`，不改变 ready/degraded status semantics。
- `toPublicCombinedHealth(...)` 将 dependency message public boundary 收敛到 allowlisted message codes，否则统一为 `dependency_unavailable`。
- `/api/ready` 改为返回 `toPublicCombinedHealth(readiness)`，避免 mocked/future raw readiness message 直接穿透 public route。
- `combineHealthChecks(...)` 保持 internal health semantics，继续保留 raw dependency messages 供内部诊断，public sanitization 只发生在 API boundary helper。

验证：

- Targeted tests：`npm test -- tests/unit/health.test.ts tests/unit/readiness.test.ts tests/integration/api-ready.test.ts tests/unit/supplier-connector-runtime.test.ts` 通过，4 files / 15 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm test` 通过，69 files / 927 tests。

Review/debug 结论：

- 初轮 TypeScript review 发现 import placement MEDIUM；已将 type import 移到 module 顶部。
- 初轮 security review 发现 public `/api/ready` 可能透出 raw dependency messages 的 MEDIUM；已新增 public sanitizer helper 并在 route boundary 使用。
- 后续 TypeScript review 发现 `combineHealthChecks` 与 public sanitizer boundary 混合的 MEDIUM；已改回 internal combiner 保留原始 dependency messages，仅 `toPublicCombinedHealth` 做 public shaping。
- Final code review、security review、TypeScript review 均通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 220. Dev bootstrap sidecar fixture buyer E2E

本轮 scope：

- 文件：`tests/integration/api-auth-dev-buyer-bootstrap.test.ts`
- 目标：tests-only 验收 dev buyer bootstrap 返回的真实 buyer key 可以在 sidecar config 存在时驱动 public `/api/v1/chat/completions` 走 CLIProxy sidecar fixture path；继续不改 production code、DB schema、package scripts、真实凭据、ledger/payment/finalizer 或 marketplace scoring。

完成回报：

- Dev bootstrap integration test 现在可按 test-local state 注入 loopback sidecar fixture config，同时默认仍保持 `cliproxySidecar: null`，不影响既有 mock/default bootstrap coverage。
- 新增 non-stream bootstrap-issued-key sidecar fixture 验收：启动 `127.0.0.1` fixture，bootstrap buyer key，调用 public chat completions，并断言 assistant content 为 fixture 输出 `hello sidecar`。
- 既有 streaming bootstrap test 改为在 sidecar fixture config 下运行，断言 SSE 包含 fixture chunks `hello ` / `sidecar` 与 `[DONE]`，并确认 fixture request count 为 1。
- Tests 增加 runtime loopback assertion，确保 fixture base URL hostname 为 `127.0.0.1`。
- Non-stream JSON body 改为 `unknown` 后通过 test-local guard narrowing，再读取 assistant content，避免测试侧结构访问过宽。

验证：

- RED：development subagent 先新增 sidecar-focused non-stream test，targeted run 失败，实际返回 `mock response`，证明测试先捕获未接入 sidecar fixture path。
- Targeted tests：`npm test -- tests/integration/api-auth-dev-buyer-bootstrap.test.ts tests/integration/api-v1-chat-completions-sidecar-fixture.test.ts` 通过，2 files / 14 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm test` 通过，69 files / 928 tests。

Review/debug 结论：

- Initial code/security/TypeScript review 无 CRITICAL/HIGH/MEDIUM；security LOW 建议显式断言 fixture loopback，TypeScript LOW 建议 non-stream JSON body 使用 `unknown` + guard。
- Dev 已完成 LOW hardening：新增 `127.0.0.1` hostname assertions，并为 non-stream completion response 增加 narrow helper。
- Final code review、security review、TypeScript review 均通过，无 CRITICAL/HIGH/MEDIUM/LOW。

### 221. Dev bootstrap sidecar profile override

本轮 scope：

- 文件：`app/api/auth/dev-buyer-bootstrap/route.ts`、`src/modules/auth/dev-buyer-bootstrap-service.ts`、`tests/integration/api-auth-dev-buyer-bootstrap.test.ts`
- 目标：为 dev/test-only buyer bootstrap 增加显式 sidecar supplier profile override，使真实 sidecar smoke 可通过 `CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF` 与 `CLIPROXY_SIDECAR_STREAM_MODEL` seed 出匹配真实 sidecar account/model 的 supplier fixture；默认 mocked/bootstrap 行为保持不变，public response/logs 不泄漏 connector ref、credential ref、token 或 raw error。

完成回报：

- `/api/auth/dev-buyer-bootstrap` 在既有 `NODE_ENV`、`DEV_BUYER_BOOTSTRAP_ENABLED`、`DEV_BUYER_BOOTSTRAP_TOKEN` gate 之后解析 sidecar override env；未配置 override 时继续使用默认 bootstrap supplier profile。
- Override 配置为 all-or-nothing：connector account ref 与 stream model 任一非空时两者都必须通过边界校验；无效配置返回 generic `503 { error: 'upstream_unavailable' }` 并只记录非敏感 structured log metadata。
- Dev bootstrap supplier fixture 现在支持 `DevBuyerBootstrapSupplierProfile`，返回 model 跟随 active profile，同时 supplier quota allowlist 使用 profile model。
- Supplier account seed 改为 `ON CONFLICT (id) DO UPDATE`，避免持久 dev/test DB 反复 bootstrap 时保留旧 `connector_account_ref` / credential ref / model-coupled account fields。
- Override credential ref 改为由 `sha256(connectorAccountRef)` 的 base64url digest 派生为 `kms://dev-supplier-bootstrap-...`，避免 slug collision 与 raw connector ref 嵌入。
- Bootstrap token comparison 从直接 string equality 改为 `timingSafeEqual` + length guard，保留 missing/mismatch token 的 404 masking 行为。
- Integration tests 覆盖默认 profile、显式 override、同一 DB 重复 bootstrap re-apply、无效 override generic 503，以及 response 不泄漏 override connector/credential refs。

验证：

- RED：新增 repeated bootstrap regression 后，targeted run 曾失败并显示 DB 中仍保留 `cliproxy-override-a`，证明测试捕获 stale account profile bug。
- Targeted tests：`npm test -- tests/integration/api-auth-dev-buyer-bootstrap.test.ts tests/integration/cliproxy-sidecar-real-smoke.test.ts` 通过，2 files / 29 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm test` 通过，69 files / 932 tests。

Review/debug 结论：

- Initial code/security/TypeScript review 发现 HIGH：`supplier_accounts` conflict path 不更新 profile-coupled fields；已改为 `ON CONFLICT (id) DO UPDATE` 并补 repeated bootstrap regression。
- Initial review 发现 MEDIUM：slug-based deterministic credential ref 可能碰撞且嵌入 raw connector ref；已改为 SHA-256 base64url digest 派生。
- Security re-review 发现 token direct equality MEDIUM；已改为 `timingSafeEqual`。
- Final code review、security review、TypeScript review 均通过，无 CRITICAL/HIGH/MEDIUM；剩余仅 security LOW length-mismatch early return 与 TypeScript LOW options allocation/readability note，均不阻塞。

### 222. Opt-in real sidecar public gateway smoke

本轮 scope：

- 文件：`tests/integration/cliproxy-sidecar-real-smoke.test.ts`
- 目标：新增 test-only、skip-by-default 的真实 sidecar public gateway smoke，显式 opt-in 时验证 dev bootstrap 返回的 buyer key 可经 public `/api/v1/chat/completions` 打到真实 CLIProxy sidecar path；不改 production code、不提交凭据、不改 package scripts。

完成回报：

- 新增 `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE=1` gate，并要求同时启用既有 `CLIPROXY_SIDECAR_SMOKE=1`，默认 CI/local 普通 test run 只验证 guard/skip 行为。
- 新增 public gateway smoke env completeness guard，启用时要求 sidecar base URL、connector account ref、stream model，以及 route 所需 `DATABASE_URL`、`REDIS_URL`、`AUTH_SESSION_SECRET`。
- Smoke test 复用 loopback-only sidecar base URL guard，防止误打非本机 sidecar URL。
- Smoke test 临时生成 dev bootstrap token，设置 dev bootstrap gate/env override，调用 `/api/auth/dev-buyer-bootstrap`，断言返回 model 匹配 smoke model 且 buyer key 非空。
- 使用 bootstrap buyer key 调用 public `/api/v1/chat/completions` non-stream path，断言 OpenAI-compatible response shape 与非空 assistant content。
- 对 public chat response 做 sensitive leak assertions：不包含 buyer key、bootstrap token、bearer token、connector account ref、`kms://` 或 token-like sensitive patterns。
- Test 在 `finally` 恢复被临时修改的 env 值，避免污染同文件后续测试。

验证：

- Targeted tests：`npm test -- tests/integration/cliproxy-sidecar-real-smoke.test.ts` 通过，1 file / 17 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm test` 通过，69 files / 935 tests。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW 提醒 process-wide env mutation 在并发 worker 下可能脆弱，当前测试有 `finally` restore 且默认 skip，不阻塞。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM；确认默认跳过、显式 gate、loopback-only、env restore、failure sanitization 与 public response leak assertions。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM/LOW；确认 NextRequest route invocation、process.env restore typing、unknown narrowing、readonly patterns 与 async correctness 均可接受。

### 223. Opt-in real sidecar public streaming gateway smoke

本轮 scope：

- 文件：`tests/integration/cliproxy-sidecar-real-smoke.test.ts`
- 目标：在上一轮真实 sidecar public non-stream smoke 基础上，新增 test-only、skip-by-default 的真实 sidecar public streaming gateway smoke，显式 opt-in 时验证 dev bootstrap buyer key 可通过 public `/api/v1/chat/completions` 的 `stream: true` SSE contract 打到真实 CLIProxy sidecar path。

完成回报：

- 新增 `CLIPROXY_SIDECAR_PUBLIC_GATEWAY_STREAM_SMOKE=1` gate；真实 public streaming smoke 需同时启用 `CLIPROXY_SIDECAR_SMOKE=1`、`CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE=1` 与 stream gate，默认普通 test run 只验证 guard/skip 行为。
- 新增 `shouldRunPublicGatewayStreamingSmoke(...)` 与 `assertEnabledPublicGatewayStreamingSmokeEnvIsComplete(...)`，复用 public gateway completeness guard 与 loopback-only sidecar base URL guard。
- Smoke test 临时生成 dev bootstrap token，设置 dev bootstrap gate/profile override，调用 `/api/auth/dev-buyer-bootstrap` 并断言返回 model 与 buyer key。
- 使用 bootstrap buyer key 调用 public `/api/v1/chat/completions`，请求体为 `stream: true`，断言 status 200、`content-type` 包含 `text/event-stream`。
- SSE text 验收 `data:` frames、`data: [DONE]`，并解析非 DONE JSON frame，要求至少一个 delta/message content string 非空；不依赖真实模型精确输出。
- 对 SSE text 做 sensitive leak assertions：不包含 buyer key、bootstrap token、Bearer header、connector account ref、sidecar bearer token、`kms://` 或 token-like sensitive patterns。
- Test 在 `finally` 恢复被临时修改的 env 值，保持默认 CI/local hermetic。

验证：

- Targeted tests：`npm test -- tests/integration/cliproxy-sidecar-real-smoke.test.ts` 通过，1 file / 19 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm test` 通过，69 files / 937 tests。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW 提醒 public gateway non-stream/stream smoke 存在重复 bootstrap/env restore flow，当前为 test-only 可接受，后续如继续扩展可抽 helper。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW 提醒 broad sensitive-pattern assertion 可能因模型输出命中普通词而 flaky，但这是保守防泄漏 guard，不阻塞。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM；仅 LOW 提醒相同 DRY/readability duplication，不阻塞。

### 224. Buyer-visible gateway quickstart E2E

本轮 scope：

- 文件：`app/buyer/page.tsx`、`tests/e2e/buyer-visible-flow.spec.ts`
- 目标：新增最小 buyer-visible browser E2E 验收，让 buyer 在 `/buyer` 页面能看到 OpenAI-compatible gateway quickstart，并验证浏览器 UI 不暴露真实密钥、sidecar/internal refs 或本机 sidecar URL；不新增 browser-side backend calls，不读取 env，不触碰 autopilot scripts。

完成回报：

- `/buyer` 页面新增静态 `OpenAI-compatible gateway quickstart` region，展示 `/v1/chat/completions` endpoint、`Authorization: Bearer YOUR_API_KEY` 安全 placeholder、non-streaming/streaming 能力提示与不要在浏览器粘贴真实 secrets 的警示。
- Endpoint 与 header 示例使用 `<code>` 呈现，保持 copy 简洁且不会包含真实 API key、connector ref、credential ref、sidecar URL 或 env 名。
- 新增 Playwright E2E：通过 dev-session 进入 buyer 页面，按 region scope 验证 quickstart 可见，并显式断言安全 placeholder 可见。
- E2E leak guard 已从单一 `sk-` 扩展到 visible main text：移除已知安全 placeholder 后，禁止 real-looking `sk-` key、非 placeholder Bearer token、JWT-like token、`process.env`、`CLIPROXY`、`SIDECAR`、connector/credential refs、`kms://` 与 localhost/127.0.0.1 URL。

验证：

- Targeted E2E：`npx playwright test tests/e2e/buyer-visible-flow.spec.ts` 通过，1 chromium test。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm test` 通过，69 files / 937 tests。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM；此前 E2E leak guard 过窄的 MEDIUM 已通过 scoped placeholder assertion 与 broader forbidden-pattern guard 解决。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。
- Accessibility review 通过，无 CRITICAL/HIGH/MEDIUM。

### 225. Operator smoke gates and MVP E2E runbook

本轮 scope：

- 文件：`docs/runbooks/smoke-gates-and-mvp-e2e-acceptance.md`
- 目标：新增 operator-facing runbook，收敛真实 sidecar smoke env gates、public gateway smoke recipe、buyer-visible browser E2E 命令与 pass/fail evidence 要求；不改 package scripts、不使用 autopilot、不包含真实 secrets。

完成回报：

- 新增 docs/runbooks 目录与 smoke gates/MVP E2E acceptance runbook。
- 记录安全默认值：先用 placeholder，真实凭据仅在安全 shell session 中替换，建议禁用 shell history 或从批准的本地 secret source 加载。
- 记录已验证 acceptance 命令：`npm test -- tests/integration/cliproxy-sidecar-real-smoke.test.ts` 与 `npm run test:e2e -- tests/e2e/buyer-visible-flow.spec.ts`。
- 记录真实 sidecar smoke gate matrix：global `CLIPROXY_SIDECAR_SMOKE=1`，complete/stream/public gateway/public gateway SSE 的额外 gate，loopback-only base URL 约束，provider unset 或 `openai` 约束，以及各 path 所需 env。
- Public gateway recipe 使用 placeholder-only env，包括 sidecar refs/model、app route `DATABASE_URL`/`REDIS_URL`/`AUTH_SESSION_SECRET` 与 base/start smoke 同 suite 所需 supplier id/user id，避免 copy-paste 后因同文件其它 smoke path 缺 env 误失败。
- Pass/fail evidence 与 security notes 明确禁止提交 `.env`、shell history、真实 token，并要求泄漏后立即 rotate。

验证：

- Targeted smoke：`npm test -- tests/integration/cliproxy-sidecar-real-smoke.test.ts` 通过，1 file / 19 tests。
- Targeted E2E：`npm run test:e2e -- tests/e2e/buyer-visible-flow.spec.ts` 通过，1 chromium test。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm test` 通过，69 files / 937 tests。
- Secret-like grep scan 对 runbook 无命中。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Docs accuracy review 初次误报 env gate prefix/date；已用源码事实复核并撤回，最终无 CRITICAL/HIGH/MEDIUM。为降低误读，表格 provider wording 已改为 `CLIPROXY_SIDECAR_PROVIDER` unset or `openai`。

### 226. Supplier/operator system visibility E2E

本轮 scope：

- 文件：`app/supplier/page.tsx`、`app/admin/page.tsx`、`tests/e2e/shell-routes.spec.ts`
- 目标：在已有 role shell 基础上新增最小静态 supplier/operator 可见性内容，并用 Playwright 验证 role access、可见 copy 与浏览器 UI 不泄漏 secret-like/internal 内容；不新增 backend calls、不读取 env、不显示真实 refs/URLs/tokens。

完成回报：

- Supplier page 保留 `Supplier workspace` h1，新增 `System visibility` section，使用 `<dl>` 展示 `Connector status: Not configured`、`Last sync: Not run yet`、`Next action: Contact an operator to enable connector setup`，并显示 `No credentials required in this preview.` 安全提示。
- Admin page 保留 `Admin workspace` h1，新增 `System visibility` section，使用 `<dl>` 展示 `Supplier onboarding: No active connectors`、`Queue health: No recent jobs`、`Next action: Review the smoke gates runbook before production validation`，并显示 `No secrets are shown in this browser view.` 安全提示。
- 扩展 `tests/e2e/shell-routes.spec.ts`：保留 unauth/buyer/supplier/admin role routing 验证，新增 supplier/admin visibility copy 断言。
- E2E leak guard 对 supplier/admin 页面正文扫描 real-looking keys、Bearer/JWT、API key/token/secret、KMS URI、HTTP(S) URL、CLIProxy/sidecar 术语、connector ref 与 credential ref/id/key 变体；对两条显式安全提示先做 allowlist removal，避免因安全提醒本身出现 credentials/secrets 词而误报。
- Initial security/TypeScript review 指出 leak guard 对 CLIPROXY/SIDECAR 大小写与 secret/credential 变体覆盖不足；已改为 case-insensitive/复数覆盖，并移除 admin 浏览器 copy 中的 `sidecar` 术语。

验证：

- Targeted E2E：`npm run test:e2e -- tests/e2e/shell-routes.spec.ts` 通过，4 chromium tests。
- Buyer regression E2E：`npm run test:e2e -- tests/e2e/buyer-visible-flow.spec.ts` 通过，1 chromium test。
- `npm run typecheck` 通过。
- `npm run lint` 通过。
- `npm test` 通过，69 files / 937 tests。

Review/debug 结论：

- Final code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final security review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。
- Final accessibility review 通过，无 CRITICAL/HIGH/MEDIUM。

### 227. Dev bootstrap response projection

本轮 scope：

- 文件：`app/api/auth/dev-buyer-bootstrap/route.ts`、`tests/integration/api-auth-dev-buyer-bootstrap.test.ts`
- 目标：在保留 dev/test bootstrap 内部 seed 行为的前提下，将 HTTP response 投影为 buyer MVP E2E 所需的最小公开字段，避免暴露内部 user/account/key/session/ref/credential 信息。

完成回报：

- `POST /api/auth/dev-buyer-bootstrap` 仍执行 `bootstrapDevBuyerHarness` 并保留内部 buyer/supplier/account/quota seed 行为，但 response body 只返回 `buyerApiKey` 与 `model`。
- 集成测试的 bootstrap success guard 改为精确 2-key contract，明确拒绝 `buyerUserId`、`buyerApiKeyId`、`supplierUserId`、`supplierAccountId` 等内部字段出现在 HTTP body。
- 原本依赖 response 内部 account/user id 的 DB 断言改为使用 deterministic seeded IDs，继续验证 default profile、explicit sidecar override profile、repeated override、fixture sidecar non-stream/SSE、single active bootstrap key 等行为。
- 显式 env override 测试继续验证 connector account ref 与 deterministic KMS-style credential ref 只持久化在 DB 中，不出现在 response body；response body 额外断言不包含 connector/credential/kms/secret/token/url 等敏感词片段。

验证：

- Targeted integration：`npm test -- tests/integration/api-auth-dev-buyer-bootstrap.test.ts` 通过，15 tests。
- `npm test` 通过，69 files / 937 tests。
- `npm run typecheck` 通过。
- `npm run lint` 通过。

Review/debug 结论：

- Code review 通过，无 CRITICAL/HIGH/MEDIUM。
- Security review 通过，无 CRITICAL/HIGH/MEDIUM。
- TypeScript review 通过，无 CRITICAL/HIGH/MEDIUM。

## 当前下一步

用户已开放此前 Phase 2/3 边界，并要求继续使用 Claude Code native `/loop` 将链路逐个完成，目标是在 2026-04-29 能做 MVP E2E。当前 public buyer-visible mocked connector contract 已覆盖 OpenAI-compatible non-stream JSON、`stream: true` SSE、`GET /v1/models` model listing；真实 sidecar PoC 已有 opt-in `refreshHealth`、`startConnection`、auth-ready `completeConnection` 与 streaming real smoke 入口，mocked-sidecar streaming adapter 已接入，v1 chat completions default gateway 已具备 account-aware sidecar connector selection seam，已有 deterministic fixture sidecar E2E 覆盖 non-stream/SSE buyer contract，production missing-sidecar mock fallback 已 fail closed，`/api/ready` 已暴露 sanitized sidecar readiness diagnostic，dev bootstrap buyer key 已能在 sidecar fixture config 下驱动 public chat completions JSON/SSE，dev bootstrap 可显式 seed 真实 sidecar smoke 所需 connector account ref/model profile，且 bootstrap HTTP response 已投影为仅 `buyerApiKey`/`model`，已有显式 opt-in 真实 sidecar public gateway bootstrap-to-chat non-stream 与 streaming smoke，已完成最小 buyer-visible browser quickstart E2E，已新增 operator runbook 收敛 smoke gates 与 MVP E2E 验收命令，并已补 supplier/operator 最小 system visibility E2E。下一步可继续收敛真实 sidecar/account/credentials PoC 的服务端安全边界，例如 production sidecar auth fail-closed guard 或 completion_unknown reconcile/health refresh 安全验收；避免 UI/docs 暴露真实秘密。

注意：`.gitignore`、`.claude/scheduled_tasks.lock`、`.claude/worktrees/`、`package.json` autopilot scripts 仍为会话前/本 slice 外工作区改动；均不属于本 slice，后续提交前需继续排除。
