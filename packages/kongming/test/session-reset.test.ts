/** 孔明固定会话换绑重置：/kongming-reset 命令、kongming_reset_session 工具、保留旧历史、自动刷新冻结与并发/异常保护。 */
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
import { SessionId } from "@deepseek-ai/dsh-session";
import { z } from "zod";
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

await test("R01：/kongming-reset 在空闲时换绑新会话，保留旧历史、刷新冻结并校验异常入参", async () => {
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
        textResponse("新会话回复"),
        textResponse("旧会话降级普通回复"),
      ],
    });
    const origCreate = host.ctx.sessionController.create.bind(
      host.ctx.sessionController,
    );
    const createdPresets: (string | undefined)[] = [];
    host.ctx.sessionController.create = async (input) => {
      createdPresets.push(input.agentPreset);
      const created = await origCreate(input);
      return {
        ...created,
        agentPreset: input.agentPreset ?? "kongming-preset",
      };
    };
    const runtime = new KongmingRuntime(host.ctx, defaultConfig(), paths);
    const first = await runtime.ensure();
    const s1 = getAgent(host.ctx, SessionId(first.sessionId));

    // 旧会话产生真实对话
    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "旧会话消息" }],
        source: { kind: "user" },
      }),
    );
    await s1.whenIdle();
    const oldHistoryLen = s1.session.snapshotEvents().length;
    assert.ok(oldHistoryLen > 0);

    // 1) 参数非法拒绝
    const badArgs = await host.ctx.commands.execute(
      s1,
      "/kongming-reset extra",
      [],
      new AbortController().signal,
    );
    assert.equal(badArgs?.result.kind, "error");
    assert.equal(runtime.fixedSessionId, first.sessionId);

    // 2) 非孔明普通会话执行拒绝
    const ordinary = await host.driver.create(
      SessionId("ordinary-reset-cmd"),
      { provider: "mock", model: "mock" },
      { cwd: paths.projectDir },
    );
    const nonKongming = await host.ctx.commands.execute(
      ordinary,
      "/kongming-reset",
      [],
      new AbortController().signal,
    );
    assert.equal(nonKongming?.result.kind, "error");
    assert.equal(runtime.fixedSessionId, first.sessionId);

    // 3) 孔明运行中（非空闲）执行 /kongming-reset 拒绝
    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "进行中的任务" }],
        source: { kind: "user" },
      }),
    );
    await blocked.entered;
    const whileBusy = await host.ctx.commands.execute(
      s1,
      "/kongming-reset",
      [],
      new AbortController().signal,
    );
    assert.equal(whileBusy?.result.kind, "error");
    assert.equal(runtime.fixedSessionId, first.sessionId);
    blocked.release();
    await s1.whenIdle();

    // 4) 更新原始记忆 B 后执行无参 /kongming-reset，自动换绑 S2 并刷新冻结 B
    await writeFile(join(paths.home, ".kongming/MEMORY.md"), "更新后记忆 B\n");
    const detachedIds: string[] = [];
    const readyIds: string[] = [];
    const offDetached = host.ctx.on("kongming/agent-detached", ({ agent }) => {
      detachedIds.push(agent.session.id);
    });
    const offReady = host.ctx.on("kongming/agent-ready", ({ agent }) => {
      readyIds.push(agent.session.id);
    });
    const ok = await host.ctx.commands.execute(
      s1,
      "/kongming-reset",
      [],
      new AbortController().signal,
    );
    offDetached();
    offReady();
    assert.equal(ok?.result.kind, "success");
    const secondId = runtime.fixedSessionId;
    assert.ok(secondId && secondId !== first.sessionId);
    assert.ok(ok?.result.text?.includes(secondId));
    assert.deepEqual(detachedIds, [first.sessionId]);
    assert.deepEqual(readyIds, [secondId]);

    // 持久化 state.json 与 ensure() 一致指向 S2，cwd 与 agentPreset 保持原值且工作区关联 S2
    const persisted = z
      .object({
        sessionId: z.string(),
        cwd: z.string(),
        agentPreset: z.string().optional(),
      })
      .parse(
        JSON.parse(
          await readFile(join(paths.home, ".kongming/state.json"), "utf8"),
        ),
      );
    assert.equal(persisted.sessionId, secondId);
    assert.equal(persisted.cwd, paths.projectDir);
    assert.equal(persisted.agentPreset, "kongming-preset");
    assert.deepEqual(createdPresets, [undefined, "kongming-preset"]);
    assert.deepEqual(await runtime.ensure(), {
      sessionId: secondId,
      cwd: paths.projectDir,
    });
    const workspace = await host.ctx.workspaceRegistry.resolveByPath(
      paths.projectDir,
    );
    assert.ok(workspace);
    assert.ok(workspace.sessionIds.includes(SessionId(secondId)));

    // 等待记忆屏障完成发布后，冻结记忆已自动全量刷新为 B，新会话系统提示词携带 B 且不含 S1 旧对话消息
    assert.equal(
      await host.ctx.kongmingMemoryV1.readFrozen(),
      "更新后记忆 B\n",
    );
    assert.equal(
      await readFile(join(paths.home, ".kongming/MEMORY.frozen.md"), "utf8"),
      "更新后记忆 B\n",
    );
    const s2 = getAgent(host.ctx, SessionId(secondId));
    s2.followup(
      createUserMessage({
        content: [{ type: "text", text: "新会话第一问" }],
        source: { kind: "user" },
      }),
    );
    await s2.whenIdle();
    const lastReq = requestAt(host.adapter, host.adapter.requests.length - 1);
    const sys = lastReq.messages
      .filter((m) => m.role === "system")
      .map(messageText)
      .join("\n");
    const users = lastReq.messages
      .filter((m) => m.role === "user")
      .map(messageText)
      .join("\n");
    assert.ok(sys.includes("更新后记忆 B\n"));
    assert.equal(users.includes("旧会话消息"), false);
    assert.ok(users.includes("新会话第一问"));

    // 旧会话 S1 已剥离孔明能力（不可再 /kongming-reset、无记忆注入、无专属工具），历史事件完整保留
    const oldCmdAfterReset = await host.ctx.commands.execute(
      s1,
      "/kongming-reset",
      [],
      new AbortController().signal,
    );
    assert.equal(oldCmdAfterReset?.result.kind, "error");
    assert.equal(runtime.fixedSessionId, secondId);
    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "旧会话降级验证" }],
        source: { kind: "user" },
      }),
    );
    await s1.whenIdle();
    const s1AfterReq = requestAt(
      host.adapter,
      host.adapter.requests.length - 1,
    );
    const s1AfterSys = s1AfterReq.messages
      .filter((m) => m.role === "system")
      .map(messageText)
      .join("\n");
    assert.equal(s1AfterSys.includes("<kongming-memory>"), false);
    assert.equal(s1AfterSys.includes("更新后记忆 B"), false);
    assert.equal(
      s1AfterReq.tools?.some(
        (t) =>
          t.name === "kongming_reset_session" ||
          t.name === "kongming_memory_save",
      ) ?? false,
      false,
    );
    assert.ok(s1.session.snapshotEvents().length >= oldHistoryLen);
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});

