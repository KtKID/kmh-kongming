# 孔明原地重置上下文（路线 A）

> 所属 spec：[kongming-session](../spec.md)
> 状态：进行中
> 执行者：Antigravity
> 创建：2026-12-02
> 功能文档：[../spec.md#feat01-孔明原地重置上下文保留历史展示并刷新最新记忆](../spec.md#feat01-孔明原地重置上下文保留历史展示并刷新最新记忆)
> 范围：kongming-session:C1–C2、feat01 场景1–3
> tech-design：本文件②精简技术设计
> 代码基线：400059e79018d7186e842985a49d72cc93655389

## ① 需求与变更

- 需求来源与执行授权：用户明确要求采用路线 A（在当前会话原地用无 LLM 摘要的压缩遮蔽旧对话、保留 UI 历史免刷新，并严格保证压缩和 reset 后发给模型的内容正确），走 `x-qdev` 流程。
- spec 归属与确认：`docs/spec/kongming-session/spec.md` 加到已有（修改 `C1–C2`、`feat01` 场景 1–3）；用户于 2026-12-02 回复「同意」确认。
- 已告知改法：通过 `agent.runMaintenance()` 写入无 LLM 调用的 `compaction/*` 事件与 `surfaceOp: replace` 遮蔽已有对话，利用 `kongming-memory` 既有 `compaction/end` 监听刷新冻结记忆；单测验证真实发给 `adapter.requests` 的消息列表并达到改动行覆盖率 100%。
- 功能方向与边界：保留当前 `sessionId`、`.kongming/state.json` 与全部 UI 历史消息，只对模型侧清空旧对话并注入最新 `MEMORY.frozen.md` 与简短重置分界线；不修改 DSH 上游。
- 不变量与约束：遵循 `kongming-session:C1–C2` 与 `kongming-memory:C1–C3`。

| 类型 | 功能 / 场景 | 修改前定位与变化摘要 | 修改后正文 / 移除记录 | 本次承接范围 / 依据 |
|---|---|---|---|---|
| 修改 | `feat01`（`C1–C2`、场景1–3） | 原为新建并换绑全新 `sessionId`（`docs/spec/kongming-session/spec.md`） | [spec.md#feat01](../spec.md#feat01-孔明原地重置上下文保留历史展示并刷新最新记忆) | 用户确认路线 A |

- changelog：[../spec.md#changelog](../spec.md#changelog)
- 待澄清事项：无（B7 已在 CR 报告单列为待确认，不阻塞本 task）。

## ② 精简技术设计

- 设计来源与基线：沿用 DSH `@deepseek-ai/dsh-compaction` 的 `compaction/start` → `compaction/summary` → `user/message(surfaceOp: replace)` → `compaction/end` 事务契约，以及 `kongming-memory` 的 `mountCompactionRefresh` 监听。
- 实现依据：本轮用户确认的 `feat01` 与 `kmh-plugin/AGENTS.md`（禁改 DSH 上游）。

| 设计编号 / 来源 | 场景 / 章节 / 约束回指 | 本次方案、主要入口与调用/数据流程 | 计划涉及文件 | 检查方式 |
|---|---|---|---|---|
| D1 | `feat01` 场景1–3、`C1–C2` | 在 `KongmingRuntime.resetContext()` 中通过 `enqueueIdentity` + `agent.runMaintenance()` 选取 `session.surface.nodes` 中除系统节点外的首尾 seq（若无可遮蔽节点则直接触发已绑定记忆刷新或标记跳过替换），写入无 LLM 调用的 `compaction/start` / `compaction/summary` / `user/message(compactCheckpointSource, surfaceOp: replace)` / `compaction/end` 并 flush session；命令 `/kongming-reset` 空闲时直接执行，模型工具 `kongming_reset_session` 在本轮结束后自动执行一次（或并发合并）；保留 `rotateSession()` 原有公共方法签名作为内部兼容或委派给 `resetContext()` 避免破坏调用方 | `packages/kongming/src/session/runtime.ts`、`packages/kongming/src/session/reset.ts` | `session-reset.test.ts`、`xdev coverage` |

- 规范落实：严格 TypeScript、ESM、中文注释；不改 DSH 上游；通过 `adapter.requests` 真实校验压缩与 reset 后发给模型的消息只含最新系统提示词（含最新 `MEMORY.frozen.md`）、重置分界线与新用户输入。

## ③ 测试用例与变化

| 用例 / 主定义 | 变化类型 | 场景 / 章节 / C / D 依据 | 前提、触发与预期 / 禁止结果 | 层级与代码 / 命令位置 |
|---|---|---|---|---|
| R01 | 修改 | `feat01` 场景1、`C1–C2` | 已有对话历史与更新后的 `MEMORY.md`，执行 `/kongming-reset`：保持原 `sessionId`、UI 历史事件完整保留、冻结记忆刷新为 B；下一轮发给模型的 `adapter.requests` 仅含最新系统提示词（含 B）、重置分界线与新用户输入，不含旧对话消息 | 集成；`packages/kongming/test/session-reset.test.ts` |
| R02 | 修改 | `feat01` 场景2、`C1–C2` | 模型调用 `kongming_reset_session`：本轮正常收尾后自动原地重置上下文并刷新冻结记忆 B；下一轮发给模型的请求不含旧对话且含最新冻结 B；普通非孔明会话调用报错 | 集成；`packages/kongming/test/session-reset.test.ts` |
| R03 | 修改 | `feat01` 场景2–3 | 空会话执行 `/kongming-reset` 兜底创建并直接刷新记忆不写无效 replace；无 `commands` 服务时正常挂载 | 集成；`packages/kongming/test/session-reset.test.ts` |
| R04 Web | 修改 | `feat01` 场景1 | Web 端 `/kongming-reset` 后 `/api/kmh-kongming/session-id` 与 `ensure` 仍返回原 `sessionId`，无需刷新页面 | 集成；`packages/kongming/test/session-reset.test.ts` |
| R05 | 修改 | `feat01` 场景3 | 忙碌/非孔明/带参/停用/失败保护：返回错误且不破坏既有表面节点与绑定 | 集成；`packages/kongming/test/session-reset.test.ts` |
| R06 | 新增 | `feat01` 场景1 + 用户重点要求 | 连续执行 `/compact` 与 `/kongming-reset` 后，各自下一轮真实发给模型的内容仅含最新系统提示词（含最新冻结记忆）、checkpoint 与新用户输入，绝不携带已遮蔽旧消息 | 集成；`packages/kongming/test/session-reset.test.ts` |

- 用例变化：修改 5 项（R01–R05），新增 1 项（R06），删除 0 项。
- 应覆盖范围：`kongming-session:C1–C2`、`feat01` 场景 1–3。

## ④ 技术实现

### 实现步骤

1. 在 `packages/kongming/package.json` 补全 `@deepseek-ai/dsh-compaction` 的 `peerDependencies` 声明；
2. 在 `packages/kongming/src/session/runtime.ts` 实现 `KongmingRuntime.rotateOnce()`（在当前固定会话上通过 `agent.runMaintenance()` 写入无 LLM 调用的 `compaction/start` / `compaction/summary` / `user/message(compactCheckpointSource, surfaceOp: replace)` / `compaction/end` 并 `flush`）与 `scheduleResetAfterTurn()` / `waitForPendingReset()`；
3. 在 `packages/kongming/src/session/reset.ts` 将 `/kongming-reset` 与 `kongming_reset_session` 文案及回执更新为原地重置语义，`kongming_reset_session` 在当前回合结束后触发一次后置重置；
4. 在 `packages/kongming/test/session-reset.test.ts` 更新 R01–R05 并新增 R05b 与 R06（验证连续 `/compact` 与 `/kongming-reset` 后真实发给模型的 `adapter.requests`）。

### 实际涉及文件

- `packages/kongming/package.json`：增加 `@deepseek-ai/dsh-compaction` peerDependencies 声明
- `packages/kongming/src/session/runtime.ts`：实现 `rotateOnce()` 原地重置、`scheduleResetAfterTurn()`、`waitForPendingReset()` 与 `enqueueIdentity()`
- `packages/kongming/src/session/reset.ts`：更新 `mountResetTool()` 与 `mountResetCommand()` 为原地重置，并按需动态加载 `@deepseek-ai/dsh-commands/brand`
- `packages/kongming/test/session-reset.test.ts`：更新 R01–R05 并新增 R05b、R06
- 关键函数：
  - `KongmingRuntime.rotateOnce`（`packages/kongming/src/session/runtime.ts`）：选出除系统头之外的表面节点，在 `agent.runMaintenance()` 锁内写入 `compaction/*` 与 `surfaceOp: replace` 遮蔽旧对话并保留 UI 历史，同时触发 `kongming-memory` 刷新冻结记忆；
  - `KongmingRuntime.scheduleResetAfterTurn`（`packages/kongming/src/session/runtime.ts`）：供模型工具在当前回合结束后触发一次原地重置并接受 `closeOnce` 收敛等待；
  - `mountResetTool` / `mountResetCommand`（`packages/kongming/src/session/reset.ts`）：挂载工具与命令入口并在无 `commands` 服务时安全降级。

## ⑤ 验证结果

> 覆盖率：✅ 100%（410/410 行）· 测试通过 · 基线 400059e79018 · 记录 docs/spec/kongming-session/tasks/task-in-place-context-reset-evidence/coverage.json

### 用例对应

| 用例 | 测试位置 | 层级 | 结果 |
|---|---|---|---|
| R01 | `packages/kongming/test/session-reset.test.ts::R01` | 集成 | 通过 |
| R02 | `packages/kongming/test/session-reset.test.ts::R02` | 集成 | 通过 |
| R03 | `packages/kongming/test/session-reset.test.ts::R03` | 集成 | 通过 |
| R04 Web | `packages/kongming/test/session-reset.test.ts::R04 Web` | 集成 | 通过 |
| R05 | `packages/kongming/test/session-reset.test.ts::R05` | 集成 | 通过 |
| R06 | `packages/kongming/test/session-reset.test.ts::R06` | 集成 | 通过 |

### 问题与处置

- 无（已跑通 `pnpm -r --filter './packages/*' typecheck`、两包全量测试及 `evals/memory-prompt/scorer.test.ts`，改动行覆盖率 100%）。

- 浏览器验收与截图（Web 或界面改动）：未改前端 UI（复用原界面历史展示，无需切页或刷新）；待 60080 沙盒同步新版后实测。
- 文档同步：已更新 `docs/spec/kongming-session/spec.md` 与 Changelog。
- 交付状态：验收通过（功能检查通过、`xdev check` 通过、改动行覆盖率 100%）；60080 沙盒实机验收待用户同步子模块并重启 60080 后执行。
