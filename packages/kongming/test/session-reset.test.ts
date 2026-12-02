/** 孔明原地重置上下文（路线 A）：/kongming-reset 命令、kongming_reset_session 工具、保留 UI 历史、刷新冻结与严格校验发给模型的内容。 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createUserMessage,
  ToolCallId,
  type StreamChunk,
} from "@deepseek-ai/dsh-llm";
import { CompactionId } from "@deepseek-ai/dsh-compaction";
import { SessionId } from "@deepseek-ai/dsh-session";
import { defaultConfig } from "./fixtures/config.ts";
import { createCoreHost, createHost, getAgent } from "./fixtures/host.ts";
import {
  messageText,
  requestAt,
  textResponse,
  type ScriptEntry,
} from "./fixtures/mock-adapter.ts";
import { controlledResponse } from "./fixtures/single-session.ts";
import { startFixture, type WebFixture } from "./fixtures/process.ts";
import { KongmingRuntime } from "../lib/src/session/runtime.js";
import type {} from "../events.d.ts";

function resetToolResponse(suffix: string): readonly StreamChunk[] {
  const id = ToolCallId(`reset-${suffix}`);
  return [
    { type: "block-start", index: 0, blockType: "tool-call" },
    {
      type: "tool-call-delta",
      index: 0,
      id,
      name: "kongming_reset_session",
      argumentsDelta: "{}",
    },
    {
      type: "block-end",
      index: 0,
      block: {
        type: "tool-call",
        id,
        name: "kongming_reset_session",
        arguments: "{}",
      },
    },
    { type: "finish", reason: { kind: "tool-calls" } },
  ];
}

await test("R01：/kongming-reset 在空闲时原地重置上下文，保留 UI 历史、刷新冻结并校验异常入参", async () => {
  const root = await mkdtemp(join(tmpdir(), "kmh-reset-command-"));
  const paths = { home: join(root, "home"), projectDir: join(root, "proj") };
  let host;
  try {
    await mkdir(paths.projectDir, { recursive: true });
    await mkdir(join(paths.home, ".kongming"), { recursive: true });
    await writeFile(join(paths.home, ".kongming/MEMORY.md"), "初始记忆 A\n");
    const blocked = controlledResponse(textResponse("长任务结束"));
    host = await createHost({
      ...paths,
      script: [
        textResponse("旧会话回复"),
        blocked.stream,
        textResponse("重置后回复"),
      ],
    });
    const runtime = new KongmingRuntime(host.ctx, defaultConfig(), paths);
    const first = await runtime.ensure();
    const s1 = getAgent(host.ctx, SessionId(first.sessionId));

    // 先跑一轮对话，让旧会话产生真实历史
    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "旧会话消息" }],
        source: { kind: "user" },
      }),
    );
    await s1.whenIdle();
    const oldHistoryLen = s1.session.snapshotEvents().length;

    // 异常：带多余参数、普通会话执行、忙碌时执行均报错且不写入 compaction 事件
    const argErr = await host.ctx.commands.execute(
      s1,
      "/kongming-reset extra",
      [],
      new AbortController().signal,
    );
    assert.equal(argErr?.result.kind, "error");

    const ordinary = await host.driver.create(
      SessionId("ordinary-session-1"),
      { provider: "mock", model: "mock" },
      { cwd: paths.projectDir },
    );
    const foreignErr = await host.ctx.commands.execute(
      ordinary,
      "/kongming-reset",
      [],
      new AbortController().signal,
    );
    assert.equal(foreignErr?.result.kind, "error");

    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "运行中消息" }],
        source: { kind: "user" },
      }),
    );
    await blocked.entered;
    const busyErr = await host.ctx.commands.execute(
      s1,
      "/kongming-reset",
      [],
      new AbortController().signal,
    );
    assert.equal(busyErr?.result.kind, "error");
    assert.equal(runtime.fixedSessionId, first.sessionId);
    blocked.release();
    await s1.whenIdle();

    // 修改原始记忆后执行无参 /kongming-reset
    await writeFile(join(paths.home, ".kongming/MEMORY.md"), "更新后记忆 B\n");
    const reqCountBeforeReset = host.adapter.requests.length;
    const ok = await host.ctx.commands.execute(
      s1,
      "/kongming-reset",
      [],
      new AbortController().signal,
    );
    assert.equal(ok?.result.kind, "success");
    assert.ok(ok.result.text?.includes(first.sessionId));
    // 原地重置不调用 LLM 总结
    assert.equal(host.adapter.requests.length, reqCountBeforeReset);

    // 固定会话 ID、磁盘 state.json 保持原值，UI 历史完整保留
    assert.equal(runtime.fixedSessionId, first.sessionId);
    const persisted = JSON.parse(
      await readFile(join(paths.home, ".kongming/state.json"), "utf8"),
    ) as { sessionId: string };
    assert.equal(persisted.sessionId, first.sessionId);
    assert.ok(s1.session.snapshotEvents().length > oldHistoryLen);

    // 冻结记忆已刷新为 B，下一轮真实发给模型的内容仅含最新冻结 B、分界线与新提问，不含旧对话
    assert.equal(
      await host.ctx.kongmingMemoryV1.readFrozen(),
      "更新后记忆 B\n",
    );
    assert.equal(
      await readFile(join(paths.home, ".kongming/MEMORY.frozen.md"), "utf8"),
      "更新后记忆 B\n",
    );
    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "重置后第一问" }],
        source: { kind: "user" },
      }),
    );
    await s1.whenIdle();
    const lastReq = requestAt(host.adapter, host.adapter.requests.length - 1);
    const sys = lastReq.messages
      .filter((m) => m.role === "system")
      .map(messageText)
      .join("\n");
    const nonSys = lastReq.messages
      .filter((m) => m.role !== "system")
      .map(messageText)
      .join("\n");
    assert.ok(sys.includes("更新后记忆 B\n"));
    assert.ok(nonSys.includes("── 上下文已重置"));
    assert.equal(nonSys.includes("旧会话消息"), false);
    assert.equal(nonSys.includes("旧会话回复"), false);
    assert.equal(nonSys.includes("运行中消息"), false);
    assert.ok(nonSys.includes("重置后第一问"));
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});

await test("R02：模型工具 kongming_reset_session 原地重置上下文，普通会话不可调用，并发与停用受保护", async () => {
  const root = await mkdtemp(join(tmpdir(), "kmh-reset-tool-"));
  const paths = { home: join(root, "home"), projectDir: join(root, "proj") };
  let host;
  try {
    await mkdir(paths.projectDir, { recursive: true });
    await mkdir(join(paths.home, ".kongming"), { recursive: true });
    await writeFile(join(paths.home, ".kongming/MEMORY.md"), "初始事实 X\n");
    const script: ScriptEntry[] = [
      resetToolResponse("call-1"),
      textResponse("已完成重置并收尾"),
      resetToolResponse("foreign-call"),
      textResponse("普通会话结束"),
      textResponse("重置后问答"),
    ];
    host = await createHost({ ...paths, script });
    const runtime = new KongmingRuntime(host.ctx, defaultConfig(), paths);
    const first = await runtime.ensure();
    const s1 = getAgent(host.ctx, SessionId(first.sessionId));

    // 修改原始记忆后，在孔明会话通过模型工具触发重置
    await writeFile(join(paths.home, ".kongming/MEMORY.md"), "重置后事实 Y\n");
    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "请重置上下文" }],
        source: { kind: "user" },
      }),
    );
    await s1.whenIdle();
    await runtime.waitForPendingReset();

    assert.equal(runtime.fixedSessionId, first.sessionId);
    const resetResults = s1.session
      .snapshotEvents()
      .filter((e) => e.type === "tool/result");
    assert.equal(resetResults.length, 1);
    assert.equal(resetResults[0]?.data.message.isError, false);
    assert.equal(
      await host.ctx.kongmingMemoryV1.readFrozen(),
      "重置后事实 Y\n",
    );

    // 普通非孔明会话尝试调用同名工具必须报错
    const ordinary = await host.driver.create(
      SessionId("ordinary-reset-tool"),
      { provider: "mock", model: "mock" },
      { cwd: paths.projectDir },
    );
    ordinary.followup(
      createUserMessage({
        content: [{ type: "text", text: "越权调用" }],
        source: { kind: "user" },
      }),
    );
    await ordinary.whenIdle();
    assert.equal(
      ordinary.session
        .snapshotEvents()
        .some((e) => e.type === "tool/result" && e.data.message.isError),
      true,
    );

    // 下一轮请求发给模型的内容含 Y，不含上一轮工具对话
    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "重置后第二问" }],
        source: { kind: "user" },
      }),
    );
    await s1.whenIdle();
    const lastReq = requestAt(host.adapter, host.adapter.requests.length - 1);
    const sys = lastReq.messages
      .filter((m) => m.role === "system")
      .map(messageText)
      .join("\n");
    const nonSys = lastReq.messages
      .filter((m) => m.role !== "system")
      .map(messageText)
      .join("\n");
    assert.ok(sys.includes("重置后事实 Y\n"));
    assert.equal(nonSys.includes("请重置上下文"), false);
    assert.equal(nonSys.includes("已完成重置并收尾"), false);
    assert.ok(nonSys.includes("重置后第二问"));

    // 插件停用后拒绝继续重置
    await runtime.close();
    await assert.rejects(() => runtime.rotateSession(), /孔明插件已停用/);
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});

await test("R03：未 ensure 与已 ensure 空会话重置均刷新记忆且不写多余 replace 节点，无 commands 服务时安全挂载", async () => {
  const root = await mkdtemp(join(tmpdir(), "kmh-reset-empty-"));
  const paths = { home: join(root, "home"), projectDir: join(root, "proj") };
  let host;
  try {
    await mkdir(paths.projectDir, { recursive: true });
    await mkdir(join(paths.home, ".kongming"), { recursive: true });
    await writeFile(join(paths.home, ".kongming/MEMORY.md"), "空会话记忆 Z\n");
    host = await createHost({
      ...paths,
      script: [textResponse("首轮回答")],
    });
    const runtime = new KongmingRuntime(host.ctx, defaultConfig(), paths);
    const created = await runtime.rotateSession();
    assert.equal(runtime.fixedSessionId, created.sessionId);
    const s1 = getAgent(host.ctx, SessionId(created.sessionId));
    assert.equal(
      s1.session.snapshotEvents().some((e) => e.type === "user/message"),
      false,
    );

    // 已 ensure 空会话改写 MEMORY.md 后重置：刷新冻结但不写入多余 replace/user 消息
    await writeFile(join(paths.home, ".kongming/MEMORY.md"), "空会话刷新后记忆 Z2\n");
    await runtime.rotateSession();
    assert.equal(
      s1.session.snapshotEvents().some((e) => e.type === "user/message"),
      false,
    );
    assert.equal(
      await host.ctx.kongmingMemoryV1.readFrozen(),
      "空会话刷新后记忆 Z2\n",
    );

    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "你好" }],
        source: { kind: "user" },
      }),
    );
    await s1.whenIdle();
    const req = requestAt(host.adapter, host.adapter.requests.length - 1);
    const sys = req.messages
      .filter((m) => m.role === "system")
      .map(messageText)
      .join("\n");
    assert.ok(sys.includes("空会话刷新后记忆 Z2\n"));

    // 无 commands 服务时也可安全挂载 KongmingRuntime
    const rootCore = await mkdtemp(join(tmpdir(), "kmh-reset-nocmd-"));
    const corePaths = { home: join(rootCore, "home"), projectDir: join(rootCore, "proj") };
    await mkdir(corePaths.projectDir, { recursive: true });
    const coreHost = await createCoreHost({ ...corePaths, script: [] });
    try {
      const coreRt = new KongmingRuntime(coreHost.ctx, defaultConfig(), corePaths);
      await coreRt.close();
    } finally {
      await coreHost.close();
      await rm(rootCore, { recursive: true, force: true });
    }
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});

await test("R04 Web：/kongming-reset 后 /api/kmh-kongming/session-id 与 ensure 仍保持同一会话且无需刷新", async () => {
  const root = await mkdtemp(join(tmpdir(), "kmh-reset-web-"));
  let fixture: WebFixture | undefined;
  try {
    fixture = await startFixture(root);
    const first = await fixture.api("/api/kmh-kongming/ensure", {});
    assert.equal(
      (await fixture.api("/api/kmh-kongming/session-id")).sessionId,
      first.sessionId,
    );

    const cmdRes = await fixture.rpc("commands/execute", {
      agentId: SessionId(first.sessionId),
      line: "/kongming-reset",
      submittedAttachments: [],
    });
    assert.ok(cmdRes);

    assert.equal(
      (await fixture.api("/api/kmh-kongming/session-id")).sessionId,
      first.sessionId,
    );
    assert.equal(
      (await fixture.api("/api/kmh-kongming/ensure", {})).sessionId,
      first.sessionId,
    );
  } finally {
    await fixture?.close();
    await rm(root, { recursive: true, force: true });
  }
});

await test("R05：重置失败保留原状态，停用等待进行中的重置收敛", async () => {
  const root = await mkdtemp(join(tmpdir(), "kmh-reset-fail-"));
  const paths = { home: join(root, "home"), projectDir: join(root, "proj") };
  let host;
  try {
    await mkdir(paths.projectDir, { recursive: true });
    host = await createHost({ ...paths, script: [textResponse("第一句")] });
    const runtime = new KongmingRuntime(host.ctx, defaultConfig(), paths);
    const first = await runtime.ensure();
    const s1 = getAgent(host.ctx, SessionId(first.sessionId));
    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "测试消息" }],
        source: { kind: "user" },
      }),
    );
    await s1.whenIdle();

    const enterMaint = Promise.withResolvers<void>();
    const releaseMaint = Promise.withResolvers<void>();
    s1.runMaintenance = async () => {
      enterMaint.resolve();
      await releaseMaint.promise;
      throw Error("模拟维护事务失败");
    };
    const cmdFail = host.ctx.commands.execute(
      s1,
      "/kongming-reset",
      [],
      new AbortController().signal,
    );
    await enterMaint.promise;
    const closing = runtime.close();
    releaseMaint.resolve();
    const cmdRes = await cmdFail;
    assert.equal(cmdRes?.result.kind, "error");
    assert.ok(cmdRes?.result.text?.includes("模拟维护事务失败"));
    await closing;
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});

await test("R05b：后置重置遇到插件停用或失败时安全收敛", async () => {
  const root = await mkdtemp(join(tmpdir(), "kmh-reset-r05b-"));
  const paths = { home: join(root, "home"), projectDir: join(root, "proj") };
  let host;
  try {
    await mkdir(paths.projectDir, { recursive: true });
    const blocked = controlledResponse(textResponse("结束"));
    host = await createHost({ ...paths, script: [blocked.stream] });
    const runtime = new KongmingRuntime(host.ctx, defaultConfig(), paths);
    const first = await runtime.ensure();
    const s1 = getAgent(host.ctx, SessionId(first.sessionId));

    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "触发" }],
        source: { kind: "user" },
      }),
    );
    await blocked.entered;
    runtime.scheduleResetAfterTurn(s1);
    const closing = runtime.close();
    blocked.release();
    await closing;
    await runtime.waitForPendingReset();

    // 验证 op.catch 与 close() 等待 pendingToolReset 拒绝收敛
    const root2 = await mkdtemp(join(tmpdir(), "kmh-reset-r05b2-"));
    const paths2 = { home: join(root2, "home"), projectDir: join(root2, "proj") };
    await mkdir(paths2.projectDir, { recursive: true });
    const host2 = await createHost({ ...paths2, script: [textResponse("好")] });
    try {
      const rt2 = new KongmingRuntime(host2.ctx, defaultConfig(), paths2);
      const ensured = await rt2.ensure();
      const agent2 = getAgent(host2.ctx, SessionId(ensured.sessionId));
      agent2.followup(
        createUserMessage({
          content: [{ type: "text", text: "hi" }],
          source: { kind: "user" },
        }),
      );
      await agent2.whenIdle();
      const enterMaint2 = Promise.withResolvers<void>();
      const releaseMaint2 = Promise.withResolvers<void>();
      agent2.runMaintenance = async () => {
        enterMaint2.resolve();
        await releaseMaint2.promise;
        throw Error("后置重置失败");
      };
      rt2.scheduleResetAfterTurn(agent2);
      await enterMaint2.promise;
      const closing2 = rt2.close();
      releaseMaint2.resolve();
      await closing2;
    } finally {
      await host2.close();
      await rm(root2, { recursive: true, force: true });
    }
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});

await test("R06：连续 /compact 压缩与 /kongming-reset 重置后，发给模型的内容严格只含最新系统提示词、checkpoint 与新输入", async () => {
  const root = await mkdtemp(join(tmpdir(), "kmh-reset-r06-"));
  const paths = { home: join(root, "home"), projectDir: join(root, "proj") };
  let host;
  try {
    await mkdir(paths.projectDir, { recursive: true });
    await mkdir(join(paths.home, ".kongming"), { recursive: true });
    await writeFile(join(paths.home, ".kongming/MEMORY.md"), "记忆版本 1\n");
    host = await createHost({
      ...paths,
      script: [
        textResponse("第一轮回答-秘密旧词A"),
        textResponse("第二轮回答-秘密旧词B"),
        textResponse("压缩后回答-压缩期旧词C"),
        textResponse("重置后回答-最终"),
      ],
    });
    const runtime = new KongmingRuntime(host.ctx, defaultConfig(), paths);
    const first = await runtime.ensure();
    const s1 = getAgent(host.ctx, SessionId(first.sessionId));

    // 第一轮对话
    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "第一轮提问-旧词A" }],
        source: { kind: "user" },
      }),
    );
    await s1.whenIdle();

    // 模拟一次完整压缩（compaction/start -> summary -> replace -> end）并更新 MEMORY.md 到版本 2
    await writeFile(join(paths.home, ".kongming/MEMORY.md"), "记忆版本 2\n");
    const nonSysNodes = s1.session.surface.nodes.slice(1);
    const cId = CompactionId("compact-r06-1");
    const cStart = s1.session.append("compaction/start", {
      compactionId: cId,
      turn: null,
    });
    const cSummaryBlocks = [{ type: "text" as const, text: "压缩摘要-旧摘要X" }];
    const cSummary = s1.session.append("compaction/summary", {
      compactionId: cId,
      summary: cSummaryBlocks,
      shadowedRange: {
        start: nonSysNodes[0]!,
        end: nonSysNodes[nonSysNodes.length - 1]!,
      },
      shadowedSeqs: [...nonSysNodes],
      shadowedTokenCount: 10,
      provider: "mock",
      model: "mock",
    });
    s1.session.append(
      "user/message",
      createUserMessage({
        content: cSummaryBlocks,
        source: { kind: "user" },
      }),
      {
        surfaceOp: {
          op: "replace",
          startSeq: nonSysNodes[0]!,
          endSeq: nonSysNodes[nonSysNodes.length - 1]!,
        },
        sourceEventSeqs: [cStart.seq, cSummary.seq, ...nonSysNodes],
      },
    );
    s1.session.append("compaction/end", { compactionId: cId, turn: null });

    // 压缩后发问：验证不含旧词A，含记忆版本2和压缩摘要
    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "压缩后提问-旧词B" }],
        source: { kind: "user" },
      }),
    );
    await s1.whenIdle();
    const afterCompactReq = requestAt(
      host.adapter,
      host.adapter.requests.length - 1,
    );
    const compactSys = afterCompactReq.messages
      .filter((m) => m.role === "system")
      .map(messageText)
      .join("\n");
    const compactNonSys = afterCompactReq.messages
      .filter((m) => m.role !== "system")
      .map(messageText)
      .join("\n");
    assert.ok(compactSys.includes("记忆版本 2\n"));
    assert.equal(compactNonSys.includes("旧词A"), false);
    assert.ok(compactNonSys.includes("压缩摘要-旧摘要X"));
    assert.ok(compactNonSys.includes("压缩后提问-旧词B"));

    // 再更新 MEMORY.md 到版本 3 并执行 /kongming-reset
    await writeFile(join(paths.home, ".kongming/MEMORY.md"), "记忆版本 3\n");
    const resetRes = await host.ctx.commands.execute(
      s1,
      "/kongming-reset",
      [],
      new AbortController().signal,
    );
    assert.equal(resetRes?.result.kind, "success");

    // 再次发问：验证不含旧词A、旧词B、旧摘要X，仅含记忆版本3与新提问
    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "重置后终极提问" }],
        source: { kind: "user" },
      }),
    );
    await s1.whenIdle();
    const afterResetReq = requestAt(
      host.adapter,
      host.adapter.requests.length - 1,
    );
    const resetSys = afterResetReq.messages
      .filter((m) => m.role === "system")
      .map(messageText)
      .join("\n");
    const resetNonSys = afterResetReq.messages
      .filter((m) => m.role !== "system")
      .map(messageText)
      .join("\n");
    assert.ok(resetSys.includes("记忆版本 3\n"));
    assert.ok(resetNonSys.includes("── 上下文已重置"));
    assert.equal(resetNonSys.includes("旧词A"), false);
    assert.equal(resetNonSys.includes("旧词B"), false);
    assert.equal(resetNonSys.includes("旧摘要X"), false);
    assert.equal(resetNonSys.includes("压缩期旧词C"), false);
    assert.ok(resetNonSys.includes("重置后终极提问"));
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});

await test("R07：/kongming-new 新建并换绑全新会话，旧会话保留、新会话接管孔明能力且 state.json 同步更新", async () => {
  const root = await mkdtemp(join(tmpdir(), "kmh-new-session-"));
  const paths = { home: join(root, "home"), projectDir: join(root, "proj") };
  let host;
  try {
    await mkdir(paths.projectDir, { recursive: true });
    await mkdir(join(paths.home, ".kongming"), { recursive: true });
    await writeFile(join(paths.home, ".kongming/MEMORY.md"), "新会话记忆\n");
    const blocked = controlledResponse(textResponse("运行中回复"));
    host = await createHost({
      ...paths,
      script: [
        textResponse("旧会话回复"),
        blocked.stream,
        textResponse("全新会话回复"),
      ],
    });
    const runtime = new KongmingRuntime(host.ctx, defaultConfig(), paths);
    const first = await runtime.ensure();
    const s1 = getAgent(host.ctx, SessionId(first.sessionId));

    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "旧会话消息" }],
        source: { kind: "user" },
      }),
    );
    await s1.whenIdle();

    // 异常：多余参数、普通会话、忙碌状态均拒绝
    const argErr = await host.ctx.commands.execute(
      s1,
      "/kongming-new extra",
      [],
      new AbortController().signal,
    );
    assert.equal(argErr?.result.kind, "error");

    const ordinary = await host.driver.create(
      SessionId("ordinary-session-new-1"),
      { provider: "mock", model: "mock" },
      { cwd: paths.projectDir },
    );
    const foreignErr = await host.ctx.commands.execute(
      ordinary,
      "/kongming-new",
      [],
      new AbortController().signal,
    );
    assert.equal(foreignErr?.result.kind, "error");

    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "忙碌消息" }],
        source: { kind: "user" },
      }),
    );
    await blocked.entered;
    const busyErr = await host.ctx.commands.execute(
      s1,
      "/kongming-new",
      [],
      new AbortController().signal,
    );
    assert.equal(busyErr?.result.kind, "error");
    blocked.release();
    await s1.whenIdle();

    // 空闲时执行 /kongming-new：生成新 sessionId 并更新 state.json
    const res = await host.ctx.commands.execute(
      s1,
      "/kongming-new",
      [],
      new AbortController().signal,
    );
    assert.equal(res?.result.kind, "success");
    const nextId = runtime.fixedSessionId;
    assert.ok(nextId !== null && nextId !== first.sessionId);

    const stateRaw = JSON.parse(
      await readFile(join(paths.home, ".kongming/state.json"), "utf8"),
    ) as { sessionId: string; phase: string };
    assert.equal(stateRaw.sessionId, nextId);
    assert.equal(stateRaw.phase, "ready");

    // 新会话接管孔明人格与记忆，不含旧会话消息
    const s2 = getAgent(host.ctx, SessionId(nextId));
    s2.followup(
      createUserMessage({
        content: [{ type: "text", text: "新会话第一句" }],
        source: { kind: "user" },
      }),
    );
    await s2.whenIdle();

    const req = requestAt(host.adapter, host.adapter.requests.length - 1);
    const sysText = req.messages
      .filter((m) => m.role === "system")
      .map(messageText)
      .join("\n");
    const nonSysText = req.messages
      .filter((m) => m.role !== "system")
      .map(messageText)
      .join("\n");
    assert.ok(sysText.includes("新会话记忆\n"));
    assert.ok(nonSysText.includes("新会话第一句"));
    assert.equal(nonSysText.includes("旧会话消息"), false);

    // 旧会话已解绑，不可再执行 /kongming-new；停用后拒绝继续新建
    const oldErr = await host.ctx.commands.execute(
      s1,
      "/kongming-new",
      [],
      new AbortController().signal,
    );
    assert.equal(oldErr?.result.kind, "error");
    await runtime.close();
    await assert.rejects(() => runtime.newSession(), /孔明插件已停用/);
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});
