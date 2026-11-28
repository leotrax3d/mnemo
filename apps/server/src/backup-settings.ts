import { ValidationError, formatZodError } from "@mnemo/core";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { isInside, writeFileAtomic } from "./storage/fs-utils.js";

const SETTINGS_FILE = "backup-settings.json";
const absolutePath = z
  .string()
  .trim()
  .min(1)
  .refine((directory) => path.isAbsolute(directory), "Use an absolute path for backup storage");
const retention = z.number().int().min(0);

export const BackupSettingsPatchSchema = z.strictObject({
  directory: absolutePath.nullable().optional(),
  daily: retention.optional(),
  weekly: retention.optional(),
});

export type BackupSettingsPatch = z.output<typeof BackupSettingsPatchSchema>;

export interface BackupSettings {
  directory: string;
  daily: number;
  weekly: number;
}

function canonicalIfExists(file: string): string {
  return fs.existsSync(file) ? fs.realpathSync(file) : path.resolve(file);
}

function resolve(dataRoot: string, patch: BackupSettingsPatch): BackupSettings {
  const directory = path.resolve(patch.directory ?? path.join(dataRoot, "backups"));
  if (
    isInside(directory, dataRoot) ||
    isInside(canonicalIfExists(directory), canonicalIfExists(dataRoot))
  )
    throw new ValidationError("Backup storage must not contain the Mnemo data folder");
  return { directory, daily: patch.daily ?? 7, weekly: patch.weekly ?? 4 };
}

function validated(input: unknown): BackupSettingsPatch {
  const result = BackupSettingsPatchSchema.safeParse(input);
  if (!result.success) throw new ValidationError(formatZodError(result.error));
  return result.data;
}

export function readBackupSettings(dataRoot: string): BackupSettings {
  const file = path.join(dataRoot, SETTINGS_FILE);
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return resolve(dataRoot, {});
    throw error;
  }
  try {
    return resolve(dataRoot, validated(JSON.parse(raw)));
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new ValidationError("Backup settings must contain valid JSON");
    throw error;
  }
}

export function writeBackupSettings(dataRoot: string, patch: BackupSettingsPatch): BackupSettings {
  const current = readBackupSettings(dataRoot);
  const changes = validated(patch);
  const next = resolve(dataRoot, {
    directory: changes.directory !== undefined ? changes.directory : current.directory,
    daily: changes.daily ?? current.daily,
    weekly: changes.weekly ?? current.weekly,
  });
  const defaults = path.resolve(dataRoot, "backups");
  // Store default-location intent so copying the data root keeps local backups local.
  const stored = { ...next, directory: next.directory === defaults ? null : next.directory };
  writeFileAtomic(path.join(dataRoot, SETTINGS_FILE), JSON.stringify(stored, null, 2) + "\n");
  return next;
}
