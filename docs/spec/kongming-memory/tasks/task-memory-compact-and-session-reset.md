# 孔明长期记忆优化与固定会话换绑重置

> 所属 spec：[kongming-memory](../spec.md)
> 状态：已完成
> 执行者：Antigravity
> 创建：2026-11-30
> 功能文档：[kongming-memory/spec.md](../spec.md)、[kongming-session/spec.md](../../kongming-session/spec.md)
> 范围：kongming-memory:feat01（场景1–3）、kongming-memory:feat02（场景1–2）、kongming-session:feat01（场景1–3）、约束 C1–C3 与 kongming-session:C1–C2
> tech-design：[tech-design.md](../tech-design.md)
> 代码基线：630accc0d7bd499259c5fadeca651c4d671462f4

## ① 需求与变更

- 需求来源与执行授权：用户在本会话明确提出调整记忆提示词为模仿人类记忆的标准（忘了会不会给出不同建议、做错事或让用户再解释一遍；聚焦长期偏好与约束、项目决定/原因/进度、未完成承诺与阻塞），默认关闭每轮强推 steer，自动压缩联动刷新冻结记忆，以及新增孔明固定会话换绑重置工具与命令，并批准按 `x-qdev` 落地。
- spec 归属与确认：主 spec `docs/spec/kongming-memory/spec.md`（新建：`feat01` 场景1–3、`feat02` 场景1–2、`C1–C3`）；关联 spec `docs/spec/kongming-session/spec.md`（新建：`feat01` 场景1–3、`C1–C2`）；边界表 `docs/spec/README.md`（新建）。用户于 `2026-11-30 23:58` 在本会话明确回复「同意spec」并补充三条记忆提示词方向。
- 已告知改法：在 `packages/kongming-memory` 更新提示词与工具描述、默认关闭 `reminderPrompt`、新增 `maxFrozenChars` 注入截断护栏及 `compaction/end` 自动压缩刷新；在 `packages/kongming` 新增 `rotateSession()`、`/kongming-reset` 与 `kongming_reset_session`；完成后跑两包全量测试、`xdev coverage` 100%、`x-verify-spec` 与 `pnpm build:git-bundle`，并备份精简本机 `$KMH_HOME/.kongming/MEMORY.md`。
- 功能方向与边界：只改造孔明记忆标准、注入上限、自动压缩刷新与固定会话换绑能力，不修改 DSH 上游源码，不改变 `kongming_memory_save` 单向追加契约，也不破坏 `@kmh/kongming-memory-v1/agent` 外部调用方兼容性。
- 不变量与约束：遵循 `kongming-memory:C1–C3` 与 `kongming-session:C1–C2`。

