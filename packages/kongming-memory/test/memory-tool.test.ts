/** 保存工具经真实 Agent 循环追加条目；空白拒绝、串行落盘与孔明专属范围均保留真实实现。 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  chmod,
  mkdtemp,
  mkdir,
  readFile,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createUserMessage,
  ToolCallId,
  type StreamChunk,
} from "@deepseek-ai/dsh-llm";
import { SessionId } from "@deepseek-ai/dsh-session";
import {
  createAgentMemoryService,
  localIsoDate,
} from "../src/agent.ts";
import {
  createMockHost,
  type MemoryMockHost,
  type MockReply,
} from "./fixtures/mock-host.ts";

const reminderKind = "kongming-memory-v1:reminder";
const frozen = "原有事实：青竹\n";
const saveTool = "kongming_memory_save";
const explicitReminderPrompt = [
  "请判断是否需要记录长期记忆，需要时调用 kongming_memory_save 追加，寒暄、天气等琐事不记录。",
  "原始记忆文件：{{originalMemoryPath}}",
  "冻结记忆文件：{{frozenMemoryPath}}",
].join("\n");

/** 单条纯文本回复脚本，模拟模型直接给出结论。 */
function textReply(text: string): StreamChunk[] {
  return [
    { type: "block-start", index: 0, blockType: "text" },
    { type: "text-delta", index: 0, text },
    { type: "block-end", index: 0, block: { type: "text", text } },
    { type: "finish", reason: { kind: "stop" } },
  ];
}

/** 单次工具调用回复脚本；参数整体 JSON 编码后按增量下发。 */
function toolReply(name: string, args: unknown, suffix: string): StreamChunk[] {
  const id = ToolCallId(`memory-tool-${suffix}`);
  const value = JSON.stringify(args);
  return [
    { type: "block-start", index: 0, blockType: "tool-call" },
    { type: "tool-call-delta", index: 0, id, name, argumentsDelta: value },
    {
      type: "block-end",
      index: 0,
      block: { type: "tool-call", id, name, arguments: value },
    },
    { type: "finish", reason: { kind: "tool-calls" } },
  ];
}

/** 取第一份收尾提醒的完整文本；提醒缺失时直接失败。 */
function reminderText(host: MemoryMockHost): string {
  const reminder = host.agent.session
    .snapshotEvents()
    .find(
      (e) => e.type === "user/message" && e.data.source.kind === reminderKind,
    );
  assert.ok(reminder?.type === "user/message");
  return (
    reminder.data.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n") ?? ""
  );
}

/** 统计指定会话内带错误标记的工具结果，默认检查孔明会话。 */
function errorResults(host: MemoryMockHost, session = host.agent.session) {
  return session
    .snapshotEvents()
    .filter((e) => e.type === "tool/result" && e.data.message.isError);
}

/** 发送一条用户消息并等待本轮任务收敛。 */
async function send(host: MemoryMockHost, text = "请完成任务") {
  host.agent.followup(
    createUserMessage({
      content: [{ type: "text", text }],
      source: { kind: "user" },
    }),
  );
  await host.agent.whenIdle();
}

