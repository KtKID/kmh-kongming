# Memory Prompt 评测集（`evals/memory-prompt`）

用来用真实插件装配结果检验不同模型面对记忆规则时的实际判断：**该记的有没有记、该分区的有没有分对、该带日期的有没有带、不该记的琐事与流水账有没有管住嘴**。

## 为什么拆成 `inspect` + `replay` 两步

- `inspect`：拉起真实的 `@kmh/kongming-memory-v1` + DSH `Agent`，把每道题真正拼出来的系统提示词、`kongming_memory_save` 工具定义与对话导出到 `runs/<run_id>/prompts.json`（只导出上下文，不暴露评分标准）。
- 任意待测模型（`hydrogen/flash`、`codex-cli`、`minimax` 等）盲读 `prompts.json` 决定是否调用 `kongming_memory_save` 及传参，写进 `decisions.json`。
- `replay`：把模型决策喂回真实插件的 `kongming_memory_save` 执行落盘，按硬规则打分并输出 `runs/<run_id>/summary.json` 与 `report.md`。

这样既不用在仓库里硬接外部模型密钥，又能保证评测跑在真实插件提示词、Schema 校验和分区写盘逻辑上。

## 15 道题目覆盖什么

- **必须记（`E01–E04`）**：长期红线、项目决定与原因、未完成阻塞、更正旧记忆。
- **绝不能记（`E05–E08`）**：单次修 bug 流水账、一次性问答、闲聊润色、冻结里已有老规矩。
- **易记歪边界（`E09–E15`）**：仅计划未开工（禁写已完成）、长排查结尾一句规矩、跨项目混杂、含假 token/隐私路径、**用户主动说必须记（`E13`）**、**短期偏好区分并带日期（`E14`）**、**用户性格与沟通风格（`E15`）**。

## 本地常用命令

```bash
# 1. 跑评分器与真实插件端到端冒烟测试
node --test evals/memory-prompt/scorer.test.ts

# 2. 导出某次评测的真实提示词（例如对比 codex-cli 或 minimax 前先执行）
node evals/memory-prompt/runner.ts --mode inspect --run-id my-model-run

# 3. 拿到模型的 decisions.json 后回放落盘并出中文报告
node evals/memory-prompt/runner.ts --mode replay --run-id my-model-run \
  --decisions evals/memory-prompt/runs/my-model-run/decisions.json --model codex-cli
```
