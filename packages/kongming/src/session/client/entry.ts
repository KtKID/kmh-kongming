/** 注册孔明固定会话入口，准备成功后交给原生会话导航。 */
import { createElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { brandString } from "@deepseek-ai/dsh-brand";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { MainPanelId } from "@deepseek-ai/dsh-client-ui-layout/client";
import type {} from "@deepseek-ai/dsh-client-ui-conversation/client";
import type {} from "@deepseek-ai/dsh-client-ui-workspace/client";
import type {} from "@deepseek-ai/dsh-client-ui-sidebar/client";
import { IconSparkleRegular } from "@deepseek-ai/dsh-client-ui-primitives";
import type { PropsRuntime } from "@deepseek-ai/dsh-client-ui-slots";
import { EnsureResultSchema, FailureSchema, FixedSessionSchema } from "../protocol.ts";
import { KongmingPanel } from "./KongmingPanel.tsx";
import { mountSidebarVisibility } from "./sidebar-visibility.ts";

const PANEL_ID = brandString<MainPanelId>("kmh-kongming");

/** 按侧栏提供的尺寸渲染孔明入口图标。 */
function KongmingIcon({ size }: PropsRuntime<"sidebar.panellist">) {
  return createElement(IconSparkleRegular, { size });
}

/** 将侧栏按钮和准备面板接到同一固定会话。 */
export function mountSessionEntry(ctx: Context): void {
  const t = ctx.locale.bind("kongming");
  const sidebarVisibility = mountSidebarVisibility(ctx);
  /** 请求宿主准备固定会话，刷新列表后用原生导航打开它。 */
  const prepare = async (signal: AbortSignal): Promise<void> => {
    const response = await fetch("/api/kmh-kongming/ensure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal,
    });
    const value: unknown = await response.json();
    if (!response.ok) throw Error(FailureSchema.parse(value).message);
    const sessionId = brandString<SessionId>(
      EnsureResultSchema.parse(value).sessionId,
    );
    signal.throwIfAborted();
    sidebarVisibility.hide(sessionId);
    await ctx.sessions.refresh();
    signal.throwIfAborted();
    ctx.uiWorkspace.openSession(sessionId);
  };
  // 当宿主通过 /kongming-new 换绑到新会话时，sessions.list 会收到新条目；自动同步侧栏隐藏并跳转对话界面。
  ctx.effect(() => {
    const list = ctx.sessions.list;
    if (list === undefined) return () => {};
    let knownIds = new Set(Object.keys(list.getSnapshot().byId));
    let syncing = false;
    let pendingCheck = false;
    const controller = new AbortController();
    const checkSwitch = async (): Promise<void> => {
      if (syncing) {
        pendingCheck = true;
        return;
      }
      syncing = true;
      try {
        do {
          pendingCheck = false;
          const response = await fetch("/api/kmh-kongming/session-id", {
            signal: controller.signal,
          });
          if (!response.ok) continue;
          const { sessionId } = FixedSessionSchema.parse(await response.json());
          controller.signal.throwIfAborted();
          if (sessionId === null) continue;
          const nextId = brandString<SessionId>(sessionId);
          if (
            sidebarVisibility.sessionId !== undefined &&
            nextId !== sidebarVisibility.sessionId
          ) {
            sidebarVisibility.hide(nextId);
            await ctx.sessions.refresh();
            controller.signal.throwIfAborted();
            ctx.uiWorkspace.openSession(nextId);
          }
        } while (pendingCheck);
      } catch (error: unknown) {
        if (!controller.signal.aborted)
          ctx.logger.warn(`检查孔明新会话切换失败：${String(error)}`);
      } finally {
        syncing = false;
      }
    };
    const unsubscribe = list.subscribe(() => {
      const currentIds = Object.keys(list.getSnapshot().byId);
      let hasNew = false;
      for (const id of currentIds) {
        if (!knownIds.has(id)) {
          hasNew = true;
          break;
        }
      }
      knownIds = new Set(currentIds);
      if (hasNew && sidebarVisibility.sessionId !== undefined) {
        void checkSwitch();
      }
    });
    return () => {
      controller.abort();
      unsubscribe();
    };
  }, "kmh-kongming: auto switch on new session");
  /** 让空白页和已有历史都清楚标出当前打开的是孔明。 */
  function SessionLabel({ isKongming }: { isKongming: boolean }) {
    return isKongming
      ? createElement("span", { "data-kongming-session-label": "" }, t("panel"))
      : null;
  }
  for (const slot of [
    "conversation.hero.options",
    "conversation.session.header.utilities",
  ] as const) {
    ctx.slots.inject(slot, () =>
      ctx.slots.register(
        {
          name: slot,
          id: PANEL_ID,
          inject: (sessionId) => ({
            isKongming: sessionId === sidebarVisibility.sessionId,
          }),
        },
        SessionLabel,
      ),
    );
  }
  ctx.slots.inject(
    "main",
    // 主面板接管打开入口后、固定会话准备完成前的状态。
    () =>
      ctx.slots.register(
        {
          name: "main",
          key: PANEL_ID,
          locale: "kongming",
          /** 将宿主准备请求交给面板触发，并接收面板的取消信号。 */
          inject: () => ({ prepare }),
        },
        KongmingPanel,
      ),
  );
  ctx.slots.inject(
    "sidebar.panellist",
    // 侧栏按钮使用与准备面板相同的入口 ID。
    () =>
      ctx.slots.register(
        {
          name: "sidebar.panellist",
          id: PANEL_ID,
          order: 5,
          locale: "kongming",
          /** 按当前语言显示入口名称。 */
          label: () => t("panel"),
        },
        KongmingIcon,
      ),
  );
}
