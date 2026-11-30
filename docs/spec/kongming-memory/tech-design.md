# 孔明长期记忆优化与固定会话换绑重置 · 技术设计

本文为 [spec.md](spec.md)（`feat01`–`feat02`）与 [kongming-session/spec.md](../kongming-session/spec.md)（`feat01`）的共用技术设计，改动不涉及 DSH 上游源码。

## 设计概览

```mermaid
flowchart LR
  subgraph K["@kmh/kongming"]
    CMD["/kongming-reset 命令"] --> ROT["KongmingRuntime.rotateSession()"]
    TOOL["kongming_reset_session 工具"] --> ROT
    ROT -->|"1. create + resolveAgent + flush"| DSH["sessionController / workspaceRegistry"]
    ROT -->|"2. 原子写 state.json"| STORE["BindingStore.commit()"]
    ROT -->|"3. 解绑旧 Agent + 绑定新 Agent"| EVT["kongming/agent-detached & kongming/agent-ready"]
  end

  subgraph M["@kmh/kongming-memory-v1"]
    EVT -->|"触发 initialize()"| INIT["initializeMemoryFiles() 全量覆盖冻结"]
    COMP["session/event: command/done 或 compaction/end (无 error)"] -->|"compactionId 去重"| REF["refreshFrozen() 全量覆盖冻结"]
    ASM["system-prompt/assemble"] --> FMT["formatFrozenMemory(maxFrozenChars)"]
    SAVE["kongming_memory_save (一句话高密度标准)"] -->|"appendOriginal"| RAW["MEMORY.md"]
  end
```

## 设计条目与归属

### D1：记忆提示词、默认关闭强推 steer 与 `maxFrozenChars` 配置
- **位置**：`packages/kongming-memory/src/config.ts`
- **对应**：`kongming-memory:feat01` 场景1–3，`C1`、`C2`
- **改动**：
  - 更新默认 `promptTemplate`，保留 `{{originalMemoryPath}}`、`{{frozenMemoryPath}}`、`{{frozenMemory}}` 三个变量，写入「忘了会不会给出不同建议、做错事或让用户再解释一遍」的判尺与三类重点（长期偏好与约束、项目决定/原因/进度、未完成承诺与阻塞），明确禁止单次任务过程细节与琐事。
  - 将 `reminderPrompt` 默认值改为空字符串 `""`（默认不挂每轮 `agent/turn-stopping` steer 提醒；显式配置非空文案时保持原有去重与 `max-tokens` 跳过行为）。
  - 新增 `maxFrozenChars` 配置字段：非负整数，默认 `30000`（`0` 表示不限制），由 schema 拒绝负数、小数与非数字。

### D2：冻结记忆注入上限截断护栏
- **位置**：`packages/kongming-memory/src/prompt.ts`
- **对应**：`kongming-memory:feat01` 场景3，`C1`、`C3`
- **改动**：
  - 导出纯函数 `formatFrozenMemory(frozen: string, maxFrozenChars: number, files: MemoryFiles): string`：
    - 当 `maxFrozenChars === 0 || frozen.length <= maxFrozenChars` 时原样返回 `frozen`。
    - 否则取末尾 `maxFrozenChars` 个字符；若切片内包含 `\n` 且不在末尾位置，则从首个 `\n` 后开始保留，避免截断首行；前附提示：
      `[已截断：冻结记忆共 <total> 字，超出上限 <limit> 字，仅注入最新部分；完整历史见 <original> / <frozen>，回查早期记录请按需 read/grep]\n`
  - `assembleFrozenPrompt` 先对读取到的冻结内容调用 `formatFrozenMemory`，再进行单次占位符替换，保留冻结正文中的 `$&` 与 `{{...}}` 字面量。

### D3：`kongming_memory_save` 工具描述对齐
- **位置**：`packages/kongming-memory/src/tool.ts`
- **对应**：`kongming-memory:feat01` 场景1，`C1`、`C2`
- **改动**：
  - 更新 `kongming_memory_save` 的 `description` 与 `parameters.content.description`，与 D1 保持完全一致的判尺、三类重点及「不把计划记成已做、不记单次任务细节」要求；保持输入输出 schema 与串行追加逻辑不变。

