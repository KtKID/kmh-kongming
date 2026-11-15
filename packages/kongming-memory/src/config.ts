/** 孔明和军机阁共用的记忆提示；显式空提醒停用收尾。 */
import Schema from "@deepseek-ai/schemastery";

const promptTemplate = [
  "原始记忆文件：{{originalMemoryPath}}",
  "冻结记忆文件：{{frozenMemoryPath}}",
  "以下为当前完整冻结记忆：",
  "<kongming-memory>",
  "{{frozenMemory}}",
  "</kongming-memory>",
].join("\n");

const reminderPrompt = [
  "每次完成对话或完成任务后，把有价值的内容和踩坑记录到记忆文件里",
  "当前普通任务已经收尾，先判断本轮是否有值得长期保留的偏好、决策、结论或踩坑；寒暄、天气等无关紧要的内容不要记录，与已有记忆重复的内容也不要再记。",
  "需要记录时调用 kongming_memory_save 工具追加一条新条目，条目写成后续会话脱离本轮上下文也能独立理解的完整事实；该工具只能新增记忆，不能修改或删除已有条目。工具返回成功即保存完成，失败时向用户说明原因，不要改用其他方式写记忆文件。",
  "原始记忆文件：{{originalMemoryPath}}",
  "冻结记忆文件：{{frozenMemoryPath}}",
  "新记忆只追加进原始文件，冻结文件由插件维护。",
].join("\n");

export const Config = Schema.object({
  reminderPrompt: Schema.string().default(reminderPrompt),
  promptTemplate: Schema.string()
    .pattern(
      /^(?=.*\{\{originalMemoryPath\}\})(?=.*\{\{frozenMemoryPath\}\})(?=.*\{\{frozenMemory\}\})/s,
    )
    .default(promptTemplate),
});

export type Config = ReturnType<typeof Config>;
