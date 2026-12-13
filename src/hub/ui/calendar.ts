// Calendário (task 3.5): month and week views of scheduled and published posts, and one post's page.
import { esc, page, type Role } from "../../admin";
import { icon } from "../../theme";
import { listWorkspaces } from "../accounts";
import { cancelPost, getPost, listPosts, reschedulePost, retryVariant, type PostView } from "../publish";
import { NETWORKS, type HubEnv, type Network, type PostStatus, type Workspace } from "../types";
import { brandColor, brandParam, fmtWhen, glyph, HUB_CSS, localParts, NET, pill, POST_STATUS, VARIANT_STATUS, zonedUtc } from "./compose";

const PATH = "/admin/hub/calendar";
const DAY = 86_400_000;
const MONTH_CAP = 3; // chips per day in the month view before "mais N posts"
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const SEMANA = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];
const DOT: Record<PostStatus, string> = { draft: "var(--mut)", scheduled: "var(--pri)", publishing: "var(--warn)", published: "var(--up)", partial: "var(--down)", failed: "var(--down)" };

const CSS = `<style>
.cal .bar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:0 0 12px}
.cal .bar h2{font-size:18px;line-height:24px;font-weight:600;margin:0}
.cal .nav{display:flex;align-items:center;gap:6px}
.cal .flt{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin:0 0 12px}
.cal .flt>div{flex:0 1 240px}.cal .flt select{margin:0}
.cal .flt>.nets{flex:0 1 auto;display:flex;gap:6px;flex-wrap:wrap}
.cal .nets .b{padding:0 10px;font-size:13px;gap:6px;border-color:var(--line)}
.cal .nets .b[aria-pressed=true]{border-color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink)}
.cal .flt>.hint{flex:1 1 280px;margin:0;font-size:13px;color:var(--mut)}
.cal a.chip3[draggable=true]{cursor:grab}
.cal .chip3.drag{opacity:.5;border-style:dashed}
.cal .chip3 .r svg{margin-left:auto}
.cal .day.drop{outline:2px dashed var(--pri);outline-offset:-2px}
.cal .dzone{font-size:12px;line-height:16px;font-weight:600;color:var(--pri);margin:0;overflow-wrap:anywhere}
.cal .seg{display:inline-flex;border:1px solid var(--edge);border-radius:8px;overflow:hidden;background:var(--panel)}
.cal .seg a{display:inline-flex;align-items:center;min-height:42px;padding:0 12px;font-size:13px;font-weight:600;color:var(--mut);text-decoration:none}
.cal .seg a+a{border-left:1px solid var(--line)}
.cal .seg a[aria-current]{background:var(--soft);color:var(--ink);box-shadow:inset 0 -2px 0 var(--pri)}
.cal .box{position:relative;overflow-x:auto;border:1px solid var(--line);border-radius:8px}
.cal .grid{display:grid;grid-template-columns:repeat(7,minmax(110px,1fr));gap:1px;background:var(--line);min-width:800px;margin:0;padding:0;list-style:none}
.cal .hd{padding:8px 6px;font-size:12px;font-weight:600;color:var(--mut);background:var(--panel)}
.cal .day{min-height:128px;padding:6px;display:flex;flex-direction:column;gap:4px;min-width:0;background:var(--panel)}
.cal.week .day{min-height:320px}
.cal .day.out{background:var(--soft)}
.cal .day.today{box-shadow:inset 0 3px 0 var(--pri)}
.cal .num{display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:600;color:var(--ink)}
.cal .day.out .num{color:var(--mut)}
.cal .num a{display:inline-grid;place-items:center;width:24px;height:24px;border-radius:6px;color:var(--mut)}
.cal .chip3{display:block;border:1px solid var(--line);border-left:4px solid var(--b);border-radius:6px;background:color-mix(in srgb,var(--b) 12%,#fff);padding:4px 6px;font-size:12px;line-height:16px;color:#1f1f1f;text-decoration:none}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]) .cal .chip3{background:color-mix(in srgb,var(--b) 25%,var(--panel));color:var(--ink)}}
:root[data-theme=dark] .cal .chip3{background:color-mix(in srgb,var(--b) 25%,var(--panel));color:var(--ink)}
.cal .chip3:hover{text-decoration:none;filter:brightness(.97)}
.cal .chip3 .r{display:flex;align-items:center;gap:4px}
.cal .chip3 .t{display:block;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cal .chip3 .s{display:flex;align-items:center;gap:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cal .chip3 .s.f{color:#b71c1c}
:root[data-theme=dark] .cal .chip3 .s.f{color:var(--down)}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]) .cal .chip3 .s.f{color:var(--down)}}
.cal .chip3 i,.cal .lg i{display:inline-block;width:8px;height:8px;border-radius:50%;flex:none}
.cal .more{font-size:12px;font-weight:600;min-height:32px;display:inline-flex;align-items:center}
.cal .lg{display:flex;flex-wrap:wrap;gap:8px 20px;margin-top:12px;font-size:12px;color:var(--mut);align-items:center}
.cal .lg span{display:inline-flex;align-items:center;gap:6px}
.cal .lg .dot{width:10px;height:10px}
.pp .head{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin:0 0 16px}
.pp .head .w{display:inline-flex;align-items:center;gap:8px;font-weight:600}
.pp .acts{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px}
.pp .acts form{margin:0}
.pp .v-h{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:0 0 10px}
.pp .v-h b{overflow-wrap:anywhere}
.pp .cap{white-space:pre-wrap;overflow-wrap:anywhere;margin:0 0 10px;font-size:14px;line-height:20px}
.pp .verr{color:var(--down);margin:0 0 10px;font-weight:600}
.pp .vrow{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center}
.pp .vrow form{margin:0}
</style>`;

