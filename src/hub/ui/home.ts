// Início (task 4.3): the Hub's home. Attention strip, week band, performance per network, DM card, next posts.
import type { Role } from "../../admin";
import type { HubEnv } from "../types";

export async function homePage(env: HubEnv, req: Request, who: Role): Promise<Response> {
  throw new Error("home: homePage not implemented yet");
}
