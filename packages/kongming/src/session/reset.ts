/** 孔明固定会话换绑重置：模型工具 kongming_reset_session 与可选斜杠命令 /kongming-reset。 */
import type { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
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
  scheduleReset: () => void,
): () => void {
  let active = true;
  const isSourceActive = () => active && ctx.agents.get(source.id) === source;
  const off = source.ctx.tools.register(
    defineTool({
      name: "kongming_reset_session",
      description:
        "Reset Kongming's conversation context in place by shadowing prior turns while keeping UI history visible " +
        "and reloading fresh frozen memory for the next turn.",
      parameters: {},
      output: {
        schema: { type: "string" },
        render: (_args, value) => [{ type: "text", text: value }],
      },
      async execute(_args, { agent, signal }) {
        signal.throwIfAborted();
        if (agent !== source || !isSourceActive())
          throw Error("孔明会话重置入口已释放");
        scheduleReset();
        return `孔明将在本轮回复结束后原地重置会话 ${source.id} 的上下文并刷新记忆，历史记录仍保留在当前界面。`;
      },
    }),
  );
  return () => {
    active = false;
    off();
  };
}

/** 可选挂载斜杠命令 /kongming-reset；仅当宿主提供 commands 服务时才按需加载命令品牌包并生效。 */
export function mountResetCommand(
  ctx: Context,
  runtime: ResetHost,
): () => void {
  const fiber = ctx.inject(["commands"], (inner) => {
    inner.effect(() => {
      let disposed = false;
      let unregister: (() => void) | undefined;
      void import("@deepseek-ai/dsh-commands/brand")
        .then(({ CommandDefinitionId }) => {
          if (disposed) return;
          unregister = inner.commands.register({
            definitionId: CommandDefinitionId("@kmh/kongming/kongming-reset"),
            name: "kongming-reset",
            description: "原地重置孔明当前会话上下文（保留 UI 历史并刷新最新记忆）",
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
                  text: `孔明已原地重置会话 ${next.sessionId} 的上下文（工作目录：${next.cwd}）。历史记录仍保留在当前界面。`,
                };
              } catch (error) {
                return { kind: "error", text: String(error) };
              }
            },
          });
        })
        .catch((error: unknown) => {
          inner.logger.warn(
            `注册 /kongming-reset 命令失败（缺少 @deepseek-ai/dsh-commands/brand）：${String(error)}`,
          );
        });
      return () => {
        disposed = true;
        unregister?.();
      };
    }, "kmh-kongming: reset command register");
  });
  return () => {
    fiber.dispose().catch(() => undefined);
  };
}
