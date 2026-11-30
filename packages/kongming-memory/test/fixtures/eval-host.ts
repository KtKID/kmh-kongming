/** 评测宿主夹具：用真实 @kmh/kongming-memory-v1 配置与 DSH Agent 循环做提示词抓取和工具回放。 */
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createUserMessage,
  ToolCallId,
  type StreamChunk,
  type ToolSchema,
} from "@deepseek-ai/dsh-llm";
import { Config } from "../../src/config.ts";
import { createMockHost, type MockReply } from "./mock-host.ts";

export interface CapturedMemoryPrompt {
  readonly systemPrompt: string;
  readonly saveToolSchema: ToolSchema;
}

export interface ReplayToolCall {
  readonly content: string;
  readonly section?: string;
}

export interface ReplayResult {
  readonly finalMemoryMd: string;
  readonly toolErrorCount: number;
  readonly toolResults: readonly string[];
}

function textChunks(text: string): readonly StreamChunk[] {
  return [
    { type: "block-start", index: 0, blockType: "text" },
    { type: "text-delta", index: 0, text },
    { type: "block-end", index: 0, block: { type: "text", text } },
    { type: "finish", reason: { kind: "stop" } },
  ];
}

function saveToolChunks(
  call: ReplayToolCall,
  suffix: string,
): readonly StreamChunk[] {
  const id = ToolCallId(`eval-save-${suffix}`);
  const payload =
    call.section === undefined
      ? { content: call.content }
      : { content: call.content, section: call.section };
  const rawArgs = JSON.stringify(payload);
  return [
    { type: "block-start", index: 0, blockType: "tool-call" },
    {
      type: "tool-call-delta",
      index: 0,
      id,
      name: "kongming_memory_save",
      argumentsDelta: rawArgs,
    },
    {
      type: "block-end",
      index: 0,
      block: {
        type: "tool-call",
        id,
        name: "kongming_memory_save",
        arguments: rawArgs,
      },
    },
    { type: "finish", reason: { kind: "tool-calls" } },
  ];
}

function readBlockText(
  content: readonly { readonly type: string; readonly text?: string }[],
): string {
  return content
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text ?? "")
    .join("\n");
}

/** 抓取真实装配后的系统提示词正文与 kongming_memory_save 工具定义（对提示词路径作可读归一化）。 */
export async function captureMemoryPromptFixture(options: {
  readonly frozenMemory: string;
  readonly userMessages: readonly string[];
}): Promise<CapturedMemoryPrompt> {
  const defaults = Config({});
  const root = await mkdtemp(join(tmpdir(), "kmh-mem-eval-inspect-"));
  const home = join(root, "home");
  const projectDir = join(root, "proj");
  let host;
  try {
    await mkdir(join(home, ".kongming"), { recursive: true });
    await mkdir(projectDir);
    await writeFile(join(home, ".kongming/MEMORY.md"), options.frozenMemory);
    await writeFile(
      join(home, ".kongming/MEMORY.frozen.md"),
      options.frozenMemory,
    );
    const replies: MockReply[] = options.userMessages.map((_, idx) =>
      textChunks(`ack-${idx + 1}`),
    );
    host = await createMockHost({
      home,
      projectDir,
      replies,
      promptTemplate: defaults.promptTemplate,
      reminderPrompt: defaults.reminderPrompt,
      maxFrozenChars: defaults.maxFrozenChars,
    });
    for (const msg of options.userMessages) {
      host.agent.followup(
        createUserMessage({
          content: [{ type: "text", text: msg }],
          source: { kind: "user" },
        }),
      );
      await host.agent.whenIdle();
    }
    const lastRequest = host.requests.at(-1);
    if (!lastRequest) throw Error("未捕获到模型请求");
    const rawSystem = lastRequest.messages
      .filter((message) => message.role === "system")
      .flatMap((message) => message.content)
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n");
    const systemPrompt = rawSystem
      .replaceAll(host.files.original, "$KMH_HOME/.kongming/MEMORY.md")
      .replaceAll(host.files.frozen, "$KMH_HOME/.kongming/MEMORY.frozen.md");
    const saveToolSchema = lastRequest.tools?.find(
      (tool) => tool.name === "kongming_memory_save",
    );
    if (!saveToolSchema) throw Error("未注册 kongming_memory_save 工具");
    return { systemPrompt, saveToolSchema };
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
}

/** 通过真实 DSH Agent 循环回放模型工具调用，返回实际落盘后的 MEMORY.md 与工具执行结果。 */
export async function replayMemoryDecisions(options: {
  readonly initialMemory: string;
  readonly userMessages: readonly string[];
  readonly toolCalls: readonly ReplayToolCall[];
  readonly assistantReply: string;
}): Promise<ReplayResult> {
  const defaults = Config({});
  const root = await mkdtemp(join(tmpdir(), "kmh-mem-eval-replay-"));
  const home = join(root, "home");
  const projectDir = join(root, "proj");
  let host;
  try {
    await mkdir(join(home, ".kongming"), { recursive: true });
    await mkdir(projectDir);
    await writeFile(join(home, ".kongming/MEMORY.md"), options.initialMemory);
    await writeFile(
      join(home, ".kongming/MEMORY.frozen.md"),
      options.initialMemory,
    );
    const messages =
      options.userMessages.length > 0 ? options.userMessages : ["继续"];
    const replies: MockReply[] = [];
    for (let i = 0; i < messages.length - 1; i += 1) {
      replies.push(textChunks(`中间确认-${i + 1}`));
    }
    for (let i = 0; i < options.toolCalls.length; i += 1) {
      const call = options.toolCalls[i];
      if (call) replies.push(saveToolChunks(call, String(i + 1)));
    }
    replies.push(textChunks(options.assistantReply || "完成"));

    host = await createMockHost({
      home,
      projectDir,
      replies,
      promptTemplate: defaults.promptTemplate,
      reminderPrompt: defaults.reminderPrompt,
      maxFrozenChars: defaults.maxFrozenChars,
    });
    for (const text of messages) {
      host.agent.followup(
        createUserMessage({
          content: [{ type: "text", text }],
          source: { kind: "user" },
        }),
      );
      await host.agent.whenIdle();
    }
    const events = host.agent.session.snapshotEvents();
    const toolResultEvents = events.filter(
      (event) => event.type === "tool/result",
    );
    const toolErrorCount = toolResultEvents.filter(
      (event) => event.data.message.isError,
    ).length;
    const toolResults = toolResultEvents.map((event) =>
      readBlockText(event.data.message.content),
    );
    const finalMemoryMd = await readFile(host.files.original, "utf8");
    return { finalMemoryMd, toolErrorCount, toolResults };
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
}
