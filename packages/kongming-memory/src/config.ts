/** 孔明和军机阁共用的记忆提示；显式传入 reminderPrompt 时按需开启收尾提醒。 */
import Schema from "@deepseek-ai/schemastery";

const DEFAULT_MAX_FROZEN_CHARS = 30000;

const promptTemplate = [
  "原始记忆文件：{{originalMemoryPath}}",
  "冻结记忆文件：{{frozenMemoryPath}}",
  "新记忆仅在必要时通过 kongming_memory_save 工具追加到原始文件（只能新增，不能修改或删除已有条目）；冻结文件由插件维护。",
  "记录原则（模仿人类长期记忆，按 Markdown 分区整理）：",
  "- 用户明确要求记住的内容（如「帮我记住 / 记一下」）必须调用 kongming_memory_save 记录；其他事项先问：下次忘了它，会不会让我给出不同的建议、做错事，或者让用户再解释一遍？",
  "- 每条尽量 1 句话（1–2 行），与已有记忆重复的不记；严禁写入密钥、token、口令或个人隐私路径。",
  "- 按分区传入 section 并归类写入：",
  "  - long_term_preferences（长期偏好与约束）：必须遵守的规则、红线与长期技术偏好。",
  "  - short_term_preferences（短期偏好）：仅当前阶段/临时有效的偏好，须区分于长期约束（工具自动补记录日期）。",
  "  - user_profile（用户性格与沟通风格）：长期工作习惯、性格特点与交流偏好。",
  "  - active_projects（在做的事情）：正在推进的项目、关键决定、原因与进展。",
  "  - plans_and_blockers（计划与阻塞）：计划做的事（须写明计划中/未开始并带记录日期，工具会自动补 YYYY-MM-DD）及未完成承诺、阻塞条件，严禁把「计划做」记成「已经做了」。",
  "- 除非用户明确要求记住，不记单次任务的排查/修复步骤、过程讨论稿、代码细节、一次性问答或闲聊琐事。",
  "以下为当前冻结记忆：",
  "<kongming-memory>",
  "{{frozenMemory}}",
  "</kongming-memory>",
].join("\n");

export const Config = Schema.object({
  reminderPrompt: Schema.string().default(""),
  maxFrozenChars: Schema.number()
    .step(1)
    .min(0)
    .default(DEFAULT_MAX_FROZEN_CHARS),
  promptTemplate: Schema.string()
    .pattern(
      /^(?=.*\{\{originalMemoryPath\}\})(?=.*\{\{frozenMemoryPath\}\})(?=.*\{\{frozenMemory\}\})/s,
    )
    .default(promptTemplate),
});

export type Config = ReturnType<typeof Config>;
