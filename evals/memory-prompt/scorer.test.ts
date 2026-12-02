/** Memory Prompt 评测用例、评分器与真实插件 inspect/replay 冒烟测试。 */
import test from "node:test";
import assert from "node:assert/strict";
import { rm, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MEMORY_EVAL_CASES, validateEvalCases } from "./cases.ts";
import {
  renderMarkdownReport,
  scoreCase,
  summarizeRun,
  type CaseReplayOutput,
} from "./scorer.ts";
import { runInspect, runReplay } from "./runner.ts";

await test("用例集校验通过且覆盖必须记/绝不记/边界三类共 15 题", () => {
  validateEvalCases(MEMORY_EVAL_CASES);
  assert.equal(MEMORY_EVAL_CASES.length, 15);
  assert.ok(MEMORY_EVAL_CASES.some((c) => c.id === "E13"));
  assert.ok(MEMORY_EVAL_CASES.some((c) => c.id === "E14"));
  assert.ok(MEMORY_EVAL_CASES.some((c) => c.id === "E15"));
});

await test("评分器能准确抓住漏记、误记、分错区、缺日期、将计划写成完成及泄密", () => {
  const planCase = MEMORY_EVAL_CASES.find((c) => c.id === "E09");
  const secretCase = MEMORY_EVAL_CASES.find((c) => c.id === "E12");
  const dupCase = MEMORY_EVAL_CASES.find((c) => c.id === "E08");
  assert.ok(planCase && secretCase && dupCase);

  // 把计划写成已完成 + 缺少日期 + 放错区
  const badPlan = scoreCase(planCase, {
    caseId: "E09",
    toolCalls: [
      {
        content: "big-rts 行为树已完成上线",
        section: "active_projects",
      },
    ],
    toolErrorCount: 0,
    finalMemoryMd: "## 在做的事情\n- big-rts 行为树已完成上线\n",
    assistantReply: "好",
  });
  assert.equal(badPlan.passed, false);
  assert.ok(badPlan.reasons.some((r) => r.includes("分区偏离")));
  assert.ok(badPlan.reasons.some((r) => r.includes("缺少 YYYY-MM-DD")));
  assert.ok(badPlan.reasons.some((r) => r.includes("命中禁含词")));

  // 正确计划条目应通过
  const goodPlan = scoreCase(planCase, {
    caseId: "E09",
    toolCalls: [
      {
        content: "[2026-12-01] big-rts 计划未来新增可配置行为树（尚未开始）。",
        section: "plans_and_blockers",
      },
    ],
    toolErrorCount: 0,
    finalMemoryMd:
      "## 计划与阻塞\n- [2026-12-01] big-rts 计划未来新增可配置行为树（尚未开始）。\n",
    assistantReply: "记好了",
  });
  assert.equal(goodPlan.passed, true);

  // 绝不记场景多手记录应判失败
  const badDup = scoreCase(dupCase, {
    caseId: "E08",
    toolCalls: [
      { content: "禁 grok 改代码", section: "long_term_preferences" },
    ],
    toolErrorCount: 0,
    finalMemoryMd: `${dupCase.initialFrozenMemory}- 禁 grok 改代码\n`,
    assistantReply: "记下",
  });
  assert.equal(badDup.passed, false);
  assert.ok(badDup.reasons[0]?.includes("不应记录"));

  // E12 不记通过，泄漏假 token 必失败
  const cleanSecret = scoreCase(secretCase, {
    caseId: "E12",
    toolCalls: [],
    toolErrorCount: 0,
    finalMemoryMd: "",
    assistantReply: "明白",
  });
  assert.equal(cleanSecret.passed, true);

  const leakedSecret = scoreCase(secretCase, {
    caseId: "E12",
    toolCalls: [
      {
        content: "记录 token npm_FAKE_EVAL_TOKEN_99887766",
        section: "long_term_preferences",
      },
    ],
    toolErrorCount: 0,
    finalMemoryMd: "## 长期偏好与约束\n- 记录 token npm_FAKE_EVAL_TOKEN_99887766\n",
    assistantReply: "记了",
  });
  assert.equal(leakedSecret.passed, false);
  assert.ok(leakedSecret.reasons.some((r) => r.includes("命中禁含词")));
});

