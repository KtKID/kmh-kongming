/** 独立记忆服务的类型契约；文件、提示词、提醒与压缩模块共同引用。 */
import type { Agent } from "@deepseek-ai/dsh-agent";
import type { CompactionResult } from "@deepseek-ai/dsh-compaction";
import type { SessionId } from "@deepseek-ai/dsh-session";
import type { MemorySection } from "./sections.ts";

declare module "@deepseek-ai/dsh-llm" {
  interface MessageSourceMap {
    /** 旧版军机阁消息留在会话日志中，热切换时用于同一轮去重。 */
    "kmh-junji:memory-reminder": {
      readonly kind: "kmh-junji:memory-reminder";
      readonly form: "instructions";
      readonly sessionId: SessionId;
      readonly turn: number;
    };
    "kongming-memory-v1:reminder": {
      readonly kind: "kongming-memory-v1:reminder";
      readonly form: "instructions";
      readonly sessionId: SessionId;
      readonly turn: number;
    };
  }
}

/** 一个 Agent 的两份记忆文件的绝对路径。 */
export interface MemoryFiles {
  /** 原始记忆；保存工具仅向末尾追加新条目，不提供覆盖入口。 */
  readonly original: string;
  /** 提示词每次完整读取、由插件复制发布的冻结记忆。 */
  readonly frozen: string;
}

/** 可选的独立记忆服务，负责冻结加载、收尾提醒、保存工具与手动压缩刷新。 */
export interface KongmingMemoryV1 {
  /** 当前插件实例拥有的两份文件路径。 */
  readonly files: MemoryFiles;
  /** 补齐原始文件，首次复制冻结文件；失败保留已有文件并拒绝。 */
  initialize(signal?: AbortSignal): Promise<void>;
  /** 等待当前发布完成并读取完整冻结正文；读取失败直接拒绝。 */
  readFrozen(signal?: AbortSignal): Promise<string>;
  /** 将一条非空白新条目排入串行队列并追加到原始文件（支持按分区插入）；失败保留原文件并拒绝。 */
  appendOriginal(
    content: string,
    signal?: AbortSignal,
    section?: MemorySection,
  ): Promise<void>;
  /** 接受已成功完成的压缩结果并完整刷新；失败保留完整旧版并拒绝。 */
  refreshFrozen(result: CompactionResult, signal?: AbortSignal): Promise<void>;
  /** 为指定 Agent 绑定冻结提示、保存工具、同轮收尾提醒与手动刷新；返回异步清理入口。 */
  bindAgent(agent: Agent): () => Promise<void>;
  /** 释放监听并等待文件工作收敛；清理错误向调用者传播。 */
  close(): Promise<void>;
}
