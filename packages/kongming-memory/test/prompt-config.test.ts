/** 记忆模板只替换声明变量一次，冻结原文中的占位符和美元符号保持字面量。 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUserMessage, type StreamChunk } from "@deepseek-ai/dsh-llm";
import * as Plugin from "../src/index.ts";
import { formatFrozenMemory } from "../src/prompt.ts";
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

await test("P07：默认提示词与保存工具体现人类长期记忆判尺、主动必记、四分区与禁短期偏好规则", async () => {
  const defaults = Plugin.Config({});
  assert.equal(defaults.reminderPrompt, "");
  assert.equal(defaults.maxFrozenChars, 30000);
  assert.ok(defaults.promptTemplate.includes("kongming_memory_save"));
  assert.ok(defaults.promptTemplate.includes("用户明确要求记住的内容"));
  assert.ok(
    defaults.promptTemplate.includes("会不会让我给出不同的建议、做错事"),
  );
  assert.ok(defaults.promptTemplate.includes("long_term_preferences"));
  assert.equal(
    defaults.promptTemplate.includes("short_term_preferences"),
    false,
  );
  assert.ok(defaults.promptTemplate.includes("不记短期/临时偏好"));
  assert.ok(defaults.promptTemplate.includes("user_profile"));
  assert.ok(defaults.promptTemplate.includes("active_projects"));
  assert.ok(defaults.promptTemplate.includes("plans_and_blockers"));
  assert.ok(defaults.promptTemplate.includes("严禁写入密钥、token"));
  assert.ok(
    defaults.promptTemplate.includes("严禁把「计划做」记成「已经做了」"),
  );
  assert.ok(defaults.promptTemplate.includes("每条尽量 1 句话"));
  assert.ok(
    defaults.promptTemplate.includes("单次任务的排查/修复步骤、过程讨论稿"),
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
    assert.ok(system.includes("用户明确要求记住的内容"));
    assert.ok(system.includes("会不会让我给出不同的建议、做错事"));
    assert.ok(system.includes("每条尽量 1 句话"));
    assert.equal(system.includes("short_term_preferences"), false);
    assert.ok(system.includes("不记短期/临时偏好"));
    assert.ok(system.includes("plans_and_blockers"));
    assert.ok(system.includes("严禁把「计划做」记成「已经做了」"));
    assert.ok(system.includes("单次任务的排查/修复步骤"));
    assert.ok(system.includes("核心事实\n"));
    const saveTool = request.tools?.find(
      (tool) => tool.name === "kongming_memory_save",
    );
    assert.ok(saveTool);
    assert.ok(saveTool.description.includes("MUST save it"));
    assert.ok(saveTool.description.includes("different advice"));
    assert.ok(saveTool.description.includes("long_term_preferences"));
    assert.equal(
      saveTool.description.includes("short_term_preferences"),
      false,
    );
    assert.ok(
      saveTool.description.includes("temporary/short-term preferences"),
    );
    assert.ok(saveTool.description.includes("user_profile"));
    assert.ok(saveTool.description.includes("active_projects"));
    assert.ok(saveTool.description.includes("plans_and_blockers"));
    assert.ok(
      saveTool.description.includes("never record planned work as done"),
    );
    assert.ok(saveTool.description.includes("1 sentence"));
    assert.ok(
      saveTool.description.includes("single-task step-by-step details"),
    );
    assert.ok(saveTool.description.includes("secrets/tokens"));
    assert.deepEqual(
      (
        saveTool.parameters as {
          properties?: Record<string, { enum?: string[] }>;
        }
      ).properties?.section?.enum,
      [
        "long_term_preferences",
        "user_profile",
        "active_projects",
        "plans_and_blockers",
      ],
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

await test("B3：超限截断时优先保留前面分区刚保存的新偏好与所属标题，不被末尾旧计划挤掉", () => {
  const files = {
    original: "/tmp/b3/MEMORY.md",
    frozen: "/tmp/b3/MEMORY.frozen.md",
  };
  const frozen = [
    "## 长期偏好与约束",
    "- 早期规则一二三四五六七八九十",
    "- 刚记住的新偏好",
    "",
    "## 计划与阻塞",
    "- [2026-11-01] 很早以前的计划记录一二三四五六七八九十",
    "- [2026-11-02] 另一个旧计划记录",
    "",
  ].join("\n");
  const rendered = formatFrozenMemory(frozen, 65, files);
  assert.ok(rendered.includes("[已截断：冻结记忆共"));
  assert.ok(rendered.includes("## 长期偏好与约束"));
  assert.ok(rendered.includes("- 刚记住的新偏好"));
  assert.equal(rendered.includes("早期规则一二三四五六七八九十"), false);
});

await test("P09：默认记忆注入提示词以 #以下是你的记忆内容 开头", async () => {
  const root = await mkdtemp(join(tmpdir(), "kmh-memory-header-"));
  const home = join(root, "home");
  const projectDir = join(root, "proj");
  let host;
  try {
    await mkdir(join(home, ".kongming"), { recursive: true });
    await mkdir(projectDir);
    await writeFile(join(home, ".kongming/MEMORY.frozen.md"), "测试记忆内容\n");
    host = await createMockHost({
      home,
      projectDir,
      replies: [
        [
          { type: "block-start", index: 0, blockType: "text" },
          { type: "text-delta", index: 0, text: "好" },
          { type: "block-end", index: 0, block: { type: "text", text: "好" } },
          { type: "finish", reason: { kind: "stop" } },
        ],
      ],
    });
    host.agent.followup(
      createUserMessage({
        content: [{ type: "text", text: "hi" }],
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
    assert.ok(system.includes("#以下是你的记忆内容\n原始记忆文件："));
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});
