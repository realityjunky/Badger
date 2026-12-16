import { AsyncLocalStorage } from "node:async_hooks";
import { execFile, spawn } from "node:child_process";
import { promises as fs, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { existsSync } from "node:fs";
import { promisify } from "node:util";

/** How long output may stay open after the adapter itself has exited. */
const OUTPUT_GRACE_MILLISECONDS = 1_000;

export interface EvaluationSandbox {
  tempDirectory: string;
  timeLimitMilliseconds: number;
  childTimeLimitMilliseconds: number;
  /** Separate wall time for isolated cases that replay all prerequisites. */
  checkerTimeLimitMilliseconds?: number;
  checkerBudgetMilliseconds?: number;
  memoryLimitBytes: number;
  outputLimitBytes: number;
}
interface Context {
  sandbox?: EvaluationSandbox;
  deadline: number;
  onProgress?: (phase: string) => void | Promise<void>;
}
const context = new AsyncLocalStorage<Context>();
const ordinaryExecFile = promisify(execFile);
export async function withCertificationContext<T>(
  sandbox: EvaluationSandbox | undefined,
  onProgress: Context["onProgress"],
  action: () => Promise<T>,
): Promise<T> {
  if (sandbox) {
    if (process.platform !== "linux")
      throw new Error(
        "Evaluation sandbox requires Linux process-tree memory accounting",
      );
    if (
      !path.isAbsolute(sandbox.tempDirectory) ||
      !Object.entries(sandbox).every(
        ([key, value]) =>
          key === "tempDirectory" ||
          (Number.isSafeInteger(value) && Number(value) > 0),
      )
    )
      throw new Error(
        "Evaluation sandbox requires an absolute temp directory and positive limits",
      );
    await fs.access("/usr/bin/prlimit");
    await fs.mkdir(sandbox.tempDirectory, { recursive: true, mode: 0o700 });
    const info = await fs.lstat(sandbox.tempDirectory);
    if (!info.isDirectory() || info.isSymbolicLink())
      throw new Error("Evaluation temp directory must be a private directory");
    await fs.chmod(sandbox.tempDirectory, 0o700);
  }
  return context.run(
    {
      sandbox,
      deadline: Date.now() + (sandbox?.timeLimitMilliseconds ?? Infinity),
      onProgress,
    },
    action,
  );
}
export const certificationTemporaryDirectory = () =>
  context.getStore()?.sandbox?.tempDirectory ?? os.tmpdir();
// Explicit service opt-in. Keep custom callers' deadlines and the original
// adapter budget. Charge actual case time to a single bounded allowance.
export async function withCheckerBudget<T>(action: () => Promise<T>) {
  const parent = context.getStore();
  const limits = parent?.sandbox;
  const extra = limits?.checkerBudgetMilliseconds;
  if (!parent || !limits || !extra) return action();
  const start = Date.now();
  if (parent.deadline <= start)
    throw new Error("Evaluation exceeded its total time limit");
  const deadline = start + extra;
  try {
    return await context.run(
      {
        ...parent,
        deadline,
        sandbox: {
          ...limits,
          childTimeLimitMilliseconds:
            limits.checkerTimeLimitMilliseconds ??
            limits.childTimeLimitMilliseconds,
        },
      },
      action,
    );
  } finally {
    parent.deadline += Math.min(extra, Date.now() - start);
  }
}
export function checkerTimeRemaining() {
  const active = context.getStore();
  return Math.min(
    active?.sandbox?.childTimeLimitMilliseconds ?? 15_000,
    (active?.deadline ?? Infinity) - Date.now(),
  );
}
export const certificationProgress = async (phase: string) => {
  await context.getStore()?.onProgress?.(phase);
};

export async function isolatedCheckerCase(
  packageRoot: string,
  runner: string,
  args: string[],
): Promise<{ stdout: string; stderr: string }> {
  const active = context.getStore();
  if (!active?.sandbox) {
    const tempDirectory = await fs.mkdtemp(
      path.join(os.tmpdir(), "badger-checker-case-"),
    );
    try {
      return await withCertificationContext(
        {
          tempDirectory,
          timeLimitMilliseconds: 30_000,
          childTimeLimitMilliseconds: 15_000,
          memoryLimitBytes: 512 * 1024 * 1024,
          outputLimitBytes: 4 * 1024 * 1024,
        },
        active?.onProgress,
        () => isolatedCheckerCase(packageRoot, runner, args),
      );
    } finally {
      await fs.rm(tempDirectory, { recursive: true, force: true });
    }
  }
  const bubblewrap = existsSync("/usr/local/bin/bwrap")
    ? "/usr/local/bin/bwrap"
    : "/usr/bin/bwrap";
  await fs.access(bubblewrap);
  const command = [
    bubblewrap,
    "--unshare-all",
    "--unshare-user",
    "--disable-userns",
    "--die-with-parent",
    "--new-session",
    "--cap-drop",
    "ALL",
    "--clearenv",
    "--setenv",
    "HOME",
    "/tmp",
    "--setenv",
    "TMPDIR",
    "/tmp",
    "--ro-bind",
    "/usr/lib",
    "/usr/lib",
    "--ro-bind-try",
    "/usr/lib64",
    "/usr/lib64",
    "--symlink",
    "usr/lib",
    "/lib",
    "--symlink",
    "usr/lib64",
    "/lib64",
    "--ro-bind",
    process.execPath,
    "/node",
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    "--size",
    "134217728",
    "--tmpfs",
    "/tmp",
    "--ro-bind",
    packageRoot,
    "/package",
    "--chdir",
    "/package",
    "--remount-ro",
    "/",
    "--",
    "/node",
    "--jitless",
    "--permission",
    "--allow-fs-read=*",
    "--allow-fs-write=/tmp",
    "--input-type=module",
    "--eval",
    runner,
    "--",
    ...args,
  ];
  return boundedExec(active, command, {});
}

/** Every actual adapter/fresh-process certification child goes through this boundary. */
export async function certificationExecFile(
  file: string,
  args: string[],
  options: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    timeout?: number;
    maxBuffer?: number;
  } = {},
): Promise<{ stdout: string; stderr: string }> {
  const active = context.getStore();
  const limits = active?.sandbox;
  if (!limits) return ordinaryExecFile(file, args, options);
  if (file !== process.execPath)
    throw new Error("Certification sandbox only runs generated Node adapters");
  return boundedExec(active, [file, "--jitless", ...args], options);
}

