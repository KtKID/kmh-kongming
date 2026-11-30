/** 记忆保存工具：仅注册到绑定的 Agent 作用域，只追加新条目。 */
import type { Agent } from "@deepseek-ai/dsh-agent";
import { defineTool } from "@deepseek-ai/dsh-tools";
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
        "Append one concise entry to this agent's long-term memory file (append-only; existing entries cannot be edited or deleted). " +
        "Before saving, ask: if I forget this next time, would I give different advice, make a mistake, or force the user to re-explain? " +
        "Focus on: (1) long-term preferences and constraints (what must or must not be done), " +
        "(2) project decisions, rationale, and progress (which project, why, and where it stands), " +
        "(3) pending commitments and blockers (what remains and who/what it waits on; never record planned work as done). " +
        "Keep each entry to 1 sentence (1-2 lines). Do not record duplicates, single-task step-by-step details, draft discussions, or trivia.",
      parameters: {
        content: {
          type: "string",
          required: true,
          description:
            "One concise self-contained markdown sentence/line (1-2 lines) capturing durable constraints, project decisions/progress, or blockers without task-level step details.",
        },
      },
      output: {
        schema: outputSchema,
        /** 将保存回执作为文本块交给模型。 */
        render: (_args, value) => [{ type: "text", text: value }],
      },
      /** 经服务串行队列追加条目，返回带完整路径的保存回执。 */
      async execute(args, { agent: caller, signal }) {
        requireSource(caller, signal);
        await memory.appendOriginal(args.content, signal);
        requireSource(caller, signal);
        return `记忆条目已追加到 ${memory.files.original}`;
      },
    }),
  );
  return () => {
    active = false;
    off();
  };
}
