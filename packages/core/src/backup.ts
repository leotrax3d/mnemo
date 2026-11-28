export const BACKUP_REASONS = ["manual", "daily", "before-migration", "before-update"] as const;
export type BackupReason = (typeof BACKUP_REASONS)[number];

export interface BackupInfo {
  id: string;
  createdAt: string;
  reason: BackupReason;
}

export interface BackupSettings {
  directory: string;
  daily: number;
  weekly: number;
}

export type BackupOverview =
  { local: false } | { local: true; settings: BackupSettings; snapshots: BackupInfo[] };
