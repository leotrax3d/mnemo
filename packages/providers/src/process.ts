/**
 * Cross-platform process helpers. Windows is first-class: npm installs CLIs as `.cmd` shims that
 * `spawn` can't start without a shell, so shims run through `cmd.exe` with escaped arguments
 * (same rules as cross-spawn), every window is hidden, and interrupts kill the whole tree.
 */
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const isWin = process.platform === "win32";

/** Finds `cmd` on PATH (with PATHEXT on Windows). Returns null when it isn't installed. */
export function resolveCommand(cmd: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (path.isAbsolute(cmd)) return fs.existsSync(cmd) ? cmd : null;
  const dirs = (env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean);
  const exts = isWin
    ? ["", ...(env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").map((e) => e.toLowerCase())]
    : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const file = path.join(dir, cmd + ext);
      try {
        if (fs.statSync(file).isFile() && (!isWin || ext !== "")) return file;
      } catch {
        // not here
      }
    }
  }
  return null;
}

const META = /([()\][%!^"`<>&|;, *?])/g;

/** Escapes one argument for `cmd.exe /d /s /c "..."` running a `.cmd`/`.bat` shim. */
export function escapeCmdArg(arg: string): string {
  let s = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1");
  s = `"${s}"`;
  // Shims re-parse the line once more, so meta characters are escaped twice.
  return s.replace(META, "^$1").replace(META, "^$1");
}

export interface SpawnPlan {
  file: string;
  args: string[];
  windowsVerbatimArguments: boolean;
}

/** How to start `resolved` with `args` (direct, or via cmd.exe for shims). */
export function planSpawn(resolved: string, args: readonly string[]): SpawnPlan {
  if (isWin && /\.(cmd|bat)$/i.test(resolved)) {
    // The command itself is escaped once and not quoted; arguments are quoted + double-escaped.
    const line = [resolved.replace(META, "^$1"), ...args.map(escapeCmdArg)].join(" ");
    return {
      file: process.env.ComSpec ?? "cmd.exe",
      args: ["/d", "/s", "/c", `"${line}"`],
      windowsVerbatimArguments: true,
    };
  }
  return { file: resolved, args: [...args], windowsVerbatimArguments: false };
}

export class CommandNotFoundError extends Error {
  override readonly name = "CommandNotFoundError";
}

export function spawnCli(
  cmd: string,
  args: readonly string[],
  opts: Omit<SpawnOptions, "shell" | "windowsHide" | "detached"> = {},
): ChildProcess {
  const resolved = resolveCommand(cmd, opts.env ?? process.env);
  if (!resolved) throw new CommandNotFoundError(`${cmd} is not installed or not on PATH`);
  const plan = planSpawn(resolved, args);
  return spawn(plan.file, plan.args, {
    ...opts,
    windowsHide: true,
    windowsVerbatimArguments: plan.windowsVerbatimArguments,
    // Own process group on POSIX so killTree can signal the whole tree.
    detached: !isWin,
  });
}

/** Kills a process and all its children (Windows: taskkill /T; POSIX: the process group). */
export function killTree(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (!pid || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => resolve();
    child.once("exit", done);
    if (isWin) {
      const k = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      k.on("error", () => {
        child.kill();
      });
    } else {
      try {
        process.kill(-pid, "SIGTERM");
      } catch {
        child.kill("SIGTERM");
      }
      setTimeout(() => {
        try {
          process.kill(-pid, "SIGKILL");
        } catch {
          // gone
        }
      }, 2000).unref();
    }
    setTimeout(done, 5000).unref();
  });
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs a short CLI command (detection) with a timeout. Never throws. */
export function runCli(
  cmd: string,
  args: readonly string[],
  opts: { timeoutMs?: number; cwd?: string } = {},
): Promise<RunResult | null> {
  let child: ChildProcess;
  try {
    child = spawnCli(cmd, args, { stdio: ["ignore", "pipe", "pipe"], cwd: opts.cwd });
  } catch {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8").on("data", (c: string) => (stdout += c));
    child.stderr?.setEncoding("utf8").on("data", (c: string) => (stderr += c));
    const timer = setTimeout(() => void killTree(child), opts.timeoutMs ?? 15_000);
    child.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/** Splits a text stream into lines; calls `onLine` for each complete, non-empty line. */
export function lineReader(onLine: (line: string) => void): {
  push(chunk: string): void;
  end(): void;
} {
  let buf = "";
  return {
    push(chunk) {
      buf += chunk;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        if (line.trim()) onLine(line);
      }
    },
    end() {
      if (buf.trim()) onLine(buf);
      buf = "";
    },
  };
}

/** Push-based async iterable: producers `push`/`end`, one consumer iterates. */
export class EventQueue<T> implements AsyncIterable<T> {
  readonly #items: T[] = [];
  #waiter: (() => void) | null = null;
  #ended = false;

  push(item: T): void {
    if (this.#ended) return;
    this.#items.push(item);
    this.#wake();
  }

  end(): void {
    this.#ended = true;
    this.#wake();
  }

  get ended(): boolean {
    return this.#ended;
  }

  #wake(): void {
    const w = this.#waiter;
    this.#waiter = null;
    w?.();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<T> {
    for (;;) {
      const next = this.#items.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      if (this.#ended) return;
      await new Promise<void>((r) => (this.#waiter = r));
    }
  }
}

/** First line of a tool result, trimmed for chips and transcripts. */
export function firstLine(text: string, max = 300): string {
  return (text.split("\n")[0] ?? "").slice(0, max);
}
