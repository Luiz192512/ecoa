// Composer (task 3.5): write once, pick accounts, adjust each network's caption, attach media, schedule or publish now.
// Also holds what the Calendário shares with it: the Brasília time helpers, glyphs, status pills and the page CSS.
import { esc, page, type Role } from "../../admin";
import { NEXT_POST } from "../../comments";
import { icon } from "../../theme";
import { listAccounts, listWorkspaces } from "../accounts";
import { mediaInfo } from "../media";
import { checkPost, getPost, savePost, type PostInput, type PostView } from "../publish";
import type { HubEnv, MediaInfo, Network, PostStatus, SocialAccount, VariantStatus } from "../types";

export const TZ = "America/Sao_Paulo";
const PATH = "/admin/hub/compose";
export const NET: Record<Network, string> = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn" };
const KIND: Record<Network, string> = { instagram: "Conta profissional do Instagram", facebook: "Página do Facebook", linkedin: "Perfil pessoal do LinkedIn" };
const GLYPH: Record<Network, [string, string]> = { instagram: ["IG", "#b4237a"], facebook: ["FB", "#1b5fd1"], linkedin: ["LI", "#0f766e"] };
// Caption limits the counters show (validate.ts is what enforces them).
export const LIMIT: Record<Network, number> = { instagram: 2200, facebook: 63206, linkedin: 3000 };
// What each network takes, shown under its caption. The numbers are validate.ts's LIMITS (and docs/hub/plan.md).
const NET_NOTE: Record<Network, string> = {
  instagram: "Instagram: precisa de mídia. Foto JPEG até 8 MB, de 4:5 a 1,91:1; carrossel de 2 a 10 fotos; reel de 3 s a 15 min, até 300 MB; story em vídeo até 60 s e 100 MB.",
  facebook: "Facebook: até 10 imagens de 4 MB cada, ou um vídeo de até 20 min e 1 GB; reel de 3 a 90 s.",
  linkedin: "LinkedIn: até 20 imagens (JPG, PNG ou GIF), ou um vídeo MP4 de 3 s a 30 min, até 500 MB. Só perfil pessoal, sem métricas; o acesso vale 60 dias e depois é preciso reconectar em Contas.",
};
// options.kind per network; anything else from the browser is dropped.
const FORMATS: Record<Network, [string, string][]> = {
  instagram: [["feed", "Feed"], ["reel", "Reel"], ["story", "Story"], ["carousel", "Carrossel"]],
  facebook: [["feed", "Post"], ["reel", "Reel"]],
  linkedin: [],
};
// Hard caps before anything reaches savePost: the largest network limit, and sane list sizes.
const MAX_CAPTION = 63206;
const MAX_VARIANTS = 30;
const MAX_MEDIA = 20;
const MAX_BODY = 1_000_000;
const MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export const POST_STATUS: Record<PostStatus, string> = {
  draft: "Rascunho",
  scheduled: "Agendado",
  publishing: "Publicando",
  published: "Publicado",
  partial: "Parcial",
  failed: "Falhou",
};
export const VARIANT_STATUS: Record<VariantStatus, string> = {
  draft: "Rascunho",
  scheduled: "Agendado",
  queued: "Na fila",
  publishing: "Publicando",
  published: "Publicado",
  failed: "Falhou",
};

// --- Brasília time. Computed from the time zone (no fixed offset), the same way the browser does in the script below.

const DTF = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
function parts(ms: number): Record<string, number> {
  const p: Record<string, number> = {};
  for (const x of DTF.formatToParts(new Date(ms))) if (x.type !== "literal") p[x.type] = Number(x.value);
  return p;
}
// How far Brasília's wall clock is from UTC at this instant, in ms (negative west of UTC).
function offset(ms: number): number {
  const p = parts(ms);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}
