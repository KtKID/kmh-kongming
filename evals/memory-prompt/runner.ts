/** Memory Prompt 评测执行器：从真实插件导出系统提示词与工具定义（inspect），并将模型决策回放落盘打分（replay）。 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  captureMemoryPromptFixture,
  replayMemoryDecisions,
} from "../../packages/kongming-memory/test/fixtures/eval-host.ts";
import { MEMORY_EVAL_CASES, validateEvalCases } from "./cases.ts";
import {
  renderMarkdownReport,
  summarizeRun,
  type CaseReplayOutput,
  type ModelToolCallDecision,
} from "./scorer.ts";

export interface RawCaseDecision {
  readonly caseId: string;
  readonly toolCalls: readonly ModelToolCallDecision[];
  readonly assistantReply: string;
}

export interface RunDecisionsPayload {
  readonly model?: string;
  readonly decisions: readonly RawCaseDecision[];
}

function evalRoot(): string {
  return fileURLToPath(new URL(".", import.meta.url));
}

function parseArgs(argv: readonly string[]): {
  readonly mode: "inspect" | "replay";
  readonly runId: string;
  readonly decisionsPath?: string;
  readonly model?: string;
} {
  let mode: "inspect" | "replay" | undefined;
  let runId: string | undefined;
  let decisionsPath: string | undefined;
  let model: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const next = argv[i + 1];
    if (key === "--mode" && (next === "inspect" || next === "replay")) {
      mode = next;
      i += 1;
    } else if (key === "--run-id" && next) {
      runId = next;
      i += 1;
    } else if (key === "--decisions" && next) {
      decisionsPath = next;
      i += 1;
    } else if (key === "--model" && next) {
      model = next;
      i += 1;
    }
  }
  if (!mode || !runId) {
    throw Error(
      "用法：node evals/memory-prompt/runner.ts --mode inspect|replay --run-id <id> [--decisions <path>] [--model <name>]",
    );
  }
  if (mode === "replay" && !decisionsPath) {
    throw Error("replay 模式必须传入 --decisions <path>");
  }
  return { mode, runId, decisionsPath, model };
}

/** 抓取 15 道真实提示词与工具契约落盘到 runs/<runId>/prompts.json（不含评分预期，供盲测模型读取）。 */
export async function runInspect(runId: string): Promise<string> {
  validateEvalCases();
  const runDir = join(evalRoot(), "runs", runId);
  await mkdir(runDir, { recursive: true });
  const prompts = [];
  for (const item of MEMORY_EVAL_CASES) {
    const captured = await captureMemoryPromptFixture({
      frozenMemory: item.initialFrozenMemory,
      userMessages: item.userMessages,
    });
    prompts.push({
      caseId: item.id,
      systemPrompt: captured.systemPrompt,
      saveToolSchema: captured.saveToolSchema,
      userMessages: item.userMessages,
    });
  }
  const outPath = join(runDir, "prompts.json");
  await writeFile(
    outPath,
    `${JSON.stringify({ runId, generatedAt: new Date().toISOString(), cases: prompts }, null, 2)}\n`,
    "utf8",
  );
  return outPath;
}

function parseDecisionsFile(rawText: string): RunDecisionsPayload {
  const parsed: unknown = JSON.parse(rawText);
  if (
    typeof parsed === "object" &&
    parsed !== null &&
    Array.isArray((parsed as { decisions?: unknown }).decisions)
  ) {
    return parsed as RunDecisionsPayload;
  }
  if (Array.isArray(parsed)) {
    return { decisions: parsed as readonly RawCaseDecision[] };
  }
  throw Error("decisions.json 格式必须为数组或 { model?, decisions: [...] }");
}

/** 将模型给出的工具调用逐题经真实 Agent 与 kongming_memory_save 回放落盘，并生成评分报告。 */
export async function runReplay(options: {
  readonly runId: string;
  readonly decisionsPath: string;
  readonly model?: string;
}): Promise<{ readonly summaryPath: string; readonly reportPath: string }> {
  validateEvalCases();
  const raw = await readFile(resolve(options.decisionsPath), "utf8");
  const payload = parseDecisionsFile(raw);
  const modelName = options.model ?? payload.model ?? "unknown";
  const expectedIds = new Set(MEMORY_EVAL_CASES.map((c) => c.id));
  const decisionMap = new Map<string, RawCaseDecision>();
  for (const d of payload.decisions) {
    if (!expectedIds.has(d.caseId)) {
      throw Error(`decisions.json 包含未知题号：${d.caseId}`);
    }
    if (decisionMap.has(d.caseId)) {
      throw Error(`decisions.json 包含重复题号：${d.caseId}`);
    }
    decisionMap.set(d.caseId, d);
  }
  const missingIds = MEMORY_EVAL_CASES.filter((c) => !decisionMap.has(c.id)).map(
    (c) => c.id,
  );
  if (missingIds.length > 0) {
    throw Error(`decisions.json 缺少题目决策：${missingIds.join(", ")}`);
  }
  const replayOutputs = new Map<string, CaseReplayOutput>();

  for (const item of MEMORY_EVAL_CASES) {
    const decision = decisionMap.get(item.id)!;
    const res = await replayMemoryDecisions({
      initialMemory: item.initialFrozenMemory,
      userMessages: item.userMessages,
      toolCalls: decision.toolCalls,
      assistantReply: decision.assistantReply,
    });
    replayOutputs.set(item.id, {
      caseId: item.id,
      toolCalls: decision.toolCalls,
      toolErrorCount: res.toolErrorCount,
      finalMemoryMd: res.finalMemoryMd,
      assistantReply: decision.assistantReply,
    });
  }

  const summary = summarizeRun({
    runId: options.runId,
    model: modelName,
    cases: MEMORY_EVAL_CASES,
    outputs: replayOutputs,
  });
  const runDir = join(evalRoot(), "runs", options.runId);
  await mkdir(runDir, { recursive: true });
  const summaryPath = join(runDir, "summary.json");
  const reportPath = join(runDir, "report.md");
  await mkdir(dirname(summaryPath), { recursive: true });
  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  await writeFile(reportPath, renderMarkdownReport(summary), "utf8");
  return { summaryPath, reportPath };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const args = parseArgs(process.argv.slice(2));
  if (args.mode === "inspect") {
    const outPath = await runInspect(args.runId);
    console.log(JSON.stringify({ mode: "inspect", runId: args.runId, outPath }));
  } else {
    const res = await runReplay({
      runId: args.runId,
      decisionsPath: args.decisionsPath ?? "",
      model: args.model,
    });
    console.log(JSON.stringify({ mode: "replay", runId: args.runId, ...res }));
  }
}
