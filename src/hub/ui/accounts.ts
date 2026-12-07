// Task 2.2 fills this file: the "Contas" page (accounts per brand, connect, reconnect, disconnect, move) and its POSTs.
import type { Role } from "../../admin";
import type { HubEnv } from "../types";

export async function accountsPage(_env: HubEnv, _req: Request, _who: Role): Promise<Response> {
  return new Response("Em breve", { status: 501 });
}

// POST /admin/hub/accounts/:id/disconnect and /admin/hub/accounts/:id/move (form field workspace).
export async function accountsPost(_env: HubEnv, _req: Request, _id: string, _action: "disconnect" | "move"): Promise<Response> {
  return new Response("Em breve", { status: 501 });
}
