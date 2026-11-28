/**
 * Long-running setup actions started from the wizard or Diagnostics: installing an agent CLI
 * with npm and pulling an Ollama model. Each runs once at a time per target and is polled.
 * Only the fixed commands below can run; nothing from the request reaches a shell.
 */
import { newId, type InstallableProvider, type SetupTask } from "@mnemo/core";
import { lineReader, spawnCli } from "@mnemo/providers";

const MAX_LOG = 40;

/** The npm package for each installable agent CLI. */
export const NPM_PACKAGES: Record<InstallableProvider, string> = {
  "claude-code": "@anthropic-ai/claude-code",
  codex: "@openai/codex",
};

export type CommandRunner = (
  cmd: string,
  args: string[],
  onLine: (line: string) => void,
) => Promise<number | null>;

/** Runs a command, streaming its output lines. Resolves with the exit code (null on spawn error). */
export const runCommand: CommandRunner = (cmd, args, onLine) =>
  new Promise((resolve) => {
    let child;
    try {
      child = spawnCli(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      onLine((err as Error).message);
      resolve(null);
      return;
    }
    const out = lineReader(onLine);
    const errs = lineReader(onLine);
    child.stdout?.setEncoding("utf8").on("data", (c: string) => out.push(c));
    child.stderr?.setEncoding("utf8").on("data", (c: string) => errs.push(c));
    child.on("error", (err) => {
      onLine(err.message);
      resolve(null);
    });
    child.on("close", (code) => {
      out.end();
      errs.end();
      resolve(code);
    });
  });

export class SetupTasks {
  readonly #tasks = new Map<string, SetupTask>();
  readonly #running = new Map<string, string>();
  readonly #run: CommandRunner;
  readonly #fetch: typeof fetch;
  readonly #onDone: (task: SetupTask) => void;

  constructor(
    opts: {
      run?: CommandRunner;
      fetch?: typeof fetch;
      /** Called when a task finishes (e.g. to refresh provider detection). */
      onDone?: (task: SetupTask) => void;
    } = {},
  ) {
    this.#run = opts.run ?? runCommand;
    this.#fetch = opts.fetch ?? fetch;
    this.#onDone = opts.onDone ?? (() => undefined);
  }

  get(id: string): SetupTask | undefined {
    return this.#tasks.get(id);
  }

  list(): SetupTask[] {
    return [...this.#tasks.values()];
  }

  #start(
    key: string,
    kind: SetupTask["kind"],
    label: string,
    body: (t: SetupTask) => Promise<void>,
  ) {
    const runningId = this.#running.get(key);
    const running = runningId ? this.#tasks.get(runningId) : undefined;
    if (running?.status === "running") return running;
    const task: SetupTask = {
      id: newId(),
      kind,
      label,
      status: "running",
      log: [],
      startedAt: new Date().toISOString(),
    };
    this.#tasks.set(task.id, task);
    this.#running.set(key, task.id);
    void body(task)
      .then(() => {
        if (task.status === "running") task.status = "done";
      })
      .catch((err: unknown) => {
        task.status = "error";
        task.error = (err as Error).message;
      })
      .finally(() => {
        task.finishedAt = new Date().toISOString();
        this.#onDone(task);
      });
    return task;
  }

  /** `npm install -g <package>` for Claude Code or Codex (user-level npm prefix, no admin). */
  install(provider: InstallableProvider): SetupTask {
    const pkg = NPM_PACKAGES[provider];
    return this.#start(`install:${provider}`, "install", `npm install -g ${pkg}`, async (t) => {
      const code = await this.#run("npm", ["install", "-g", pkg], (line) => pushLog(t, line));
      if (code !== 0) {
        t.status = "error";
        t.error =
          code === null
            ? "npm isn't available. Install Node.js 22 or newer first."
            : `npm exited with code ${code}. If it says EACCES, set a user-level npm prefix: npm config set prefix ~/.npm-global`;
      } else t.progress = 1;
    });
  }

  /** Streams `/api/pull` from Ollama with download progress. */
  ollamaPull(host: string, model: string): SetupTask {
    return this.#start(`pull:${model}`, "ollama-pull", `ollama pull ${model}`, async (t) => {
      const res = await this.#fetch(`${host.replace(/\/+$/, "")}/api/pull`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model, stream: true }),
      });
      if (!res.ok || !res.body) throw new Error(`Ollama answered ${res.status}. Is it running?`);
      const decoder = new TextDecoder();
      let buf = "";
      const reader = res.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) applyPullLine(t, line);
        }
      }
      if (buf.trim()) applyPullLine(t, buf.trim());
    });
  }
}

function pushLog(t: SetupTask, line: string): void {
  // eslint-disable-next-line no-control-regex -- strips ANSI colors from npm output
  const clean = line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trimEnd();
  if (!clean) return;
  t.log.push(clean.length > 300 ? `${clean.slice(0, 299)}…` : clean);
  if (t.log.length > MAX_LOG) t.log.splice(0, t.log.length - MAX_LOG);
}

/** One NDJSON line of Ollama's pull stream: `{status, total?, completed?}` or `{error}`. */
export function applyPullLine(t: SetupTask, line: string): void {
  let msg: { status?: string; total?: number; completed?: number; error?: string };
  try {
    msg = JSON.parse(line) as typeof msg;
  } catch {
    return;
  }
  if (msg.error) throw new Error(msg.error);
  if (msg.total && msg.completed !== undefined) t.progress = Math.min(1, msg.completed / msg.total);
  if (msg.status && t.log[t.log.length - 1] !== msg.status) pushLog(t, msg.status);
  if (msg.status === "success") t.progress = 1;
}
