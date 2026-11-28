import { ApiError, authHeaders, onUnauthorized } from "./api";

export interface AssetInfo {
  asset: string;
  width?: number;
  height?: number;
}

/** Images bundled with the dev gallery (no server): asset name → URL. */
const LOCAL_ASSETS = new Map<string, string>();

export function registerLocalAsset(name: string, url: string): void {
  LOCAL_ASSETS.set(name, url);
}

/** URL of a workspace image (image occlusion). */
export function assetSrc(wsId: string | null | undefined, name: string): string {
  const local = LOCAL_ASSETS.get(name);
  if (local) return local;
  return `/api/workspaces/${wsId ?? "_"}/assets/${encodeURIComponent(name)}`;
}

export const ASSET_ACCEPT = "image/png,image/jpeg,image/webp,image/gif";
export const MAX_ASSET_MB = 15;

/** Why an image can't be used, or null. */
export function assetProblem(file: Blob): string | null {
  if (!ASSET_ACCEPT.split(",").includes(file.type)) return "Use a PNG, JPEG, WebP or GIF image.";
  if (file.size > MAX_ASSET_MB * 1024 * 1024) return `The image is over ${MAX_ASSET_MB} MB.`;
  return null;
}

/** Stores an image in the workspace's assets folder. */
export async function uploadAsset(wsId: string, file: Blob): Promise<AssetInfo> {
  const problem = assetProblem(file);
  if (problem) throw new ApiError(400, problem);
  let res: Response;
  try {
    res = await fetch(`/api/workspaces/${wsId}/assets`, {
      method: "POST",
      headers: { ...authHeaders("POST"), "content-type": "application/octet-stream" },
      body: file,
    });
  } catch {
    throw new ApiError(0, "Mnemo server is not reachable");
  }
  const data = (await res.json().catch(() => null)) as (AssetInfo & { error?: string }) | null;
  if (!res.ok) {
    onUnauthorized(res.status);
    throw new ApiError(res.status, data?.error ?? `HTTP ${res.status}`);
  }
  return data as AssetInfo;
}

/** The first image in a paste or drop, if any. */
export function imageFromTransfer(data: DataTransfer | null): File | null {
  if (!data) return null;
  for (const item of Array.from(data.items)) {
    if (item.kind === "file" && item.type.startsWith("image/")) return item.getAsFile();
  }
  return Array.from(data.files).find((f) => f.type.startsWith("image/")) ?? null;
}
