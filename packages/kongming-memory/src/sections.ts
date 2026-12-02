/** 记忆 Markdown 分区定义与只增不减插入逻辑：按长期偏好、性格、事项与计划分类并自动为计划补日期。 */

export const MEMORY_SECTIONS = {
  long_term_preferences: { heading: "## 长期偏好与约束", requireDate: false },
  user_profile: { heading: "## 用户性格与沟通风格", requireDate: false },
  active_projects: { heading: "## 在做的事情", requireDate: false },
  plans_and_blockers: { heading: "## 计划与阻塞", requireDate: true },
} as const;

export type MemorySection = keyof typeof MEMORY_SECTIONS;

export const MEMORY_SECTION_KEYS: readonly MemorySection[] = [
  "long_term_preferences",
  "user_profile",
  "active_projects",
  "plans_and_blockers",
];

/** 判断字符串是否为受支持的记忆分区键。 */
export function isMemorySection(value: string): value is MemorySection {
  return Object.hasOwn(MEMORY_SECTIONS, value);
}

/** 返回本地时区的 YYYY-MM-DD 日期字符串。 */
export function localIsoDate(now = new Date()): string {
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** 校验非空条目、补齐列表前缀，并在计划与阻塞分区缺少 YYYY-MM-DD 时自动补记录日期。 */
export function formatSectionEntry(
  content: string,
  section: MemorySection,
  today = localIsoDate(),
): string {
  const singleLine = content.replace(/\r?\n+/g, " ").trim();
  if (singleLine.length === 0) throw Error("记忆条目不能为空");
  const spec = MEMORY_SECTIONS[section];
  const bareBullet = singleLine === "-" || singleLine === "*";
  const hasBullet = /^[-*] /.test(singleLine);
  const bullet = hasBullet ? singleLine.slice(0, 2) : "- ";
  const rawBody = bareBullet
    ? ""
    : (hasBullet ? singleLine.slice(2) : singleLine).trim();
  // 分区写入禁止直接作为 Markdown 标题落盘，剥离前导 # 以保持分区结构与补日期逻辑完整。
  const body = rawBody.replace(/^#+\s*/, "").trim();
  if (body.length === 0) throw Error("记忆条目不能为空");
  const hasDate = /\b\d{4}-\d{2}-\d{2}\b/.test(body);
  const datedBody = spec.requireDate && !hasDate ? `[${today}] ${body}` : body;
  return `${bullet}${datedBody}`;
}

/** 将格式化后的条目按只增不减方式插入指定 Markdown 分区末尾；分区不存在时在文末新建分区。 */
export function insertIntoSection(
  existing: string,
  section: MemorySection,
  formattedEntry: string,
): string {
  const { heading } = MEMORY_SECTIONS[section];
  if (existing.trim().length === 0) {
    return `${heading}\n${formattedEntry}\n`;
  }
  const normalized = existing.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines.at(-1) === "") lines.pop();

  const headingIndex = lines.findIndex((line) => line.trim() === heading);
  if (headingIndex === -1) {
    const out = [...lines];
    if (out.at(-1)?.trim() !== "") out.push("");
    out.push(heading, formattedEntry);
    return `${out.join("\n")}\n`;
  }

  let nextHeading = lines.length;
  for (let i = headingIndex + 1; i < lines.length; i += 1) {
    const candidate = lines[i];
    if (candidate !== undefined && /^##\s+/.test(candidate.trimStart())) {
      nextHeading = i;
      break;
    }
  }

  let lastNonEmpty = headingIndex;
  for (let i = headingIndex + 1; i < nextHeading; i += 1) {
    const line = lines[i];
    if (line !== undefined && line.trim().length > 0) {
      lastNonEmpty = i;
    }
  }

  const out = [...lines];
  out.splice(lastNonEmpty + 1, 0, formattedEntry);
  if (
    nextHeading < lines.length &&
    lastNonEmpty + 2 < out.length &&
    out[lastNonEmpty + 2]?.trim() !== ""
  ) {
    out.splice(lastNonEmpty + 2, 0, "");
  }
  return `${out.join("\n")}\n`;
}