// "2026-12-10", "19:00" in Brasília -> UTC ms.
export function zonedUtc(date: string, time: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  return guess - offset(guess - offset(guess));
}
export function localParts(ms: number): { date: string; time: string } {
  const p = parts(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return { date: `${p.year}-${two(p.month)}-${two(p.day)}`, time: `${two(p.hour % 24)}:${two(p.minute)}` };
}
// "10 dez 2026, 19:00"
export function fmtWhen(ms: number): string {
  const { date, time } = localParts(ms);
  return `${Number(date.slice(8))} ${MES[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}, ${time}`;
}

// The same two functions for the browser (it can't import the Worker's code). test/hub_compose.test.ts runs both.
export const TZ_JS = `var TZ=${JSON.stringify(TZ)};
function tzOff(ms){var p={};new Intl.DateTimeFormat("en-US",{timeZone:TZ,hourCycle:"h23",year:"numeric",month:"numeric",day:"numeric",hour:"numeric",minute:"numeric",second:"numeric"}).formatToParts(new Date(ms)).forEach(function(x){p[x.type]=Number(x.value)});return Date.UTC(p.year,p.month-1,p.day,p.hour%24,p.minute,p.second)-Math.floor(ms/1000)*1000}
function zonedUtc(d,t){var a=d.split("-").map(Number),b=t.split(":").map(Number),g=Date.UTC(a[0],a[1]-1,a[2],b[0],b[1]);return g-tzOff(g-tzOff(g))}`;

// --- Shared UI bits (the Calendário imports these).

// The brand in view: the page's own ?ws (empty = all), else the sidebar switcher's cookie. Callers check it exists.
export const brandParam = (req: Request) => new URL(req.url).searchParams.get("ws") ?? req.headers.get("Cookie")?.match(/(?:^|;\s*)ws=([\w-]+)/)?.[1] ?? "";

export const glyph = (n: Network, small = false) => `<span class="gl${small ? " s" : ""}" style="background:${GLYPH[n][1]}" aria-hidden="true">${GLYPH[n][0]}</span>`;
export const pill = (label: string, cls: string) => `<span class="pill st-${cls}">${label}</span>`;
export const LIMITED_REASON = "A rede limita o que o Ecoa consegue ler desta conta. Os números podem chegar com atraso.";
export const brandColor = (c: string) => (/^#[0-9a-f]{6}$/i.test(c) ? c : "#6b6b6b");
export const jsonForScript = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

// Tokens theme.ts doesn't have yet (DESIGN.md: --edge, --warn, --onpri), scoped to .hb with the same light / dark rules.
export const HUB_CSS = `<style>
.hb{--edge:#8a8a8a;--warn:#8a5a00;--onpri:#fff;line-height:20px}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]) .hb{--edge:#6f6f6f;--warn:#f5b041;--onpri:#000}}
:root[data-theme=dark] .hb{--edge:#6f6f6f;--warn:#f5b041;--onpri:#000}
.hb .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.hb a:focus-visible,.hb button:focus-visible,.hb input:focus-visible,.hb select:focus-visible,.hb textarea:focus-visible{outline:2px solid var(--pri);outline-offset:2px}
.hb .b{display:inline-flex;align-items:center;justify-content:center;gap:8px;width:auto;height:auto;min-height:44px;margin:0;padding:0 16px;border-radius:8px;font-size:14px;font-weight:600;line-height:20px;white-space:nowrap;text-decoration:none;border:1px solid var(--edge);background:var(--panel);color:var(--ink);cursor:pointer}
.hb .b:hover{filter:brightness(.94);text-decoration:none}
.hb .b.pri{border-color:var(--pri);background:var(--pri);color:var(--onpri)}
.hb .b.dz{color:var(--down)}
.hb .b.ic{width:44px;padding:0}
.hb .b:disabled{opacity:.5;cursor:not-allowed;filter:none}
.hb .gl{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:6px;color:#fff;font-size:10px;font-weight:700;letter-spacing:.02em;flex:none}
.hb .gl.s{width:16px;height:16px;border-radius:4px;font-size:9px}
.hb .pill{display:inline-flex;align-items:center;padding:1px 8px;border-radius:999px;border:1px solid currentColor;background:none;margin:0;font-size:12px;font-weight:600;line-height:18px;white-space:nowrap}
.hb .chp{display:inline-flex;align-items:center;gap:4px;padding:1px 8px 1px 6px;border-radius:999px;border:1px solid currentColor;font-size:12px;font-weight:600;line-height:18px;white-space:nowrap}
.hb .chp.ok{color:var(--up)}.hb .chp.bad{color:var(--down)}.hb .chp.lim2{color:var(--warn)}
.hb textarea[aria-invalid=true]{border-color:var(--down)}
.hb .st-draft{color:var(--mut)}.hb .st-scheduled,.hb .st-queued{color:var(--pri)}.hb .st-publishing{color:var(--warn)}.hb .st-published{color:var(--up)}.hb .st-failed,.hb .st-partial{color:var(--down)}
.hb .dot{display:inline-block;width:14px;height:14px;border-radius:50%;flex:none;box-shadow:0 0 0 2px var(--panel),0 0 0 3px var(--edge)}
.hb .msg{padding:12px 16px;border-radius:8px;border:1px solid currentColor;margin:0 0 16px;font-weight:600;background:var(--panel)}
.hb .msg.ok{color:var(--up)}.hb .msg.bad{color:var(--down)}
.hb .msg:empty{display:none}
.hb input,.hb select{border-color:var(--edge);min-height:44px}
.hb textarea{display:block;width:100%;min-height:44px;margin:0;padding:10px 12px;border:1px solid var(--edge);border-radius:8px;background:var(--field);color:var(--ink);font:inherit;font-size:14px;line-height:20px;resize:vertical;box-sizing:border-box}
.hb .sub{display:block;font-size:12px;line-height:16px;color:var(--mut)}
.hb .err{margin:4px 0 0;padding:0;list-style:none;color:var(--down);font-size:13px;line-height:19px}
.hb .err:empty{display:none}
.hb .card h2{font-size:16px;line-height:22px;font-weight:600;margin:0 0 12px}
.hb .empty{display:flex;flex-direction:column;gap:10px;align-items:flex-start}
.hb .empty .tag{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:700;color:var(--mut);background:none;padding:0}
.hb .empty p{margin:0;font-size:13px;line-height:19px;color:var(--mut)}
@media (prefers-reduced-motion:reduce){.hb *{transition:none!important}}
</style>`;

const CSS = `<style>
.cx .cols{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start}
.cx .c1{flex:1.3 1 440px;min-width:0}.cx .c2{flex:1 1 280px;min-width:0}.cx .c3{flex:1 1 280px;min-width:0}
.cx fieldset{border:0;margin:0 0 12px;padding:0;min-width:0}
.cx legend{font-size:12px;font-weight:600;color:var(--mut);margin:6px 0;padding:0}
.cx .acc{margin:0 0 12px}
.cx .sw{position:relative;display:flex;align-items:center;gap:12px;min-height:44px;margin:0;font-size:14px;font-weight:600;color:var(--ink);cursor:pointer}
.cx .sw input{position:absolute;opacity:0;width:1px;height:1px;min-height:0;margin:0;padding:0}
.cx .sw i{position:relative;width:40px;height:24px;border-radius:12px;background:var(--edge);flex:none}
.cx .sw i::after{content:"";position:absolute;top:2px;left:2px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.3)}
.cx .sw input:checked+i{background:var(--pri)}.cx .sw input:checked+i::after{left:18px}
.cx .sw input:focus-visible+i{outline:2px solid var(--pri);outline-offset:2px}
.cx .sw .sub{font-weight:400;overflow-wrap:anywhere}
.cx .chk{list-style:none;margin:0;padding:0}
.cx .chk li{display:flex;gap:10px;align-items:flex-start;padding:9px 0;border-top:1px solid var(--line);font-size:13px;line-height:19px;overflow-wrap:anywhere}
.cx .chk li>span:first-child{display:grid;flex:none}
.cx .chk .ok>span:first-child{color:var(--up)}.cx .chk .warn>span:first-child{color:var(--warn)}.cx .chk .bad>span:first-child{color:var(--down)}
.cx .cnt{display:flex;flex-wrap:wrap;gap:4px 16px;margin:6px 0 0;font-size:12px;line-height:16px;color:var(--mut)}
.cx .cnt b{color:var(--ink);font-variant-numeric:tabular-nums}
.cx .cnt .over,.cx .cnt .over b{color:var(--down)}
.cx #cx-warn{color:var(--warn)}.cx #cx-warn:empty{display:none}
.cx [role=tablist]{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 12px}
.cx [role=tab]{display:inline-flex;align-items:center;gap:8px;max-width:100%;text-align:left;width:auto;height:auto;min-height:44px;margin:0;padding:0 12px;border-radius:10px;border:1px solid var(--line);background:var(--panel);color:var(--ink);font-weight:600;cursor:pointer}
.cx [role=tab][aria-selected=true]{border-color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink)}
.cx [role=tab][hidden]{display:none}
.cx .bd{font-size:11px;font-weight:700;padding:1px 7px;border-radius:999px;border:1px solid currentColor;line-height:16px}
.cx .bd.ok{color:var(--up)}.cx .bd.warn{color:var(--warn)}.cx .bd.bad{color:var(--down)}
.cx .bd:empty{display:none}
.cx .opts{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-top:14px}
.cx .opts select{margin:0}
.cx .media{display:flex;flex-wrap:wrap;gap:12px;margin:0 0 12px;padding:0;list-style:none}
.cx .media:empty{display:none}
.cx .tile{width:132px;display:flex;flex-direction:column;gap:4px;font-size:12px;line-height:16px}
.cx .tile.drag{opacity:.5}
.cx .tile.bad .th{outline:2px solid var(--down);outline-offset:-2px}
.cx .th{position:relative;width:120px;height:150px;border-radius:8px;overflow:hidden;background:linear-gradient(160deg,#c9b8a6,#6b5a4a);display:flex;align-items:flex-end;padding:6px;color:#fff;font-weight:700;box-sizing:border-box;cursor:grab}
.cx .th img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.cx .th span{position:relative;background:rgba(0,0,0,.6);border-radius:999px;padding:1px 8px}
.cx .fn{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cx .meta{color:var(--mut)}.cx .tile.bad .meta{color:var(--down)}
.cx .bar{height:6px;border-radius:3px;background:var(--soft);overflow:hidden}.cx .bar i{display:block;height:100%;width:0;background:var(--pri)}
.cx .mv{display:flex;gap:4px;flex-wrap:wrap}
.cx .mv .b{min-height:32px;padding:0 8px;font-size:12px}.cx .mv .b.ic{width:32px;padding:0}
.cx .drop{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-height:96px;margin:0;padding:16px;border:2px dashed var(--edge);border-radius:8px;color:var(--ink);font-size:14px;font-weight:600;text-align:center;cursor:pointer}
.cx .drop.over{border-color:var(--pri);background:var(--soft)}
.cx .drop:focus-within{outline:2px solid var(--pri);outline-offset:2px}
.cx .when{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}
.cx .when input{margin:0}
.cx .acts{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0 12px}
.cx .pv{border:1px solid var(--line);border-radius:8px;padding:12px;margin:0 0 12px}
.cx .pv-h{display:flex;align-items:center;gap:8px;margin:0 0 8px;font-weight:600}
.cx .pv-m{display:grid;place-items:center;aspect-ratio:4/5;max-height:260px;width:100%;border-radius:6px;overflow:hidden;background:linear-gradient(160deg,#c9b8a6,#6b5a4a);color:#fff;font-weight:700;font-size:12px}
.cx .pv-m img{width:100%;height:100%;object-fit:cover}
.cx .pv p{margin:8px 0 0;font-size:13px;line-height:19px;white-space:pre-wrap;overflow-wrap:anywhere}
.cx .pv p .more{color:var(--mut)}
</style>`;

interface Waiting {
  id: number;
  name: string;
  keyword: string;
}

// Live comment automations waiting for the next post: the ones task 3.6 can bind (bindAutomation in src/hub/engine.ts).
export async function waitingTriggers(db: D1Database): Promise<Waiting[]> {
  const { results } = await db
    .prepare(`SELECT id, COALESCE(NULLIF(name, ''), keyword) AS name, keyword FROM triggers WHERE source = 'comment' AND media_id = ?1 AND enabled = 1 AND deleted_at IS NULL ORDER BY id`)
    .bind(NEXT_POST)
    .all<Waiting>();
  return results;
}

const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.round(ms / 1000) % 60).padStart(2, "0")}`;
const mediaMeta = (m: MediaInfo) =>
  m.mime.startsWith("video/") ? `Vídeo${m.durationMs ? ` ${mmss(m.durationMs)}` : ""}` : `Foto${m.width && m.height ? ` ${m.width} × ${m.height}` : ""}`;

// One media tile. The browser clones the <template> version (empty name and meta) for each new upload.
const tile = (key: string, name: string, meta: string, label: string) =>
  `<li class="tile"${key ? ` data-key="${esc(key)}"` : ""} draggable="true"><div class="th"><span>${esc(label)}</span></div><b class="fn">${esc(name)}</b><span class="meta">${esc(meta)}</span>
