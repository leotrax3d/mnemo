import { loadSkills, syncWorkspaceAgentFiles, type WriteOutcome } from "@mnemo/skills";

/**
 * Writes Claude Code skills and the Codex AGENTS.md into a workspace folder. Runs when a workspace
 * is created and for every workspace at startup, so guidance follows skill updates. Files the user
 * edited are left alone (see @mnemo/skills writeGenerated). Never throws: agent files are a
 * convenience, not a reason to fail a request.
 */
export function syncAgentFiles(
  workspaceDir: string,
  onError?: (err: unknown) => void,
): WriteOutcome[] {
  try {
    return syncWorkspaceAgentFiles(workspaceDir, loadSkills());
  } catch (err) {
    onError?.(err);
    return [];
  }
}
