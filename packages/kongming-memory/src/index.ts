/** 独立记忆插件：提供冻结上下文、收尾 steer 和手动压缩刷新，监听与文件工作随实例清理。 */
import type { Context } from "@deepseek-ai/cordis";
import { resolveDshHome } from "@deepseek-ai/dsh-home-paths";
import { createAgentMemoryService } from "./agent.ts";
import type { Config } from "./config.ts";
import { resolveMemoryFiles } from "./files.ts";
import { mountKongmingMemory } from "./kongming.ts";
import type { KongmingMemoryV1, MemoryFiles } from "./types.ts";
export type { KongmingMemoryV1, MemoryFiles } from "./types.ts";
export { resolveMemoryFiles } from "./files.ts";
export {
  MEMORY_SECTIONS,
  MEMORY_SECTION_KEYS,
  formatSectionEntry,
  insertIntoSection,
  isMemorySection,
  localIsoDate,
  type MemorySection,
} from "./sections.ts";
export { Config } from "./config.ts";
export const name = "kongming-memory-v1";
export const inject = ["sessions", "systemPrompt"];

declare module "@deepseek-ai/cordis" {
  interface Context {
    kongmingMemoryV1: KongmingMemoryV1;
  }
}

/** 从实例 DSH_HOME 建立记忆服务并提供给孔明；首次文件准备由使用者等待 initialize。 */
export function apply(ctx: Context, config: Config): void {
  ctx.provide(
    "kongmingMemoryV1",
    createMemoryService(ctx, resolveMemoryFiles(resolveDshHome()), config),
  );
}

/** 创建孔明服务，按孔明会话生命周期完成绑定和释放。 */
export function createMemoryService(
  ctx: Context,
  files: MemoryFiles,
  config?: Config,
): KongmingMemoryV1 {
  const memory = createAgentMemoryService(files, config, (service) =>
    mountKongmingMemory(ctx, service),
  );
  ctx.effect(
    () => () => memory.close(),
    "kongming-memory-v1: settle files and bindings",
  );
  return memory;
}
