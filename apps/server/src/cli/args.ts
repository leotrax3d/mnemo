import path from "node:path";
import { parseArgs } from "node:util";
import { readConfig } from "../config.js";

/** `--data-dir <path>` overrides MNEMO_DATA_DIR; other flags are passed through. */
export function cliOptions(argv: string[] = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: {
      "data-dir": { type: "string" },
      force: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    strict: true,
  });
  // `pnpm --filter` runs scripts inside apps/server; resolve relative paths against the caller's cwd.
  const dir = values["data-dir"];
  const base = process.env.INIT_CWD ?? process.cwd();
  const env = dir ? { ...process.env, MNEMO_DATA_DIR: path.resolve(base, dir) } : process.env;
  return { dataRoot: readConfig(env).dataRoot, force: values.force, help: values.help };
}
