/**
 * Codex runs through `codex app-server` (JSON-RPC over stdio) in the providers phase. Its protocol
 * must be read from the installed version's docs before coding (CLAUDE.md: never guess flags), and
 * the Codex CLI isn't available on the machine this runner was written on. Until then this provider
 * only detects the CLI and fails with a clear message.
 */
import { spawnSync } from "node:child_process";

export function codexUnavailableReason(): string {
  const res = spawnSync("codex", ["--version"], {
    encoding: "utf8",
    windowsHide: true,
    shell: process.platform === "win32",
  });
  if (res.status !== 0) return "codex CLI not found; install and log in to Codex first";
  return `codex ${res.stdout.trim()} found, but the codex eval adapter isn't implemented yet (lands with the providers phase, after checking the app-server protocol of this version)`;
}
