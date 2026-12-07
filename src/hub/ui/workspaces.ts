// Task 1.3 fills this file: the "Marcas" page (list, create, rename, color) and its POST handler.
import type { Role } from "../../admin";
import type { HubEnv } from "../types";

export async function workspacesPage(_env: HubEnv, _req: Request, _who: Role): Promise<Response> {
  return new Response("Em breve", { status: 501 });
}

export async function workspacesPost(_env: HubEnv, _req: Request): Promise<Response> {
  return new Response("Em breve", { status: 501 });
}
