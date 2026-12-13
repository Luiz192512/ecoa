// The "Contas" page: the accounts of each brand, with connect, reconnect, move and disconnect. The review login sees it
// read-only (src/hub/routes.ts also refuses its POSTs and the OAuth routes).
import { esc, page, type Role } from "../../admin";
import { icon } from "../../theme";
import { getAccount, listAccounts, listWorkspaces, loadTokens, moveAccount } from "../accounts";
import { importKey } from "../crypto";
import { adapters } from "../net";
import type { OauthError } from "../oauth";
import { brandParam, glyph, HUB_CSS, LIMITED_REASON, NET } from "./compose";
import type { AccountStatus, HubEnv, Network, SocialAccount, TokenSet, Workspace } from "../types";

const PATH = "/admin/hub/accounts";
const DAY = 86_400_000;
const NETS: Network[] = ["instagram", "facebook", "linkedin"];
const KIND: Record<Network, string> = { instagram: "Conta profissional do Instagram", facebook: "Página do Facebook", linkedin: "Perfil pessoal do LinkedIn" };
// One Meta login returns the Pages and the Instagram accounts linked to them, so Instagram also starts at facebook.
const START: Record<Network, Network> = { instagram: "facebook", facebook: "facebook", linkedin: "linkedin" };
const MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const CHECK = '<path d="m5 12 5 5L20 7"/>';
const TRIANGLE = '<path d="M12 3 2 21h20z"/><path d="M12 10v5M12 18h.01"/>';
// oauth.ts sends only these codes; anything else in ?erro (a crafted link) shows nothing.
const ERRO: Record<OauthError, string> = {
  expired: "A conexão expirou ou não veio daqui. Tente conectar de novo.",
  cancelled: "A conexão foi cancelada na rede.",
  nocode: "A rede não devolveu a autorização.",
  noaccounts: "Nenhuma conta veio na autorização. Marque as contas quando a rede perguntar.",
  config: "O app dessa rede ainda não foi configurado no Ecoa (veja o SETUP).",
  failed: "Não deu para conectar agora. Tente de novo em alguns minutos.",
  network: "Essa rede ainda não pode ser conectada.",
};
const STATUS: Record<AccountStatus, [string, string]> = { ok: ["OK", CHECK], reconnect: ["Reconectar", TRIANGLE], limited: ["Limitado pela rede", "info"] };

// Buttons, glyphs, messages and the brand dot come from HUB_CSS.
const CSS = `<style>
.ac .intro{color:var(--mut);margin:0 0 16px;max-width:72ch;line-height:20px}
.ac .ws-h{display:flex;align-items:center;gap:10px;margin:0 0 12px}.ac .ws-h h2{margin:0}
.ac .row{display:flex;flex-wrap:wrap;align-items:center;gap:12px 16px;padding:14px 0;border-top:1px solid var(--line)}
.ac .who{display:flex;align-items:center;gap:12px;flex:1 1 260px;min-width:0}
.ac .who b{display:block;overflow-wrap:anywhere}
.ac .sub{display:block;font-size:12px;line-height:16px;color:var(--mut)}
.ac .dm{display:inline-flex;align-items:center;gap:4px;margin-top:4px;font-size:12px;font-weight:600;color:var(--pri)}
.ac .st{flex:0 0 200px;display:grid;gap:4px;justify-items:start;white-space:normal}
.ac .chip2{display:inline-flex;align-items:center;gap:4px;padding:1px 8px 1px 6px;border-radius:999px;border:1px solid currentColor;font-size:12px;font-weight:600;line-height:18px;white-space:nowrap}
.ac .ok{color:var(--up)}.ac .reconnect,.ac .past{color:var(--down)}.ac .limited,.ac .soon{color:var(--warn)}
.ac .mv{flex:0 1 260px;display:flex;align-items:flex-end;gap:8px}.ac .mv>div{flex:1}
.ac .mv label{margin:0 0 6px}.ac .mv select{margin:0}
.ac .act{flex:0 1 250px;display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;align-items:center}
.ac .act form{margin:0}
.ac select{border-color:var(--edge)}
.ac.new{position:relative}
.ac.new>summary{list-style:none;cursor:pointer}.ac.new>summary::-webkit-details-marker{display:none}
.ac.new>div{position:absolute;right:0;top:calc(100% + 6px);z-index:6;min-width:240px;max-height:70vh;overflow:auto;background:var(--panel);border:1px solid var(--edge);border-radius:8px;padding:4px}
.ac.new a{display:flex;align-items:center;gap:10px;min-height:44px;padding:0 10px;border-radius:6px;color:var(--ink);font-size:14px}
.ac.new p{margin:0;padding:8px 10px 2px;font-size:12px;font-weight:600;color:var(--mut)}
@media (max-width:767px){.ac.new{position:static}.ac.new>div{left:16px;right:16px;top:100%}}
.ac details summary{display:flex;align-items:center;min-height:44px;cursor:pointer;font-size:12px;font-weight:600;color:var(--mut)}
.ac .alt{font-size:12px;display:inline-flex;align-items:center;min-height:32px;color:var(--pri)}
</style>`;

