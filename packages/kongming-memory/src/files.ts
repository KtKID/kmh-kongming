/** 记忆文件：准备时按需独占或重发完整快照，刷新通过同目录临时文件原子替换。 */
import { randomUUID } from "node:crypto";
import {
  access,
  link,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import {
  formatSectionEntry,
  insertIntoSection,
  type MemorySection,
} from "./sections.ts";
import type { MemoryFiles } from "./types.ts";

/** 按原始记忆路径串行化同进程内的并发写操作，避免多服务实例互相覆盖。 */
const pathWriteQueues = new Map<string, Promise<void>>();
const LOCK_RETRY_MS = 10;
const LOCK_STALE_MS = 30_000;

async function delayWithSignal(
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolvePromise();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      rejectPromise(signal?.reason ?? Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** 结合进程内路径队列与同目录独占锁文件保护读写改全过程。 */
async function withFileWriteLock<T>(
  files: MemoryFiles,
  signal: AbortSignal | undefined,
  action: () => Promise<T>,
): Promise<T> {
  const key = resolve(files.original);
  const previous = pathWriteQueues.get(key) ?? Promise.resolve();
  let releaseQueue!: () => void;
  const current = new Promise<void>((resolveQueue) => {
    releaseQueue = resolveQueue;
  });
  const chained = previous.catch(() => undefined).then(() => current);
  pathWriteQueues.set(key, chained);

  await previous.catch(() => undefined);
  try {
    signal?.throwIfAborted();
    const dir = dirname(key);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const lockPath = join(dir, ".memory.lock");
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    while (handle === undefined) {
      signal?.throwIfAborted();
      try {
        handle = await open(lockPath, "wx", 0o600);
      } catch (error) {
        if (!hasCode(error, "EEXIST")) throw error;
        try {
          const info = await stat(lockPath);
          if (Date.now() - info.mtimeMs > LOCK_STALE_MS) {
            await rm(lockPath, { force: true });
            continue;
          }
        } catch (statError) {
          if (hasCode(statError, "ENOENT")) continue;
        }
        await delayWithSignal(LOCK_RETRY_MS, signal);
      }
    }
    try {
      return await action();
    } finally {
      await handle.close().catch(() => undefined);
      await rm(lockPath, { force: true }).catch(() => undefined);
    }
  } finally {
    releaseQueue();
    if (pathWriteQueues.get(key) === chained) pathWriteQueues.delete(key);
  }
}

/** @returns 指定文件系统错误码是否匹配；其他错误由调用者继续传播。 */
function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

/** @param home - 服务实例的绝对 home。 @returns 两份固定文件的完整路径。 @throws home 为相对路径时失败。 */
export function resolveMemoryFiles(home: string): MemoryFiles {
  if (!isAbsolute(home)) throw Error("记忆 home 需要绝对路径");
  return resolveDirectoryMemoryFiles(join(home, ".kongming"));
}

/** @param directory - Agent 记忆目录。 @returns 两份既定文件路径。相对路径抛错。 */
export function resolveDirectoryMemoryFiles(directory: string): MemoryFiles {
  if (!isAbsolute(directory)) throw Error("记忆目录需要绝对路径");
  return {
    original: join(directory, "MEMORY.md"),
    frozen: join(directory, "MEMORY.frozen.md"),
  };
}

/** 首次补齐空原始文件；冻结缺失时独占发布，已有时原始非空即完整重发、原始为空保留既有冻结；文件故障保留已有内容并传播。 */
export async function initializeMemoryFiles(
  files: MemoryFiles,
  signal?: AbortSignal,
): Promise<void> {
  await withFileWriteLock(files, signal, async () => {
    signal?.throwIfAborted();
    await mkdir(dirname(files.original), { recursive: true, mode: 0o700 });
    try {
      await writeFile(files.original, "", { flag: "wx", mode: 0o600, signal });
    } catch (error) {
      if (!hasCode(error, "EEXIST")) throw error;
    }
    let initial = false;
    try {
      await access(files.frozen);
    } catch (error) {
      if (!hasCode(error, "ENOENT")) throw error;
      initial = true;
    }
    if (!initial && (await stat(files.original)).size === 0) return;
    await publish(files, initial, signal);
  });
}

/** 将一条非空白条目追加到原始文件末尾或指定 Markdown 分区；不提供任何覆盖或删除已有条目入口。 */
export async function appendOriginalFile(
  files: MemoryFiles,
  content: string,
  signal?: AbortSignal,
  options?: { readonly section?: MemorySection; readonly today?: string },
): Promise<void> {
  await withFileWriteLock(files, signal, async () => {
    signal?.throwIfAborted();
    const section = options?.section;
    if (section === undefined) {
      const entry = content.trim();
      if (entry.length === 0) throw Error("记忆条目不能为空");
      let separator = "";
      try {
        const existing = await readFile(files.original, {
          encoding: "utf8",
          signal,
        });
        if (existing.length > 0 && !existing.endsWith("\n")) separator = "\n";
      } catch (error) {
        throw Error(`原始记忆读取失败 ${files.original}：${String(error)}`, {
          cause: error,
        });
      }
      try {
        // 追加旗标让 writeFile 承担 appendFile 语义，同时保留信号取消支持。
        await writeFile(files.original, `${separator}${entry}\n`, {
          flag: "a",
          mode: 0o600,
          signal,
        });
      } catch (error) {
        throw Error(`原始记忆追加失败 ${files.original}：${String(error)}`, {
          cause: error,
        });
      }
      return;
    }

    const formattedEntry = formatSectionEntry(content, section, options?.today);
    let existing: string;
    try {
      existing = await readFile(files.original, {
        encoding: "utf8",
        signal,
      });
    } catch (error) {
      throw Error(`原始记忆读取失败 ${files.original}：${String(error)}`, {
        cause: error,
      });
    }
    const nextContent = insertIntoSection(existing, section, formattedEntry);
    const temporary = join(
      dirname(files.original),
      `.memory-orig-${randomUUID()}.tmp`,
    );
    try {
      await writeFile(temporary, nextContent, {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600,
        signal,
      });
      signal?.throwIfAborted();
      await rename(temporary, files.original);
    } catch (error) {
      throw Error(`原始记忆追加失败 ${files.original}：${String(error)}`, {
        cause: error,
      });
    } finally {
      await rm(temporary, { force: true });
    }
  });
}

/** @returns 当前冻结文件完整 UTF-8 正文。 @throws 读取失败时附完整路径，文件保持原样。 */
export async function readFrozenFile(
  files: MemoryFiles,
  signal?: AbortSignal,
): Promise<string> {
  try {
    return await readFile(files.frozen, { encoding: "utf8", signal });
  } catch (error) {
    throw Error(`冻结记忆读取失败 ${files.frozen}：${String(error)}`, {
      cause: error,
    });
  }
}

/** 将本次读取的完整原始字节发布为冻结版本；读取、写入或发布失败均保留完整旧冻结并传播。 */
export async function replaceFrozenFile(
  files: MemoryFiles,
  signal?: AbortSignal,
): Promise<void> {
  await withFileWriteLock(files, signal, () => publish(files, false, signal));
}

/** 同目录临时文件完整写入后发布；首次使用独占 link，刷新使用 rename，最后清理临时路径。 */
async function publish(
  files: MemoryFiles,
  initial: boolean,
  signal?: AbortSignal,
): Promise<void> {
  const temporary = join(dirname(files.frozen), `.memory-${randomUUID()}.tmp`);
  try {
    const bytes = await readFile(files.original, { signal });
    await writeFile(temporary, bytes, { flag: "wx", mode: 0o600, signal });
    signal?.throwIfAborted();
    if (initial) {
      try {
        await link(temporary, files.frozen);
      } catch (error) {
        if (!hasCode(error, "EEXIST")) throw error;
      }
    } else {
      await rename(temporary, files.frozen);
    }
  } catch (error) {
    throw Error(
      `冻结记忆发布失败 ${files.original} → ${files.frozen}：${String(error)}`,
      { cause: error },
    );
  } finally {
    await rm(temporary, { force: true });
  }
}
