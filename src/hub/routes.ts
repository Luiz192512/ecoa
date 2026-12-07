// Hub routes, all under /admin/hub (same login as the console: src/index.ts checks the role before calling this).
// Every path is reserved here up front; later tasks fill the handlers, never this table's shape.
import type { Role } from "../admin";
import { IG_HANDLE } from "../brand";
import { ensureDmAccount } from "./accounts";
import type { HubEnv } from "./types";
import { workspacesPage, workspacesPost } from "./ui/workspaces";

// Reserved for later phases: answered with 404 until their task lands.
const LATER = [
  /^\/admin\/hub\/accounts(\/.*)?$/, // Phase 2: list, /:id/disconnect, /:id/move
  /^\/admin\/hub\/oauth\/(instagram|facebook|linkedin)\/(start|callback)$/, // Phase 2
  /^\/admin\/hub\/(compose|calendar)$/, // Phase 3
  /^\/admin\/hub\/posts\/[\w-]+$/, // Phase 3
  /^\/admin\/hub\/media\/upload-url$/, // Phase 3
  /^\/admin\/hub\/analytics$/, // Phase 4
];

export async function hubRoute(env: HubEnv, req: Request, pathname: string, who: Role): Promise<Response | null> {
  if (pathname !== "/admin/hub" && !pathname.startsWith("/admin/hub/")) return null;
  await ensureDmAccount(env.DB, IG_HANDLE, Date.now());
  if (pathname === "/admin/hub" || pathname === "/admin/hub/workspaces") {
    if (req.method === "POST") return who === "admin" ? workspacesPost(env, req) : new Response("forbidden", { status: 403 });
    return workspacesPage(env, req, who);
  }
  if (LATER.some((r) => r.test(pathname))) return new Response("Em breve", { status: 404 });
  return new Response("Não encontrado", { status: 404 });
}
