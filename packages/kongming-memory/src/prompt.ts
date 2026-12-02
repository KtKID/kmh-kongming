/** 冻结提示词：每次真实组装等待发布，再完整读取当前快照，保留其他提示词段落。 */
import type { Agent } from "@deepseek-ai/dsh-agent";
import type {
  AssembleContext,
  PromptPresentation,
} from "@deepseek-ai/dsh-system-prompt";
import type { KongmingMemoryV1, MemoryFiles } from "./types.ts";
import type { Config } from "./config.ts";

interface FrozenSectionBlock {
  readonly heading: string;
  readonly entries: string[];
}

/** 解析冻结文本中的 `## ` 分区与条目；无分区标题时返回 undefined。 */
function parseFrozenSections(
  frozen: string,
): FrozenSectionBlock[] | undefined {
  const lines = frozen.replace(/\r\n/g, "\n").split("\n");
  const blocks: FrozenSectionBlock[] = [];
  let current: FrozenSectionBlock | undefined;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^##\s+/.test(trimmed)) {
      current = { heading: trimmed, entries: [] };
      blocks.push(current);
      continue;
    }
    if (trimmed.length === 0) continue;
    if (current === undefined) return undefined;
    current.entries.push(line);
  }
  const hasAnyEntry = blocks.some((b) => b.entries.length > 0);
  return blocks.length > 0 && hasAnyEntry ? blocks : undefined;
}

/** 渲染当前已选中的分区集合，保留原分区顺序与各分区内条目先后顺序。 */
function renderSelectedSections(
  blocks: readonly FrozenSectionBlock[],
  selectedByBlock: readonly string[][],
): string {
  const parts: string[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const entries = selectedByBlock[i];
    const block = blocks[i];
    if (block === undefined || entries === undefined || entries.length === 0)
      continue;
    parts.push(`${block.heading}\n${entries.join("\n")}`);
  }
  return parts.join("\n\n");
}

/** 冻结记忆超出字符上限时优先从各分区末尾轮转保留最新条目并附文件索引提示；0 表示不限制。 */
export function formatFrozenMemory(
  frozen: string,
  maxFrozenChars: number,
  files: MemoryFiles,
): string {
  if (maxFrozenChars === 0 || frozen.length <= maxFrozenChars) return frozen;
  const notice = `[已截断：冻结记忆共 ${frozen.length} 字，超出上限 ${maxFrozenChars} 字，仅注入最新部分；完整历史见 ${files.original} / ${files.frozen}，回查早期记录请按需 read/grep]`;
  const blocks = parseFrozenSections(frozen);
  if (blocks !== undefined) {
    const selectedByBlock: string[][] = blocks.map(() => []);
    const cursors = blocks.map((b) => b.entries.length - 1);
    let anySelected = false;
    let progress = true;
    while (progress) {
      progress = false;
      for (let i = 0; i < blocks.length; i += 1) {
        const idx = cursors[i] ?? -1;
        if (idx < 0) continue;
        const block = blocks[i];
        const entry = block?.entries[idx];
        const target = selectedByBlock[i];
        if (entry === undefined || target === undefined) continue;
        cursors[i] = idx - 1;
        target.unshift(entry);
        const candidate = renderSelectedSections(blocks, selectedByBlock);
        if (candidate.length <= maxFrozenChars) {
          anySelected = true;
          progress = true;
        } else {
          target.shift();
        }
      }
    }
    if (anySelected) {
      return `${notice}\n${renderSelectedSections(blocks, selectedByBlock)}`;
    }
  }
  const tail = frozen.slice(-maxFrozenChars);
  const firstNewline = tail.indexOf("\n");
  const aligned =
    firstNewline !== -1 && firstNewline < tail.length - 1
      ? tail.slice(firstNewline + 1)
      : tail;
  return `${notice}\n${aligned}`;
}

/** 为指定 Agent 注册组装贡献；返回同步移除函数，读取错误交给实际请求反馈。 */
export function mountFrozenPrompt(
  agent: Agent,
  memory: KongmingMemoryV1,
  config: Config,
): () => void {
  let active = true;
  const release = agent.ctx.on(
    "system-prompt/assemble",
    (_assembly, context, next) =>
      assembleFrozenPrompt(context, memory, config, next, () => active),
  );
  return () => {
    active = false;
    release();
  };
}

/** 用配置模板一次填入路径和完整冻结正文；启用时读错直接传播，卸载时退出当前贡献并保留基础组装结果。 */
export async function assembleFrozenPrompt(
  context: AssembleContext,
  memory: KongmingMemoryV1,
  config: Config,
  next: () => Promise<PromptPresentation>,
  isActive: () => boolean = () => true,
): Promise<PromptPresentation> {
  const result = await next();
  if (!isActive()) return result;
  let frozen: string;
  try {
    frozen = await memory.readFrozen(context.signal);
  } catch (error) {
    if (!isActive()) return result;
    throw error;
  }
  if (!isActive()) return result;
  return {
    ...result,
    sections: [
      ...result.sections,
      {
        name: "kmh-kongming:memory",
        interpolate: false,
        text: config.promptTemplate.replace(
          /\{\{(?:originalMemoryPath|frozenMemoryPath|frozenMemory)\}\}/g,
          (placeholder) => {
            switch (placeholder) {
              case "{{originalMemoryPath}}":
                return memory.files.original;
              case "{{frozenMemoryPath}}":
                return memory.files.frozen;
              case "{{frozenMemory}}":
                return formatFrozenMemory(
                  frozen,
                  config.maxFrozenChars,
                  memory.files,
                );
              default:
                return placeholder;
            }
          },
        ),
      },
    ],
  };
}
