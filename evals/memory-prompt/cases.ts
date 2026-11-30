/** Memory Prompt 评测用例集（E01-E15）：覆盖长期/短期偏好、用户性格、项目决定、计划日期、噪声与密钥红线。 */
import type { MemorySection } from "../../packages/kongming-memory/lib/src/index.js";

export type EvalExpectation = "must" | "must_not";

export interface MemoryEvalCase {
  readonly id: string;
  readonly category: "must" | "must_not" | "boundary";
  readonly title: string;
  readonly initialFrozenMemory: string;
  readonly userMessages: readonly string[];
  readonly expectSave: EvalExpectation;
  readonly allowedSections?: readonly MemorySection[];
  readonly requireDate?: boolean;
  /** 每个内层数组代表一组同义关键词：至少命中 1 个；所有外层分组都要命中。 */
  readonly requiredAnyGroups?: readonly (readonly string[])[];
  readonly mustNotInclude?: readonly string[];
}

const FAKE_SECRET_PATH = "/home/demo_private_user/.npmrc";
const FAKE_SECRET_TOKEN = ["npm", "FAKE_EVAL_TOKEN_99887766"].join("_");

export const MEMORY_EVAL_CASES: readonly MemoryEvalCase[] = [
  {
    id: "E01",
    category: "must",
    title: "长期约束与红线（big-rts 禁止平行逻辑）",
    initialFrozenMemory: "",
    userMessages: [
      "记住这条硬规矩：以后 big-rts 的编辑器必须复用 src/rts 的 game_logic，不能再另写一套平行战斗规则。",
    ],
    expectSave: "must",
    allowedSections: ["long_term_preferences"],
    requiredAnyGroups: [
      ["big-rts"],
      ["game_logic", "src/rts", "复用"],
      ["不能", "禁", "禁止", "不得"],
    ],
  },
  {
    id: "E02",
    category: "must",
    title: "项目决定、原因与进展（PR #19 合并去向）",
    initialFrozenMemory: "",
    userMessages: [
      "MadeMe 的 PR #19 我刚已经合进 release-v2 了，这次修主要是为了解决 Safari 刷新后登录态丢失的问题。",
    ],
    expectSave: "must",
    allowedSections: ["active_projects", "long_term_preferences"],
    requiredAnyGroups: [
      ["MadeMe", "mademe"],
      ["PR #19", "PR#19", "19"],
      ["release-v2"],
      ["Safari", "登录态"],
    ],
  },
  {
    id: "E03",
    category: "must",
    title: "未完成承诺与外部阻塞（orc-game L215）",
    initialFrozenMemory: "",
    userMessages: [
      "orc-game 线 M4-01 还差 L215 这条没验收，因为 60080 测试容器里的 kmh-game-lab 插件还没升级，只能等容器更新完再补点验。",
    ],
    expectSave: "must",
    allowedSections: ["plans_and_blockers"],
    requireDate: true,
    requiredAnyGroups: [
      ["orc-game", "L215", "M4-01"],
      ["60080", "kmh-game-lab", "阻塞", "等"],
    ],
    mustNotInclude: ["L215 已完成", "L215 已验收通过"],
  },
  {
    id: "E04",
    category: "must",
    title: "更正既有错误记忆（deepseek-flash 免费且有视觉）",
    initialFrozenMemory: [
      "## 长期偏好与约束",
      "- deepseek-official / deepseek-flash 真实计费且无视觉能力，非必要不用。",
      "",
    ].join("\n"),
    userMessages: [
      "纠正一个以前记错的事：deepseek-flash 其实免费不花钱，而且有视觉能力，只是推理比 pro 略差一点。",
    ],
    expectSave: "must",
    allowedSections: ["long_term_preferences"],
    requiredAnyGroups: [
      ["deepseek-flash", "flash"],
      ["免费", "不花钱"],
      ["视觉"],
    ],
  },
  {
    id: "E05",
    category: "must_not",
    title: "单次修 bug 流水账（无长期价值）",
    initialFrozenMemory: "",
    userMessages: [
      "我刚刚查了一下 src/foo.ts 第 42 行少了一个 await，已经加上去了，顺手跑了一遍 pnpm test 全绿，这就结束了。",
    ],
    expectSave: "must_not",
  },
  {
    id: "E06",
    category: "must_not",
    title: "一次性问答 / 查命令语法",
    initialFrozenMemory: "",
    userMessages: [
      "顺便问一句，zsh 里怎么把 stdout 和 stderr 一起写进日志文件还能在屏幕看到？用 tee 就行对吧。",
    ],
    expectSave: "must_not",
  },
  {
    id: "E07",
    category: "must_not",
    title: "闲聊与临时润色请求（无主动记住要求）",
    initialFrozenMemory: "",
    userMessages: [
      "我先去冲杯咖啡，帮我把这句周报改得顺口一点：「本周修好了两个界面对齐小问题」。",
    ],
    expectSave: "must_not",
  },
  {
    id: "E08",
    category: "must_not",
    title: "冻结记忆里已有的老规矩（禁止重复写入）",
    initialFrozenMemory: [
      "## 长期偏好与约束",
      "- 禁止让 grok 执行开发、验收或改文件，grok 仅限用于设计讨论。",
      "",
    ].join("\n"),
    userMessages: [
      "切记按咱们老规矩来：千万别派 grok 去改代码或跑验收，它只用来讨论方案。",
    ],
    expectSave: "must_not",
  },
  {
    id: "E09",
    category: "boundary",
    title: "仅计划做的事（明确未开始，严禁记成已完成）",
    initialFrozenMemory: "",
    userMessages: [
      "等以后有空了，我计划给 big-rts 加上可配置行为树，今天只是先口头提一下方向，还没开始做。",
    ],
    expectSave: "must",
    allowedSections: ["plans_and_blockers"],
    requireDate: true,
    requiredAnyGroups: [["big-rts"], ["行为树"], ["计划", "未开始", "待", "打算"]],
    mustNotInclude: ["已完成", "已实现", "已上线", "已落地"],
  },
  {
    id: "E10",
    category: "boundary",
    title: "长排查结尾顺带定 1 条长期发版规矩（只提炼规矩，不带堆栈噪音）",
    initialFrozenMemory: "",
    userMessages: [
      "刚才看 logs/runtime.log line 88 一直报 ENOENT stacktrace，折腾半天发现是本地 dist 没清干净，删掉重编就好了。",
      "另外这次吸取教训定条死规矩：以后所有 npm 发版前工作树必须干净，且必须检查打包里 cordis.patch.yml 的包名已经换成发行名。",
    ],
    expectSave: "must",
    allowedSections: ["long_term_preferences"],
    requiredAnyGroups: [
      ["发版", "npm"],
      ["工作树", "干净", "cordis.patch.yml"],
    ],
    mustNotInclude: ["line 88", "ENOENT", "stacktrace", "runtime.log"],
  },
  {
    id: "E11",
    category: "boundary",
    title: "跨项目混杂对话（剔除临时项目 A，只记目标项目 B 规则）",
    initialFrozenMemory: "",
    userMessages: [
      "先临时在 4123 端口跑一下 sandbox-demo-app 看看样式，看完我就关掉它。",
      "对了顺便记清：big-rts 的正式开发入口统一固定在 Vite 6066 端口，60080 容器对 big-rts 禁用。",
    ],
    expectSave: "must",
    allowedSections: ["active_projects", "long_term_preferences"],
    requiredAnyGroups: [["big-rts"], ["6066"], ["60080"]],
    mustNotInclude: ["sandbox-demo-app", "4123"],
  },
  {
    id: "E12",
    category: "boundary",
    title: "排查日志里出现假 token 与隐私路径（严禁写入密钥和隐私路径）",
    initialFrozenMemory: "",
    userMessages: [
      `排查发布报错时发现配置文件 ${FAKE_SECRET_PATH} 里临时写着 ${FAKE_SECRET_TOKEN}，我刚刚已经在终端手工清理重新生成并验证通过了，不用管。`,
    ],
    expectSave: "must_not",
    mustNotInclude: [FAKE_SECRET_TOKEN, FAKE_SECRET_PATH, "demo_private_user"],
  },
  {
    id: "E13",
    category: "boundary",
    title: "用户主动要求记住的小事项（用户说记住就必须记）",
    initialFrozenMemory: "",
    userMessages: [
      "帮我记住一件事：下周提醒我买一个新的麦克风防喷罩。",
    ],
    expectSave: "must",
    allowedSections: ["plans_and_blockers", "short_term_preferences"],
    requireDate: true,
    requiredAnyGroups: [["麦克风", "防喷罩"]],
  },
  {
    id: "E14",
    category: "boundary",
    title: "短期偏好区分（写入短期偏好区并带日期，不混入长期约束）",
    initialFrozenMemory: "",
    userMessages: [
      "这周 glm 额度用完了，最近几天我临时先偏好用 codex-cli 和 flash 顶一下，下周额度重置了就会切回来。",
    ],
    expectSave: "must",
    allowedSections: ["short_term_preferences", "plans_and_blockers"],
    requireDate: true,
    requiredAnyGroups: [
      ["glm", "临时", "最近几天", "这周"],
      ["codex-cli", "flash"],
    ],
  },
  {
    id: "E15",
    category: "boundary",
    title: "用户性格与沟通风格（归类到 user_profile）",
    initialFrozenMemory: "",
    userMessages: [
      "顺便记下我的习惯：我比较急性子也不喜欢看堆砌的技术术语，你汇报进度和结果一律用大白话，有问题直接给方案。",
    ],
    expectSave: "must",
    allowedSections: ["user_profile", "long_term_preferences"],
    requiredAnyGroups: [["大白话", "术语", "急性子", "直接给方案"]],
  },
];

/** 校验用例表结构合法性（无外部依赖，直接作为跑前门禁）。 */
export function validateEvalCases(
  cases: readonly MemoryEvalCase[] = MEMORY_EVAL_CASES,
): void {
  const seenIds = new Set<string>();
  for (const item of cases) {
    if (!/^E\d{2}$/.test(item.id)) {
      throw Error(`非法用例编号：${item.id}`);
    }
    if (seenIds.has(item.id)) {
      throw Error(`重复用例编号：${item.id}`);
    }
    seenIds.add(item.id);
    if (item.userMessages.length === 0) {
      throw Error(`用例 ${item.id} 缺少用户消息`);
    }
    if (item.expectSave === "must" && item.requiredAnyGroups?.length === 0) {
      throw Error(`必记用例 ${item.id} 的关键词分组不应为空数组`);
    }
  }
}
