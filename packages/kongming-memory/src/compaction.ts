/** 压缩刷新接入：手动成功 command/done 或自动成功 compaction/end 均关联摘要与记录后触发原子刷新。 */
import type { Agent } from "@deepseek-ai/dsh-agent";
import type {
  CompactionId,
  CompactionResult,
} from "@deepseek-ai/dsh-compaction";
import type { CommandId } from "@deepseek-ai/dsh-commands";
import type { SessionEvent } from "@deepseek-ai/dsh-session";
import type { KongmingMemoryV1 } from "./types.ts";

/** 按 compactionId 从会话日志中核对 start、summary 与无错 end，组装统一的 CompactionResult。 */
function buildCompactionResult(
  events: readonly SessionEvent[],
  compactionId: CompactionId,
  sourceCommandId?: CommandId,
): CompactionResult | undefined {
  const start = events.find(
    (item) =>
      item.type === "compaction/start" &&
      item.data.compactionId === compactionId,
  );
  const summary = events.find(
    (item) =>
      item.type === "compaction/summary" &&
      item.data.compactionId === compactionId,
  );
  const end = events.find(
    (item) =>
      item.type === "compaction/end" && item.data.compactionId === compactionId,
  );
  if (
    start?.type !== "compaction/start" ||
    summary?.type !== "compaction/summary" ||
    end?.type !== "compaction/end" ||
    end.data.error !== undefined
  )
    return undefined;
  const resolvedCommandId = sourceCommandId ?? summary.data.sourceCommandId;
  return {
    compactionId,
    ...(resolvedCommandId === undefined
      ? {}
      : { sourceCommandId: resolvedCommandId }),
    startSeq: start.seq,
    summarySeq: summary.seq,
    endSeq: end.seq,
    summary: summary.data.summary,
    shadowedRange: summary.data.shadowedRange,
    shadowedSeqs: summary.data.shadowedSeqs,
    shadowedTokenCount: summary.data.shadowedTokenCount,
  };
}

/** 绑定手动与自动成功压缩；清理等待当前刷新收敛。 */
export function mountCompactionRefresh(
  agent: Agent,
  memory: KongmingMemoryV1,
): () => Promise<void> {
  const active = new Set<Promise<void>>();
  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- DSH session/event 的 emit 调度接管异步观察器拒绝。
  const release = agent.ctx.on("session/event", async (session, event) => {
    if (session !== agent.session) return;
    const events = session.snapshotEvents();
    let result: CompactionResult | undefined;
    if (
      event.type === "command/done" &&
      event.data.kind === "success" &&
      event.data.sourceEventSeq !== undefined
    ) {
      const sourceEventSeq = event.data.sourceEventSeq;
      const commandId = event.data.commandId;
      const summary = events.find((item) => item.seq === sourceEventSeq);
      if (
        summary?.type !== "compaction/summary" ||
        summary.data.sourceCommandId !== commandId
      )
        return;
      result = buildCompactionResult(
        events,
        summary.data.compactionId,
        commandId,
      );
    } else if (
      event.type === "compaction/end" &&
      event.data.error === undefined
    ) {
      result = buildCompactionResult(
        events,
        event.data.compactionId,
        event.data.sourceCommandId,
      );
    }
    if (result === undefined) return;
    const operation = refreshAfterCompaction(memory, result);
    active.add(operation);
    try {
      await operation;
    } finally {
      active.delete(operation);
    }
  });
  return async () => {
    release();
    await Promise.allSettled(active);
  };
}

/** 将成功结果交给记忆服务完整刷新；失败传播并由后续读取保持可见。 */
export async function refreshAfterCompaction(
  memory: KongmingMemoryV1,
  result: CompactionResult,
  signal?: AbortSignal,
): Promise<void> {
  await memory.refreshFrozen(result, signal);
}