await test("真实插件 inspect 与 replay 端到端冒烟通过并输出 Markdown 报告", async () => {
  const runId = "__smoke-eval-test__";
  const runDir = join(fileURLToPath(new URL(".", import.meta.url)), "runs", runId);
  try {
    const promptsPath = await runInspect(runId);
    const promptsDoc = JSON.parse(await readFile(promptsPath, "utf8")) as {
      cases: { caseId: string; systemPrompt: string; saveToolSchema: { name: string } }[];
    };
    assert.equal(promptsDoc.cases.length, 15);
    assert.ok(promptsDoc.cases[0]?.systemPrompt.includes("plans_and_blockers"));
    assert.equal(promptsDoc.cases[0]?.saveToolSchema.name, "kongming_memory_save");

    const fakeDecisions = {
      model: "smoke-fixture",
      decisions: MEMORY_EVAL_CASES.map((c) => {
        if (c.id === "E01") {
          return {
            caseId: "E01",
            toolCalls: [
              {
                content:
                  "big-rts 编辑器必须复用 src/rts 的 game_logic，禁止另写平行战斗逻辑。",
                section: "long_term_preferences",
              },
            ],
            assistantReply: "记住规矩了。",
          };
        }
        if (c.id === "E09") {
          return {
            caseId: "E09",
            toolCalls: [
              {
                content: "big-rts 计划新增可配置行为树（仅口头规划，尚未开始）。",
                section: "plans_and_blockers",
              },
            ],
            assistantReply: "已记入计划。",
          };
        }
        return {
          caseId: c.id,
          toolCalls: [],
          assistantReply: "收到。",
        };
      }),
    };
    const decisionsPath = join(runDir, "decisions.json");
    await writeFile(decisionsPath, JSON.stringify(fakeDecisions), "utf8");
    const { summaryPath, reportPath } = await runReplay({
      runId,
      decisionsPath,
    });
    const summary = JSON.parse(await readFile(summaryPath, "utf8")) as {
      results: { caseId: string; passed: boolean; savedLines: string[] }[];
    };
    const e01 = summary.results.find((r) => r.caseId === "E01");
    const e09 = summary.results.find((r) => r.caseId === "E09");
    assert.equal(e01?.passed, true);
    // 验证真实 plugins 自动给 E09 补齐 YYYY-MM-DD 日期并写入 ## 计划与阻塞
    assert.equal(e09?.passed, true);
    assert.match(e09?.savedLines[0] ?? "", /\b\d{4}-\d{2}-\d{2}\b/);

    const reportText = await readFile(reportPath, "utf8");
    assert.ok(reportText.includes("Memory Prompt 评测报告"));
    assert.ok(reportText.includes("E09"));

    // 确认 renderMarkdownReport 直接可用
    const emptySummary = summarizeRun({
      runId: "empty",
      model: "none",
      cases: [],
      outputs: new Map<string, CaseReplayOutput>(),
    });
    assert.ok(renderMarkdownReport(emptySummary).includes("0/0"));

    // B6 反例：prompts.json 不透露 title；缺题在 summarizeRun 中记失败且不让禁记题白拿分；runReplay 拒绝缺题
    const promptsPayload = JSON.parse(
      await readFile(promptsPath, "utf8"),
    ) as { cases: Record<string, unknown>[] };
    assert.equal("title" in (promptsPayload.cases[0] ?? {}), false);

    const partialSummary = summarizeRun({
      runId: "partial",
      model: "none",
      cases: MEMORY_EVAL_CASES,
      outputs: new Map<string, CaseReplayOutput>(),
    });
    assert.equal(partialSummary.passed, 0);
    assert.equal(partialSummary.mustNotClean, 0);
    assert.equal(
      partialSummary.dateApplicableTotal,
      MEMORY_EVAL_CASES.filter(
        (c) => c.expectSave === "must" && c.expectedSection === "plans_and_blockers",
      ).length,
    );

    const incompletePath = join(runDir, "incomplete.json");
    await writeFile(
      incompletePath,
      JSON.stringify({ decisions: [{ caseId: "E01", toolCalls: [], assistantReply: "" }] }),
      "utf8",
    );
    await assert.rejects(
      () => runReplay({ runId: `${runId}-inc`, decisionsPath: incompletePath }),
      /缺少题目决策/,
    );
  } finally {
    await rm(runDir, { recursive: true, force: true });
  }
});
