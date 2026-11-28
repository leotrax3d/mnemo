import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { BackupStore } from "../backup.js";
import { readBackupSettings } from "../backup-settings.js";
import { readConfig } from "../config.js";

const HELP = {
  backup:
    "Usage: mnemo backup [--list | --before-update] [--json] [--data-dir <folder>] [--backup-dir <folder>]",
  restore:
    "Usage: mnemo restore <backup-id> --to <new-folder> [--json] [--data-dir <folder>] [--backup-dir <folder>]",
};

export async function runBackupCommand(
  command: "backup" | "restore",
  args: string[],
): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      options: {
        "data-dir": { type: "string", short: "d" },
        "backup-dir": { type: "string" },
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        list: { type: "boolean" },
        "before-update": { type: "boolean" },
        to: { type: "string" },
      },
      allowPositionals: command === "restore",
      strict: true,
    });
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n${HELP[command]}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    console.log(HELP[command]);
    return 0;
  }
  const [id] = positionals;
  const destination = values.to;
  const beforeUpdate = values["before-update"] === true;
  if (
    (command === "restore" &&
      (positionals.length !== 1 ||
        !id ||
        typeof destination !== "string" ||
        !destination ||
        values.list ||
        beforeUpdate)) ||
    (command === "backup" && (destination !== undefined || (values.list && beforeUpdate)))
  ) {
    console.error(HELP[command]);
    return 2;
  }

  try {
    const dir = values["data-dir"];
    const env =
      typeof dir === "string" ? { ...process.env, MNEMO_DATA_DIR: path.resolve(dir) } : process.env;
    const { dataRoot } = readConfig(env);
    if (beforeUpdate) {
      try {
        fs.accessSync(dataRoot, fs.constants.R_OK);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        console.log(
          values.json ? JSON.stringify({ skipped: true }) : "No existing Mnemo data to back up.",
        );
        return 0;
      }
    }
    const settings = readBackupSettings(dataRoot);
    const override = values["backup-dir"];
    const directory = typeof override === "string" ? path.resolve(override) : settings.directory;
    const backup = new BackupStore({ dataRoot, ...settings, directory });
    if (command === "restore" && id && typeof destination === "string") {
      const target = await backup.restore(id, path.resolve(destination));
      if (values.json) console.log(JSON.stringify({ id, destination: target }));
      else
        console.log(
          `Restored ${id} to ${target}\nStart Mnemo with --data-dir to open the restored copy.`,
        );
    } else if (values.list) {
      const snapshots = await backup.list();
      if (values.json) console.log(JSON.stringify(snapshots));
      else if (snapshots.length === 0) console.log("No backups found.");
      else
        for (const snapshot of snapshots)
          console.log(`${snapshot.id}  ${snapshot.createdAt}  ${snapshot.reason}`);
    } else {
      const snapshot = await backup.create(beforeUpdate ? "before-update" : "manual");
      if (values.json) console.log(JSON.stringify(snapshot));
      else console.log(`Created ${snapshot.id} in ${backup.directory}`);
    }
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
