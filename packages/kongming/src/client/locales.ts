/** 孔明首阶段面板文案。 */
export const zh = {
  panel: "孔明",
  dispatchExchange: "孔明传令",
  dispatchReply: "收到回函",
  dispatchRunning: "进行中",
  dispatchCompleted: "已完成",
  dispatchStopped: "已结束",
  junjiInjection: "来自军机阁插件注入",
  kongmingMemoryInjection: "来自孔明记忆插件注入",
  retry: "重试",
  empty: "与孔明开始交流，聊天和记忆会保存在当前数据目录",
  prepareFailed: "孔明暂时无法打开",
} as const;
/** 英文文案与中文保持同键。 */
export const en: Record<keyof typeof zh, string> = {
  panel: "Kongming",
  dispatchExchange: "Kongming’s Dispatch",
  dispatchReply: "Dispatch Reply Received",
  dispatchRunning: "In progress",
  dispatchCompleted: "Completed",
  dispatchStopped: "Ended",
  junjiInjection: "Injected by the Junji plugin",
  kongmingMemoryInjection: "Injected by the Kongming Memory plugin",
  retry: "Retry",
  empty: "Chat with Kongming. This home keeps your conversation and memory.",
  prepareFailed: "Kongming could not be opened",
};
/** 词典键。 */
export type KongmingLocaleKey = keyof typeof zh;