// Brasília has been UTC-3 all year since 2019.
// shortcut: fixed UTC-3, use Intl with timeZone if Brazil brings daylight saving back.
const day = (ms: number) => {
  const d = new Date(ms - 3 * 3_600_000);
  return `${d.getUTCDate()} ${MES[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

export function expiry(at: number | null, now: number): { text: string; cls: string } {
  if (at === null) return { text: "Acesso sem vencimento", cls: "" };
  if (at <= now) return { text: `Expirou em ${day(at)}`, cls: "past" };
  const n = Math.ceil((at - now) / DAY);
  if (n <= 7) return { text: `Vence em ${n} ${n === 1 ? "dia" : "dias"}, em ${day(at)}`, cls: "soon" };
  return { text: `Acesso válido até ${day(at)}`, cls: "" };
}

const start = (n: Network, ws: string) => `/admin/hub/oauth/${n}/start?workspace=${encodeURIComponent(ws)}`;
const chip = (s: AccountStatus) => {
  const [label, ic] = STATUS[s];
  return `<span${s === "limited" ? ` title="${LIMITED_REASON}"` : ""} class="chip2 ${s}">${ic === "info" ? icon("info", 14, 2.2) : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ic}</svg>`}${label}</span>`;
};

function accountRow(a: SocialAccount, spaces: Workspace[], dm: SocialAccount | undefined, edit: boolean, now: number): string {
  const k = esc(a.id);
  const exp = expiry(a.tokenExpiresAt, now);
  const note = a.dmEngine
    ? `<span class="dm">${icon("chat", 14, 2)}DMs e automações ligadas</span>`
    : a.network === "instagram" && dm
      ? `<span class="sub" style="margin-top:2px">Só publica e mostra métricas. DMs ficam em ${esc(dm.name)}.</span>`
      : "";
  const move =
    edit && spaces.length > 1
      ? `<form method="post" action="${PATH}/${k}/move" class="mv"><div><label for="m-${k}">Mover para a marca</label><select id="m-${k}" name="workspace">${spaces
          .map((w) => `<option value="${esc(w.id)}"${w.id === a.workspaceId ? " selected" : ""}>${esc(w.name)}</option>`)
          .join("")}</select></div><button type="submit" class="b">Mover</button></form>`
      : "";
  const renew = a.status === "reconnect" ? ["Reconectar", "b pri"] : exp.cls ? ["Renovar acesso", "b"] : null;
  const actions = !edit
    ? ""
    : a.dmEngine
      ? `<div class="act"><button type="button" class="b dz" disabled aria-describedby="d-${k}">Desconectar</button><span class="sub" id="d-${k}">A conta de DMs é trocada em <a href="/admin/settings">Configurações</a></span></div>`
      : `<div class="act">${renew ? `<a class="${renew[1]}" href="${esc(start(START[a.network], a.workspaceId))}">${renew[0]}</a>` : ""}<form method="post" action="${PATH}/${k}/disconnect" onsubmit="return confirm('Desconectar esta conta do Ecoa?')"><button type="submit" class="b dz" aria-label="Desconectar ${esc(a.name)}">Desconectar</button></form></div>`;
  return `<div class="row"><div class="who">${glyph(a.network)}<div style="min-width:0"><b>${esc(a.name)}</b><span class="sub">${KIND[a.network]}</span>${note}${a.scopes.length ? `<details><summary>Permissões (${a.scopes.length})</summary><span class="sub">${a.scopes.map(esc).join(", ")}</span></details>` : ""}</div></div>
<div class="st">${chip(a.status)}<span class="sub ${exp.cls}">${exp.text}</span>${a.status === "limited" ? `<span class="sub">${LIMITED_REASON}</span>` : ""}</div>${move}${actions}</div>`;
}

function connectRow(n: Network, ws: Workspace): string {
  const alt = n === "instagram" ? `<a class="alt" href="${esc(start("instagram", ws.id))}">Instagram sem Página do Facebook</a>` : "";
  return `<div class="row"><div class="who">${glyph(n)}<div><b>${NET[n]}</b><span class="sub">Nenhuma conta conectada${n === "linkedin" ? ". Só perfil pessoal, sem métricas; o acesso vale 60 dias" : ""}</span></div></div>
<div class="act"><a class="b" href="${esc(start(START[n], ws.id))}" aria-label="Conectar ${NET[n]} em ${esc(ws.name)}">Conectar ${NET[n]}</a>${alt}</div></div>`;
}

