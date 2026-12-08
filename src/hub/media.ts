// Media for posts (task 3.3). The browser uploads straight to R2 with a presigned PUT (big videos don't fit through a
// Worker's 100 MB body limit), then confirms; networks fetch the file through a signed link this Worker serves.
import type { HubEnv, MediaInfo, MediaUrl } from "./types";

// A presigned PUT URL for one new object, plus its row in hub_media (status 'pending').
export async function uploadUrl(
  env: HubEnv,
  workspaceId: string,
  file: { name: string; mime: string; bytes: number },
  now: number,
): Promise<{ key: string; url: string; expiresAt: number }> {
  throw new Error("media: uploadUrl not implemented yet");
}

// After the browser's PUT: checks the object in R2 (size, type), stores what the browser measured, marks it 'ready'.
export async function confirmUpload(
  env: HubEnv,
  key: string,
  measured: { width?: number; height?: number; durationMs?: number },
): Promise<MediaInfo> {
  throw new Error("media: confirmUpload not implemented yet");
}

// The 'ready' media rows for these keys, in the order given (missing ones left out).
export async function mediaInfo(db: D1Database, keys: string[]): Promise<MediaInfo[]> {
  throw new Error("media: mediaInfo not implemented yet");
}

// A link a network can fetch: <origin>/m/<key>?e=<expiry>&s=<signature>.
export async function signedUrl(env: HubEnv, origin: string, info: MediaInfo, now: number, ttlMs?: number): Promise<MediaUrl> {
  throw new Error("media: signedUrl not implemented yet");
}

// GET/HEAD /m/<key>: public (no login), only with a valid, unexpired signature. Streams from R2, supports Range.
export async function serveMedia(env: HubEnv, req: Request, now: number): Promise<Response> {
  throw new Error("media: serveMedia not implemented yet");
}
