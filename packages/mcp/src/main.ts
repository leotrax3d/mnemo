/**
 * mnemo-mcp: stdio MCP server. Talks to the running Mnemo server over its local REST API.
 *
 *   mnemo-mcp [--data-dir <root>] [--workspace <id|slug>] [--url <http://…>]
 *
 * Env: MNEMO_DATA_DIR, MNEMO_WORKSPACE, MNEMO_API_URL, MNEMO_API_TOKEN. stdout is the MCP
 * channel; diagnostics go to stderr.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { connect, resolveConnection } from "./connect.js";
import { createMnemoServer } from "./server.js";

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const conn = resolveConnection({
  dataRoot: flag("--data-dir"),
  workspace: flag("--workspace"),
  url: flag("--url"),
});
const server = createMnemoServer({ api: connect(conn) });
await server.connect(new StdioServerTransport());
process.stderr.write(
  `mnemo-mcp connected · api ${conn.url} · workspace ${conn.workspace ?? "(auto)"}\n`,
);
