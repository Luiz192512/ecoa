// Hub routes, all under /admin/hub (same login as the console: src/index.ts checks the role before calling this).
// Every path is reserved here up front; later tasks fill the handlers, never this table's shape.
import type { Role } from "../admin";
import { IG_HANDLE } from "../brand";
import { ensureDmAccount } from "./accounts";
import type { HubEnv, Network } from "./types";
import { oauthCallback, oauthStart } from "./oauth";
import { accountsPage, accountsPost } from "./ui/accounts";
import { workspacesPage, workspacesPost } from "./ui/workspaces";

// Reserved for later phases: answered with 404 until their task lands.
const LATER = [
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
  if (pathname === "/admin/hub/accounts" && req.method === "GET") return accountsPage(env, req, who);
  const acc = pathname.match(/^\/admin\/hub\/accounts\/([\w-]{1,64})\/(disconnect|move)$/);
  if (acc && req.method === "POST") return who === "admin" ? accountsPost(env, req, acc[1], acc[2] as "disconnect" | "move") : new Response("forbidden", { status: 403 });
  const oauth = pathname.match(/^\/admin\/hub\/oauth\/(instagram|facebook|linkedin)\/(start|callback)$/);
  if (oauth && req.method === "GET") {
    if (who !== "admin") return new Response("forbidden", { status: 403 });
    const net = oauth[1] as Network;
    return oauth[2] === "start" ? oauthStart(env, req, net) : oauthCallback(env, req, net);
  }
  if (LATER.some((r) => r.test(pathname))) return new Response("Em breve", { status: 404 });
  return new Response("Não encontrado", { status: 404 });
}
