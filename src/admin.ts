// Admin basics behind basic auth: roles, the page shell, the Automations page, and the form posts for triggers and
// pausing/resuming a lead. There is no approval queue: the AI is on (autopilot) or off.

import { automationsBody, newButton } from "./admin_flows";
import * as db from "./db";
import { fetchAccount, recentMedia, type Media } from "./meta";
import { listWorkspaces } from "./hub/accounts";
import { hasSession } from "./session";
import type { Env } from "./setter";
import { HEAD, icon, LOGO } from "./theme";

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Constant time for equal lengths, so a guess learns nothing from how fast it failed.
export function samePassword(given: string, password: string | undefined): boolean {
  if (!password) return false; // unset (REVIEW_PASSWORD often is): nothing matches, and a wrong guess still counts
  let diff = given.length ^ password.length;
  for (let i = 0; i < password.length; i++) diff |= password.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

export function authorized(req: Request, password: string): boolean {
  const header = req.headers.get("Authorization") ?? "";
  if (!header.startsWith("Basic ")) return false;
  const [, pass] = atob(header.slice(6)).split(/:(.*)/s);
  return samePassword(pass ?? "", password);
}

// 10 wrong passwords from one address lock that address out for 15 minutes.
const FAIL_WINDOW_MS = 15 * 60_000;
const failKey = (req: Request) => `login_fail:${req.headers.get("CF-Connecting-IP") ?? "?"}`;
async function failures(req: Request, env: Env, now: number): Promise<{ n: number; since: number }> {
  const [n, since] = ((await db.getSetting(env.DB, failKey(req))) ?? "0:0").split(":").map(Number);
  return now - since < FAIL_WINDOW_MS ? { n, since } : { n: 0, since: now };
}
export const lockedOut = async (req: Request, env: Env, now = Date.now()) => (await failures(req, env, now)).n >= 10;
export async function noteFailure(req: Request, env: Env, now = Date.now()): Promise<void> {
  const f = await failures(req, env, now);
  await db.setSetting(env.DB, failKey(req), `${f.n + 1}:${f.since}`);
}

export type Role = "admin" | "review";

// The Instagram-login cookie (src/session.ts) or the basic-auth password; the reviewer only has a password.
export async function role(req: Request, env: Env): Promise<Role | null> {
  if (await hasSession(req, env)) return "admin";
  if (!req.headers.get("Authorization")?.startsWith("Basic ") || (await lockedOut(req, env))) return null;
  const who = authorized(req, env.ADMIN_PASSWORD) ? "admin" : authorized(req, env.REVIEW_PASSWORD) ? "review" : null;
  if (!who) await noteFailure(req, env);
  return who;
}

export function splitBubbles(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

export type Section = "Inicio" | "Analytics" | "Dashboard" | "Contacts" | "Automations" | "AI" | "Inbox" | "Settings" | "Criar" | "Calendario" | "Marcas" | "Contas" | "Profile" | "Help";
// The sidebar, top to bottom. [section, label, href, icon]
const NAV: [Section, string, string, string][] = [
  ["Inicio", "Início", "/admin/hub", "home"],
  ["Dashboard", "DMs", "/admin/dashboard", "chart"],
  ["Contacts", "Contatos", "/admin/contacts", "user"],
  ["Automations", "Automações", "/admin/automations", "automations"],
  ["AI", "IA", "/admin/ai", "sparkles"],
  ["Inbox", "Caixa de entrada", "/admin/inbox", "chat"],
  ["Criar", "Criar post", "/admin/hub/compose", "plus"],
  ["Calendario", "Calendário", "/admin/hub/calendar", "calendar"],
  ["Analytics", "Analytics", "/admin/hub/analytics", "trophy"],
  ["Marcas", "Marcas", "/admin/hub/workspaces", "folder"],
  ["Contas", "Contas", "/admin/hub/accounts", "users"],
  ["Settings", "Configurações", "/admin/settings", "settings"],
];
const TITLE: Record<Section, string> = { Inicio: "Início", Analytics: "Analytics", Dashboard: "DMs", Contacts: "Contatos", Automations: "Automações", AI: "IA", Inbox: "Caixa de entrada", Settings: "Configurações", Criar: "Criar post", Calendario: "Calendário", Marcas: "Marcas", Contas: "Contas", Profile: "Meu perfil", Help: "Ajuda" };

// The connected Instagram account, for the sidebar and My Profile. Asked from Instagram at most every 6 hours (setting
// `ig_profile`); a failed read keeps the last answer, so no page ever waits on or breaks over it.
export interface Me {
  username: string | null;
  name: string | null;
  pic: string | null;
}
const ME_TTL_MS = 6 * 60 * 60 * 1000;
export async function me(env: Env, now = Date.now()): Promise<Me | null> {
  let cur: (Me & { at: number }) | null = null;
  try {
    cur = JSON.parse((await db.getSetting(env.DB, "ig_profile")) ?? "null") as (Me & { at: number }) | null;
  } catch {
    cur = null;
  }
  if (cur && now - cur.at < ME_TTL_MS) return cur;
  try {
    const token = await db.getSetting(env.DB, "ig_token");
    if (!token) return cur;
    const a = await fetchAccount(token);
    if (typeof a?.username !== "string") return cur;
    const next = { username: a.username, name: a.name ?? null, pic: a.profile_picture_url ?? null, at: now };
    await db.setSetting(env.DB, "ig_profile", JSON.stringify(next));
    return next;
  } catch {
    return cur;
  }
}
export const meAvatar = (m: Me | null) =>
  `<span class="av" style="background:#5764fa">${esc((m?.name || m?.username || "F").charAt(0).toUpperCase())}${
    m?.pic ? `<img src="${esc(m.pic)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ""
  }</span>`;

export interface PageOpts {
  title?: string; // the title bar's heading, when it isn't the section's name
  actions?: string; // buttons or controls on the right of the title bar
}

// The shell every console page renders in: the sidebar (logo, account, the six pages, the
// collapse button, My Profile, the light / dark toggle), a title bar, then the page. On a phone the sidebar is a bottom tab bar and the
// title bar carries the profile picture. The Inbox and the automation editor fill the screen, so they hide the title
// bar (CSS). Styles live in theme.ts.
export async function page(active: Section, body: string, who: Role, env: Env, opts: PageOpts = {}): Promise<Response> {
  const acct = await me(env);
  const nav = NAV.filter(([n]) => who === "admin" || n !== "Settings")
    .map(([n, label, href, ic]) => `<a class="nv${n === active ? " on" : ""}" href="${href}" title="${label}"${n === active ? ' aria-current="page"' : ""}>${icon(ic, 24, 1.7)}<span class="l">${label}</span></a>`)
    .join("");
  // DESIGN.md: the phone bar has room for the main destinations; theme.ts hides these from it and shows them here.
  const extra = NAV.filter(([n]) => ["Dashboard", "Contacts", "AI", "Marcas", "Settings"].includes(n) && (who === "admin" || n !== "Settings"));
  const more = `<details class="navx"><summary class="nv${extra.some(([n]) => n === active) ? " on" : ""}" aria-label="Mais páginas">${icon("more", 24, 2.6)}</summary><div>${extra
    .map(([n, label, href, ic]) => `<a href="${href}"${n === active ? ' aria-current="page"' : ""}>${icon(ic, 20, 1.7)}${label}</a>`)
    .join("")}</div></details>`;
  const who2 = acct?.username
    ? `<a class="who" href="/admin/profile" title="@${esc(acct.username)}">${meAvatar(acct)}<span class="l">${esc(acct.name || acct.username)}<small>@${esc(acct.username)}</small></span></a>`
    : `<a class="who" href="${who === "admin" ? "/auth/start" : "/admin/profile"}">${meAvatar(null)}<span class="l">${who === "admin" ? "Conectar Instagram" : "Ecoa"}</span></a>`;
  // DESIGN.md: the brand switcher. The choice is a cookie (HEAD's pickBrand / markBrand); the hub screens filter by it.
  const spaces = await listWorkspaces(env.DB).catch(() => []);
  const brand = (id: string, name: string, color: string) => {
    const dot = /^#[0-9a-f]{6}$/i.test(color) ? color : "";
    return `<button type="button" data-brand="${esc(id)}" data-color="${dot}" title="${esc(name)}" aria-pressed="${!id}" onclick="pickBrand(this.dataset.brand)"><i aria-hidden="true"${dot ? ` style="background:${dot}"` : ""}></i><span class="l">${esc(name)}</span></button>`;
  };
  const switcher = spaces.length
    ? `<details class="bsw"><summary aria-label="Marca: Todas as marcas. Trocar de marca" title="Trocar de marca"><i aria-hidden="true"></i><span class="l">Todas as marcas</span><span class="l chv" aria-hidden="true">${icon("chevron", 16, 2)}</span></summary><div>${[brand("", "Todas as marcas", ""), ...spaces.map((w) => brand(w.id, w.name, w.color))].join("")}</div></details>`
    : "";
  const key = active.toLowerCase();
  const title = opts.title ?? TITLE[active];
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)} · Ecoa</title>${HEAD}</head><body class="p-${key}">
<aside class="side" aria-label="Navegação principal"><a class="brand" href="/admin/hub"><span class="logo" aria-hidden="true">${LOGO}</span><span class="l">Ecoa</span></a>
${switcher}
${who2}
<nav>${nav}${more}</nav><div class="gap"></div>
<div class="fold"><button type="button" onclick="foldNav(this)" aria-label="Recolher navegação" aria-expanded="true" title="Recolher">${icon("fold", 20, 1.8)}</button></div>
<div class="foot"><a class="nv${active === "Profile" ? " on" : ""}" href="/admin/profile" title="Meu perfil">${meAvatar(acct)}<span class="l">Meu perfil</span></a>
<button type="button" class="nv" onclick="flipTheme()" title="Alternar entre claro e escuro" aria-label="Alternar entre claro e escuro"><span class="th-d">${icon("moon", 24, 1.7)}<span class="l">Modo escuro</span></span><span class="th-l">${icon("sun", 24, 1.7)}<span class="l">Modo claro</span></span></button></div></aside>
<main class="m-${key}"><header class="tb"><span class="tbb"></span><h1>${esc(title)}</h1><div class="tb-r">${opts.actions ?? ""}<a class="me" href="/admin/profile" aria-label="Meu perfil">${meAvatar(acct)}</a></div></header>
<div class="wrap">
${body}
</div></main></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

// Comment statuses as stored in D1, in the console's words.
const STATUS: Record<string, string> = { new: "novo", queued: "na fila", ignored: "ignorado", repeat: "repetido", expired: "expirado", failed: "falhou" };
const mediaLabel = (m: Media) => `${(m.caption ?? "").replace(/\s+/g, " ").slice(0, 60) || "(sem legenda)"} · ${m.timestamp?.slice(0, 10).split("-").reverse().join("/") ?? ""}`;

export async function automationsPage(env: Env, req: Request, who: Role): Promise<Response> {
  const token = await db.getSetting(env.DB, "ig_token");
  const media: Media[] = token ? await recentMedia(token).catch(() => []) : [];
  const label = new Map(media.map((m) => [m.id, mediaLabel(m)]));
  const { results: comments } = await env.DB.prepare(
    `SELECT c.*, t.keyword FROM comments c LEFT JOIN triggers t ON t.id = c.trigger_id
     WHERE ?1 = 'admin' OR c.text LIKE '%settertest%' ORDER BY c.created_at DESC LIMIT 30`,
  ).bind(who).all<{ username: string | null; text: string; status: string; error: string | null; keyword: string | null; created_at: number }>();

  const feed = comments
    .map(
      (c) => `<div class="row"><div>${esc(c.username ? `@${c.username}` : "alguém")}: ${esc(c.text)}${c.error ? `<div class="note">${esc(c.error)}</div>` : ""}</div>
        <span class="st ${esc(c.status)}">${esc(c.status === "sent" ? `DM enviada (${c.keyword ?? ""})` : (STATUS[c.status] ?? c.status))}</span></div>`,
    )
    .join("");
  return page("Automations", await automationsBody(env, req, who, label, Date.now(), `<div class="card"><h2>Comentários recentes</h2>${feed || '<p class="note">Ainda não há comentários.</p>'}</div>`, media), who, env, { actions: who === "admin" ? newButton() : "" });
}

export async function handleAdminPost(env: Env, req: Request, path: string, who: Role = "admin"): Promise<Response> {
  const back = Response.redirect(new URL(req.headers.get("Referer") ?? "/admin/inbox", req.url).toString(), 303);
  const toAutomations = Response.redirect(new URL("/admin/automations", req.url).toString(), 303);
  const forbidden = new Response("não permitido para o login de revisor", { status: 403 });
  const testLead = async (id: string) => Boolean((await db.getLead(env.DB, id))?.test);
  if (who === "review" && path.startsWith("/admin/triggers")) return forbidden;
  if (path === "/admin/triggers") {
    const f = await req.formData();
    const keyword = String(f.get("keyword") ?? "").trim();
    const dm = String(f.get("dm") ?? "").trim();
    if (keyword && dm) {
      await env.DB.prepare(`INSERT INTO triggers (keyword, media_id, dm, public_reply, created_at) VALUES (?1, ?2, ?3, ?4, ?5)`)
        .bind(keyword, String(f.get("media_id") ?? "") || null, dm, String(f.get("public_reply") ?? "").trim() || null, Date.now())
        .run();
    }
    return toAutomations;
  }
  const triggerMatch = path.match(/^\/admin\/triggers\/(\d+)\/(toggle|delete)$/);
  if (triggerMatch) {
    const sql = triggerMatch[2] === "toggle" ? `UPDATE triggers SET enabled = 1 - enabled WHERE id = ?1` : `DELETE FROM triggers WHERE id = ?1`;
    await env.DB.prepare(sql).bind(Number(triggerMatch[1])).run();
    return toAutomations;
  }
  const leadMatch = path.match(/^\/admin\/leads\/(\d+)\/(pause|resume)$/);
  if (leadMatch) {
    if (who === "review" && !(await testLead(leadMatch[1]))) return forbidden;
    await db.setLeadStatus(env.DB, leadMatch[1], leadMatch[2] === "pause" ? "paused" : "active");
    return back;
  }
  return new Response("não encontrado", { status: 404 });
}