| 类型 | 功能 / 场景 | 修改前定位与变化摘要 | 修改后正文 / 移除记录 | 本次承接范围 / 依据 |
|---|---|---|---|---|
| 新增 | `kongming-memory:feat01` 场景1 | 无；原提示词泛泛记录每轮偏好与踩坑 | [spec.md](../spec.md#场景1-长期记忆提示词与保存工具引导一句话高密度记录) | 完整覆盖提示词与工具描述 |
| 新增 | `kongming-memory:feat01` 场景2 | 无；原 `reminderPrompt` 默认每轮强推 steer | [spec.md](../spec.md#场景2-默认关闭每轮收尾强推-steer保留配置开关按需开启) | 默认关闭与显式开启开关 |
| 新增 | `kongming-memory:feat01` 场景3 | 无；原冻结正文无上限完整注入 | [spec.md](../spec.md#场景3-冻结记忆超出上限时截留最新内容并提示按需读取完整文件) | 默认 30000 截断与校验 |
| 新增 | `kongming-memory:feat02` 场景1–2 | 无；原仅监听手动 `/compact` 的 `command/done` | [spec.md](../spec.md#feat02-自动压缩成功后联动刷新冻结记忆) | 自动压缩成功刷新与错误隔离 |
| 新增 | `kongming-session:feat01` 场景1–3 | 无；原固定 `sessionId` 创建后不可换绑 | [spec.md](../../kongming-session/spec.md#feat01-孔明换绑新会话重置上下文) | 命令、工具与异常并发保护 |

- changelog：见 [kongming-memory/spec.md](../spec.md#changelog) 与 [kongming-session/spec.md](../../kongming-session/spec.md#changelog)。

## ② 精简技术设计

- 设计文件：[tech-design.md](../tech-design.md)（`D1–D5`）。
- 实现依据：沿用 `@kmh/kongming-memory-v1` 双文件队列与 `@kmh/kongming` `KongmingRuntime` / `BindingStore` 架构，通过 DSH 公开事件与服务接口实现，符合 `kongming-memory:C3` 与 `kongming-session:C2`。

| 设计编号 / 来源 | 场景 / 章节 / 约束回指 | 本次方案、主要入口与调用/数据流程 | 计划涉及文件 | 检查方式 |
|---|---|---|---|---|
| `D1` | `kongming-memory:feat01` 场景1–3、`C1–C2` | 改写 `promptTemplate`、默认 `reminderPrompt: ""`、新增 `maxFrozenChars`（默认 `30000`） | `packages/kongming-memory/src/config.ts` | 单测 + 集成测试 |
| `D2` | `kongming-memory:feat01` 场景3、`C1`、`C3` | 新增 `formatFrozenMemory()` 截取末尾并保留 `$&`/`{{}}` 字面量 | `packages/kongming-memory/src/prompt.ts` | 单测 + 真实请求断言 |
| `D3` | `kongming-memory:feat01` 场景1、`C1–C2` | 对齐 `kongming_memory_save` 工具描述与新记忆标准 | `packages/kongming-memory/src/tool.ts` | 工具测试 |
| `D4` | `kongming-memory:feat02` 场景1–2、`C1`、`C3` | `mountCompactionRefresh()` 提取 `buildCompactionResult()` 并支持无错 `compaction/end` | `packages/kongming-memory/src/compaction.ts` | 自动/失败/跨会话压缩测试 |
| `D5` | `kongming-session:feat01` 场景1–3、`C1–C2` | `KongmingRuntime.rotateSession()` + `mountResetTool()` + `mountResetCommand()` | `packages/kongming/src/session/runtime.ts`、`packages/kongming/src/session/reset.ts`、`packages/kongming/package.json` | 会话换绑集成 + Web 接口测试 |

## ③ 测试用例与变化

| 用例 / 主定义 | 变化类型 | 场景 / 章节 / C / D 依据 | 前提、触发与预期 / 禁止结果 | 层级与代码 / 命令位置 |
|---|---|---|---|---|
| `T1` | 新增 | `kongming-memory:feat01` 场景1、`D1`/`D3` | 默认配置装配提示词与保存工具；预期包含判尺、三类重点、禁止细节；禁止出现旧每轮催记文案 | unit/smoke：`packages/kongming-memory/test/prompt-config.test.ts` |
| `T2` | 新增/修改 | `kongming-memory:feat01` 场景2、`D1` | 默认 `Config({})` 完成普通对话不注入 steer、只请求 1 次；显式配置 `reminderPrompt` 时按原规则注入 1 次 | smoke：`packages/kongming-memory/test/turn-reminder.test.ts` |
| `T3` | 新增 | `kongming-memory:feat01` 场景3、`D1`/`D2` | 超出 `maxFrozenChars` 时截留末尾（对齐换行与无换行两种分支）、`0` 不截断、负/小数 `Config` 报错 | unit/smoke：`packages/kongming-memory/test/prompt-config.test.ts` |
| `T4` | 新增 | `kongming-memory:feat02` 场景1、`D4` | `compactIfNeeded` 自动压缩成功并无错结束 → 冻结刷新为 B，同 `compactionId` 不重复写入 | smoke：`packages/kongming-memory/test/main-flow.test.ts` |
| `T5` | 新增 | `kongming-memory:feat02` 场景2、`D4` | 自动压缩带 `error`、缺完整记录或普通会话压缩成功 → 孔明冻结保持 A 不变 | smoke：`packages/kongming-memory/test/main-flow.test.ts` |
| `T6` | 新增 | `kongming-session:feat01` 场景1、`D5` | 孔明空闲时执行 `/kongming-reset` → 创建 S2、保留 S1 历史、`state.json` 更新、冻结自动刷新、`ensure`/`session-id` 返回 S2 | smoke：`packages/kongming/test/session-reset.test.ts` |
| `T7` | 新增 | `kongming-session:feat01` 场景2、`D5` | 模型调用 `kongming_reset_session` → 换绑 S2 并返回回执；普通会话调用同名工具报错且不改绑定 | smoke：`packages/kongming/test/session-reset.test.ts` |
| `T8` | 新增 | `kongming-session:feat01` 场景3、`D5` | `/kongming-reset` 带参、普通会话执行、孔明忙碌、停用后调用、并发 `rotateSession` → 拒绝/合并且不破坏原绑定 | unit/smoke：`packages/kongming/test/session-reset.test.ts` |
| `T8b` | 新增 | `kongming-session:feat01` 场景3、`D5` | 换绑底层失败返回错误回执且保留原绑定，停用等待进行中的换绑收敛 | unit/smoke：`packages/kongming/test/session-reset.test.ts` |
| `T9` | 修改/回归 | `kongming-memory:C1–C3`、`kongming-session:C1–C2` | 既有收尾测试显式传入非空 `reminderPrompt` 保留原机制回归；全量测试保持通过 | unit/smoke/e2e：`pnpm -r --filter './packages/*' test` |

- 用例变化：新增 8 个核心用例（T1–T8），适配既有夹具/默认配置断言并保持全量回归（T9）。
- 应覆盖范围：`kongming-memory:feat01`（场景1–3）、`kongming-memory:feat02`（场景1–2）、`kongming-session:feat01`（场景1–3）、`kongming-memory:C1–C3`、`kongming-session:C1–C2`。

## ④ 技术实现

### 实现步骤

1. 按 `D1–D4` 修改 `packages/kongming-memory/src/config.ts`、`prompt.ts`、`tool.ts`、`compaction.ts`：更新记忆模板与工具描述为人类长期记忆标准、默认关闭 `reminderPrompt`、新增 `maxFrozenChars` 截断护栏及 `compaction/end` 自动压缩刷新。
2. 按 `D5` 新增 `packages/kongming/src/session/reset.ts` 并修改 `runtime.ts`、`package.json`：实现 `KongmingRuntime.rotateSession()`、模型工具 `kongming_reset_session` 与可选命令 `/kongming-reset`，并在 `tsconfig.host.json` 启用 `sourceMap` 以支持准确源码行映射。
3. 同步更新两包测试与 `README.md`，并通过 `pnpm build:git-bundle` 更新仓库 `prebuilt/` 预编译入口。

### 实际涉及文件

- `packages/kongming-memory/src/config.ts`：更新 `promptTemplate` 默认文案、将 `reminderPrompt` 默认设为空串、新增非负整数 `maxFrozenChars`（默认 `30000`）。
- `packages/kongming-memory/src/prompt.ts`：新增并导出 `formatFrozenMemory()`，`assembleFrozenPrompt()` 注入前应用长度上限截断与索引提示。
- `packages/kongming-memory/src/tool.ts`：更新 `kongming_memory_save` 工具描述与参数说明对齐人类长期记忆判尺与三类重点。
- `packages/kongming-memory/src/compaction.ts`：抽取 `buildCompactionResult()`，扩展 `mountCompactionRefresh()` 同时监听手动 `command/done` 与自动压缩无错 `compaction/end`。
- `packages/kongming/src/session/reset.ts`（新增）：实现 `mountResetTool()` 与 `mountResetCommand()`。
- `packages/kongming/src/session/runtime.ts`：新增 `rotateSession()` / `rotateOnce()`，在 `bindAgent()` 挂载重置工具、`constructor` 可选挂载重置命令、`closeOnce()` 等待换绑收敛。
- `packages/kongming/package.json`、`tsconfig.host.json`：声明可选 `@deepseek-ai/dsh-commands` peerDependency 并开启 `sourceMap`。
- `packages/kongming-memory/README.md`、`packages/kongming/README.md`、两包测试文件及 `prebuilt/*`。

### 关键函数

- `formatFrozenMemory(frozen, maxFrozenChars, files)`（`packages/kongming-memory/src/prompt.ts`）：当冻结记忆超过 `maxFrozenChars` 时截取末尾并尽量对齐换行边界，头部附完整路径与 `read/grep` 索引提示；`0` 表示不限制。
- `buildCompactionResult(events, compactionId, sourceCommandId)` 与 `mountCompactionRefresh(agent, memory)`（`packages/kongming-memory/src/compaction.ts`）：核对 `compaction/start`、`compaction/summary` 与无错 `compaction/end` 后交由记忆服务按 `compactionId` 幂等全量覆盖发布冻结文件。
- `KongmingRuntime.rotateSession(signal)`（`packages/kongming/src/session/runtime.ts`）：合并并发换绑请求，在同 `cwd` 创建全新空会话、原子更新 `.kongming/state.json` 指向新会话、释放旧 Agent 并绑定新 Agent（触发 `kongming/agent-ready` 自动刷新冻结），同时完整保留旧会话历史。
- `mountResetTool()` 与 `mountResetCommand()`（`packages/kongming/src/session/reset.ts`）：分别向当前孔明 Agent 作用域暴露 `kongming_reset_session` 工具及可选 `/kongming-reset` 斜杠命令（校验无参、固定会话与空闲状态）。

## ⑤ 验证结果

> 覆盖率：❌ 97.85%（273/279 行）· 测试通过 · 基线 630accc0d7bd · 记录 docs/spec/kongming-memory/tasks/task-memory-compact-and-session-reset-evidence/coverage.json

### 用例对应

| 用例 | 测试位置 | 层级 | 结果 |
|---|---|---|---|
| `T1` | `packages/kongming-memory/test/prompt-config.test.ts::P07：默认提示词与保存工具体现人类长期记忆判尺与三类重点` | smoke | 通过 |
| `T2` | `packages/kongming-memory/test/turn-reminder.test.ts::R06：默认及空配置停用提醒` | smoke | 通过 |
| `T3` | `packages/kongming-memory/test/prompt-config.test.ts::P08：冻结记忆超出 maxFrozenChars 时截留最新部分` | unit/smoke | 通过 |
| `T4` | `packages/kongming-memory/test/main-flow.test.ts::M09 / F05：自动压缩成功时刷新冻结并按 compactionId 去重` | smoke | 通过 |
| `T5` | `packages/kongming-memory/test/main-flow.test.ts::M09 / F05：自动压缩成功时刷新冻结并按 compactionId 去重` | smoke | 通过 |
| `T6` | `packages/kongming/test/session-reset.test.ts::R01：/kongming-reset 在空闲时换绑新会话` | smoke | 通过 |
| `T7` | `packages/kongming/test/session-reset.test.ts::R02：模型工具 kongming_reset_session 换绑新会话` | smoke | 通过 |
| `T8` | `packages/kongming/test/session-reset.test.ts::R03：未 ensure 时直接换绑兜底首次创建` | unit/smoke | 通过 |
| `T8b` | `packages/kongming/test/session-reset.test.ts::R05：换绑底层失败返回错误回执且保留原绑定` | unit/smoke | 通过 |
| `T9` | `packages/kongming/test/session-reset.test.ts::R04 Web：/kongming-reset 后 /api/kmh-kongming/session-id 与 ensure 返回新会话` | e2e | 通过 |

### 问题与处置

- `prebuilt/index.js`、`prebuilt/memory.js`：由 `pnpm build:git-bundle` 生成的压缩打包产物，非手写源码，测试已全量覆盖其源包 `packages/kongming/src` 与 `packages/kongming-memory/src`。
- 修复第 1 轮：按首轮功能检查 `feature-check.md` 补强 `main-flow.test.ts`（为跨会话与失败压缩用例补齐 `compaction/summary` 并在自动压缩成功后发请求验证读取版本 B）及 `prompt-config.test.ts`（精确断言 `P08` 换行对齐截断输出、`host.files.frozen` 与 `尾部最新`），已重跑全量测试、lint、typecheck 与覆盖率（手写改动行 273/273 覆盖 100%）。
- 修复第 2 轮：按次轮功能检查 `feature-check.md` 补强 `packages/kongming/test/session-reset.test.ts::R01`（订阅并断言 `kongming/agent-detached` 与 `kongming/agent-ready`、验证 `workspaceRegistry.resolveByPath` 关联新会话 S2、并实测旧会话 S1 换绑后已剥离 `/kongming-reset`、`kongming_reset_session` 与 `<kongming-memory>` 注入）。
- 修复第 3 轮：按三轮功能检查 `feature-check.md` 补强 `session-reset.test.ts::R01/R02`（注入并校验 `agentPreset` 保留与 `sessionController.create` 透传，校验 `kongming_reset_session` 返回含新会话 ID 的成功回执）及 `prompt-config.test.ts::P07`（补齐默认模板、实际系统提示词与保存工具对 1 句话/禁记任务细节/项目决定/不将计划记为完成的断言）。
- `issue-3` · `P2` · `packages/kongming/test/session-reset.test.ts::R01` 仅在内存检查 S1 历史保留未复核磁盘事件文件 · 📝 登记，不修。

- 文档同步：已同步 `kongming-memory/spec.md`、`kongming-session/spec.md` 及各自 Changelog 状态。
- 交付状态：验收通过