// --- Range math, in Brasília local days. Calendar dates ride on UTC Date objects (no time zone involved there).

const dayMs = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);
const monday = (t: number) => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
export const validDay = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && ymd(dayMs(s)) === s;

export interface CalRange {
  view: "month" | "week";
  days: string[]; // YYYY-MM-DD, Monday first, whole weeks
  from: number; // UTC ms of the first day's local midnight
  to: number; // UTC ms of the local midnight after the last day (exclusive)
  title: string;
  prev: string;
  next: string;
  month: string; // YYYY-MM of the month in view (days outside it are greyed)
}

export function calendarRange(view: "month" | "week", d: string): CalRange {
  const t = dayMs(d);
  const y = new Date(t).getUTCFullYear(), m = new Date(t).getUTCMonth();
  let start: number, end: number, title: string, prev: string, next: string;
  if (view === "month") {
    const last = Date.UTC(y, m + 1, 0);
    start = monday(Date.UTC(y, m, 1));
    end = monday(last) + 6 * DAY;
    title = `${MESES[m]} de ${y}`;
    prev = ymd(Date.UTC(y, m - 1, 1));
    next = ymd(Date.UTC(y, m + 1, 1));
  } else {
    start = monday(t);
    end = start + 6 * DAY;
    const a = new Date(start), b = new Date(end);
    const sameMonth = a.getUTCMonth() === b.getUTCMonth();
    title = sameMonth
      ? `${a.getUTCDate()} a ${b.getUTCDate()} ${MES[b.getUTCMonth()]} ${b.getUTCFullYear()}`
      : `${a.getUTCDate()} ${MES[a.getUTCMonth()]}${a.getUTCFullYear() === b.getUTCFullYear() ? "" : ` ${a.getUTCFullYear()}`} a ${b.getUTCDate()} ${MES[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
    prev = ymd(start - 7 * DAY);
    next = ymd(start + 7 * DAY);
  }
  const days: string[] = [];
  for (let x = start; x <= end; x += DAY) days.push(ymd(x));
  return { view, days, from: zonedUtc(days[0], "00:00"), to: zonedUtc(ymd(end + DAY), "00:00"), title, prev, next, month: ymd(Date.UTC(y, m, 1)).slice(0, 7) };
}

// --- Rendering

const when = (p: PostView) => p.scheduledAt ?? p.createdAt;
export const postTitle = (p: PostView) => {
  const line = (p.variants.find((v) => v.caption.trim())?.caption ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return line ? (Array.from(line).length > 60 ? `${Array.from(line).slice(0, 60).join("")}...` : line) : "Sem legenda";
};
const firstError = (p: PostView) => p.variants.find((v) => v.status === "failed" && v.error)?.error ?? "";

function chip(p: PostView, w: Workspace | undefined, edit: boolean): string {
  const nets = [...new Set(p.variants.map((v) => v.network))];
  const time = localParts(when(p)).time;
  const label = POST_STATUS[p.status];
  const err = p.status === "failed" || p.status === "partial" ? firstError(p) : "";
  const statusText = err ? `${label}: ${err}` : label;
  const aria = `${postTitle(p)}, ${w?.name ?? "Marca"}, ${nets.map((n) => NET[n]).join(" e ")}, ${p.scheduledAt ? time : "sem horário"}, ${statusText}. Abrir o post`;
  // Only what has not left yet can be dragged; the server checks again (postAction "move").
  const move = edit && (p.status === "draft" || p.status === "scheduled");
  return `<li><a class="chip3" draggable="${move}"${move ? ` data-move="${esc(p.id)}" data-title="${esc(postTitle(p))}" data-time="${time}"` : ""} href="/admin/hub/posts/${encodeURIComponent(p.id)}" style="--b:${brandColor(w?.color ?? "")}" aria-label="${esc(aria)}"><span class="r"><b style="font-variant-numeric:tabular-nums">${p.scheduledAt ? time : "--:--"}</b>${nets.map((n) => glyph(n, true)).join("")}${move ? icon("grip", 12, 3) : ""}</span><span class="t">${esc(postTitle(p))}</span><span class="s${err ? " f" : ""}"><i aria-hidden="true" style="background:${DOT[p.status]}"></i>${esc(statusText)}</span></a></li>`;
}

const qs = (o: Record<string, string>) => "?" + new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();

export async function calendarPage(env: HubEnv, req: Request, who: Role): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const view = q.get("view") === "week" ? "week" : "month";
  const today = localParts(Date.now()).date;
  const d = validDay(q.get("d")) ? q.get("d")! : today;
  const spaces = await listWorkspaces(env.DB);
  const wsParam = brandParam(req);
  const ws = spaces.some((w) => w.id === wsParam) ? wsParam : "";
  // ?net= comes from a toggle button, ?nets= is the form's memory of it; no parameter = every network, "none" = none.
  const netParam = q.get("net") ?? q.get("nets");
  const on = netParam ? NETWORKS.filter((n) => netParam.split(",").includes(n)) : [...NETWORKS];
  const net = on.length === NETWORKS.length ? "" : on.join(",") || "none";
  const r = calendarRange(view, d);
  const posts = (await listPosts(env.DB, r.from, r.to, ws || undefined))
    .filter((p) => !net || p.variants.some((v) => on.includes(v.network)))
    .sort((a, b) => when(a) - when(b));
  const byDay = new Map<string, PostView[]>();
  for (const p of posts) {
    const k = localParts(when(p)).date;
    byDay.set(k, [...(byDay.get(k) ?? []), p]);
  }
  const wsById = new Map(spaces.map((w) => [w.id, w]));
  const edit = who === "admin";
  const link = (o: Record<string, string>) => PATH + qs({ view, ws, net, ...o });

  const cells = r.days
    .map((day) => {
      const list = byDay.get(day) ?? [];
      const shown = view === "month" ? list.slice(0, MONTH_CAP) : list;
      const n = Number(day.slice(8)), mo = Number(day.slice(5, 7)) - 1;
      const out = view === "month" && day.slice(0, 7) !== r.month;
      const isToday = day === today;
      const wd = SEMANA[r.days.indexOf(day) % 7];
      const add = edit && day >= today ? `<a href="/admin/hub/compose?date=${day}${ws ? `&amp;ws=${encodeURIComponent(ws)}` : ""}" aria-label="Criar post em ${n} ${MES[mo]}">${icon("plus", 14, 2.2)}</a>` : "";
      const more = list.length > shown.length ? `<a class="more" href="${esc(PATH + qs({ view: "week", ws, net, d: day }))}">mais ${list.length - shown.length} ${list.length - shown.length === 1 ? "post" : "posts"}</a>` : "";
      const drop = edit && day >= today ? ` data-day="${day}" data-label="${n} ${MES[mo]}"` : "";
      return `<li class="day${out ? " out" : ""}${isToday ? " today" : ""}"${isToday ? ' aria-current="date"' : ""}${drop}><span class="num"><b>${view === "week" ? `${wd} ` : `<span class="sr">${wd}, </span>`}${n}<span class="sr"> ${MES[mo]}${isToday ? ", hoje" : ""}, ${list.length ? `${list.length} ${list.length === 1 ? "post" : "posts"}` : "sem posts"}</span></b>${add}</span>${shown.length ? `<ul style="list-style:none;margin:0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);gap:4px">${shown.map((p) => chip(p, wsById.get(p.workspaceId), edit)).join("")}</ul>` : ""}${more}</li>`;
    })
    .join("");
  const heads = SEMANA.map((s) => `<li class="hd" aria-hidden="true">${s}</li>`).join("");
  const unit = view === "month" ? "Mês" : "Semana";
  const nav = `<div class="nav"><a class="b ic" href="${esc(link({ d: r.prev }))}" aria-label="${unit} anterior">${icon("back", 18, 2)}</a><a class="b" href="${esc(link({}))}">Hoje</a><a class="b ic" href="${esc(link({ d: r.next }))}" aria-label="Próxim${view === "month" ? "o mês" : "a semana"}">${icon("chevron", 18, 2)}</a></div>`;
  const filter = `<form class="flt" method="get" action="${PATH}" id="cal-f"><input type="hidden" name="view" value="${view}"><input type="hidden" name="d" value="${d}">${net ? `<input type="hidden" name="nets" value="${net}">` : ""}<div><label for="cal-ws">Marca</label><select id="cal-ws" name="ws"><option value="">Todas as marcas</option>${spaces
    .map((w) => `<option value="${esc(w.id)}"${w.id === ws ? " selected" : ""}>${esc(w.name)}</option>`)
    .join("")}</select></div><button type="submit" class="b" data-apply>Filtrar</button><div class="nets" role="group" aria-label="Redes">${NETWORKS.map((n: Network) => {
      const next = NETWORKS.filter((x) => (x === n ? !on.includes(x) : on.includes(x)));
      return `<button type="submit" class="b" name="net" value="${next.join(",") || "none"}" aria-pressed="${on.includes(n)}">${glyph(n, true)}${NET[n]}</button>`;
    }).join("")}</div>${edit ? `<p class="hint">Arraste um post para outro dia para reagendar; o horário fica igual. Pelo teclado, abra o post e mude a data em Editar.</p>` : ""}</form>`;
  const span = view === "month" ? `em ${r.title.toLowerCase()}` : `de ${r.title}`;
  const empty = posts.length
    ? ""
    : `<section class="card empty" style="margin-bottom:12px"><span class="tag">${icon("info", 16, 2.2)}Vazio</span><b>${view === "month" ? "Mês livre" : "Semana livre"}</b><p>Nenhum post ${esc(span)}${ws ? ` em ${esc(wsById.get(ws)?.name ?? "")}` : ""}${net ? " nas redes marcadas" : ""}. ${edit ? "Escolha um dia para criar o primeiro." : ""}</p>${edit ? `<a class="b pri" href="/admin/hub/compose${ws ? `?ws=${encodeURIComponent(ws)}` : ""}">Criar post</a>` : ""}</section>`;
  const legend = `<div class="lg">${spaces.map((w) => `<span><span class="dot" style="background:${brandColor(w.color)}" aria-hidden="true"></span>${esc(w.name)}</span>`).join("")}<span style="gap:12px;flex-wrap:wrap">${(Object.keys(POST_STATUS) as PostStatus[])
    .map((s) => `<span><i aria-hidden="true" style="background:${DOT[s]}"></i>${POST_STATUS[s]}</span>`)
    .join("")}</span><span>Horário de Brasília</span></div>`;
  const ok = q.get("ok") ?? "", erro = q.get("erro") ?? "";
  const notice = ok === "deleted" || ok === "moved" ? `<p class="msg ok" role="status">${OK[ok]}</p>` : erro === "state" || erro === "past" ? `<p class="msg bad" role="alert">${ERRO[erro]}</p>` : "";
  const mover = edit
    ? `<form id="cal-mv" method="post" hidden><input type="hidden" name="action" value="move"><input type="hidden" name="date"><input type="hidden" name="back" value="${esc(qs({ view, ws, net, d }).slice(1))}"></form>`
    : "";
  const body = `${HUB_CSS}${CSS}<div class="hb cal ${view}">${notice}<div class="bar"><h2 id="cal-t">${esc(r.title)}</h2>${nav}</div>${filter}${empty}
<div class="box"><ul class="grid" aria-labelledby="cal-t">${heads}${cells}</ul></div>${legend}${mover}</div>
<script>${SCRIPT}</script>`;
  const actions = `<div class="hb cal" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><div class="seg" role="group" aria-label="Visualização"><a href="${esc(PATH + qs({ view: "month", ws, net, d }))}"${view === "month" ? ' aria-current="true"' : ""}>Mês</a><a href="${esc(PATH + qs({ view: "week", ws, net, d }))}"${view === "week" ? ' aria-current="true"' : ""}>Semana</a></div>${edit ? `<a class="b pri" href="/admin/hub/compose">${icon("plus", 18, 2)}Criar post</a>` : ""}</div>`;
  return page("Calendario", body, who, env, { actions });
}

// The brand select is the sidebar's switcher by another door; drag and drop only fills and submits the hidden form.
const SCRIPT = `(function(){
document.querySelector("#cal-f [data-apply]").hidden=true;document.getElementById("cal-ws").addEventListener("change",function(){pickBrand(this.value)});
var mv=document.getElementById("cal-mv"),src=null,zone=null,hint=document.createElement("p");hint.className="dzone";
function clear(){if(zone){zone.classList.remove("drop");hint.remove();zone=null}}
if(!mv)return;
document.addEventListener("dragstart",function(e){src=e.target.closest&&e.target.closest("[data-move]");if(!src)return;e.dataTransfer.setData("text/plain",src.dataset.title);e.dataTransfer.effectAllowed="move";src.classList.add("drag")});
document.addEventListener("dragend",function(){if(src)src.classList.remove("drag");src=null;clear()});
document.addEventListener("dragover",function(e){var day=src&&e.target.closest&&e.target.closest("[data-day]");if(!day||day.contains(src)){clear();return}e.preventDefault();
if(day!==zone){clear();zone=day;day.classList.add("drop");hint.textContent='Solte para mover "'+src.dataset.title+'" para qui, '+day.dataset.label+", "+src.dataset.time;day.append(hint)}});
document.addEventListener("drop",function(e){if(!src||!zone)return;e.preventDefault();mv.action="/admin/hub/posts/"+encodeURIComponent(src.dataset.move);mv.elements.date.value=zone.dataset.day;mv.submit()});
})();`;

// --- One post

const OK: Record<string, string> = {
  draft: "Rascunho salvo.",
  now: "O post entrou na fila e sai em instantes.",
  schedule: "Post agendado.",
  cancel: "Agendamento cancelado. O post voltou a ser rascunho.",
  retry: "Vamos tentar publicar de novo em instantes.",
  deleted: "Rascunho excluído.",
  moved: "Post reagendado. O horário continua o mesmo.",
};
const ERRO: Record<string, string> = {
  state: "Isso não pode mais ser feito neste post. Veja o estado atual abaixo.",
  queued: "Este rascunho já foi enviado a uma rede antes e não pode ser excluído.",
  past: "Esse horário já passou ou a data está longe demais. Escolha outro dia.",
};

export async function postPage(env: HubEnv, req: Request, who: Role, postId: string): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const p = await getPost(env.DB, postId);
  const back = `<div class="hb"><a class="b" href="${PATH}">Voltar ao calendário</a></div>`;
  if (!p) {
    const gone = q.get("ok") === "deleted" ? `<p class="msg ok" role="status">${OK.deleted}</p>` : `<p class="msg bad" role="alert">Esse post não existe mais.</p>`;
    return page("Calendario", `${HUB_CSS}<div class="hb">${gone}</div>`, who, env, { title: "Post", actions: back });
  }
  const w = (await listWorkspaces(env.DB)).find((x) => x.id === p.workspaceId);
  const edit = who === "admin";
  const ok = OK[q.get("ok") ?? ""];
  const erro = ERRO[q.get("erro") ?? ""];
  const notices = (ok ? `<p class="msg ok" role="status">${ok}</p>` : "") + (erro ? `<p class="msg bad" role="alert">${erro}</p>` : "");
  const id = esc(encodeURIComponent(p.id));
  const action = (a: string, label: string, cls = "b", extra = "") =>
    `<form method="post" action="/admin/hub/posts/${id}"${a === "delete" ? ` onsubmit="return confirm('Excluir este rascunho? Não dá para desfazer.')"` : ""}><input type="hidden" name="action" value="${a}">${extra}<button type="submit" class="${cls}">${label}</button></form>`;
  const acts = edit
    ? [
        p.status === "draft" || p.status === "scheduled" ? `<a class="b pri" href="/admin/hub/compose?post=${id}">Editar</a>` : "",
        p.status === "scheduled" ? action("cancel", "Cancelar agendamento") : "",
        p.status === "draft" ? action("delete", "Excluir", "b dz") : "",
      ].join("")
    : "";
  const whenText = p.scheduledAt ? `${p.status === "published" ? "Saiu em" : "Agendado para"} ${fmtWhen(p.scheduledAt)} (Brasília)` : p.status === "draft" ? "Sem data" : `Criado em ${fmtWhen(p.createdAt)}`;
  const variants = p.variants
    .map((v) => {
      const url = v.url && /^https:\/\//.test(v.url) ? v.url : "";
      const kind = typeof v.options.kind === "string" ? v.options.kind : "";
      return `<section class="card" aria-labelledby="v-${esc(v.id)}"><div class="v-h">${glyph(v.network)}<b id="v-${esc(v.id)}">${esc(v.accountName)}</b><span class="sub">${NET[v.network]}${kind ? `, ${esc(kind)}` : ""}</span>${pill(VARIANT_STATUS[v.status], v.status)}</div>
<p class="cap">${v.caption ? esc(v.caption) : '<span class="sub">Sem legenda</span>'}</p>
${v.error ? `<p class="verr">Erro: ${esc(v.error)}</p>` : ""}<div class="vrow"><span class="sub">${v.mediaKeys.length ? `${v.mediaKeys.length} arquivo(s) de mídia` : "Sem mídia"}${v.publishedAt ? `, publicado em ${fmtWhen(v.publishedAt)}` : ""}</span>${url ? `<a class="b" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Ver no ${NET[v.network]}<span class="sr"> (abre em outra aba)</span></a>` : ""}${
        edit && v.status === "failed" ? action("retry", "Tentar de novo", "b pri", `<input type="hidden" name="variant" value="${esc(v.id)}">`) : ""
      }</div></section>`;
    })
    .join("");
  const body = `${HUB_CSS}${CSS}<div class="hb pp">${notices}<div class="head"><span class="w"><span class="dot" style="background:${brandColor(w?.color ?? "")}" aria-hidden="true"></span>${esc(w?.name ?? "Marca")}</span>${pill(POST_STATUS[p.status], p.status)}<span>${whenText}</span></div>
${acts ? `<div class="acts">${acts}</div>` : ""}${variants}</div>`;
  return page("Calendario", body, who, env, { title: postTitle(p), actions: back });
}

// Deletes a draft that never went to any network: the post, its variants and their automation links, in one batch.
// Every statement re-checks, so a post scheduled or queued in between is left alone.
export async function deleteDraft(db: D1Database, postId: string): Promise<boolean> {
  const guard = `EXISTS (SELECT 1 FROM hub_posts WHERE id = ?1 AND status = 'draft') AND NOT EXISTS (SELECT 1 FROM hub_variants WHERE post_id = ?1 AND (status NOT IN ('draft', 'scheduled') OR publish_key IS NOT NULL OR attempts > 0 OR remote_ref IS NOT NULL OR external_id IS NOT NULL OR published_at IS NOT NULL))`;
  const res = await db.batch([
    db.prepare(`DELETE FROM hub_post_automations WHERE variant_id IN (SELECT id FROM hub_variants WHERE post_id = ?1) AND ${guard}`).bind(postId),
    db.prepare(`DELETE FROM hub_variants WHERE post_id = ?1 AND ${guard}`).bind(postId),
    db.prepare(`DELETE FROM hub_posts WHERE id = ?1 AND status = 'draft' AND NOT EXISTS (SELECT 1 FROM hub_variants WHERE post_id = ?1) RETURNING id`).bind(postId),
  ]);
  return ((res[2] as D1Result<{ id: string }>).results ?? []).length > 0;
}

// POST /admin/hub/posts/:id (admin only), form field action = cancel | retry (with variant) | delete | move (with date,
// from the calendar, which gets its own query string back in `back`).
export async function postAction(env: HubEnv, req: Request, postId: string): Promise<Response> {
  const f = await req.formData().catch(() => null);
  const action = String(f?.get("action") ?? "");
  const to = (query: string, path = `/admin/hub/posts/${encodeURIComponent(postId)}`) => Response.redirect(new URL(path + query, req.url).toString(), 303);
  const p = await getPost(env.DB, postId);
  if (!p) return new Response("Esse post não existe mais.", { status: 404 });
  const now = Date.now();
  if (action === "cancel") {
    if (p.status !== "scheduled") return to("?erro=state");
    await cancelPost(env, postId, now);
    return to("?ok=cancel");
  }
  if (action === "retry") {
    const v = p.variants.find((x) => x.id === String(f?.get("variant") ?? ""));
    if (!v || v.status !== "failed") return to("?erro=state");
    await retryVariant(env, v.id, now);
    return to("?ok=retry");
  }
  if (action === "move") {
    const cal = (k: string, v: string) => {
      const back = new URLSearchParams(String(f?.get("back") ?? ""));
      back.delete("ok");
      back.delete("erro");
      back.set(k, v);
      return to(`?${back}`, PATH);
    };
    if (p.status !== "draft" && p.status !== "scheduled") return cal("erro", "state");
    const date = String(f?.get("date") ?? "");
    if (!validDay(date) || date < localParts(now).date) return cal("erro", "past");
    const at = zonedUtc(date, localParts(when(p)).time); // the time of day stays
    if ((p.status === "scheduled" && at <= now) || at > now + 400 * DAY) return cal("erro", "past");
    return (await reschedulePost(env, postId, at, now)) ? cal("ok", "moved") : cal("erro", "state");
  }
  if (action === "delete") {
    if (p.status !== "draft") return to("?erro=state");
    return (await deleteDraft(env.DB, postId)) ? to("?ok=deleted", PATH) : to("?erro=queued");
  }
  return new Response("Ação desconhecida.", { status: 400 });
}
