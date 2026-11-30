/** 孔明固定会话换绑重置：模型工具 kongming_reset_session 与可选斜杠命令 /kongming-reset。 */
import type { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import { CommandDefinitionId } from "@deepseek-ai/dsh-commands/brand";
import type {} from "@deepseek-ai/dsh-commands";
import { defineTool } from "@deepseek-ai/dsh-tools";
import type { EnsureResult } from "./protocol.ts";

/** 命令挂载所需的最小运行时能力，避免循环依赖具体实现类。 */
export interface ResetHost {
  readonly fixedSessionId: string | null;
  rotateSession(signal?: AbortSignal): Promise<EnsureResult>;
}

/** 在当前孔明 Agent 作用域注册无参工具 kongming_reset_session；普通会话不可用。 */
export function mountResetTool(
  ctx: Context,
  source: Agent,
  rotate: (signal?: AbortSignal) => Promise<EnsureResult>,
): () => void {
  let active = true;
  const isSourceActive = () => active && ctx.agents.get(source.id) === source;
  const off = source.ctx.tools.register(
    defineTool({
      name: "kongming_reset_session",
      description:
        "Reset Kongming's fixed session by creating and binding a brand-new empty session under the same working directory. " +
        "Previous conversation history stays archived in the old session log, while the new session loads fresh frozen memory.",
      parameters: {},
      output: {
        schema: { type: "string" },
        render: (_args, value) => [{ type: "text", text: value }],
      },
      async execute(_args, { agent, signal }) {
        signal.throwIfAborted();
        if (agent !== source || !isSourceActive())
          throw Error("孔明会话重置入口已释放");
        const result = await rotate(signal);
        return `孔明已换绑至全新会话 ${result.sessionId}（工作目录：${result.cwd}）。旧会话历史已保留，点击侧栏「孔明」即可进入新会话。`;
      },
    }),
  );
  return () => {
    active = false;
    off();
  };
}

/** 可选挂载斜杠命令 /kongming-reset；仅当宿主提供 commands 服务时生效。 */
export function mountResetCommand(
  ctx: Context,
  runtime: ResetHost,
): () => void {
  const fiber = ctx.inject(["commands"], (inner) => {
    inner.effect(
      () =>
        inner.commands.register({
          definitionId: CommandDefinitionId("@kmh/kongming/kongming-reset"),
          name: "kongming-reset",
          description: "重置孔明固定会话并换绑到全新空白会话",
          async handler(invocation) {
            if (invocation.rawInput.trim().length > 0)
              return {
                kind: "error",
                text: "用法：/kongming-reset（不接受参数）",
              };
            if (invocation.agent.id !== runtime.fixedSessionId)
              return {
                kind: "error",
                text: "仅支持在孔明固定会话中执行 /kongming-reset",
              };
            if (invocation.agent.status !== "idle")
              return {
                kind: "error",
                text: "孔明会话正在执行中，请等待空闲后再执行 /kongming-reset",
              };
            try {
              const next = await runtime.rotateSession(invocation.signal);
              return {
                kind: "success",
                text: `孔明已换绑至全新会话 ${next.sessionId}（工作目录：${next.cwd}）。旧会话历史已保留。`,
              };
            } catch (error) {
              return { kind: "error", text: String(error) };
            }
          },
        }),
      "kmh-kongming: reset command register",
    );
  });
  return () => {
    fiber.dispose().catch(() => undefined);
  };
}