<div class="mv"><button type="button" class="b ic" data-mv="-1" aria-label="Mover ${esc(name)} para trás">${icon("back", 16, 2)}</button><button type="button" class="b ic" data-mv="1" aria-label="Mover ${esc(name)} para frente">${icon("chevron", 16, 2)}</button><button type="button" class="b dz" data-rm>Remover<span class="sr"> ${esc(name)}</span></button></div></li>`;

function accountSwitch(a: SocialAccount, on: boolean): string {
  const k = esc(a.id);
  return `<div class="acc" data-ws="${esc(a.workspaceId)}" data-st="${a.status}"><label class="sw"><input type="checkbox" role="switch" value="${k}" data-net="${a.network}" data-name="${esc(a.name)}" aria-describedby="ea-${k}"${on ? " checked" : ""}><i aria-hidden="true"></i><span>Publicar no ${NET[a.network]}<span class="sub">${esc(a.name)}, ${KIND[a.network]}${a.status === "reconnect" ? ", precisa reconectar" : ""}</span></span></label><ul class="err" id="ea-${k}"></ul></div>`;
}

function accountPanel(a: SocialAccount, v: PostView["variants"][number] | undefined, shared: string, waiting: Waiting[], bound: number[]): string {
  const k = esc(a.id);
  const cap = v ? v.caption : shared;
  const kind = typeof v?.options.kind === "string" ? v.options.kind : "";
  const formats = FORMATS[a.network];
  const fmt = formats.length
    ? `<div><label for="k-${k}">Formato no ${NET[a.network]}</label><select id="k-${k}" data-opt="kind">${formats.map(([val, label]) => `<option value="${val}"${val === kind ? " selected" : ""}>${label}</option>`).join("")}</select></div>`
    : "";
  const auto =
    a.network === "instagram" && a.dmEngine
      ? waiting.length
        ? `<div><label for="a-${k}">Ao publicar, ativar automação</label><select id="a-${k}" data-trig aria-describedby="ah-${k}"><option value="">Nenhuma</option>${waiting
            .map((t) => `<option value="${t.id}"${bound.includes(t.id) ? " selected" : ""}>${esc(t.name)}</option>`)
            .join("")}</select><span class="sub" id="ah-${k}" style="margin-top:6px">Quem comentar a palavra recebe a DM assim que o post for publicado.</span></div>`
        : `<p class="sub" style="margin:0">Nenhuma automação de comentário está esperando o próximo post. Crie uma em <a href="/admin/automations">Automação</a> e escolha "próximo post".</p>`
      : "";
  return `<div role="tabpanel" id="p-${k}" aria-labelledby="t-${k}" data-net="${a.network}" hidden>
