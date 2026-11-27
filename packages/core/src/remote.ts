import { z } from "zod";

/** Remote access (LAN / VPN / reverse proxy): request bodies and responses. */

export const MIN_PASSWORD = 10;

export const LoginBody = z.object({ password: z.string().min(1).max(500) });
export const PairBody = z.object({
  code: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase().replace(/[^A-Z0-9]/g, ""))
    .pipe(z.string().length(8, "pairing codes have 8 letters and digits")),
  label: z.string().trim().max(60).optional(),
});
export const UpdateRemoteBody = z.object({
  enabled: z.boolean().optional(),
  password: z
    .string()
    .min(MIN_PASSWORD, `password: at least ${MIN_PASSWORD} characters`)
    .max(500)
    .optional(),
});
export type UpdateRemoteBody = z.infer<typeof UpdateRemoteBody>;

export interface AuthStatus {
  /** The server accepts connections from other devices right now. */
  remote: boolean;
  /** This request comes from the machine Mnemo runs on (no login needed). */
  local: boolean;
  authenticated: boolean;
  /** Token to send as `x-mnemo-csrf` on writes (logged-in remote devices only). */
  csrf?: string;
}

export interface RemoteDevice {
  id: string;
  label: string;
  createdAt: string;
  lastSeen: string;
  current: boolean;
}

export interface RemoteSettingsDto {
  /** Saved setting; takes effect on the next start. */
  enabled: boolean;
  /** What the running server does now. */
  active: boolean;
  restartNeeded: boolean;
  passwordSet: boolean;
  host: string;
  port: number;
  /** http://<lan-ip>:<port> per network interface (when active). */
  urls: string[];
  devices: RemoteDevice[];
}

export interface PairingCode {
  code: string;
  expiresAt: string;
}

export const CSRF_HEADER = "x-mnemo-csrf";
