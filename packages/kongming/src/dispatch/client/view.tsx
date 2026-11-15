/** 在原生聊天中注册并渲染孔明委派折叠。 */
import { useMemo, type ComponentType } from "react";
import type { Context } from "@deepseek-ai/cordis";
import type {
  ChatNodeViewProps,
  UserContentAttachment,
} from "@deepseek-ai/dsh-client-ui-chat/client";
import {
  IconChevronRightOutlineRegular,
  IconContextInjectionOutlineRegular,
  MarkdownText,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type { PropsRenderSlots } from "@deepseek-ai/dsh-client-ui-slots";
import { disclosureStyle } from "./disclosure-style.ts";
import { dispatchInput } from "./projection.ts";
import {
  dispatchAnswer,
  memoryInjection,
  selectDispatchAnswer,
  selectDispatchRows,
  selectMemoryRows,
} from "./turn-content.ts";

type UserViewProps = ChatNodeViewProps<"user"> & {
  renderSlotChain: PropsRenderSlots<"conversation.chat.user.before">["renderSlotChain"];
};

/** 共用折叠摘要，给来信、回函和注入预留相同的图标与箭头位置。 */
function LetterSummary({
  title,
  status,
  statusKind,
  memory = false,
}: {
  title: string;
  status?: string;
  statusKind?: "running" | "completed" | "stopped";
  memory?: boolean;
}) {
  return (
    <summary>
      <span className="kmh-letter-mark" aria-hidden="true">
        {memory ? (
          <IconContextInjectionOutlineRegular size={16} />
        ) : (
          <span className="kmh-letter-emblem" />
        )}
      </span>
      <span className="kmh-letter-title">{title}</span>
      {status !== undefined && (
        <span className="kmh-letter-status" data-status={statusKind}>
          {status}
        </span>
      )}
      <span className="kmh-letter-chevron" aria-hidden="true">
        <IconChevronRightOutlineRegular size={14} />
      </span>
    </summary>
  );
}

/**
 * 宿主继续维护原生节点和分组，由折叠卡片接管指定行的展示。
 * 有其他成员的宿主分组保留，便于查看那些成员。
 */
function ownedRowsStyle(owner: string, keys: readonly string[]): string {
  if (keys.length === 0) return "";
  const row = (key: string) => `[data-chat-node-key=${CSS.escape(key)}]`;
  const rows = keys.map(row).join(",");
  const flow = `[data-slot="conversation.chat.flow"]:has(> ${row(owner)})`;
  return `
    ${flow} :is(${rows}),
    ${flow} > [data-chat-group-key]:has(:is(${rows})):not(:has([data-chat-node-key]:not(:is(${rows})))) {
      display: none !important;
    }
  `;
}

function sameKeys(
  previous: readonly string[],
  next: readonly string[],
): boolean {
  return (
    previous.length === next.length &&
    previous.every((key, index) => key === next[index])
  );
}

/** 注册委派事件投影和折叠视图，在原请求位置展示委派轮次。 */
export function mountDispatchView(ctx: Context): void {
  if (ctx.uiConversation === undefined) return;
  ctx.effect(() => {
    const style = document.createElement("style");
    style.textContent = disclosureStyle;
    document.head.appendChild(style);
    return () => style.remove();
  }, "kmh-kongming: letter disclosure styles");
  ctx.uiConversation.events.register(dispatchInput);
  ctx.uiConversation.events.register(dispatchAnswer);
  ctx.uiConversation.events.register(memoryInjection);
  // 在聊天节点插槽可用时，绑定原生消息渲染器并注册委派组件。
  ctx.slots.inject("conversation.chat.node", () => {
    const native = ctx.slots.entriesOfSlot("conversation.chat.node").find(
      // 复用宿主注册的用户消息渲染器。
      (entry) => entry.options.key === "user",
    );
    if (native === undefined)
      throw Error("Kongming requires the native DSH user message renderer");
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- 枚举插槽时丢失了原生用户消息渲染器的参数类型。
    const NativeUser = native.component as ComponentType<UserViewProps>;
    const kongming = ctx.locale.bind("kongming");

    /** 委派卡片折叠同轮往来；回信卡片仅折叠自身正文。 */
    function DispatchView(props: ChatNodeViewProps<"kongming-dispatch">) {
      const { node } = props;
      const { t } = props;
      const { location, data } = node;
      const turn =
        data.direction === "request" &&
        (location.kind === "step" || location.kind === "turn")
          ? location.turn.turn
          : undefined;
      const step = location.kind === "step" ? location.step.step : 1;
      const answer = props.useChat((snapshot) =>
        turn === undefined
          ? undefined
          : selectDispatchAnswer(snapshot, turn, step, node.anchorSeq),
      );
      const rows = props.useChat(
        (snapshot) =>
          turn === undefined
            ? []
            : selectDispatchRows(snapshot, turn, node.anchorSeq),
        sameKeys,
      );
      const end = props.useChat(
        // 只订阅对应轮次的结束原因，供折叠摘要显示状态。
        (snapshot) =>
          turn === undefined
            ? undefined
            : snapshot.timeline.turns.get(turn)?.end?.data.reason.kind,
      );
      const labels = useMemo(
        () => ({
          code: {
            copyLabel: t("copy"),
            copiedLabel: t("copied"),
            toolbarLabels: {
              codeLabel: t("codeBlock.title"),
              wrapLabel: t("codeBlock.wrap"),
              unwrapLabel: t("codeBlock.unwrap"),
            },
          },
          footnotes: t("markdown.footnotes"),
        }),
        [t],
      );
      const attachments: UserContentAttachment[] = [];
      const paragraphs: string[] = [];
      for (const block of answer ?? []) {
        if (block.type === "text") paragraphs.push(block.text);
        else if (block.type === "file")
          attachments.push({ type: "file", file: block.attachment });
        else
          attachments.push({
            type: "image",
            image: { attachment: block.attachment },
          });
      }
      const statusKind =
        (answer?.length ?? 0) > 0 || end === "completed"
          ? "completed"
          : end === undefined
            ? "running"
            : "stopped";
      const status = kongming(
        statusKind === "completed"
          ? "dispatchCompleted"
          : statusKind === "running"
            ? "dispatchRunning"
            : "dispatchStopped",
      );
      return (
        <>
          {rows.length > 0 && <style>{ownedRowsStyle(node.key, rows)}</style>}
          <details
            className="kmh-letter-row"
            data-kongming-dispatch={data.dispatchId}
            data-kongming-turn={turn}
          >
            {data.direction === "reply" ? (
              <LetterSummary title={kongming("dispatchReply")} />
            ) : (
              <LetterSummary
                title={kongming("dispatchExchange")}
                status={status}
                statusKind={statusKind}
              />
            )}
            <div className="kmh-letter-body">
              <NativeUser
                {...props}
                node={{ ...node, kind: "user", data: data.message }}
                renderSlotChain={
                  // 折叠内只复用原生消息正文，跳过附加插槽。
                  () => null
                }
              />
              {answer !== undefined && answer.length > 0 && (
                <div
                  className="kmh-letter-answer"
                  data-kongming-dispatch-answer
                >
                  {attachments.length > 0 &&
                    props.renderFactorySlot("conversation.chat.user.content", {
                      content: { text: "", attachments, extraBlocks: [] },
                      facts: {},
                      loadImage: props.loadImage,
                    })}
                  {paragraphs.length > 0 && (
                    <MarkdownText
                      text={paragraphs.join("\n\n")}
                      labels={labels}
                    />
                  )}
                </div>
              )}
            </div>
          </details>
        </>
      );
    }

    return ctx.slots.register(
      {
        name: "conversation.chat.node",
        key: "kongming-dispatch",
        locale: "chat",
      },
      DispatchView,
    );
  });

  ctx.slots.inject("conversation.chat.node", () => {
    const kongming = ctx.locale.bind("kongming");
    /** 独立披露插件提供给模型的原文。 */
    function InjectionView(props: ChatNodeViewProps<"kmh-memory-injection">) {
      const { node } = props;
      const { markdown, plugin } = node.data;
      const rows = props.useChat(
        (snapshot) => selectMemoryRows(snapshot, node),
        sameKeys,
      );
      return (
        <>
          {rows.length > 0 && <style>{ownedRowsStyle(node.key, rows)}</style>}
          <details
            className="kmh-letter-row"
            data-kmh-memory-injection={plugin}
          >
            <LetterSummary
              memory
              title={kongming(
                plugin === "junji"
                  ? "junjiInjection"
                  : "kongmingMemoryInjection",
              )}
            />
            <div className="kmh-letter-body">
              {props.renderFactorySlot("conversation.chat.reasoning.content", {
                text: markdown,
                running: false,
              })}
            </div>
          </details>
        </>
      );
    }
    return ctx.slots.register(
      {
        name: "conversation.chat.node",
        key: "kmh-memory-injection",
        locale: "chat",
      },
      InjectionView,
    );
  });
}
