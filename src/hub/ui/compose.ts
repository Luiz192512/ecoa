// Composer (task 3.5): write once, pick accounts, adjust each network's caption, attach media, schedule or publish now.
import type { Role } from "../../admin";
import type { HubEnv } from "../types";

export async function composePage(env: HubEnv, req: Request, who: Role): Promise<Response> {
  throw new Error("compose: composePage not implemented yet");
}

// POST /admin/hub/compose (admin only): JSON PostInput (+ optional postId) -> savePost; answers JSON.
export async function composePost(env: HubEnv, req: Request): Promise<Response> {
  throw new Error("compose: composePost not implemented yet");
}
