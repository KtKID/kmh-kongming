# 功能检查回执 · task-in-place-context-reset

- 结论：通过
- 检查时间：2026-12-02
- 已检查：packages/kongming-memory/test/memory-tool.test.ts、packages/kongming-memory/test/prompt-config.test.ts、packages/kongming/test/session-reset.test.ts

## 核对明细

- `packages/kongming-memory/test/memory-tool.test.ts`：B1 并发写与文件锁等待/陈旧清理/取消；B5 剥离 `##` 标题并自动补日期。
- `packages/kongming-memory/test/prompt-config.test.ts`：B3 超限按分区轮转保留最新偏好与所属分区标题。
- `packages/kongming/test/session-reset.test.ts`：R01–R06 原地重置上下文、保留 UI 历史与原 `sessionId`、空会话刷新记忆、`adapter.requests` 校验最新冻结记忆与旧对话隔离。

## 逐项依据

1. 场景与约束：
   - C1–C2：保留 `sessionId`/`state.json`/UI 历史，无 LLM 总结；`R01/R02/R03/R06` 校验 `adapter.requests` 不含旧对话且含最新记忆。
   - 场景 1–3：`/kongming-reset`（`R01/R04/R06`）、工具后置重置与越权拒调（`R02`）、空会话刷新与无 `commands` 安全挂载（`R03`）、带参/忙碌/停用/失败（`R01/R02/R05/R05b`）均已覆盖。
