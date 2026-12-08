// Analytics (task 4.3): per-account KPIs, daily reach, best time heatmap, top posts, DM block; ?format=csv exports.
import type { Role } from "../../admin";
import type { HubEnv } from "../types";

export async function analyticsPage(env: HubEnv, req: Request, who: Role): Promise<Response> {
  throw new Error("analytics page: not implemented yet");
}
