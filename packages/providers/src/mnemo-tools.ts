import { callTool, connect, listToolDefinitions } from "@mnemo/mcp";
import type { ObjectType } from "@mnemo/core";
import { fileURLToPath } from "node:url";
import { MCP_SERVER_NAME, type McpConfigFile } from "./types.js";
import type { ToolHost } from "./tool-loop.js";

/**
 * MCP config that starts mnemo-mcp for one workspace. Runs the TypeScript entry through tsx with
 * the same Node binary as the server, so it works without a build step and without a shell.
 */
export function buildMcpConfig(opts: { dataRoot: string; workspaceId: string }): McpConfigFile {
  const mcpMain = fileURLToPath(new URL("./main.ts", import.meta.resolve("@mnemo/mcp")));
  const tsx = import.meta.resolve("tsx");
  return {
    mcpServers: {
      [MCP_SERVER_NAME]: {
        command: process.execPath,
        args: [
          "--import",
          tsx,
          mcpMain,
          "--data-dir",
          opts.dataRoot,
          "--workspace",
          opts.workspaceId,
        ],
      },
    },
  };
}

/** In-process tools for Mnemo's own loop: the same callTool() mnemo-mcp serves, over REST. */
export function createMnemoToolHost(opts: {
  dataRoot: string;
  url: string;
  token: string | undefined;
  workspaceId: string;
  fetch?: typeof fetch;
}): ToolHost {
  const api = connect(
    {
      dataRoot: opts.dataRoot,
      url: opts.url,
      token: opts.token,
      workspace: opts.workspaceId,
    },
    opts.fetch,
  );
  const ctx = { api, now: () => new Date(), types: new Map<string, ObjectType>() };
  return {
    definitions: listToolDefinitions().map((t) => ({
      name: t.name,
      description: t.description ?? "",
      inputSchema: t.inputSchema as Record<string, unknown>,
    })),
    async discover() {
      const tools = await api.pluginTools().catch(() => []);
      return tools.map((tool) => ({
        name: tool.name,
        description: tool.description ?? "",
        inputSchema: tool.inputSchema as Record<string, unknown>,
      }));
    },
    async call(name, args) {
      const res = await callTool(ctx, name, args);
      const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("\n");
      return { ok: !res.isError, text };
    },
  };
}