/** 建立带真实提醒文案与文件工具的私有宿主；任务结束回收临时目录。 */
async function fixture(
  replies: readonly MockReply[],
  task: (host: MemoryMockHost) => Promise<void>,
) {
  const root = await mkdtemp(join(tmpdir(), "memory-tool-"));
  const projectDir = root;
  const home = join(root, "home");
  let host;
  try {
    await mkdir(join(home, ".kongming"), { recursive: true });
    await writeFile(join(home, ".kongming/MEMORY.md"), frozen);
    await writeFile(join(home, ".kongming/MEMORY.frozen.md"), frozen);
    host = await createMockHost({
      home,
      projectDir,
      replies,
      reminderPrompt: explicitReminderPrompt,
      fileTools: true,
    });
    await task(host);
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
}

await test("T01 / reminder_guides_tool_append：收尾提醒含工具名，模型经保存工具追加且冻结不变", async () => {
  await fixture(
    [
      textReply("任务已完成"),
      toolReply(saveTool, { content: "新偏好：先列验收标准" }, "save"),
      textReply("已保存偏好"),
    ],
    async (host) => {
      await send(host, "以后先列验收标准");
      // 工具成功路径不产生任何错误回执。
      assert.equal(errorResults(host).length, 0);
      // 默认文案必须写明工具名和取舍标准（天气类琐事不记录）。
      const reminder = reminderText(host);
      assert.ok(reminder.includes(saveTool));
      assert.ok(reminder.includes("天气"));
      // 条目以换行追加到原始文件末尾，冻结文件保持不变。
      assert.equal(
        await readFile(host.files.original, "utf8"),
        frozen + "新偏好：先列验收标准\n",
      );
      assert.equal(await readFile(host.files.frozen, "utf8"), frozen);
    },
  );
});

await test("T02 / blank_entry_rejected：空白条目返回工具错误，原始文件保持原样", async () => {
  await fixture(
    [
      textReply("任务已完成"),
      toolReply(saveTool, { content: "   \n\t " }, "blank"),
      textReply("保存失败已说明"),
    ],
    async (host) => {
      await send(host, "记录一件小事");
      // 空白条目被工具拒绝，且不产生任何文件改动。
      assert.equal(errorResults(host).length, 1);
      assert.equal(await readFile(host.files.original, "utf8"), frozen);
      assert.equal(await readFile(host.files.frozen, "utf8"), frozen);
    },
  );
});

await test("T03 / separator_and_serialized：无结尾换行补分隔，并发追加按入队顺序落盘", async () => {
  await fixture([textReply("直接完成")], async (host) => {
    // 直接改写原始文件，模拟外部遗留的无结尾换行状态。
    await writeFile(host.files.original, "既有事实没有结尾换行");
    await assert.rejects(host.memory.appendOriginal("  "));
    // 两个并发追加经服务队列按入队顺序串行落盘。
    await Promise.all([
      host.memory.appendOriginal("第一条"),
      host.memory.appendOriginal("第二条"),
    ]);
    assert.equal(
      await readFile(host.files.original, "utf8"),
      "既有事实没有结尾换行\n第一条\n第二条\n",
    );
    assert.equal(await readFile(host.files.frozen, "utf8"), frozen);
  });
});

await test("T04 / ordinary_agent_cannot_save：普通 Agent 调用同名工具失败且文件不变", async () => {
  await fixture(
    [
      textReply("任务已完成"),
      textReply("本轮无需记录"),
      toolReply(saveTool, { content: "越权条目" }, "foreign"),
      textReply("普通会话结束"),
    ],
    async (host) => {
      await send(host, "做点事");
      // 普通 Agent 与工具不在同一作用域，同名调用必然失败。
      const ordinary = await host.createAgent(SessionId("ordinary-tool-test"));
      ordinary.followup(
        createUserMessage({
          content: [{ type: "text", text: "普通问题" }],
          source: { kind: "user" },
        }),
      );
      await ordinary.whenIdle();
      assert.equal(errorResults(host, ordinary.session).length, 1);
      assert.equal(await readFile(host.files.original, "utf8"), frozen);
    },
  );
});

await test("T05 / markdown_sections_and_auto_date：按四分区只增不减插入并自动为计划与阻塞补日期", async () => {
  const { formatSectionEntry, insertIntoSection, localIsoDate } =
    await import("../src/index.ts");
  assert.equal(
    formatSectionEntry(
      "禁用 highspeed 档",
      "long_term_preferences",
      "2026-12-01",
    ),
    "- 禁用 highspeed 档",
  );
  assert.equal(
    formatSectionEntry(
      "计划补 minimax eval",
      "plans_and_blockers",
      "2026-12-01",
    ),
    "- [2026-12-01] 计划补 minimax eval",
  );
  assert.equal(
    formatSectionEntry(
      "- [2026-11-28] 已有日期不重复加",
      "plans_and_blockers",
      "2026-12-01",
    ),
    "- [2026-11-28] 已有日期不重复加",
  );
  assert.throws(() => formatSectionEntry("-   ", "user_profile"));

  const initialDoc = [
    "## 长期偏好与约束",
    "- 旧长期规则",
    "",
    "## 计划与阻塞",
    "- [2026-11-30] 旧计划",
    "",
  ].join("\n");
  const insertedExisting = insertIntoSection(
    initialDoc,
    "long_term_preferences",
    "- 新长期规则",
  );
  assert.equal(
    insertedExisting,
    [
      "## 长期偏好与约束",
      "- 旧长期规则",
      "- 新长期规则",
      "",
      "## 计划与阻塞",
      "- [2026-11-30] 旧计划",
      "",
    ].join("\n"),
  );
  const insertedMissing = insertIntoSection(
    insertedExisting,
    "user_profile",
    "- 喜欢大白话沟通",
  );
  assert.ok(
    insertedMissing.includes("## 用户性格与沟通风格\n- 喜欢大白话沟通\n"),
  );

  await fixture(
    [
      textReply("收到，这就记进计划分区"),
      toolReply(
        saveTool,
        {
          content: "计划给 big-rts 补行为树",
          section: "plans_and_blockers",
        },
        "plan-sec",
      ),
      textReply("完成第一轮"),
      textReply("测试已移除的短期偏好分区"),
      toolReply(
        saveTool,
        {
          content: "本周暂时多用 flash 跑评测",
          section: "short_term_preferences",
        },
        "removed-sec",
      ),
      textReply("非法分区已报错"),
    ],
    async (host) => {
      await writeFile(host.files.original, initialDoc);
      await send(host, "记住我计划给 big-rts 补行为树");
      await send(host, "尝试写入短期偏好分区");

      assert.equal(errorResults(host).length, 1);
      const saved = await readFile(host.files.original, "utf8");
      const today = localIsoDate();
      assert.ok(saved.includes("- 旧长期规则"));
      assert.ok(saved.includes("- [2026-11-30] 旧计划"));
      assert.ok(
        saved.includes(
          `## 计划与阻塞\n- [2026-11-30] 旧计划\n- [${today}] 计划给 big-rts 补行为树`,
        ),
      );
      assert.equal(saved.includes("## 短期偏好"), false);
    },
  );
});

await test("B1：两个独立记忆服务并发写入同一 MEMORY.md，两笔成功且均保留落盘", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kmh-mem-b1-"));
  const files = {
    original: join(dir, "MEMORY.md"),
    frozen: join(dir, "MEMORY.frozen.md"),
  };
  const serviceA = createAgentMemoryService(files);
  const serviceB = createAgentMemoryService(files);
  try {
    await serviceA.initialize();
    for (let i = 0; i < 5; i += 1) {
      await Promise.all([
        serviceA.appendOriginal(
          `偏好记录-${i}`,
          undefined,
          "long_term_preferences",
        ),
        serviceB.appendOriginal(`项目记录-${i}`, undefined, "active_projects"),
      ]);
    }
    const content = await readFile(files.original, "utf8");
    for (let i = 0; i < 5; i += 1) {
      assert.ok(content.includes(`偏好记录-${i}`));
      assert.ok(content.includes(`项目记录-${i}`));
    }

    // 覆盖独占锁等待重试、陈旧锁自动清理与信号取消分支
    const lockPath = join(dir, ".memory.lock");
    await writeFile(lockPath, "");
    setTimeout(() => {
      void rm(lockPath, { force: true });
    }, 25);
    await serviceA.appendOriginal(
      "锁释放后写入",
      undefined,
      "long_term_preferences",
    );
    assert.ok((await readFile(files.original, "utf8")).includes("锁释放后写入"));

    await writeFile(lockPath, "");
    const staleDate = new Date(Date.now() - 60_000);
    await utimes(lockPath, staleDate, staleDate);
    await serviceA.appendOriginal(
      "陈旧锁清理后写入",
      undefined,
      "long_term_preferences",
    );
    assert.ok(
      (await readFile(files.original, "utf8")).includes("陈旧锁清理后写入"),
    );

    await writeFile(lockPath, "");
    const ac = new AbortController();
    setTimeout(() => ac.abort(Error("手动取消锁等待")), 15);
    await assert.rejects(
      () =>
        serviceA.appendOriginal(
          "取消写入",
          ac.signal,
          "long_term_preferences",
        ),
      /手动取消锁等待/,
    );
    await rm(lockPath, { force: true });

    // 覆盖无分区 appendOriginal 读取失败与追加失败分支
    const missingFiles = {
      original: join(dir, "missing", "MEMORY.md"),
      frozen: join(dir, "missing", "MEMORY.frozen.md"),
    };
    const missingSvc = createAgentMemoryService(missingFiles);
    try {
      await assert.rejects(
        () => missingSvc.appendOriginal("未初始化条目"),
        /原始记忆读取失败/,
      );
    } finally {
      await missingSvc.close();
    }

    const roDir = await mkdtemp(join(tmpdir(), "kmh-mem-ro-"));
    const roFiles = {
      original: join(roDir, "MEMORY.md"),
      frozen: join(roDir, "MEMORY.frozen.md"),
    };
    const roSvc = createAgentMemoryService(roFiles);
    try {
      await roSvc.initialize();
      await chmod(roFiles.original, 0o400);
      await assert.rejects(
        () => roSvc.appendOriginal("只读文件写入"),
        /原始记忆追加失败/,
      );
    } finally {
      await chmod(roFiles.original, 0o600).catch(() => undefined);
      await roSvc.close();
      await rm(roDir, { recursive: true, force: true });
    }
  } finally {
    await serviceA.close();
    await serviceB.close();
    await rm(dir, { recursive: true, force: true });
  }
});

await test("B5：plans_and_blockers 传入 ## 标题正文时仍作为带日期列表项写入，不破坏分区边界", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kmh-mem-b5-"));
  const files = {
    original: join(dir, "MEMORY.md"),
    frozen: join(dir, "MEMORY.frozen.md"),
  };
  const service = createAgentMemoryService(files);
  try {
    await service.initialize();
    await service.appendOriginal("## 本周安排", undefined, "plans_and_blockers");
    await service.appendOriginal("等待部署", undefined, "plans_and_blockers");
    const content = await readFile(files.original, "utf8");
    const today = localIsoDate();
    assert.equal(content.includes("\n## 本周安排\n"), false);
    assert.ok(
      content.includes(
        `## 计划与阻塞\n- [${today}] 本周安排\n- [${today}] 等待部署\n`,
      ),
    );
  } finally {
    await service.close();
    await rm(dir, { recursive: true, force: true });
  }
});