export async function accountsPage(env: HubEnv, req: Request, who: Role): Promise<Response> {
  const now = Date.now();
  const q = new URL(req.url).searchParams;
  const [spaces, accounts] = await Promise.all([listWorkspaces(env.DB), listAccounts(env.DB)]);
  const edit = who === "admin";
  const dm = accounts.find((a) => a.dmEngine);
  const ok = q.get("ok") ?? "";
  const erro = Object.hasOwn(ERRO, q.get("erro") ?? "") ? ERRO[q.get("erro") as OauthError] : "";
  const notices =
    (/^\d{1,4}$/.test(ok) ? `<p class="msg ok" role="status">${Number(ok)} conta(s) conectada(s).</p>` : "") + (erro ? `<p class="msg bad" role="alert">${erro}</p>` : "");
  const brand = brandParam(req);
  const shown = spaces.some((w) => w.id === brand) ? spaces.filter((w) => w.id === brand) : spaces;
  const cards = shown
    .map((w) => {
      const mine = accounts.filter((a) => a.workspaceId === w.id);
      const missing = edit ? NETS.filter((n) => !mine.some((a) => a.network === n)) : [];
      const k = esc(w.id);
      return `<section class="card" aria-labelledby="h-${k}"><div class="ws-h"><span class="dot" style="background:${esc(w.color)}" aria-hidden="true"></span><h2 id="h-${k}">${esc(w.name)}</h2></div>
${mine.map((a) => accountRow(a, spaces, dm, edit, now)).join("")}${missing.map((n) => connectRow(n, w)).join("")}${!mine.length && !edit ? '<p class="note" style="margin-top:12px">Nenhuma conta conectada nesta marca.</p>' : ""}</section>`;
    })
    .join("");
  const intro = `<p class="intro">Cada conta pertence a uma marca. O acesso de cada rede vence de tempos em tempos; o Ecoa avisa aqui 7 dias antes de vencer. O LinkedIn conecta só o seu perfil pessoal e pede reconexão a cada 60 dias.</p>`;
  // DESIGN.md: "Conectar conta" in the title bar, a menu of network by brand.
  const menu = shown
    .map((w) => `${shown.length > 1 ? `<p>${esc(w.name)}</p>` : ""}${NETS.map((n) => `<a href="${esc(start(START[n], w.id))}">${glyph(n, true)}${NET[n]}<span class="sr"> em ${esc(w.name)}</span></a>`).join("")}`)
    .join("");
  const actions = edit ? `<div class="hb"><details class="ac new"><summary class="b pri">${icon("plus", 18, 2)}Conectar conta</summary><div>${menu}</div></details></div>` : "";
  return page("Contas", `${HUB_CSS}${CSS}<div class="hb ac">${notices}${intro}${cards}</div>`, who, env, { actions });
}

// POST /admin/hub/accounts/:id/disconnect and /admin/hub/accounts/:id/move (form field workspace). Admin only (routes.ts).
export async function accountsPost(env: HubEnv, req: Request, id: string, action: "disconnect" | "move"): Promise<Response> {
  const a = await getAccount(env.DB, id);
  if (!a) return new Response("Essa conta não existe mais.", { status: 404 });
  if (action === "move") {
    const ws = String((await req.formData()).get("workspace") ?? "");
    if (!(await listWorkspaces(env.DB)).some((w) => w.id === ws)) return new Response("Essa marca não existe.", { status: 400 });
    await moveAccount(env.DB, id, ws, Date.now());
  } else {
    if (a.dmEngine) return new Response("A conta de DMs é trocada em Configurações.", { status: 400 });
    // A missing key or an unreadable token must not keep the row: then there is just nothing to revoke.
    let tokens: TokenSet | null = null;
    try {
      const key = env.HUB_TOKEN_KEY ? await importKey(env.HUB_TOKEN_KEY) : null;
      tokens = key ? await loadTokens(env.DB, id, key) : null;
    } catch {
      // ignored on purpose (see above)
    }
    // Posts that never went out go with the account. Published or in-flight ones keep it as history: the row stays,
    // without its token, as "Reconectar" (and in-flight ones then fail as disconnected). D1 enforces the foreign keys.
    const UNSENT = "account_id = ?1 AND status IN ('draft', 'scheduled', 'failed')";
    const USED = "EXISTS (SELECT 1 FROM hub_variants WHERE account_id = ?1)";
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM hub_post_automations WHERE variant_id IN (SELECT id FROM hub_variants WHERE ${UNSENT})`).bind(id),
      env.DB.prepare(`DELETE FROM hub_variants WHERE ${UNSENT}`).bind(id),
      env.DB.prepare("DELETE FROM hub_posts WHERE status IN ('draft', 'scheduled', 'publishing', 'failed') AND NOT EXISTS (SELECT 1 FROM hub_variants v WHERE v.post_id = hub_posts.id)"),
      env.DB.prepare(`UPDATE hub_accounts SET status = 'reconnect', token_sealed = NULL, updated_at = ?2 WHERE id = ?1 AND dm_engine = 0 AND ${USED}`).bind(id, now),
      env.DB.prepare(`DELETE FROM hub_accounts WHERE id = ?1 AND dm_engine = 0 AND NOT ${USED}`).bind(id),
    ]);
    // Best effort at the network, only once the rows are settled: a network error never keeps the account connected.
    try {
      if (tokens) await adapters[a.network]?.disconnect(env, tokens);
    } catch {
      // ignored on purpose (see above)
    }
  }
  return Response.redirect(new URL(PATH, req.url).toString(), 303);
}
