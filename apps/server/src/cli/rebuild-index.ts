/**
 * Rebuilds the file-derived SQLite index (workspaces, objects, full-text search) from the files
 * in the data root. Review history, FSRS state, stats and sessions are kept.
 *
 *   pnpm rebuild-index [--data-dir <path>]
 */
import { createContext } from "../context.js";
import { cliOptions } from "./args.js";

const opts = cliOptions();
if (opts.help) {
  console.log("Usage: rebuild-index [--data-dir <path>]");
  process.exit(0);
}

const ctx = await createContext({ dataRoot: opts.dataRoot, watch: false });
const { workspaces, objects, invalid } = ctx.loadReport;
console.log(`Rebuilt index in ${ctx.dataRoot}: ${workspaces} workspace(s), ${objects} object(s).`);
for (const bad of invalid) console.warn(`  skipped ${bad.file}: ${bad.error}`);
await ctx.close();
process.exit(invalid.length > 0 ? 2 : 0);
