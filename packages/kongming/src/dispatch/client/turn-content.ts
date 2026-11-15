/** 按持久消息来源投影委派答复和插件注入，支持历史会话与实时事件。 */
import type {
  ChatNode,
  ChatSnapshot,
} from "@deepseek-ai/dsh-client-ui-chat/client";
import type { ConversationNodeDefinition } from "@deepseek-ai/dsh-client-ui-conversation/client";
import { z } from "zod";

type Content = ChatNode<"user">["data"]["content"];
type PublicContent = Extract<
  Content[number],
  { type: "text" | "image" | "file" }
>;

const memorySource = z.object({
  kind: z.enum(["kmh-junji:memory-reminder", "kongming-memory-v1:reminder"]),
  form: z.literal("instructions"),
});

interface Injection {
  readonly plugin: "junji" | "kongming-memory";
  readonly markdown: string;
}

declare module "@deepseek-ai/dsh-client-ui-chat/client" {
  interface ChatNodeDataMap {
    "kmh-memory-injection": Injection;
  }
}

/** 以独立聊天节点接管已进入模型历史的记忆提醒。 */
export const memoryInjection: ConversationNodeDefinition<Injection> = {
  kind: "kmh-memory-injection",
  target: "chat",
  match(event) {
    if (event.type !== "user/message" || event.surfaceOp !== "append")
      return null;
    return memorySource.safeParse(event.data.source).success
      ? { id: event.data.id, role: "start", exclusive: true }
      : null;
  },
  start(_context, { event }) {
    if (event.type !== "user/message") throw Error("缺少插件注入消息");
    const { kind } = memorySource.parse(event.data.source);
    return {
      plugin:
        kind === "kmh-junji:memory-reminder" ? "junji" : "kongming-memory",
      markdown: event.data.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("\n\n"),
    };
  },
  update: ({ state }) => state,
  buildViewNode({
    key,
    id,
    state,
    start,
  }): ChatNode<"kmh-memory-injection"> | null {
    if (state === undefined || start === undefined) return null;
    return {
      key,
      id,
      target: "chat",
      kind: "kmh-memory-injection",
      anchorSeq: start.event.seq,
      location: start.location,
      groupTree: "turn",
      visibility: "visible",
      data: state,
    };
  },
};

/** 保留原始公开正文与文件引用，供卡片选择该轮的正式答复。 */
export const dispatchAnswer: ConversationNodeDefinition<
  readonly PublicContent[]
> = {
  kind: "kongming-dispatch-answer",
  match(event) {
    return event.type === "assistant/message" && event.surfaceOp === "append"
      ? { id: String(event.data.message.id), role: "start" }
      : null;
  },
  start(_context, { event }) {
    if (event.type !== "assistant/message") return [];
    if (
      event.data.interrupted === true ||
      event.data.stream.some(
        (record) =>
          record.type === "chunk" &&
          record.chunk.type === "finish" &&
          record.chunk.reason.kind === "max-tokens",
      )
    )
      return [];
    return event.data.message.content.filter(
      (block): block is PublicContent =>
        block.type === "image" ||
        block.type === "file" ||
        (block.type === "text" && block.text.trim() !== ""),
    );
  },
  update: ({ state }) => state,
  buildLocationData({ start, state }, scope, previous) {
    if (
      scope !== "step" ||
      start?.location.kind !== "step" ||
      state === undefined
    )
      return null;
    const { turn, step } = start.location.step;
    if (previous?.value === state) return previous;
    return {
      kind: "step",
      turn,
      step,
      key: "kongming-dispatch-answer",
      value: state,
    };
  },
};

declare module "@deepseek-ai/dsh-client-ui-conversation/client" {
  interface ConversationStepDataMap {
    "kongming-dispatch-answer": readonly PublicContent[];
  }
}

const NO_ANSWER: readonly PublicContent[] = [];

/** 读取本次来信开始后、记忆收尾开始前的最后一个已完成助手步骤。 */
export function selectDispatchAnswer(
  snapshot: ChatSnapshot,
  turn: number,
  requestStep: number,
  requestSeq: number,
): readonly PublicContent[] {
  const boundary = snapshot.locations.getTurn(turn).find((key) => {
    const row = snapshot.nodes.get(key);
    return (
      row !== undefined &&
      row.anchorSeq > requestSeq &&
      row.location.kind === "step" &&
      row.location.step.step > requestStep &&
      (row.kind === "kmh-memory-injection" || row.kind === "kongming-dispatch")
    );
  });
  const boundaryLocation =
    boundary === undefined ? undefined : snapshot.nodes.get(boundary)?.location;
  const boundaryStep =
    boundaryLocation?.kind === "step" ? boundaryLocation.step.step : Infinity;
  const location = snapshot.timeline.turns.get(turn);
  if (
    boundaryStep === Infinity &&
    location?.end?.data.reason.kind !== "completed"
  )
    return NO_ANSWER;
  const steps = location?.steps ?? [];
  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index];
    if (
      step === undefined ||
      step.step < requestStep ||
      step.step >= boundaryStep
    )
      continue;
    const answer = step.data.get("kongming-dispatch-answer");
    if (answer !== undefined) return answer;
  }
  return NO_ANSWER;
}

/** 只接管来信所属业务段的原生行，保留真实插话及后续插件披露。 */
export function selectDispatchRows(
  snapshot: ChatSnapshot,
  turn: number,
  requestSeq: number,
): readonly string[] {
  const keys: string[] = [];
  for (const key of snapshot.locations.getTurn(turn)) {
    const row = snapshot.nodes.get(key);
    if (row === undefined || row.anchorSeq <= requestSeq) continue;
    if (row.kind === "kmh-memory-injection" || row.kind === "kongming-dispatch")
      break;
    if (row.kind === "user" || row.kind === "steering") continue;
    if (row.kind !== "turn-error" && row.kind !== "turn-max-tokens")
      keys.push(key);
  }
  return keys;
}

/** 列出由这条注入驱动的原生行。实际用户补充或再次来信重新进入业务。 */
export function selectMemoryRows(
  snapshot: ChatSnapshot,
  injection: ChatNode<"kmh-memory-injection">,
): readonly string[] {
  if (injection.location.kind !== "step") return [];
  const turn = injection.location.turn.turn;
  const step = injection.location.step.step;
  const keys: string[] = [];
  let drivenByMemory = false;
  for (const key of snapshot.locations.getTurn(turn)) {
    const row = snapshot.nodes.get(key);
    if (row?.key === injection.key) {
      drivenByMemory = true;
      continue;
    }
    if (
      row?.kind === "user" ||
      row?.kind === "steering" ||
      row?.kind === "turn-trigger" ||
      row?.kind === "kongming-dispatch" ||
      row?.kind === "kmh-memory-injection"
    ) {
      // 有直接输入的步骤属于业务，即使同一步也接收了后台提醒。
      if (
        row.location.kind === "step" &&
        row.location.step.step === step &&
        row.kind !== "kmh-memory-injection"
      )
        return [];
      if (drivenByMemory) break;
    } else if (drivenByMemory && row !== undefined) {
      keys.push(key);
    }
  }
  return keys;
}
