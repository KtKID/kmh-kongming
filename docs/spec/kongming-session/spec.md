# 孔明固定会话

模块基础实现与已有行为说明见：[packages/kongming/README.md](../../../packages/kongming/README.md)。

## 关键约束（用户已确认）

| 编号 | 约束与适用范围 | 可观察判据与禁止结果 | 确认依据 / 关联场景 |
|---|---|---|---|
| C1 | 换绑新会话沿用原 `cwd` 与 `agentPreset`，不删除旧会话持久化文件，旧会话完整留在历史列表中可随时回看。 | 重置后 `.kongming/state.json` 的 `cwd` 与 `agentPreset` 保持原值，旧会话 ID 对应的持久化目录与日志事件完整保留。 | 用户确认换绑方案与不删旧历史；feat01 场景1、场景2。 |
| C2 | 架构：换绑后分离旧 Agent（`kongming/agent-detached`）并绑定新 Agent（`kongming/agent-ready`），由 `kongming-memory` 按既有生命周期自动全量刷新 `MEMORY.frozen.md`，孔明本体不直接读写记忆文件。 | `@kmh/kongming` 不直接操作 `MEMORY.md` 或 `MEMORY.frozen.md`；新会话绑定后通过事件由记忆插件发布最新冻结内容。 | 用户确认解耦方案；feat01 场景1、场景2。 |

## feat01: 孔明换绑新会话（重置上下文）

> 状态：已验收

为用户提供 `/kongming-reset` 斜杠命令与 `kongming_reset_session` 模型工具，在保留旧会话历史文件的前提下，把孔明固定会话换绑到一条全新空白会话。

### 场景1: 通过斜杠命令 /kongming-reset 换绑全新会话

- GIVEN 孔明已绑定旧会话 S1 且当前空闲
- WHEN 用户在孔明会话执行无参 `/kongming-reset`
- THEN 在同 `cwd` 创建全新空会话 S2 并关联工作区，原子更新 `.kongming/state.json` 指向 S2，分离 S1 孔明能力并绑定 S2、触发 `kongming/agent-ready`；命令返回含新会话 ID 的成功回执；后续点击侧栏「孔明」或访问 `/api/kmh-kongming/ensure` 与 `/api/kmh-kongming/session-id` 均返回 S2，旧会话 S1 历史文件保留

### 场景2: 通过模型工具 kongming_reset_session 换绑全新会话

- GIVEN 孔明已绑定旧会话 S1
- WHEN 模型在孔明会话内调用无参工具 `kongming_reset_session`
- THEN 在同 `cwd` 创建新会话 S2，原子更新 `.kongming/state.json` 指向 S2，分离 S1 孔明能力并绑定 S2，返回含新会话 ID 的成功回执让本轮正常收尾；普通非孔明会话不可调用该工具，调用报错且不改变孔明绑定

### 场景3: 参数非法、非孔明会话、已停用或忙碌/并发时的保护

- GIVEN `/kongming-reset` 带多余参数、或在普通非孔明会话执行、或插件已停用、或孔明会话非空闲时手动执行 `/kongming-reset`
- WHEN 触发重置
- THEN 返回明确可读错误，不修改 `.kongming/state.json` 与原绑定；并发触发多次换绑时合并/串行保护，不产生竞争覆盖

## Changelog

- 2026-11-30 · 新增 · feat01（场景1–3）· 新增 `/kongming-reset` 命令与 `kongming_reset_session` 工具换绑全新会话并保留旧会话历史 · [任务记录](../kongming-memory/tasks/task-memory-compact-and-session-reset.md) · 已验收（2026-12-01 验收通过）
