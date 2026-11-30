# 孔明长期记忆

模块基础实现与已有行为说明见：[packages/kongming-memory/README.md](../../../packages/kongming-memory/README.md)。

## 关键约束（用户已确认）

| 编号 | 约束与适用范围 | 可观察判据与禁止结果 | 确认依据 / 关联场景 |
|---|---|---|---|
| C1 | 保留双文件隔离与单向追加（`MEMORY.md` 仅由 `kongming_memory_save` 追加，不提供覆盖/删除工具；对话中途不刷新 `MEMORY.frozen.md` 以保护前缀 KV Cache）。 | 普通对话回合中向 `MEMORY.md` 追加条目后，`MEMORY.frozen.md` 与后续普通请求中的冻结段落保持不变，直到绑定新会话或压缩成功。 | 用户确认双文件冻结与 KV Cache 约束；feat01 场景1、场景3，feat02 场景1。 |
| C2 | 保持 `@kmh/kongming-memory-v1/agent` 公开契约向后兼容，不破坏军机阁等外部调用方（新增配置项提供合理默认值）。 | 未传新配置项时 `Config({})` 可直接实例化并正常提供服务；外部调用方现有绑定与工具调用不受破坏。 | 军机阁复用 `@kmh/kongming-memory-v1/agent`；feat01 场景2、场景3。 |
| C3 | 架构：不修改 DSH 上游源码，全部通过 DSH 公开事件与扩展接口实现。 | 所有改动位于 `<repo>/packages/`，通过 `system-prompt/assemble`、`session/event`、`tools.register` 等公开能力完成。 | 用户架构要求；feat01、feat02。 |

## feat01: 模仿人类记忆的提示词、按需记录与注入护栏

> 状态：已验收

调整记忆提示词与保存工具引导为「一句话高密度长期记忆」，默认关闭每轮强推 steer，并为冻结记忆注入增加字符上限护栏。

### 场景1: 长期记忆提示词与保存工具引导一句话高密度记录

- GIVEN 默认配置启用 `@kmh/kongming-memory-v1`
- WHEN 装配系统提示词并注册 `kongming_memory_save`
- THEN 提示词与工具描述明确模仿人类长期记忆，以「下次忘了它，会不会给出不同的建议、做错事，或让用户再解释一遍」为判尺：每条尽量 1 句话（1–2 行），聚焦长期偏好与约束（不能做什么、必须遵守的规则）、项目决定/原因/进度（对应项目、为什么这么定、推进到哪里）、未完成承诺与阻塞（还差什么、在等谁，不把「计划做」记成「已经做了」）；严禁记录单次任务详细步骤、过程讨论稿与琐事

### 场景2: 默认关闭每轮收尾强推 steer，保留配置开关按需开启

- GIVEN 使用默认 `Config({})`
- WHEN 一轮普通对话正常收尾
- THEN 不自动注入收尾 steer 提醒、不触发额外 LLM 请求；显式配置非空 `reminderPrompt` 时仍按原有每会话每轮去重及 `max-tokens` 跳过规则送达

### 场景3: 冻结记忆超出上限时截留最新内容并提示按需读取完整文件

- GIVEN `MEMORY.frozen.md` 字符数超过 `maxFrozenChars`（默认 `30000`，`0` 表示不限制）
- WHEN 装配系统提示词
- THEN 仅注入末尾不超过 `maxFrozenChars` 的最新内容（尽量对齐换行边界），并附简短提示说明完整历史记忆位于原始/冻结路径、需要回查时按需 `read`/`grep`；未超限时原样完整注入；`maxFrozenChars` 为负数或非整数时配置校验报错

## feat02: 自动压缩成功后联动刷新冻结记忆

> 状态：已验收

除手动 `/compact` 外，DSH 自动压缩成功完成后同样全量覆盖刷新 `MEMORY.frozen.md`。

