/**
 * Creates a "Demo" workspace with one object of every type.
 *
 *   pnpm seed:demo [--data-dir <path>] [--force]
 *
 * Skips if a workspace named "Demo" exists, unless --force.
 */
import { createContext } from "../context.js";
import { cliOptions } from "./args.js";
import { DEMO_WORKSPACE_NAME, seedDemo } from "./seed.js";

const opts = cliOptions();
if (opts.help) {
  console.log("Usage: seed-demo [--data-dir <path>] [--force]");
  process.exit(0);
}

const ctx = await createContext({ dataRoot: opts.dataRoot, watch: false });
const existing = ctx.store.listWorkspaces().find((w) => w.name === DEMO_WORKSPACE_NAME);
if (existing && !opts.force) {
  console.log(
    `A "${DEMO_WORKSPACE_NAME}" workspace already exists (${existing.slug}). Use --force to add another.`,
  );
} else {
  const ws = seedDemo(ctx);
  const count = ctx.store.listObjects(ws.id).length;
  console.log(
    `Created workspace "${ws.name}" (${ws.slug}) with ${count} objects in ${ctx.dataRoot}.`,
  );
}
await ctx.close();