async function boundedExec(
  active: Context,
  command: string[],
  options: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    timeout?: number;
    maxBuffer?: number;
  },
): Promise<{ stdout: string; stderr: string }> {
  const limits = active.sandbox!;
  const remaining = active!.deadline - Date.now();
  if (remaining <= 0)
    throw new Error("Evaluation exceeded its total time limit");
  const temporary = await fs.mkdtemp(path.join(limits.tempDirectory, "child-"));
  await fs.chmod(temporary, 0o700);
  try {
    return await new Promise((resolve, reject) => {
      // RLIMIT_DATA also bounds native allocations and is inherited by children.
      // JIT-less Node avoids V8 reserving a large executable CodeRange up front.
      const child = spawn(
        "/usr/bin/prlimit",
        [`--data=${limits.memoryLimitBytes}`, "--core=0", "--", ...command],
        {
          cwd: options.cwd,
          // Callers supply only PATH and explicit synthetic test inputs. No worker
          // credentials, NODE_OPTIONS, proxies, or caller HOME reach an adapter.
          env: {
            ...options.env,
            NODE_OPTIONS: "--jitless",
            HOME: temporary,
            TMPDIR: temporary,
            TMP: temporary,
            TEMP: temporary,
          },
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let stdout = "",
        stderr = "",
        bytes = 0;
      let failure: Error | undefined;
      let closed = false;
      const kill = (error?: Error) => {
        failure ??= error;
        if (!child.pid) return;
        // Snapshot the tree before the group dies: a descendant that left the
        // group is then reparented and no longer reachable from the adapter.
        // Until Node reports the exit, the adapter is unreaped and its PID ours.
        const descendants =
          child.exitCode === null && child.signalCode === null
            ? reachableDescendants(child.pid)
            : [];
        for (const pid of [-child.pid, ...descendants]) {
          try {
            process.kill(pid, "SIGKILL");
          } catch {
            /* Already exited. */
          }
        }
      };
      const timer = setTimeout(
        () => kill(new Error("Certification child exceeded its time limit")),
        Math.min(
          remaining,
          limits.childTimeLimitMilliseconds,
          options.timeout ?? Infinity,
        ),
      );
      let sampling = false;
      const memory = setInterval(() => {
        if (sampling || !child.pid) return;
        sampling = true;
        residentTreeBytes(child.pid)
          .then(
            (bytes) => {
              if (!closed && bytes > limits.memoryLimitBytes)
                kill(
                  new Error(
                    `Certification child process tree exceeded its memory limit (${limits.memoryLimitBytes} bytes)`,
                  ),
                );
            },
            () => {
              if (!closed)
                kill(
                  new Error(
                    "Evaluation sandbox could not account for child memory",
                  ),
                );
            },
          )
          .finally(() => {
            sampling = false;
          });
      }, 10);
      const capture = (stream: "stdout" | "stderr", chunk: Buffer) => {
        bytes += chunk.byteLength;
        if (
          bytes >
          Math.min(limits.outputLimitBytes, options.maxBuffer ?? Infinity)
        )
          kill(new Error("Certification child exceeded its output limit"));
        else if (stream === "stdout") stdout += chunk.toString("utf8");
        else stderr += chunk.toString("utf8");
      };
      child.stdout.on("data", (chunk: Buffer) => capture("stdout", chunk));
      child.stderr.on("data", (chunk: Buffer) => capture("stderr", chunk));
      child.once("error", (error) => {
        failure ??= error;
      });
      let grace: NodeJS.Timeout | undefined;
      child.once("exit", () => {
        clearTimeout(timer);
        clearInterval(memory);
        // A detached descendant can hold the output open after the adapter
        // exits. Stop waiting for it after a short grace and fail the child.
        grace = setTimeout(() => {
          kill(
            new Error(
              "Certification child exited while a descendant kept its output open",
            ),
          );
          child.stdout.destroy();
          child.stderr.destroy();
        }, OUTPUT_GRACE_MILLISECONDS);
      });
      child.once("close", (code, signal) => {
        closed = true;
        clearTimeout(timer);
        clearInterval(memory);
        clearTimeout(grace);
        kill(); // A successful adapter must not leave descendants behind.
        if (failure) reject(failure);
        else if (code !== 0)
          reject(
            new Error(
              `Certification child failed (${signal ?? code}): ${stderr.slice(0, 2048)}`,
            ),
          );
        else resolve({ stdout, stderr });
      });
    });
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

/** A /proc file of the process, or null once the process is gone. */
const processFile = (pid: number, file: string) =>
  fs
    .readFile(`/proc/${pid}/${file}`, "utf8")
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ESRCH") return null;
      throw error;
    });

/** Aggregate native and JS resident memory of the complete descendant tree. */
async function residentTreeBytes(
  pid: number,
  visited = new Set<number>(),
): Promise<number> {
  if (visited.has(pid)) return 0;
  visited.add(pid);
  const [status, children] = await Promise.all([
    processFile(pid, "status"),
    processFile(pid, `task/${pid}/children`),
  ]);
  // A process that still exists without a children file means the kernel
  // cannot list descendants: fail closed rather than count none. Only a
  // process that exited between the two reads has no children to count.
  if (
    status !== null &&
    children === null &&
    (await processFile(pid, "status")) !== null
  )
    throw new Error("The kernel does not list child processes");
  const own =
    Number(/^VmRSS:\s+(\d+)\s+kB$/mu.exec(status ?? "")?.[1] ?? 0) * 1024;
  const descendants = await Promise.all(
    (children ?? "")
      .trim()
      .split(/\s+/u)
      .filter(Boolean)
      .map((child) => residentTreeBytes(Number(child), visited)),
  );
  return own + descendants.reduce((sum, value) => sum + value, 0);
}

/**
 * Every process below the adapter that a children file still lists. The walk
 * is synchronous, so it and the kill that follows finish before this process
 * can reap the adapter.
 */
function reachableDescendants(adapter: number): number[] {
  const found = new Set<number>();
  const pending = [adapter];
  while (pending.length > 0) {
    const pid = pending.pop()!;
    let children = "";
    try {
      children = readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8");
    } catch {
      /* Gone or unlisted; the group kill still reaches its members. */
    }
    for (const child of children.trim().split(/\s+/u).filter(Boolean)) {
      const descendant = Number(child);
      if (descendant === adapter || found.has(descendant)) continue;
      found.add(descendant);
      pending.push(descendant);
    }
  }
  return [...found];
}