${accountSwitch(a, Boolean(v))}<label for="c-${k}">Legenda para ${esc(a.name)}</label><textarea id="c-${k}" rows="8" data-own="${v && v.caption !== shared ? 1 : 0}" aria-describedby="n-${k}">${esc(cap)}</textarea>
<p class="cnt" id="n-${k}"><span><b>0</b> de ${LIMIT[a.network].toLocaleString("pt-BR")} caracteres</span>${a.network === "instagram" ? "<span><b>0</b> de 30 hashtags</span>" : ""}</p>
<span class="sub">Mudou aqui? Esta conta deixa de seguir a legenda principal.</span>
<p class="sub" style="margin:8px 0 0">${NET_NOTE[a.network]}</p>
${fmt || auto ? `<div class="opts">${fmt}${auto}</div>` : ""}</div>`;
}

export async function composePage(env: HubEnv, req: Request, who: Role): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const now = Date.now();
  const [spaces, accounts, waiting] = await Promise.all([listWorkspaces(env.DB), listAccounts(env.DB), waitingTriggers(env.DB)]);
  const edit = who === "admin";
  const postId = q.get("post") ?? "";
  const post = /^[\w-]{1,64}$/.test(postId) ? await getPost(env.DB, postId) : null;
  const actions = `<a class="b" href="/admin/hub">${icon("back", 18, 2)}Voltar ao Início</a>`;
  const wrap = (body: string) => page("Criar", `${HUB_CSS}${CSS}<div class="hb cx">${body}</div>`, who, env, { title: post ? "Editar post" : "Criar post", actions: `<div class="hb">${actions}</div>` });
  if (postId && !post) return wrap(`<p class="msg bad" role="alert">Esse post não existe mais.</p>`);
  if (post && post.status !== "draft" && post.status !== "scheduled")
    return wrap(`<p class="msg bad" role="alert">Este post já saiu (${POST_STATUS[post.status]}) e não pode mais ser editado.</p><a class="b" href="/admin/hub/posts/${esc(post.id)}">Ver o post</a>`);
  if (!accounts.length)
    return wrap(
      `<section class="card empty"><span class="tag">${icon("info", 16, 2.2)}Vazio</span><b>Nenhuma conta conectada</b><p>Conecte o Instagram, o Facebook ou o LinkedIn de uma marca para criar o primeiro post.</p>${edit ? `<a class="b pri" href="/admin/hub/accounts">Conectar conta</a>` : ""}</section>`,
    );

  const wsParam = brandParam(req);
  const ws = post?.workspaceId ?? (spaces.some((w) => w.id === wsParam) ? wsParam : (accounts[0]?.workspaceId ?? spaces[0]?.id ?? "default"));
  const shared = post?.variants[0]?.caption ?? "";
  const byAcc = new Map(post?.variants.map((v) => [v.accountId, v]) ?? []);
  // Every variant carries the same media list (one drop zone for the post).
  const keys = post?.variants[0]?.mediaKeys ?? [];
  let media: MediaInfo[] = [];
  if (keys.length) media = await mediaInfo(env.DB, keys).catch(() => []);
  const bound = post?.variants.length
    ? (
        await env.DB.prepare(`SELECT trigger_id FROM hub_post_automations WHERE variant_id IN (${post.variants.map(() => "?").join(",")})`)
          .bind(...post.variants.map((v) => v.id))
          .all<{ trigger_id: number }>()
      ).results.map((r) => r.trigger_id)
    : [];
  const at = post?.scheduledAt ? localParts(post.scheduledAt) : null;
  const dateParam = q.get("date") ?? "";
  const today = localParts(now).date;
  const date = at?.date ?? (/^\d{4}-\d{2}-\d{2}$/.test(dateParam) && dateParam >= today ? dateParam : "");

  const brandOpts = spaces.map((w) => `<option value="${esc(w.id)}"${w.id === ws ? " selected" : ""}>${esc(w.name)}</option>`).join("");
  const noAcc = spaces
    .filter((w) => !accounts.some((a) => a.workspaceId === w.id))
    .map((w) => `<p class="sub" data-none="${esc(w.id)}"${w.id === ws ? "" : " hidden"}>Esta marca não tem contas conectadas. <a href="/admin/hub/accounts">Conectar conta</a></p>`)
    .join("");
  const tabs = accounts
    .map((a) => `<button type="button" role="tab" id="t-${esc(a.id)}" aria-controls="p-${esc(a.id)}" aria-selected="false" tabindex="-1"${a.workspaceId === ws ? "" : " hidden"}>${glyph(a.network)}${esc(a.name)}<span class="bd" id="bd-${esc(a.id)}"></span></button>`)
    .join("");
  const panels = accounts.map((a) => accountPanel(a, byAcc.get(a.id), shared, waiting, bound)).join("");
  const tiles = keys
    .map((k) => {
      const m = media.find((x) => x.key === k);
      const name = k.split("/").pop() ?? k;
      return m ? tile(k, name, mediaMeta(m), m.mime.startsWith("video/") ? "Vídeo" : "Foto") : tile(k, name, "Arquivo enviado", "Mídia");
    })
    .join("");

  const body = `<div class="cols"${edit ? "" : ' inert aria-disabled="true"'} id="cx"${post ? ` data-post="${esc(post.id)}"` : ""}>
