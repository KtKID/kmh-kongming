# 孔明固定会话

模块基础实现与已有行为说明见：[packages/kongming/README.md](../../../packages/kongming/README.md)。

## 关键约束（用户已确认）

| 编号 | 约束与适用范围 | 可观察判据与禁止结果 | 确认依据 / 关联场景 |
|---|---|---|---|
| C1 | 原地重置上下文不创建新会话、不删除或改写旧对话展示节点，旧历史完整留在当前界面可向上翻看。 | 重置后 `.kongming/state.json` 的 `sessionId`、`cwd`、`agentPreset` 保持原值，旧消息在 UI 表面完整保留可回看。 | 用户确认路线 A（原地重置、免刷新）；feat01 场景1、场景2。 |
| C2 | 架构：不修改 DSH 上游，通过 DSH 公开事务锁与 `compaction/*` 事件（`compaction/start` / `compaction/summary` / `user/message(surfaceOp: replace)` / `compaction/end`）遮蔽旧对话并注入分界线，不调用 LLM 总结；由 `kongming-memory` 监听 `compaction/end` 自动全量刷新 `MEMORY.frozen.md`。 | `@kmh/kongming` 不直接读写 `MEMORY.md` / `MEMORY.frozen.md`，不发起 LLM 摘要请求；下一轮发给模型的请求只含最新系统提示词（含最新 `MEMORY.frozen.md`）、重置分界线与新用户输入。 | 用户确认解耦与防烧钱上下文约束；feat01 场景1、场景2。 |

## feat01: 孔明原地重置上下文（保留历史展示并刷新最新记忆）

> 状态：已实现待验收（由「换绑全新会话」修订为「原地重置上下文」）

为用户提供 `/kongming-reset` 斜杠命令与 `kongming_reset_session` 模型工具，在保留当前会话 ID 与全部 UI 历史消息可回看的前提下，清空模型侧旧对话上下文并触发 `kongming-memory` 全量刷新冻结记忆。

### 场景1: 通过斜杠命令 /kongming-reset 原地重置上下文

- GIVEN 孔明固定会话已绑定 `S` 且存在历史对话，`MEMORY.md` 已更新为版本 `B`
- WHEN 用户在孔明会话执行无参 `/kongming-reset`
- THEN 通过 `runMaintenance` 与 `compaction/*` 事务将 `S` 中除系统头之外的既有可见对话节点全部遮蔽，并插入一条简短重置分界提示（不调用 LLM 生成摘要）；`kongming-memory` 收到 `compaction/end` 后将 `MEMORY.md` 原子刷新到 `MEMORY.frozen.md`（版本 `B`）；界面保留全部旧历史可向上翻看且无需切换会话或刷新浏览器；后续下一轮请求发送给模型的上下文仅含最新系统提示词（含版本 `B` 冻结记忆）、重置分界线及新用户输入，不含被遮蔽的旧对话消息

### 场景2: 通过模型工具 kongming_reset_session 或空会话重置

- GIVEN 孔明固定会话已绑定 `S`（有历史或尚未产生可遮蔽对话）
- WHEN 模型在孔明会话内调用无参工具 `kongming_reset_session`（或在空会话执行 `/kongming-reset`）
- THEN 在当前会话安排/执行一次无 LLM 摘要的上下文遮蔽（若无可遮蔽节点则直接触发冻结记忆刷新），本轮正常收尾后，下一轮发送给模型的上下文仅含最新系统提示词（含最新 `MEMORY.frozen.md`）与新用户输入；普通非孔明会话不可调用 `kongming_reset_session`，调用报错

### 场景3: 参数非法、非孔明会话、已停用或忙碌/并发时的保护

- GIVEN `/kongming-reset` 带多余参数、或在普通非孔明会话执行、或插件已停用、或孔明会话非空闲时手动执行 `/kongming-reset`
- WHEN 触发重置
- THEN 返回明确可读错误，不写入 `compaction/*` 事件、不修改 `.kongming/state.json`；并发触发重置时串行/互斥保护，不产生表面节点损坏

## Changelog

- 2026-12-02 · 修改 · feat01（C1–C2、场景1–3）· 按路线 A 将 `/kongming-reset` 与 `kongming_reset_session` 从「换绑新 sessionId」修订为「当前会话原地重置上下文（compaction 遮蔽旧对话、保留 UI 历史、免刷新、不调 LLM 摘要、触发最新冻结记忆注入）」 · [任务记录](tasks/task-in-place-context-reset.md) · 已实现待验收
- 2026-11-30 · 新增 · feat01（场景1–3）· 新增 `/kongming-reset` 命令与 `kongming_reset_session` 工具换绑全新会话并保留旧会话历史 · [任务记录](../kongming-memory/tasks/task-memory-compact-and-session-reset.md) · 已验收（2026-12-01 验收通过）
