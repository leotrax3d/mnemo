/**
 * `mnemo uninstall`: removes what the installer created (shortcuts listed in
 * ~/.mnemo/install.json, the global npm package) and keeps the data folder. Shows the plan
 * first and asks unless --yes. A portable Node that the installer downloaded is removed too.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";

function home() {
  return path.resolve(process.env.MNEMO_HOME?.trim() || path.join(os.homedir(), ".mnemo"));
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** @param {string[]} argv */
export async function uninstall(argv) {
  const yes = argv.includes("--yes") || argv.includes("-y");
  const dir = home();
  const record = readJson(path.join(dir, "install.json")) ?? {};
  const config = readJson(path.join(dir, "config.json")) ?? {};
  const shortcuts = (Array.isArray(record.shortcuts) ? record.shortcuts : []).filter(
    (p) => typeof p === "string" && fs.existsSync(p),
  );
  const portableNode =
    typeof record.portableNode === "string" && fs.existsSync(record.portableNode)
      ? record.portableNode
      : null;

  console.log("This will:");
  console.log("  - run: npm uninstall -g mnemo-app");
  for (const s of shortcuts) console.log(`  - delete shortcut ${s}`);
  if (portableNode)
    console.log(`  - delete the Node.js the installer downloaded (${portableNode})`);
  console.log(`  - delete Mnemo's settings folder ${dir}`);
  console.log(
    `Your data stays where it is${config.dataDir ? `: ${config.dataDir}` : " (default ~/Documents/Mnemo Data or ~/Mnemo)"}. Delete it yourself if you want it gone.`,
  );

  if (!yes) {
    if (!process.stdin.isTTY) {
      console.log("\nRun again with --yes to go ahead.");
      return 1;
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = (await rl.question("\nContinue? [y/N] ")).trim().toLowerCase();
    rl.close();
    if (answer !== "y" && answer !== "yes") {
      console.log("Nothing changed.");
      return 0;
    }
  }

  for (const s of shortcuts) {
    try {
      fs.rmSync(s, { force: true, recursive: true });
    } catch (err) {
      console.warn(`Couldn't delete ${s}: ${err.message}`);
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  // npm removes the running package last; on Windows the shim may still be busy, which is fine.
  const prefixArgs = typeof record.prefix === "string" ? ["--prefix", record.prefix] : [];
  const npm = spawnSync("npm", ["uninstall", "-g", ...prefixArgs, "mnemo-app"], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (portableNode) fs.rmSync(portableNode, { recursive: true, force: true });
  console.log(
    npm.status === 0
      ? "\nMnemo is uninstalled."
      : "\nnpm uninstall reported a problem (see above).",
  );
  return npm.status === 0 ? 0 : 1;
}
