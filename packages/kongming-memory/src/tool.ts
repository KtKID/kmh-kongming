/** 记忆保存工具：仅注册到绑定的 Agent 作用域，只追加新条目。 */
import type { Agent } from "@deepseek-ai/dsh-agent";
import { defineTool } from "@deepseek-ai/dsh-tools";
import {
  isMemorySection,
  MEMORY_SECTIONS,
  MEMORY_SECTION_KEYS,
} from "./sections.ts";
import type { KongmingMemoryV1 } from "./types.ts";

/** 保存回执为单段字符串，渲染为文本块交给模型。 */
const outputSchema = { type: "string" } as const;

/** 为指定 Agent 注册记忆保存工具；返回同步释放函数，重复释放幂等。 */
export function mountMemoryTool(
  agent: Agent,
  memory: KongmingMemoryV1,
): () => void {
  let active = true;
  /** 确认宿主仍持有同一个已绑定的 Agent 实例。 */
  const isSourceActive = () =>
    active && agent.ctx.agents.get(agent.id) === agent;
  /** 检查请求取消和会话归属。 */
  function requireSource(caller: Agent | undefined, signal: AbortSignal): void {
    signal.throwIfAborted();
    if (caller !== agent || !isSourceActive())
      throw Error("当前会话的记忆保存入口已释放");
  }
  const off = agent.ctx.tools.register(
    defineTool({
      name: "kongming_memory_save",
      description:
        "Append one concise entry into the matching Markdown section of this agent's memory file (append-only; existing entries cannot be edited or deleted). " +
        "If the user explicitly asks to remember something, you MUST save it. Otherwise ask: if I forget this next time, would I give different advice, make a mistake, or force the user to re-explain? " +
        "Classify via section: " +
        "(1) long_term_preferences: durable rules, constraints, redlines, and long-term technical preferences; " +
        "(2) short_term_preferences: temporary or current-phase preferences (auto-dated); " +
        "(3) user_profile: user personality traits, work habits, and communication style; " +
        "(4) active_projects: ongoing projects, key decisions, rationale, and progress; " +
        "(5) plans_and_blockers: planned tasks/ideas, pending commitments, and blockers (auto-dated YYYY-MM-DD; clearly state planned/pending and never record planned work as done). " +
        "Keep each entry to 1 sentence (1-2 lines). Do not record duplicates, secrets/tokens/private credentials, single-task step-by-step details, draft discussions, one-off Q&A, or unrequested small talk.",
      parameters: {
        content: {
          type: "string",
          required: true,
          description:
            "One concise self-contained markdown bullet/sentence (1-2 lines, no secrets) capturing the key fact, project/context, and status.",
        },
        section: {
          type: "string",
          enum: MEMORY_SECTION_KEYS,
          description:
            "Target Markdown section: long_term_preferences | short_term_preferences | user_profile | active_projects | plans_and_blockers. Plans and short-term preferences are auto-dated YYYY-MM-DD.",
        },
      },
      output: {
        schema: outputSchema,
        /** 将保存回执作为文本块交给模型。 */
        render: (_args, value) => [{ type: "text", text: value }],
      },
      /** 经服务串行队列追加条目，返回带完整路径及分区的保存回执。 */
      async execute(args, { agent: caller, signal }) {
        requireSource(caller, signal);
        let section;
        if (args.section !== undefined) {
          if (!isMemorySection(args.section))
            throw Error(`不支持的记忆分区：${String(args.section)}`);
          section = args.section;
        }
        await memory.appendOriginal(args.content, signal, section);
        requireSource(caller, signal);
        const target =
          section === undefined
            ? memory.files.original
            : `${memory.files.original}（${MEMORY_SECTIONS[section].heading}）`;
        return `记忆条目已追加到 ${target}`;
      },
    }),
  );
  return () => {
    active = false;
    off();
  };
}