await test("R02：模型工具 kongming_reset_session 换绑新会话，普通会话不可调用，并发与停用受保护", async () => {
  const root = await mkdtemp(join(tmpdir(), "kmh-reset-tool-"));
  const paths = { home: join(root, "home"), projectDir: join(root, "proj") };
  let host;
  try {
    await mkdir(paths.projectDir, { recursive: true });
    await mkdir(join(paths.home, ".kongming"), { recursive: true });
    await writeFile(join(paths.home, ".kongming/MEMORY.md"), "初始事实 X\n");
    const script: ScriptEntry[] = [
      resetToolResponse("call-1"),
      textResponse("已完成换绑并收尾"),
      resetToolResponse("foreign-call"),
      textResponse("普通会话结束"),
      textResponse("新会话问答"),
    ];
    host = await createHost({ ...paths, script });
    const origCreate = host.ctx.sessionController.create.bind(
      host.ctx.sessionController,
    );
    const createdPresets: (string | undefined)[] = [];
    host.ctx.sessionController.create = async (input) => {
      createdPresets.push(input.agentPreset);
      const created = await origCreate(input);
      return {
        ...created,
        agentPreset: input.agentPreset ?? "kongming-preset",
      };
    };
    const runtime = new KongmingRuntime(host.ctx, defaultConfig(), paths);
    const first = await runtime.ensure();
    const s1 = getAgent(host.ctx, SessionId(first.sessionId));

    // 修改原始记忆后，在孔明会话通过模型工具触发重置
    await writeFile(join(paths.home, ".kongming/MEMORY.md"), "换绑后事实 Y\n");
    s1.followup(
      createUserMessage({
        content: [{ type: "text", text: "请开新会话" }],
        source: { kind: "user" },
      }),
    );
    await s1.whenIdle();

    const secondId = runtime.fixedSessionId;
    assert.ok(secondId && secondId !== first.sessionId);
    // 工具结果无报错且包含新会话 ID，旧会话本轮正常收尾
    const resetResults = s1.session
      .snapshotEvents()
      .filter((e) => e.type === "tool/result");
    assert.equal(resetResults.length, 1);
    const resetResult = resetResults[0];
    assert.ok(resetResult);
    assert.equal(resetResult.data.message.isError, false);
    assert.ok(messageText(resetResult.data.message).includes(secondId));
    assert.equal(
      await host.ctx.kongmingMemoryV1.readFrozen(),
      "换绑后事实 Y\n",
    );
    assert.equal(
      await readFile(join(paths.home, ".kongming/MEMORY.frozen.md"), "utf8"),
      "换绑后事实 Y\n",
    );

    // 普通非孔明会话尝试调用同名工具必须报错且不改变孔明绑定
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
        .filter((e) => e.type === "tool/result" && e.data.message.isError)
        .length,
      1,
    );
    assert.equal(runtime.fixedSessionId, secondId);

    // 并发多次 rotateSession 合并为同一次换绑
    const [r1, r2] = await Promise.all([
      runtime.rotateSession(),
      runtime.rotateSession(),
    ]);
    assert.equal(r1.sessionId, r2.sessionId);
    assert.notEqual(r1.sessionId, secondId);
    assert.equal(runtime.fixedSessionId, r1.sessionId);

    // 新会话正常对话，工具在当前绑定会话可用
    const s3 = getAgent(host.ctx, SessionId(r1.sessionId));
    s3.followup(
      createUserMessage({
        content: [{ type: "text", text: "验证新会话" }],
        source: { kind: "user" },
      }),
    );
    await s3.whenIdle();
    assert.ok(
      requestAt(host.adapter, host.adapter.requests.length - 1).tools?.some(
        (t) => t.name === "kongming_reset_session",
      ),
    );

    // 插件停用后调用 rotateSession 明确拒绝
    await runtime.close();
    await assert.rejects(() => runtime.rotateSession(), /孔明插件已停用/);
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});

