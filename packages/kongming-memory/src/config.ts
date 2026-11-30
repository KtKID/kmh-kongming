/** 孔明和军机阁共用的记忆提示；显式传入 reminderPrompt 时按需开启收尾提醒。 */
import Schema from "@deepseek-ai/schemastery";

const DEFAULT_MAX_FROZEN_CHARS = 30000;

const promptTemplate = [
  "原始记忆文件：{{originalMemoryPath}}",
  "冻结记忆文件：{{frozenMemoryPath}}",
  "新记忆仅在确有必要时通过 kongming_memory_save 工具追加到原始文件（只能新增，不能修改或删除已有条目）；冻结文件由插件维护。",
  "记录标准（模仿人类长期记忆，主要看：下次忘了它，会不会让我给出不同的建议、做错事，或者让用户再解释一遍？）：",
  "- 每条尽量 1 句话（1–2 行），与已有记忆重复的不记。",
  "- 长期偏好和约束：明确不能做什么、必须遵守的规则与红线（比记住某次改了哪个文件更有用）。",
  "- 项目决定、原因和进度：对应哪个项目、为什么这么定、推进或合并到了哪里，下次接着做不用重新排查。",
  "- 没做完的承诺和阻塞：记住还差什么、在等谁，不把「计划做」记成「已经做了」。",
  "- 除非跨任务极其重要，不记单次任务的详细步骤、过程讨论稿、代码细节，也不记寒暄或天气等琐事。",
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