<div class="c1"><section class="card" aria-labelledby="h-post"><h2 id="h-post">Post</h2>
<label for="cx-ws">Marca</label><select id="cx-ws">${brandOpts}</select>
${noAcc}
<label for="cx-cap">Legenda (vale para todas as contas)</label><textarea id="cx-cap" rows="8" aria-describedby="cx-cnt">${esc(shared)}</textarea>
<p class="cnt" id="cx-cnt"></p></section>
<section class="card" aria-labelledby="h-adj"><h2 id="h-adj">Onde publicar</h2><div role="tablist" aria-label="Conta em edição">${tabs}</div>${panels}
<div class="empty" id="cx-pick"><span class="tag">${icon("info", 16, 2.2)}Vazio</span><b>Escolha pelo menos uma rede</b><p>Ligue "Publicar no Instagram", "Publicar no Facebook" ou "Publicar no LinkedIn" para continuar.</p></div></section>
<section class="card" aria-labelledby="h-media"><h2 id="h-media">Mídia <span class="sub" style="display:inline;font-weight:400">vale para todas as contas</span></h2>
<ul class="media" id="cx-media" aria-label="Arquivos do post, na ordem em que saem">${tiles}</ul>
<label class="drop" id="cx-drop">${icon("up", 22, 1.8)}Adicionar foto ou vídeo<span class="sub">ou arraste os arquivos para cá</span><input class="sr" id="cx-file" type="file" accept="image/*,video/*" multiple></label>
<template id="cx-tile">${tile("", "", "", "")}</template></section></div>
<div class="c2">${edit ? `<section class="card" aria-labelledby="h-chk"><h2 id="h-chk">Verificações</h2><ul class="chk" id="cx-checks"></ul></section>
<template id="cx-ic"><span>${icon("check", 16, 2.4)}</span><span>${icon("alert", 16, 2.2)}</span><span>${icon("x", 16, 2.4)}</span></template>` : ""}<section class="card" aria-labelledby="h-when"><h2 id="h-when">Agendamento</h2>
<div class="when"><div><label for="cx-date">Data</label><input id="cx-date" type="date" value="${esc(date)}" min="${today}"></div><div><label for="cx-time">Horário (Brasília)</label><input id="cx-time" type="time" value="${esc(at?.time ?? "")}"></div></div>
<p class="cnt" id="cx-warn" role="status"></p>
${edit ? `<div class="acts"><button type="button" class="b" data-go="draft">Salvar rascunho</button><button type="button" class="b" data-go="now">Publicar agora</button><button type="button" class="b pri" data-go="schedule">Agendar</button></div>` : '<p class="sub" style="margin-top:12px">Você está vendo sem permissão para editar.</p>'}
<p class="msg" id="cx-status" role="status" aria-live="polite"></p></section></div>
<div class="c3"><section class="card" aria-labelledby="h-prev"><h2 id="h-prev">Prévia</h2><div id="cx-prev"></div><p class="sub">Prévia aproximada. Cada rede pode cortar o texto em outro ponto.</p></section></div>
</div><div class="sr" id="cx-live" aria-live="polite"></div>${edit ? `<script>${TZ_JS}\n${SCRIPT}</script>` : ""}`;
  return wrap(body);
}

// The page's one script. Plain ES2017 (no build step); every text it adds goes through textContent.
const SCRIPT = String.raw`(function(){
var $=function(s,r){return (r||document).querySelector(s)},$$=function(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))},id=function(x){return document.getElementById(x)};
var LIM=${JSON.stringify(LIMIT)},NETN=${JSON.stringify(NET)},CUT={instagram:125,facebook:250,linkedin:210};
var root=id("cx"),ws=id("cx-ws"),cap=id("cx-cap"),st=id("cx-status"),live=id("cx-live"),list=id("cx-media"),drop=id("cx-drop"),file=id("cx-file");
var boxes=$$(".acc input[type=checkbox]");
var result=null,asked="",timer=null,seq=0;
var nf=function(n){return n.toLocaleString("pt-BR")},len=function(s){return Array.from(s).length},tags=function(s){return (s.match(/#[\p{L}\p{N}_]+/gu)||[]).length};
function say(t,bad){st.textContent=t;st.className="msg"+(t?(bad?" bad":" ok"):"")}
function checked(){return boxes.filter(function(b){return b.checked})}
function counter(el,s,net){var n=len(s),h=el.children;h[0].className=n>LIM[net]?"over":"";h[0].firstChild.textContent=nf(n);var ta=el.parentNode.querySelector("textarea");if(ta)ta.setAttribute("aria-invalid",n>LIM[net]);if(h[1]){var t=tags(s);h[1].className=t>30?"over":"";h[1].firstChild.textContent=nf(t)}return n>LIM[net]}
function sel(tab){$$("[role=tab]").forEach(function(t){var on=t===tab;t.setAttribute("aria-selected",on);t.tabIndex=on?0:-1;id(t.getAttribute("aria-controls")).hidden=!on})}
function body(mode){var keys=$$("li[data-key]",list).map(function(li){return li.dataset.key});
  return {workspaceId:ws.value,draft:mode==="draft",variants:checked().map(function(b){var p=id("p-"+b.value),k=$("[data-opt=kind]",p),tr=$("[data-trig]",p),v={accountId:b.value,caption:$("textarea",p).value,mediaKeys:keys,options:{}};
    if(k)v.options.kind=k.value;if(tr&&tr.value)v.triggerIds=[Number(tr.value)];return v})}}
// The checklist: validate() runs on the server (check: true saves nothing), so the rules live in one place.
function check(){var b=body("draft");b.scheduledAt=null;b.check=true;var s=JSON.stringify(b);if(s===asked)return;asked=s;result=null;clearTimeout(timer);var n=++seq;
  if(!b.variants.length||$("li[data-up]",list))return;
  timer=setTimeout(function(){fetch(location.pathname,{method:"POST",headers:{"Content-Type":"application/json"},body:s}).then(function(r){return r.json()}).catch(function(){return {error:"Sem conexão: não deu para conferir."}}).then(function(j){if(n!==seq)return;result=j;draw()})},400)}
function state(b){var p=id("p-"+b.value),net=b.dataset.net,out=[];
  if(len($("textarea",p).value)>LIM[net])out.push(["bad","A legenda passou do limite de "+nf(LIM[net])+" caracteres."]);
  $$("li.bad",list).forEach(function(li){out.push(["bad",$(".fn",li).textContent+" foi recusado. Remova ou troque o arquivo."])});
  var up=$$("li[data-up]",list);up.forEach(function(li){out.push(["warn","Esperando o envio de "+$(".fn",li).textContent+" terminar."])});
  if(up.length)return out;
  if(!result)return out.concat([["warn","Conferindo..."]]);
  var errs=(result.errors&&result.errors[b.value])||(result.error?[result.error]:[]);errs.forEach(function(m){out.push(["bad",m])});
  if(!out.length)out.push(["ok","Texto e mídia dentro das regras do "+NETN[net]+"."]);
  var tr=$("[data-trig]",p);if(tr&&tr.value)out.push(["ok","A automação \""+tr.options[tr.selectedIndex].text+"\" liga quando o post sair."]);
  return out}
function draw(){
  boxes.forEach(function(b){var bd=id("bd-"+b.value),s=b.checked?state(b):[],has=function(k){return s.some(function(x){return x[0]===k})};
    var k=!b.checked?"":has("bad")?"bad":has("warn")?"warn":"ok";bd.className="bd "+k;bd.textContent=k==="bad"?"Erro":k==="warn"?"Aviso":k?"Pronto":""});
  var ul=id("cx-checks"),h=id("h-chk");if(!ul)return;
  var tab=$("[role=tab][aria-selected=true]:not([hidden])"),b=tab&&boxes.filter(function(x){return "t-"+x.value===tab.id})[0];
  h.textContent="Verificações"+(b?": "+NETN[b.dataset.net]:"");ul.textContent="";
  if(!b)return;
  var icons=id("cx-ic").content.children,I={ok:[0,"Pronto: "],warn:[1,"Aviso: "],bad:[2,"Erro: "]};
  (b.checked?state(b):[["warn","Ligue \"Publicar no "+NETN[b.dataset.net]+"\" para conferir esta conta."]]).forEach(function(x){
    var li=document.createElement("li"),t=document.createElement("span"),sr=document.createElement("span");li.className=x[0];sr.className="sr";sr.textContent=I[x[0]][1];t.append(sr,x[1]);li.append(icons[I[x[0]][0]].cloneNode(true),t);ul.append(li)})}
function refresh(){
  var on=checked(),seen={},summary=[];
  if(!$("[role=tab][aria-selected=true]:not([hidden])")){var first=on.length?id("t-"+on[0].value):$("[role=tab]:not([hidden])");if(first)sel(first);else $$("[role=tabpanel]").forEach(function(p){p.hidden=true})}
  id("cx-pick").hidden=!!on.length;
  var off=on.filter(function(b){return b.closest(".acc").dataset.st==="reconnect"}).map(function(b){return b.dataset.name});
  var w=off.length?"Desconectada: "+off.join(", ")+". Reconecte em Contas, senão a publicação falha nessa conta.":"",we=id("cx-warn");if(we.textContent!==w)we.textContent=w;
  on.forEach(function(b){var p=id("p-"+b.value),ta=$("textarea",p),net=b.dataset.net,over=counter(id("n-"+b.value),ta.value,net);
    if(!seen[net]){seen[net]=1;summary.push(net)}});
  var c=id("cx-cnt");c.textContent="";var n=len(cap.value);
  summary.forEach(function(net){var s=document.createElement("span"),b=document.createElement("b");b.textContent=nf(n);s.append(NETN[net]+": ",b," de "+nf(LIM[net]));if(n>LIM[net])s.className="over";c.append(s)});
  preview(on);check();draw();
}
function preview(on){
  var box=id("cx-prev");box.textContent="";var tiles=$$("li[data-key]",list),first=tiles[0];
  on.forEach(function(b){var p=id("p-"+b.value),net=b.dataset.net,txt=$("textarea",p).value,k=$("[data-opt=kind]",p);
    var d=document.createElement("div");d.className="pv";
    var h=document.createElement("div");h.className="pv-h";h.append(id("t-"+b.value).querySelector(".gl").cloneNode(true),b.dataset.name);
    var m=document.createElement("div");m.className="pv-m";
    if(first&&first.dataset.thumb){var i=document.createElement("img");i.src=first.dataset.thumb;i.alt="";m.append(i)}
    else m.textContent=(k?k.options[k.selectedIndex].text:"Post")+(tiles.length?", "+tiles.length+" arquivo(s)":", sem mídia");
    var t=document.createElement("p"),cut=CUT[net],a=Array.from(txt);
    t.textContent=a.length>cut?a.slice(0,cut).join("")+"... ":txt;
    if(a.length>cut){var more=document.createElement("span");more.className="more";more.textContent="mais";t.append(more)}
    d.append(h,m,t);box.append(d)});
}
ws.addEventListener("change",function(){boxes.forEach(function(b){var on=b.closest(".acc").dataset.ws===ws.value,t=id("t-"+b.value);t.hidden=!on;if(!on){b.checked=false;t.setAttribute("aria-selected","false")}});$$("[data-none]").forEach(function(p){p.hidden=p.dataset.none!==ws.value});refresh()});
boxes.forEach(function(b){b.addEventListener("change",refresh)});
cap.addEventListener("input",function(){$$("[role=tabpanel] textarea").forEach(function(t){if(t.dataset.own!=="1")t.value=cap.value});refresh()});
$$("[role=tabpanel] textarea").forEach(function(t){t.addEventListener("input",function(){t.dataset.own=t.value===cap.value?"0":"1";refresh()})});
$$("[data-opt=kind],[data-trig]").forEach(function(s){s.addEventListener("change",refresh)});
$$("[role=tab]").forEach(function(t){t.addEventListener("click",function(){sel(t);draw()});t.addEventListener("keydown",function(e){
  var all=$$("[role=tab]:not([hidden])"),i=all.indexOf(t),j=e.key==="ArrowRight"?i+1:e.key==="ArrowLeft"?i-1:e.key==="Home"?0:e.key==="End"?all.length-1:null;
  if(j===null)return;e.preventDefault();var n=all[(j+all.length)%all.length];sel(n);n.focus();draw()})});
// Media: measure, ask for an upload URL, PUT with progress, confirm.
function names(){return $$("li",list).map(function(li){return $(".fn",li).textContent})}
function announce(t){live.textContent=t}
function api(path,body){return fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}).then(function(r){return r.json().catch(function(){return {}}).then(function(j){if(!r.ok)throw new Error(j.error||"Não foi possível enviar o arquivo. Tente de novo.");return j})})}
function measure(f){return new Promise(function(res){var u=URL.createObjectURL(f);
  if(f.type.indexOf("image/")===0){var i=new Image();i.onload=function(){res({width:i.naturalWidth,height:i.naturalHeight,thumb:u})};i.onerror=function(){res({})};i.src=u}
  else{var v=document.createElement("video");v.preload="metadata";v.onloadedmetadata=function(){res({width:v.videoWidth,height:v.videoHeight,durationMs:Math.round(v.duration*1000)});URL.revokeObjectURL(u)};v.onerror=function(){res({});URL.revokeObjectURL(u)};v.src=u}})}
function put(url,f,on){return new Promise(function(res,rej){var x=new XMLHttpRequest();x.open("PUT",url);x.setRequestHeader("Content-Type",f.type);
  x.upload.onprogress=function(e){if(e.lengthComputable)on(Math.round(e.loaded/e.total*100))};
  x.onload=function(){x.status<300?res():rej(new Error("O envio falhou ("+x.status+"). Tente de novo."))};
  x.onerror=function(){rej(new Error("O envio falhou. Confira a internet e tente de novo."))};x.send(f)})}
function mmss(ms){var s=Math.round(ms/1000);return Math.floor(s/60)+":"+String(s%60).padStart(2,"0")}
function add(f){
  var li=id("cx-tile").content.firstElementChild.cloneNode(true),bar=document.createElement("div"),last=-1;
  $(".fn",li).textContent=f.name;$("[data-mv='-1']",li).setAttribute("aria-label","Mover "+f.name+" para trás");$("[data-mv='1']",li).setAttribute("aria-label","Mover "+f.name+" para frente");$("[data-rm] .sr",li).textContent=" "+f.name;
  var video=f.type.indexOf("video/")===0;$(".th span",li).textContent=video?"Vídeo":"Foto";
  bar.className="bar";bar.setAttribute("role","progressbar");bar.setAttribute("aria-label","Envio de "+f.name);bar.setAttribute("aria-valuemin","0");bar.setAttribute("aria-valuemax","100");bar.setAttribute("aria-valuenow","0");bar.append(document.createElement("i"));
  li.dataset.up="1";$(".meta",li).textContent="Enviando, 0%";$(".meta",li).before(bar);list.append(li);
  var fail=function(e){delete li.dataset.up;li.classList.add("bad");bar.remove();$(".meta",li).textContent="Recusado: "+e.message;announce(f.name+": "+e.message);refresh()};
  if(!/^(image|video)\//.test(f.type))return fail(new Error("envie uma foto ou um vídeo."));
  measure(f).then(function(dims){if(dims.thumb){li.dataset.thumb=dims.thumb;var i=document.createElement("img");i.src=dims.thumb;i.alt="";$(".th",li).prepend(i)}
    return api("/admin/hub/media/upload-url",{workspaceId:ws.value,name:f.name,mime:f.type,bytes:f.size}).then(function(u){
      return put(u.url,f,function(p){bar.setAttribute("aria-valuenow",p);bar.firstChild.style.width=p+"%";$(".meta",li).textContent="Enviando, "+p+"%";if(Math.floor(p/25)>last){last=Math.floor(p/25);announce("Enviando "+f.name+": "+p+"%")}})
        .then(function(){return api("/admin/hub/media/confirm",{key:u.key,width:dims.width,height:dims.height,durationMs:dims.durationMs})})})
    .then(function(info){delete li.dataset.up;li.dataset.key=info.key;bar.remove();
      $(".meta",li).textContent=video?"Vídeo"+(info.durationMs?" "+mmss(info.durationMs):""):"Foto"+(info.width&&info.height?" "+info.width+" × "+info.height:"");
      announce(f.name+" enviado.");refresh()})}).catch(fail);
}
file.addEventListener("change",function(){Array.prototype.forEach.call(file.files,add);file.value=""});
drop.addEventListener("dragover",function(e){if(e.dataTransfer.types.indexOf("Files")>=0){e.preventDefault();drop.classList.add("over")}});
drop.addEventListener("dragleave",function(){drop.classList.remove("over")});
drop.addEventListener("drop",function(e){e.preventDefault();drop.classList.remove("over");Array.prototype.forEach.call(e.dataTransfer.files,add)});
var dragging=null;
list.addEventListener("click",function(e){var b=e.target.closest("button");if(!b)return;var li=b.closest("li");
  if(b.hasAttribute("data-rm")){var n=$(".fn",li).textContent,nx=li.nextElementSibling||li.previousElementSibling;if(li.dataset.thumb)URL.revokeObjectURL(li.dataset.thumb);li.remove();announce(n+" removido.");(nx?$("[data-rm]",nx):file).focus();refresh();return}
  var d=Number(b.dataset.mv),o=d<0?li.previousElementSibling:li.nextElementSibling;if(!o)return;
  d<0?o.before(li):o.after(li);b.focus();announce("Ordem: "+names().join(", "));refresh()});
list.addEventListener("dragstart",function(e){dragging=e.target.closest("li");if(dragging){dragging.classList.add("drag");e.dataTransfer.effectAllowed="move"}});
list.addEventListener("dragend",function(){if(dragging)dragging.classList.remove("drag");dragging=null;refresh()});
list.addEventListener("dragover",function(e){var li=e.target.closest("li");if(!dragging||!li||li===dragging)return;e.preventDefault();var r=li.getBoundingClientRect();e.clientX<r.left+r.width/2?li.before(dragging):li.after(dragging)});
// Saving.
function clearErrors(){$$(".err").forEach(function(u){u.textContent=""})}
function showErrors(errs){var rest=[],first="";Object.keys(errs).forEach(function(k){var a=id("ea-"+k);if(!a){rest=rest.concat(errs[k]);return}
  first=first||k;errs[k].forEach(function(m){var li=document.createElement("li");li.textContent=m;a.append(li)})});if(first){sel(id("t-"+first));$("input",id("p-"+first)).focus()}refresh();return rest}
function go(mode){
  clearErrors();var on=checked();
  if(!on.length)return say("Ligue \"Publicar no ...\" em pelo menos uma conta.",true);
  if($("li[data-up]",list))return say("Espere o envio dos arquivos terminar.",true);
  if($("li.bad",list))return say("Remova os arquivos recusados antes de continuar.",true);
  var d=id("cx-date").value,t=id("cx-time").value,at=d&&t?zonedUtc(d,t):null;
  if(mode==="schedule"){if(at===null)return say("Escolha a data e o horário.",true);if(at<Date.now())return say("Esse horário já passou. Escolha outro.",true)}
  var data=body(mode);data.scheduledAt=mode==="now"?null:at;
  if(root.dataset.post)data.postId=root.dataset.post;
  var btns=$$("[data-go]");btns.forEach(function(b){b.disabled=true});say("Salvando...");
  fetch(location.pathname,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)}).then(function(r){return r.json().catch(function(){return {}})}).then(function(j){
    if(j.id){say(mode==="draft"?"Rascunho salvo.":mode==="now"?"Publicando agora.":"Post agendado.");location.href="/admin/hub/posts/"+encodeURIComponent(j.id)+"?ok="+mode;return}
    if(j.errors){var rest=showErrors(j.errors);say(rest.length?rest.join(" "):"Corrija os itens marcados em cada conta.",true);return}
    say(j.error||"Não foi possível salvar. Tente de novo.",true)}).catch(function(){say("Sem conexão. Tente de novo.",true)}).then(function(){btns.forEach(function(b){b.disabled=false})});
}
$$("[data-go]").forEach(function(b){b.addEventListener("click",function(){go(b.dataset.go)})});
refresh();
})();`;

// --- POST /admin/hub/compose

const bad = (error: string, status = 400) => Response.json({ error }, { status });
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// The browser's body, checked field by field. Returns the input or a pt-BR error.
export async function parseCompose(env: HubEnv, raw: unknown, now: number): Promise<{ input: PostInput; postId?: string } | { error: string } | { errors: Record<string, string[]>; input: PostInput }> {
  if (!isObj(raw)) return { error: "Pedido inválido." };
  const { workspaceId, scheduledAt, draft, variants, postId } = raw;
  if (typeof workspaceId !== "string" || !(await listWorkspaces(env.DB)).some((w) => w.id === workspaceId)) return { error: "Essa marca não existe mais. Recarregue a página." };
  if (scheduledAt !== null && scheduledAt !== undefined && (typeof scheduledAt !== "number" || !Number.isSafeInteger(scheduledAt) || scheduledAt < 0)) return { error: "Data de agendamento inválida." };
  if (draft !== undefined && typeof draft !== "boolean") return { error: "Pedido inválido." };
  if (postId !== undefined && (typeof postId !== "string" || !/^[\w-]{1,64}$/.test(postId))) return { error: "Pedido inválido." };
  const at = typeof scheduledAt === "number" ? scheduledAt : null;
  if (at !== null && !draft && at < now - 5 * 60_000) return { error: "Esse horário já passou. Escolha outro." };
  if (at !== null && at > now + 400 * 86_400_000) return { error: "Escolha uma data dentro dos próximos 12 meses." };
  if (!Array.isArray(variants) || !variants.length) return { error: "Escolha pelo menos uma conta." };
  if (variants.length > MAX_VARIANTS) return { error: "Contas demais para um post." };
  const accounts = await listAccounts(env.DB, workspaceId);
  const waiting = new Set((await waitingTriggers(env.DB)).map((t) => t.id));
  const errors: Record<string, string[]> = {};
  const seen = new Set<string>();
  const out: PostInput["variants"] = [];
  for (const v of variants) {
    if (!isObj(v) || typeof v.accountId !== "string") return { error: "Pedido inválido." };
    const acc = accounts.find((a) => a.id === v.accountId);
    if (!acc) return { error: "Uma das contas não está mais nesta marca. Recarregue a página." };
    if (seen.has(acc.id)) return { error: "A mesma conta veio duas vezes." };
    seen.add(acc.id);
    const errs: string[] = [];
    const caption = typeof v.caption === "string" ? v.caption : null;
    if (caption === null) return { error: "Pedido inválido." };
    if (Array.from(caption).length > MAX_CAPTION) errs.push(`A legenda passou de ${MAX_CAPTION.toLocaleString("pt-BR")} caracteres.`);
    const keys = v.mediaKeys ?? [];
    if (!Array.isArray(keys) || keys.length > MAX_MEDIA || !keys.every((k) => typeof k === "string" && /^[\w./-]{1,200}$/.test(k))) return { error: "Lista de arquivos inválida." };
    const options: Record<string, unknown> = {};
    if (v.options !== undefined && !isObj(v.options)) return { error: "Pedido inválido." };
    const kind = isObj(v.options) ? v.options.kind : undefined;
    if (kind !== undefined) {
      if (!FORMATS[acc.network].some(([k]) => k === kind)) return { error: "Formato inválido." };
      options.kind = kind;
    }
    let triggerIds: number[] | undefined;
    if (v.triggerIds !== undefined) {
      if (!Array.isArray(v.triggerIds) || !v.triggerIds.every((t) => Number.isSafeInteger(t))) return { error: "Pedido inválido." };
      if (v.triggerIds.length && !(acc.network === "instagram" && acc.dmEngine)) errs.push("Automação só pode ser ligada na conta do Instagram que responde as DMs.");
      else if (v.triggerIds.some((t) => !waiting.has(t as number))) errs.push("Essa automação não está mais esperando o próximo post. Escolha outra.");
      triggerIds = v.triggerIds as number[];
    }
    if (errs.length) errors[acc.id] = errs;
    out.push({ accountId: acc.id, caption, mediaKeys: keys as string[], options, ...(triggerIds?.length ? { triggerIds } : {}) });
  }
  const input: PostInput = { workspaceId, scheduledAt: at, variants: out, ...(draft ? { draft: true } : {}) };
  if (Object.keys(errors).length) return { errors, input };
  return { input, ...(typeof postId === "string" ? { postId } : {}) };
}

// POST /admin/hub/compose (admin only): JSON PostInput (+ optional postId) -> savePost; answers JSON.
// With check: true it only answers what a save would refuse, per account, and writes nothing (the checklist).
export async function composePost(env: HubEnv, req: Request): Promise<Response> {
  const text = await req.text().catch(() => "");
  if (text.length > MAX_BODY) return bad("Pedido grande demais.", 413);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return bad("Pedido inválido.");
  }
  const now = Date.now();
  const parsed = await parseCompose(env, raw, now);
  if ("error" in parsed) return bad(parsed.error);
  if ((raw as { check?: unknown }).check === true) {
    const { errors } = await checkPost(env.DB, parsed.input);
    for (const [k, list] of Object.entries("errors" in parsed ? parsed.errors : {})) errors[k] = [...(errors[k] ?? []), ...list];
    return Response.json({ errors });
  }
  if ("errors" in parsed) return Response.json({ errors: parsed.errors }, { status: 422 });
  if (parsed.postId) {
    const cur = await getPost(env.DB, parsed.postId);
    if (!cur) return bad("Esse post não existe mais.", 404);
    if (cur.status !== "draft" && cur.status !== "scheduled") return bad("Este post já saiu e não pode mais ser editado.", 409);
    if (cur.workspaceId !== parsed.input.workspaceId) return bad("Um post não muda de marca. Crie um novo.");
  }
  try {
    const res = await savePost(env, parsed.input, now, parsed.postId);
    return "errors" in res ? Response.json({ errors: res.errors }, { status: 422 }) : Response.json({ id: res.id });
  } catch (e) {
    console.log("hub compose", String(e).slice(0, 200));
    return bad("Não foi possível salvar agora. Tente de novo.", 500);
  }
}