await test("R03：未 ensure 时直接换绑兜底首次创建，且无 commands 服务时安全挂载", async () => {
  const root = await mkdtemp(join(tmpdir(), "kmh-reset-core-"));
  const paths = { home: join(root, "home"), projectDir: join(root, "proj") };
  let host;
  let core;
  try {
    await mkdir(paths.projectDir, { recursive: true });
    core = await createCoreHost({ ...paths, script: [] });
    const { mountResetCommand } = await import("../lib/src/session/reset.js");
    const releaseNoCommands = mountResetCommand(core.ctx, {
      fixedSessionId: null,
      rotateSession: () => Promise.reject(Error("unused")),
    });
    releaseNoCommands();

    host = await createHost({ ...paths, script: [] });
    const runtime = new KongmingRuntime(host.ctx, defaultConfig(), paths);
    // 尚未 ensure() 时直接 rotateSession() 会先准备初始会话并正常返回
    const initial = await runtime.rotateSession();
    assert.equal(initial.cwd, paths.projectDir);
    const second = await runtime.rotateSession();
    assert.notEqual(second.sessionId, initial.sessionId);
  } finally {
    await host?.close();
    await core?.close();
    await rm(root, { recursive: true, force: true });
  }
});

await test(
  "R04 Web：/kongming-reset 后 /api/kmh-kongming/session-id 与 ensure 返回新会话",
  { timeout: 90000 },
  async () => {
    const root = await mkdtemp(join(tmpdir(), "kmh-reset-web-"));
    let app: WebFixture | undefined;
    try {
      app = await startFixture(root);
      const before = await app.api("/api/kmh-kongming/ensure", {});
      assert.equal(
        (await app.api("/api/kmh-kongming/session-id")).sessionId,
        before.sessionId,
      );
      await app.api("/api/kmh-kongming-test/inspect", {
        text: "先发一条对话",
      });
      // 用真实 RPC 执行 /kongming-reset 命令
      await app.rpc("commands/execute", {
        agentId: before.sessionId,
        line: "/kongming-reset",
        submittedAttachments: [],
      });
      const after = await app.api("/api/kmh-kongming/session-id");
      assert.ok(after.sessionId && after.sessionId !== before.sessionId);
      const ensured = await app.api("/api/kmh-kongming/ensure", {});
      assert.equal(ensured.sessionId, after.sessionId);
    } finally {
      await app?.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);

await test("R05：换绑底层失败返回错误回执且保留原绑定，停用等待进行中的换绑收敛", async () => {
  const root = await mkdtemp(join(tmpdir(), "kmh-reset-failure-"));
  const paths = { home: join(root, "home"), projectDir: join(root, "proj") };
  let host;
  try {
    await mkdir(paths.projectDir, { recursive: true });
    host = await createHost({ ...paths, script: [] });
    const origCreate = host.ctx.sessionController.create.bind(
      host.ctx.sessionController,
    );
    const createdPresets: (string | undefined)[] = [];
    host.ctx.sessionController.create = async (input) => {
      createdPresets.push(input.agentPreset);
      const created = await origCreate(input);
      return {
        ...created,
        agentPreset: input.agentPreset ?? "kongming-preset",
      };
    };
    const runtime = new KongmingRuntime(host.ctx, defaultConfig(), paths);
    const first = await runtime.ensure();
    const s1 = getAgent(host.ctx, SessionId(first.sessionId));

    // 1) 模拟创建新会话失败：命令返回 error 且保留 S1 绑定
    const failedCreate = () => Promise.reject(Error("模拟创建会话失败"));
    host.ctx.sessionController.create = failedCreate;
    const failedCmd = await host.ctx.commands.execute(
      s1,
      "/kongming-reset",
      [],
      new AbortController().signal,
    );
    assert.equal(failedCmd?.result.kind, "error");
    assert.ok(failedCmd?.result.text?.includes("模拟创建会话失败"));
    assert.equal(runtime.fixedSessionId, first.sessionId);

    // 2) 模拟换绑阻塞且最终失败时触发 runtime.close()：close 等待换绑收敛且不向上抛错
    const enterFail = Promise.withResolvers<void>();
    const releaseFail = Promise.withResolvers<void>();
    host.ctx.sessionController.create = async () => {
      enterFail.resolve();
      await releaseFail.promise;
      throw Error("停用期间换绑失败");
    };
    const rotatingFail = runtime.rotateSession();
    await enterFail.promise;
    const closing = runtime.close();
    releaseFail.resolve();
    await assert.rejects(() => rotatingFail, /停用期间换绑失败/);
    await closing;
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});
