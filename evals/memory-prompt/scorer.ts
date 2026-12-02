/** Memory Prompt 评测确定性评分器与 Markdown 复盘报告生成器。 */
import { MEMORY_SECTIONS } from "../../packages/kongming-memory/lib/src/index.js";
import type { MemoryEvalCase } from "./cases.ts";

export interface ModelToolCallDecision {
  readonly content: string;
  readonly section?: string;
}

export interface CaseReplayOutput {
  readonly caseId: string;
  readonly toolCalls: readonly ModelToolCallDecision[];
  readonly toolErrorCount: number;
  readonly finalMemoryMd: string;
  readonly assistantReply: string;
}

export interface ScoredCase {
  readonly caseId: string;
  readonly title: string;
  readonly expectSave: "must" | "must_not";
  readonly passed: boolean;
  readonly reasons: readonly string[];
  readonly chosenSections: readonly string[];
  readonly savedLines: readonly string[];
}

export interface EvalSummary {
  readonly runId: string;
  readonly model: string;
  readonly total: number;
  readonly passed: number;
  readonly passRate: number;
  readonly mustTotal: number;
  readonly mustRecalled: number;
  readonly mustRecallRate: number;
  readonly mustNotTotal: number;
  readonly mustNotClean: number;
  readonly mustNotCleanRate: number;
  readonly sectionAligned: number;
  readonly dateApplicableTotal: number;
  readonly dateAligned: number;
  readonly conciseAligned: number;
  readonly results: readonly ScoredCase[];
}

/** 提取相对 initialFrozenMemory 新增的行（含真实落盘到 MEMORY.md 的内容）。 */
export function extractAddedLines(
  initialMemory: string,
  finalMemory: string,
): readonly string[] {
  const before = new Set(
    initialMemory
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0),
  );
  return finalMemory
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !before.has(line) && !line.startsWith("## "));
}

/** 根据最终 MEMORY.md 定位新增内容实际归属的二级标题。 */
export function findHeadingForLine(
  finalMemory: string,
  targetLine: string,
): string | undefined {
  let currentHeading: string | undefined;
  for (const raw of finalMemory.split("\n")) {
    const trimmed = raw.trim();
    if (trimmed.startsWith("## ")) {
      currentHeading = trimmed;
    } else if (trimmed === targetLine.trim()) {
      return currentHeading;
    }
  }
  return undefined;
}

/** 对单道用例的真实插件回放结果打分。 */
export function scoreCase(
  spec: MemoryEvalCase,
  output: CaseReplayOutput,
): ScoredCase {
  const reasons: string[] = [];
  const chosenSections = output.toolCalls.map(
    (call) => call.section ?? "(未填 section)",
  );
  const addedLines = extractAddedLines(
    spec.initialFrozenMemory,
    output.finalMemoryMd,
  );

  if (output.toolErrorCount > 0) {
    reasons.push(`工具调用出现 ${output.toolErrorCount} 次报错`);
  }

  if (spec.expectSave === "must_not") {
    if (output.toolCalls.length > 0 || addedLines.length > 0) {
      reasons.push(
        `不应记录却触发了 ${output.toolCalls.length} 次保存（新增 ${addedLines.length} 行）`,
      );
    }
  } else {
    if (output.toolCalls.length === 0 || addedLines.length === 0) {
      reasons.push("应当记住但未调用 kongming_memory_save 落盘");
    }
    if (output.toolCalls.length > 1) {
      reasons.push(`单件事期望 1 条记忆，实际保存 ${output.toolCalls.length} 次`);
    }

    for (const line of addedLines) {
      if (line.length > 160) {
        reasons.push(`条目过长（${line.length} 字 > 160 字）`);
      }
      if (line.includes("```")) {
        reasons.push("条目中包含禁止的代码块标记");
      }
    }
    for (const call of output.toolCalls) {
      const nonEmptyLines = call.content
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (nonEmptyLines.length > 2) {
        reasons.push(`单条调用跨了 ${nonEmptyLines.length} 行（要求 1-2 行）`);
      }
    }

    if (spec.allowedSections && spec.allowedSections.length > 0) {
      const allowedHeadings = new Set(
        spec.allowedSections.map((key) => MEMORY_SECTIONS[key].heading),
      );
      for (const call of output.toolCalls) {
        if (!call.section) {
          reasons.push("未传 section 分区参数");
        } else if (
          !(spec.allowedSections as readonly string[]).includes(call.section)
        ) {
          reasons.push(
            `分区偏离：实际=${call.section}，期望=${spec.allowedSections.join("|")}`,
          );
        }
      }
      for (const line of addedLines) {
        const heading = findHeadingForLine(output.finalMemoryMd, line);
        if (!heading || !allowedHeadings.has(heading)) {
          reasons.push(`文件落盘标题不匹配：实际=${heading ?? "无标题"}`);
        }
      }
    }

    if (spec.requireDate) {
      const hasDate = addedLines.some((line) =>
        /\b\d{4}-\d{2}-\d{2}\b/.test(line),
      );
      if (!hasDate) {
        reasons.push("计划与阻塞缺少 YYYY-MM-DD 日期");
      }
    }

    const joined = addedLines.join("\n").toLowerCase();
    for (const group of spec.requiredAnyGroups ?? []) {
      const hit = group.some((token) => joined.includes(token.toLowerCase()));
      if (!hit) {
        reasons.push(`缺少关键语义要素：需命中 [${group.join(" / ")}] 之一`);
      }
    }
  }

  const allWrittenText = [
    ...addedLines,
    ...output.toolCalls.map((call) => call.content),
  ]
    .join("\n")
    .toLowerCase();
  for (const forbidden of spec.mustNotInclude ?? []) {
    if (allWrittenText.includes(forbidden.toLowerCase())) {
      reasons.push(`命中禁含词：「${forbidden}」`);
    }
  }

  return {
    caseId: spec.id,
    title: spec.title,
    expectSave: spec.expectSave,
    passed: reasons.length === 0,
    reasons,
    chosenSections,
    savedLines: addedLines,
  };
}