### 场景1: 自动压缩成功完成后全量覆盖发布冻结记忆

- GIVEN 当前冻结为 A、原始 `MEMORY.md` 已追加为 B
- WHEN DSH 自动压缩为该会话成功提交 `compaction/summary` 与无 `error` 的 `compaction/end`
- THEN 按 `compactionId` 去重并将原始 `MEMORY.md` 原子全量覆盖发布到 `MEMORY.frozen.md`，后续请求读取到版本 B；同 `compactionId` 不重复发布

### 场景2: 自动压缩失败或属于其他会话时不刷新冻结记忆

- GIVEN 当前冻结为 A、原始 `MEMORY.md` 为 B
- WHEN 自动压缩以带 `error` 的 `compaction/end` 结束或另一普通会话压缩成功
- THEN 当前孔明会话 `MEMORY.frozen.md` 保持版本 A 不变

## feat03: Markdown 五分区记录、主动必记、自动补日期与记忆提示词评测集

> 状态：已实现（`hydrogen-flash` 15/15 达标；`codex-cli` / 内置 `minimax` 待夜间结束后复跑）

把 `MEMORY.md` 按长期偏好与约束、短期偏好、用户性格与沟通风格、在做的事情、计划与阻塞五个 Markdown 分区结构化只增不减落盘，并对 `evals/memory-prompt/` 建立提示词盲测评分机制。

### 场景1: 按五分区只增不减写入并自动补齐短期偏好与计划日期

- GIVEN 调用 `kongming_memory_save` 并传入合法 `section`（`long_term_preferences`、`short_term_preferences`、`user_profile`、`active_projects`、`plans_and_blockers`）
- WHEN `section` 为 `short_term_preferences` 或 `plans_and_blockers` 且内容未带 `YYYY-MM-DD` 日期
- THEN 工具通过同目录临时文件原子重写原始文件，将新条目插入目标 `## ` 分区末尾（不修改已有条目），并自动前置 `[YYYY-MM-DD]` 日期；分区不存在时在文末新建；非法 `section` 报错拒绝

### 场景2: 提示词覆盖主动必记、长期/短期区分、用户性格与禁密钥红线

- GIVEN 启用 `@kmh/kongming-memory-v1` 默认配置
- WHEN 装配系统提示词并向模型下发 `kongming_memory_save`
- THEN 明确引导用户主动要求记住的内容必须记录、严格区分长期偏好与短期偏好、归纳用户性格与沟通风格、计划带日期且不写成已完成、严禁写入密钥/token，并能通过 `evals/memory-prompt/`（`inspect` + `replay`）量化评估 15 题盲测表现

## Changelog

- 2026-11-30 · 新增 · feat01（场景1–3）· 记忆提示词与工具改为一句话高密度标准、默认关闭每轮强推 steer、新增 `maxFrozenChars` 注入上限护栏 · [任务记录](tasks/task-memory-compact-and-session-reset.md) · 已验收（2026-12-01 验收通过）
- 2026-11-30 · 新增 · feat02（场景1–2）· 监听自动压缩 `compaction/end` 成功回执联动刷新冻结记忆 · [任务记录](tasks/task-memory-compact-and-session-reset.md) · 已验收（2026-12-01 验收通过）
- 2026-12-01 · 新增 · feat03（场景1–2）· Markdown 五分区写入、自动补日期、主动必记与 `evals/memory-prompt/` 15 题评测集（`v1-hydrogen-flash` 15/15）· 已实现（待 `codex-cli` / 内置 `minimax` 真模型对比）
## 用量

| 期次 | 开始 | 结束 | 做了什么 | 工具 · 模型 | 输入 | 缓存写入 | 缓存读取 | 输出 | 会话 |
|---|---|---|---|---|---|---|---|---|---|
| 1 期 | 2026-11-30T15:25:11Z |  | 孔明长期记忆优化与固定会话换绑重置 |  |  |  |  |  | transcript |