### D4：自动压缩成功后联动刷新冻结记忆
- **位置**：`packages/kongming-memory/src/compaction.ts`
- **对应**：`kongming-memory:feat02` 场景1–2，`C1`、`C3`
- **改动**：
  - 提取公共辅助函数 `buildCompactionResult(events, compactionId, sourceCommandId?)`，统一从 `session.snapshotEvents()` 查找匹配 `compactionId` 的 `compaction/start`、`compaction/summary` 与无 `error` 的 `compaction/end`。
  - 在 `mountCompactionRefresh(agent, memory)` 中同时处理：
    1. 手动 `/compact` 的 `command/done`（`kind === "success"` 且关联 `compaction/summary`）；
    2. 自动压缩（非命令或命令路径最终落盘）的无错 `compaction/end`（`session === agent.session` 且 `event.data.error === undefined`）。
  - 通过 `memory.refreshFrozen(result)` 内置的 `publishedId === result.compactionId` 幂等去重，确保一次压缩只发布一次冻结记忆；失败或跨会话事件直接忽略。

### D5：孔明固定会话换绑重置（`/kongming-reset` 与 `kongming_reset_session`）
- **位置**：`packages/kongming/src/session/runtime.ts`、`packages/kongming/src/session/reset.ts`（新增）、`packages/kongming/package.json`
- **对应**：`kongming-session:feat01` 场景1–3，`C1`、`C2`
- **关键数据结构与流程**：
  ```ts
  // KongmingRuntime 新增方法
  rotateSession(signal?: AbortSignal): Promise<EnsureResult>
  ```
  1. 若 `this.closed` 为真，立即拒绝（`"孔明插件已停用"`）。
  2. 通过 `this.rotating` 合并并发换绑请求；开始前先等待 `this.pending` 准备操作收敛。
  3. 取得当前绑定 `current`（若尚未绑定则先 `ensure()`），保留 `current.cwd` 与 `current.agentPreset`。
  4. 申请新 `SessionId(randomUUID())` → `sessionController.create(...)` → `sessionController.resolveAgent(newId)` → `sessions.flush(...)` → `workspaceRegistry.create(current.cwd)` 并 `attachSession(newId)`。
  5. 原子 `store.commit(nextBinding)` 更新 `.kongming/state.json` 指向新会话（旧会话文件保留在磁盘）。
  6. 若 `oldAgent !== newAgent`，释放旧 Agent 绑定（`releaseAgent(oldAgent)`，仅卸载孔明能力并触发 `kongming/agent-detached`，不中断正在返回的工具调用）；随后调用 `bindAgent(newAgent)` 触发 `kongming/agent-ready`，由 `kongming-memory` 自动执行 `initialize()` 全量覆盖刷新 `MEMORY.frozen.md`。
- **双入口挂载**：
  - 模型工具 `kongming_reset_session`：在 `bindAgent()` 内由 `mountResetTool` 注册到 `source.ctx.tools`（无参工具，校验 `agent === source && isSourceActive()`，普通会话不可见/不可用）。
  - 斜杠命令 `/kongming-reset`：在 `KongmingRuntime` 构造时通过 `ctx.effect` 调用 `mountResetCommand`（`ctx.get("commands")` 存在时可选注册，并在 `package.json` 声明 `@deepseek-ai/dsh-commands` 为可选 `peerDependency`）。校验无参数、目标必须是当前孔明固定会话且 `agent.status === "idle"`，否则返回可读错误并保持原绑定不变。

## 用例清单

| 用例 | 来源场景 | 核对要点 |
|---|---|---|
| T1 | `kongming-memory:feat01` 场景1 | 新提示词与 `kongming_memory_save` 工具描述包含判尺与三类重点 |
| T2 | `kongming-memory:feat01` 场景2 | 默认 `Config({})` 收尾不注入 steer、不多发请求；显式非空 `reminderPrompt` 仍生效 |
| T3 | `kongming-memory:feat01` 场景3 | `maxFrozenChars` 超限截留末尾（含换行对齐与无换行场景）、`0` 不限、负/小数校验失败 |
| T4 | `kongming-memory:feat02` 场景1 | 自动压缩无错 `compaction/end` 触发刷新并按 `compactionId` 去重 |
| T5 | `kongming-memory:feat02` 场景2 | 自动压缩带 `error`、缺完整标记或其他会话压缩不刷新当前冻结 |
| T6 | `kongming-session:feat01` 场景1 | `/kongming-reset` 换绑新会话，保留旧历史、更新 `state.json`、自动刷新冻结、Web 入口返回新 ID |
| T7 | `kongming-session:feat01` 场景2 | `kongming_reset_session` 工具换绑成功；普通会话调用同名工具报错且不改绑定 |
| T8 | `kongming-session:feat01` 场景3 | `/kongming-reset` 带参数、普通会话执行、孔明忙碌、插件停用、并发换绑的保护 |
| T9 | 回归 | `packages/kongming-memory` 与 `packages/kongming` 全部既有测试保持通过 |
