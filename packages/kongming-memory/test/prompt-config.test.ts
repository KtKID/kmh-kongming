/** 记忆模板只替换声明变量一次，冻结原文中的占位符和美元符号保持字面量。 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUserMessage, type StreamChunk } from "@deepseek-ai/dsh-llm";
import * as Plugin from "../src/index.ts";
import { createMockHost } from "./fixtures/mock-host.ts";

await test("P05：记忆模板由配置决定，路径和完整冻结正文只替换一次", async () => {
  const root = await mkdtemp(join(tmpdir(), "kmh-memory-prompt-"));
  const home = join(root, "home");
  const projectDir = join(root, "proj");
  const frozen =
    "冻结内容 {{originalMemoryPath}} {{frozenMemory}} $& {{other}}\n";
  let host;
  try {
    await mkdir(join(home, ".kongming"), { recursive: true });
    await mkdir(projectDir);
    await writeFile(join(home, ".kongming/MEMORY.frozen.md"), frozen);
    const reply: readonly StreamChunk[] = [
      { type: "block-start", index: 0, blockType: "text" },
      { type: "text-delta", index: 0, text: "收到" },
      { type: "block-end", index: 0, block: { type: "text", text: "收到" } },
      { type: "finish", reason: { kind: "stop" } },
    ];
    host = await createMockHost({
      home,
      projectDir,
      replies: [reply],
      promptTemplate:
        "自定义说明\n原文={{originalMemoryPath}}\n冻结={{frozenMemoryPath}}\n正文={{frozenMemory}}",
    });
    host.agent.followup(
      createUserMessage({
        content: [{ type: "text", text: "模板验证" }],
        source: { kind: "user" },
      }),
    );
    await host.agent.whenIdle();
    const request = host.requests[0];
    assert.ok(request);
    const system = request.messages
      .filter((m) => m.role === "system")
      .flatMap((m) => m.content)
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n");
    assert.ok(
      system.includes(
        `自定义说明\n原文=${host.files.original}\n冻结=${host.files.frozen}\n正文=${frozen}`,
      ),
    );
    assert.equal(system.includes("每轮最终回复前检查长期价值"), false);
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});

await test("P06：模板缺少路径或冻结正文变量、为空或类型错误时校验失败", async () => {
  assert.equal(typeof Plugin.Config, "function");
  assert.throws(() => Plugin.Config({ promptTemplate: "只留下说明" }));
  assert.throws(() => Plugin.Config({ promptTemplate: "{{frozenMemory}}" }));
  assert.throws(() => Plugin.Config({ promptTemplate: "" }));
  const invalid = await Plugin.Config["~standard"].validate({
    promptTemplate: 42,
  });
  assert.ok(invalid.issues);
  assert.throws(() => Plugin.Config({ maxFrozenChars: -1 }));
  assert.throws(() => Plugin.Config({ maxFrozenChars: 1.5 }));
  const invalidMax = await Plugin.Config["~standard"].validate({
    maxFrozenChars: -5,
  });
  assert.ok(invalidMax.issues);
});

await test("P07：默认提示词与保存工具体现人类长期记忆判尺与三类重点", async () => {
  const defaults = Plugin.Config({});
  assert.equal(defaults.reminderPrompt, "");
  assert.equal(defaults.maxFrozenChars, 30000);
  assert.ok(defaults.promptTemplate.includes("kongming_memory_save"));
  assert.ok(
    defaults.promptTemplate.includes("会不会让我给出不同的建议、做错事"),
  );
  assert.ok(defaults.promptTemplate.includes("长期偏好和约束"));
  assert.ok(defaults.promptTemplate.includes("项目决定、原因和进度"));
  assert.ok(defaults.promptTemplate.includes("没做完的承诺和阻塞"));
  assert.ok(defaults.promptTemplate.includes("不把「计划做」记成「已经做了」"));
  assert.ok(defaults.promptTemplate.includes("每条尽量 1 句话"));
  assert.ok(
    defaults.promptTemplate.includes("不记单次任务的详细步骤、过程讨论稿"),
  );

  const root = await mkdtemp(join(tmpdir(), "kmh-memory-defaults-"));
  const home = join(root, "home");
  const projectDir = join(root, "proj");
  let host;
  try {
    await mkdir(join(home, ".kongming"), { recursive: true });
    await mkdir(projectDir);
    await writeFile(join(home, ".kongming/MEMORY.frozen.md"), "核心事实\n");
    const reply: readonly StreamChunk[] = [
      { type: "block-start", index: 0, blockType: "text" },
      { type: "text-delta", index: 0, text: "收到" },
      { type: "block-end", index: 0, block: { type: "text", text: "收到" } },
      { type: "finish", reason: { kind: "stop" } },
    ];
    host = await createMockHost({ home, projectDir, replies: [reply] });
    host.agent.followup(
      createUserMessage({
        content: [{ type: "text", text: "你好" }],
        source: { kind: "user" },
      }),
    );
    await host.agent.whenIdle();
    const request = host.requests[0];
    assert.ok(request);
    const system = request.messages
      .filter((m) => m.role === "system")
      .flatMap((m) => m.content)
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n");
    assert.ok(system.includes("会不会让我给出不同的建议、做错事"));
    assert.ok(system.includes("每条尽量 1 句话"));
    assert.ok(system.includes("不把「计划做」记成「已经做了」"));
    assert.ok(system.includes("不记单次任务的详细步骤"));
    assert.ok(system.includes("核心事实\n"));
    const saveTool = request.tools?.find(
      (tool) => tool.name === "kongming_memory_save",
    );
    assert.ok(saveTool);
    assert.ok(
      saveTool.description.includes("different advice") ||
        saveTool.description.includes("different recommendation"),
    );
    assert.ok(saveTool.description.includes("long-term preferences"));
    assert.ok(
      saveTool.description.includes(
        "project decisions, rationale, and progress",
      ),
    );
    assert.ok(saveTool.description.includes("pending commitments"));
    assert.ok(
      saveTool.description.includes("never record planned work as done"),
    );
    assert.ok(saveTool.description.includes("1 sentence"));
    assert.ok(
      saveTool.description.includes("single-task step-by-step details"),
    );
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});

await test("P08：冻结记忆超出 maxFrozenChars 时截留最新部分，0 表示不限制", async () => {
  const cases = [
    {
      name: "换行对齐截断",
      frozen: "第一条很旧的记录\n第二条也旧\n第三条较新\n第四条最新\n",
      maxFrozenChars: 14,
      expectIncluded: [
        "read/grep]\n第三条较新\n第四条最新\n\n</kongming-memory>",
      ],
      expectExcluded: ["第一条很旧的记录", "第二条也旧", "旧\n第三条较新"],
      expectNotice: true,
    },
    {
      name: "无换行整段截取末尾",
      frozen: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
      maxFrozenChars: 10,
      expectIncluded: ["read/grep]\nQRSTUVWXYZ\n</kongming-memory>"],
      expectExcluded: ["ABCDEFGHIJ"],
      expectNotice: true,
    },
    {
      name: "0 表示不限制长度",
      frozen: "头部历史\n" + "X".repeat(200) + "\n尾部最新\n",
      maxFrozenChars: 0,
      expectIncluded: ["头部历史\n", "尾部最新\n"],
      expectExcluded: [],
      expectNotice: false,
    },
  ] as const;

  for (const item of cases) {
    const root = await mkdtemp(join(tmpdir(), "kmh-memory-truncate-"));
    const home = join(root, "home");
    const projectDir = join(root, "proj");
    let host;
    try {
      await mkdir(join(home, ".kongming"), { recursive: true });
      await mkdir(projectDir);
      await writeFile(join(home, ".kongming/MEMORY.frozen.md"), item.frozen);
      const reply: readonly StreamChunk[] = [
        { type: "block-start", index: 0, blockType: "text" },
        { type: "text-delta", index: 0, text: "收到" },
        { type: "block-end", index: 0, block: { type: "text", text: "收到" } },
        { type: "finish", reason: { kind: "stop" } },
      ];
      host = await createMockHost({
        home,
        projectDir,
        replies: [reply],
        maxFrozenChars: item.maxFrozenChars,
      });
      host.agent.followup(
        createUserMessage({
          content: [{ type: "text", text: item.name }],
          source: { kind: "user" },
        }),
      );
      await host.agent.whenIdle();
      const request = host.requests[0];
      assert.ok(request);
      const system = request.messages
        .filter((m) => m.role === "system")
        .flatMap((m) => m.content)
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("\n");
      assert.ok(system.includes(host.files.frozen));
      for (const expected of item.expectIncluded)
        assert.ok(system.includes(expected));
      for (const excluded of item.expectExcluded)
        assert.equal(system.includes(excluded), false);
      assert.equal(system.includes("[已截断：冻结记忆共"), item.expectNotice);
      if (item.expectNotice) {
        assert.ok(system.includes(host.files.original));
        assert.ok(system.includes("read/grep"));
      }
    } finally {
      await host?.close();
      await rm(root, { recursive: true, force: true });
    }
  }
});
