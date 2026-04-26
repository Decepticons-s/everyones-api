# 项目进度

最后更新：2026-04-26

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
- CLIProxyAPI sidecar `refreshHealth` adapter。
- Supplier account health refresh 的调度或手动触发 flow。
- Supplier connector streaming，如果产品 scope 需要。
- 用于 orphan sidecar credentials 的 credential cleanup/revoke/abort endpoint。
- 将 internal `reconcileConnectionCompletion(...)` 接到后续手动触发入口或 job（本切片未做 public API / scheduler）。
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

## 进行中

### 5. Manual reconcile service trigger

状态：review 通过，待排除 `.gitignore` 后提交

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

## 当前下一步

准备提交第 5 切片。

提交前确认：

- 排除 `.gitignore`；它是会话前既有工作区修改，不属于本切片。
- 包含第 5 切片相关代码、测试和 `PROJECT_PROGRESS.md`。
- 提交前再跑 `npm test`、`npm run typecheck`、`npm run lint`。

建议 commit message：

```text
feat: add manual completion reconcile trigger
```

提交后回报 commit hash、included files、checks。
