/** 绑定指定 Agent 的文件、提示词、收尾与压缩，供宿主插件复用。 */
import type { Agent } from "@deepseek-ai/dsh-agent";
import {
  appendOriginalFile,
  initializeMemoryFiles,
  readFrozenFile,
  replaceFrozenFile,
} from "./files.ts";
import { mountFrozenPrompt } from "./prompt.ts";
import { Config } from "./config.ts";
import { mountMemoryReminder } from "./steer.ts";
import { mountCompactionRefresh } from "./compaction.ts";
import { mountMemoryTool } from "./tool.ts";
import type { KongmingMemoryV1, MemoryFiles } from "./types.ts";

export { Config } from "./config.ts";
export { resolveDirectoryMemoryFiles } from "./files.ts";
export {
  MEMORY_SECTIONS,
  MEMORY_SECTION_KEYS,
  formatSectionEntry,
  insertIntoSection,
  isMemorySection,
  localIsoDate,
  type MemorySection,
} from "./sections.ts";
export type { KongmingMemoryV1, MemoryFiles } from "./types.ts";

/** 建立一个目录的共享记忆服务；配置错误同步抛出，文件失败交由调用方处理。 */
export function createAgentMemoryService(
  files: MemoryFiles,
  config: Config = Config({}),
  attach?: (memory: KongmingMemoryV1) => () => Promise<void>,
): KongmingMemoryV1 {
  const promptConfig = Config(config);
  let writing = Promise.resolve();
  let closed = false;
  let closing: Promise<void> | undefined;
  let publishedId: string | undefined;
  const bindings = new Map<Agent, () => Promise<void>>();
  const enqueue = async (action: () => Promise<void>): Promise<void> => {
    if (closed) throw Error("记忆服务已关闭");
    writing = writing.catch(() => undefined).then(action);
    await writing;
  };
  const memory: KongmingMemoryV1 = {
    files,
    initialize: (signal) => enqueue(() => initializeMemoryFiles(files, signal)),
    async readFrozen(signal) {
      if (closed) throw Error("记忆服务已关闭");
      await writing;
      return readFrozenFile(files, signal);
    },
    appendOriginal: (content, signal, section) =>
      enqueue(() =>
        appendOriginalFile(
          files,
          content,
          signal,
          section === undefined ? undefined : { section },
        ),
      ),
    refreshFrozen: (result, signal) =>
      enqueue(async () => {
        if (publishedId === result.compactionId) return;
        await replaceFrozenFile(files, signal);
        publishedId = result.compactionId;
      }),
    bindAgent(agent) {
      if (closed) throw Error("记忆服务已关闭");
      const existing = bindings.get(agent);
      if (existing !== undefined) return existing;
      const releasePrompt = mountFrozenPrompt(agent, memory, promptConfig);
      const releaseTool = mountMemoryTool(agent, memory);
      const releaseReminder = mountMemoryReminder(
        agent,
        files,
        promptConfig.reminderPrompt,
      );
      const releaseCompaction = mountCompactionRefresh(agent, memory);
      const release = async (): Promise<void> => {
        if (bindings.get(agent) !== release) return;
        bindings.delete(agent);
        releaseReminder();
        releaseTool();
        releasePrompt();
        await releaseCompaction();
      };
      bindings.set(agent, release);
      return release;
    },
    close() {
      closed = true;
      return (closing ??= (async () => {
        await detach?.();
        await Promise.all([...bindings.values()].map((release) => release()));
        await writing.catch(() => undefined);
      })());
    },
  };
  const detach = attach?.(memory);
  return memory;
}
