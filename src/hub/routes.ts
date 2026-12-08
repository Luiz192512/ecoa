// Hub routes, all under /admin/hub (same login as the console: src/index.ts checks the role before calling this).
// Every path is reserved here up front; later tasks fill the handlers, never this table's shape.
import type { Role } from "../admin";
import { IG_HANDLE } from "../brand";
import { ensureDmAccount } from "./accounts";
import type { HubEnv, Network } from "./types";
import { oauthCallback, oauthStart } from "./oauth";
import { accountsPage, accountsPost } from "./ui/accounts";
import { workspacesPage, workspacesPost } from "./ui/workspaces";
import { calendarPage, postAction, postPage } from "./ui/calendar";
import { composePage, composePost } from "./ui/compose";
import { confirmUpload, uploadUrl } from "./media";
import { MAX_UPLOAD_BYTES } from "./types";
import { analyticsPage } from "./ui/analytics";
import { homePage } from "./ui/home";

// Reserved for later phases: answered with 404 until their task lands.
const LATER: RegExp[] = [];

const forbidden = () => new Response("forbidden", { status: 403 });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// The console asks for a presigned upload URL, PUTs the file to R2, then confirms with what it measured.
async function mediaRoute(env: HubEnv, req: Request, step: "upload-url" | "confirm"): Promise<Response> {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return json({ error: "Pedido inválido." }, 400);
  try {
    if (step === "upload-url") {
      const bytes = Number(body.bytes), mime = String(body.mime ?? ""), name = String(body.name ?? "");
      if (!Number.isFinite(bytes) || bytes <= 0) return json({ error: "Arquivo vazio." }, 400);
      if (bytes > MAX_UPLOAD_BYTES) return json({ error: "Arquivo maior que 1 GB." }, 400);
      if (!/^(image|video)\//.test(mime)) return json({ error: "Envie uma foto ou um vídeo." }, 400);
      return json(await uploadUrl(env, String(body.workspaceId ?? "default"), { name, mime, bytes }, Date.now()));
    }
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);
    return json(await confirmUpload(env, String(body.key ?? ""), { width: num(body.width), height: num(body.height), durationMs: num(body.durationMs) }));
  } catch (e) {
    console.log("hub media", step, String(e).slice(0, 200));
    return json({ error: "Não foi possível enviar o arquivo. Tente de novo." }, 502);
  }
}

export async function hubRoute(env: HubEnv, req: Request, pathname: string, who: Role): Promise<Response | null> {
  if (pathname !== "/admin/hub" && !pathname.startsWith("/admin/hub/")) return null;
  await ensureDmAccount(env.DB, IG_HANDLE, Date.now());
  if (pathname === "/admin/hub" && req.method === "GET") return homePage(env, req, who);
  if (pathname === "/admin/hub/analytics" && req.method === "GET") return analyticsPage(env, req, who);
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
  if (pathname === "/admin/hub/compose") {
    if (req.method === "POST") return who === "admin" ? composePost(env, req) : forbidden();
    return composePage(env, req, who);
  }
  if (pathname === "/admin/hub/calendar" && req.method === "GET") return calendarPage(env, req, who);
  const post = pathname.match(/^\/admin\/hub\/posts\/([\w-]{1,64})$/);
  if (post) {
    if (req.method === "POST") return who === "admin" ? postAction(env, req, post[1]) : forbidden();
    return postPage(env, req, who, post[1]);
  }
  const media = pathname.match(/^\/admin\/hub\/media\/(upload-url|confirm)$/);
  if (media && req.method === "POST") return who === "admin" ? mediaRoute(env, req, media[1] as "upload-url" | "confirm") : forbidden();
  if (LATER.some((r) => r.test(pathname))) return new Response("Em breve", { status: 404 });
  return new Response("Não encontrado", { status: 404 });
}
