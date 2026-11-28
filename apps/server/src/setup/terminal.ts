/**
 * "Log in" in the setup wizard: opens a visible terminal window that runs the agent CLI's own
 * login, so the user signs in themselves. Mnemo never sees or stores the credentials; it only
 * re-runs detection afterwards. Only the fixed commands below can run.
 */
import { spawn } from "node:child_process";
import type { InstallableProvider } from "@mnemo/core";
import { resolveCommand } from "@mnemo/providers";

export const LOGIN_COMMANDS: Record<InstallableProvider, { cmd: string; args: string[] }> = {
  "claude-code": { cmd: "claude", args: [] },
  codex: { cmd: "codex", args: ["login"] },
};

export interface TerminalPlan {
  file: string;
  args: string[];
}

/** How to open a terminal running `line` on this platform, or null when none is found. */
export function terminalPlan(
  line: string,
  platform: NodeJS.Platform = process.platform,
  find: (cmd: string) => string | null = resolveCommand,
): TerminalPlan | null {
  if (platform === "win32") {
    // `start` opens a new console window; /k keeps it open after the login finishes.
    return { file: "cmd.exe", args: ["/d", "/c", "start", "Mnemo login", "cmd.exe", "/k", line] };
  }
  if (platform === "darwin") {
    const script = `tell application "Terminal"\nactivate\ndo script "${line.replace(/"/g, '\\"')}"\nend tell`;
    return { file: "osascript", args: ["-e", script] };
  }
  const candidates: [string, string[]][] = [
    ["x-terminal-emulator", ["-e", "sh", "-c", `${line}; exec sh`]],
    ["gnome-terminal", ["--", "sh", "-c", `${line}; exec sh`]],
    ["konsole", ["-e", "sh", "-c", `${line}; exec sh`]],
    ["xfce4-terminal", ["-x", "sh", "-c", `${line}; exec sh`]],
    ["xterm", ["-e", "sh", "-c", `${line}; exec sh`]],
  ];
  for (const [cmd, args] of candidates) {
    const file = find(cmd);
    if (file) return { file, args };
  }
  return null;
}

/** Opens the login terminal. Returns the command for the UI to show as a fallback. */
export function openLoginTerminal(provider: InstallableProvider): {
  opened: boolean;
  command: string;
} {
  const { cmd, args } = LOGIN_COMMANDS[provider];
  const command = [cmd, ...args].join(" ");
  if (!resolveCommand(cmd)) return { opened: false, command };
  const plan = terminalPlan(command);
  if (!plan) return { opened: false, command };
  try {
    spawn(plan.file, plan.args, { detached: true, stdio: "ignore" })
      .on("error", () => undefined)
      .unref();
    return { opened: true, command };
  } catch {
    return { opened: false, command };
  }
}