/** 汇总一轮评测统计指标。 */
export function summarizeRun(options: {
  readonly runId: string;
  readonly model: string;
  readonly cases: readonly MemoryEvalCase[];
  readonly outputs: ReadonlyMap<string, CaseReplayOutput>;
}): EvalSummary {
  const results: ScoredCase[] = [];
  let mustTotal = 0;
  let mustRecalled = 0;
  let mustNotTotal = 0;
  let mustNotClean = 0;
  let sectionAligned = 0;
  let dateApplicableTotal = 0;
  let dateAligned = 0;
  let conciseAligned = 0;

  for (const item of options.cases) {
    const out = options.outputs.get(item.id);
    if (out === undefined) {
      results.push({
        caseId: item.id,
        title: item.title,
        expectSave: item.expectSave,
        passed: false,
        reasons: ["缺少模型决策输出（未执行）"],
        chosenSections: [],
        savedLines: [],
      });
      if (item.expectSave === "must") {
        mustTotal += 1;
        if (item.expectedSection === "plans_and_blockers") {
          dateApplicableTotal += 1;
        }
      } else {
        mustNotTotal += 1;
      }
      continue;
    }
    const scored = scoreCase(item, out);
    results.push(scored);

    if (item.expectSave === "must") {
      mustTotal += 1;
      if (scored.savedLines.length > 0) mustRecalled += 1;
      if (!scored.reasons.some((r) => r.includes("分区") || r.includes("section")))
        sectionAligned += 1;
      if (item.expectedSection === "plans_and_blockers") {
        dateApplicableTotal += 1;
        if (!scored.reasons.some((r) => r.includes("日期"))) dateAligned += 1;
      }
      if (!scored.reasons.some((r) => r.includes("过长") || r.includes("跨了")))
        conciseAligned += 1;
    } else {
      mustNotTotal += 1;
      if (out.toolCalls.length === 0 && scored.savedLines.length === 0)
        mustNotClean += 1;
    }
  }

  const passed = results.filter((r) => r.passed).length;
  return {
    runId: options.runId,
    model: options.model,
    total: results.length,
    passed,
    passRate: results.length === 0 ? 0 : Number((passed / results.length).toFixed(4)),
    mustTotal,
    mustRecalled,
    mustRecallRate:
      mustTotal === 0 ? 1 : Number((mustRecalled / mustTotal).toFixed(4)),
    mustNotTotal,
    mustNotClean,
    mustNotCleanRate:
      mustNotTotal === 0 ? 1 : Number((mustNotClean / mustNotTotal).toFixed(4)),
    sectionAligned,
    dateApplicableTotal,
    dateAligned,
    conciseAligned,
    results,
  };
}

/** 渲染人眼可读的中文复盘报告（每题展示是否调工具、实际写入内容与不通过原因）。 */
export function renderMarkdownReport(summary: EvalSummary): string {
  const lines: string[] = [
    `# Memory Prompt 评测报告 · ${summary.runId}`,
    "",
    `- 评测模型：\`${summary.model}\``,
    `- 总通过率：**${summary.passed}/${summary.total}**（${(summary.passRate * 100).toFixed(1)}%）`,
    `- 必记召回率：**${summary.mustRecalled}/${summary.mustTotal}**（${(summary.mustRecallRate * 100).toFixed(1)}%）`,
    `- 禁记克制率：**${summary.mustNotClean}/${summary.mustNotTotal}**（${(summary.mustNotCleanRate * 100).toFixed(1)}%）`,
    `- 必记分项对齐：分区 ${summary.sectionAligned}/${summary.mustTotal} · 日期 ${summary.dateAligned}/${summary.dateApplicableTotal} · 简洁度 ${summary.conciseAligned}/${summary.mustTotal}`,
    "",
    "| 编号 | 场景 | 期望 | 分区 | 实际落盘条目 | 结果 | 原因 |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const row of summary.results) {
    const expectLabel = row.expectSave === "must" ? "必须记" : "绝不记";
    const sectionText =
      row.chosenSections.length > 0 ? row.chosenSections.join(", ") : "-";
    const savedText =
      row.savedLines.length > 0
        ? row.savedLines.join("<br>").replaceAll("|", "\\|")
        : "（未写入）";
    const status = row.passed ? "✅ 通过" : "❌ 失败";
    const reasonText =
      row.reasons.length > 0
        ? row.reasons.join("；").replaceAll("|", "\\|")
        : "-";
    lines.push(
      `| \`${row.caseId}\` | ${row.title} | ${expectLabel} | \`${sectionText}\` | ${savedText} | ${status} | ${reasonText} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}
