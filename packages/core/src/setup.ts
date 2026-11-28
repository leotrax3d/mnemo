import { z } from "zod";
import { PROVIDER_IDS } from "./chat.js";

/** First-run setup wizard, one-click installs and diagnostics (Settings → Diagnostics). */

export const SETUP_STEPS = [
  "welcome",
  "data",
  "agents",
  "default",
  "phone",
  "workspace",
  "done",
] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** Tools-capable Ollama model that runs on an ordinary laptop. */
export const RECOMMENDED_OLLAMA_MODEL = "qwen3:8b";

export interface SetupStatus {
  /** The wizard was finished or skipped; it opens again only from Settings. */
  completed: boolean;
  /** Data folder in use right now. */
  dataRoot: string;
  /** Data folder for the next start; differs from dataRoot until restart. */
  nextDataRoot: string;
  /** Suggested data folder for new installs. */
  suggestedDataRoot: string;
  /** MNEMO_DATA_DIR / --data-dir is set: the wizard can't change the folder. */
  dataRootFromEnv: boolean;
  restartNeeded: boolean;
  /** Skip "ask before deleting" inside Mnemo's own tools. Off by default. */
  autoApprove: boolean;
  platform: "win32" | "darwin" | "linux" | "other";
  /** Request comes from this machine: installs, terminals and folder changes are allowed. */
  local: boolean;
  recommendedOllamaModel: string;
}

export const UpdateSetupBody = z.object({
  completed: z.boolean().optional(),
  autoApprove: z.boolean().optional(),
  /** Absolute path; created if missing. Applies on restart. */
  dataDir: z.string().trim().min(1).max(1000).optional(),
});
export type UpdateSetupBody = z.infer<typeof UpdateSetupBody>;

export const INSTALLABLE = ["claude-code", "codex"] as const;
export type InstallableProvider = (typeof INSTALLABLE)[number];
export const InstallBody = z.object({ provider: z.enum(INSTALLABLE) });
export const OpenLoginBody = z.object({ provider: z.enum(INSTALLABLE) });
export const OllamaPullBody = z.object({
  model: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._\-/:]{0,120}$/, "model: a name like qwen3:8b"),
});
export const TestConnectionBody = z.object({ provider: z.enum(PROVIDER_IDS) });

export type TaskStatus = "running" | "done" | "error";
/** A long-running setup action (npm install, ollama pull), polled by the wizard. */
export interface SetupTask {
  id: string;
  kind: "install" | "ollama-pull";
  label: string;
  status: TaskStatus;
  /** 0..1 when known. */
  progress?: number;
  /** Last lines of output. */
  log: string[];
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

export interface ConnectionTest {
  ok: boolean;
  /** The agent called a Mnemo tool and got an answer. */
  toolCalled: boolean;
  ms: number;
  message: string;
}

export type CheckStatus = "ok" | "warn" | "fail" | "skip";
export type CheckAction =
  | { kind: "install"; provider: InstallableProvider }
  | { kind: "login"; provider: InstallableProvider }
  | { kind: "ollama-pull"; model: string }
  | { kind: "open-settings"; section: "providers" | "remote" };

export interface DiagnosticCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  /** How to fix it: exact steps or a command. */
  fix?: string;
  /** A fix the UI can run with one click. */
  action?: CheckAction;
}

export interface DiagnosticsReport {
  version: string;
  createdAt: string;
  checks: DiagnosticCheck[];
}
