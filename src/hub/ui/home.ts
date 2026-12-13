// Início (task 4.3): the Hub's home. Attention strip, week band, performance per network, DM card, next posts.
// Also holds what Analytics shares with it: the period (Brasília days), pt-BR numbers, deltas, the sparkline and CSS.
import { esc, page, type Role } from "../../admin";
import { icon } from "../../theme";
import { listAccounts, listWorkspaces } from "../accounts";
import { kpis, series, type DayPoint, type KpisWithDelta } from "../analytics";
import { dmMetrics, topAutomations, type TopAutomation } from "../engine";
import { listPosts, type PostView } from "../publish";
import { NETWORKS, type DmMetrics, type HubEnv, type Network, type SocialAccount, type Workspace } from "../types";
import { calendarRange, postTitle, validDay } from "./calendar";
import { brandParam, fmtWhen, glyph, HUB_CSS, LIMITED_REASON, localParts, NET, pill, POST_STATUS, zonedUtc } from "./compose";

const PATH = "/admin/hub";
const DAY = 86_400_000;
const MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MINUS = "−"; // DESIGN.md: negative deltas use the minus sign

// --- Period: whole Brasília days ending today, and the same number of days just before.

export const RANGES = { "7d": 7, "30d": 30, "90d": 90 } as const;
export type PresetRange = keyof typeof RANGES;
export type HubRange = PresetRange | "custom";
export const parseRange = (s: string | null): PresetRange => (s && Object.hasOwn(RANGES, s) ? (s as PresetRange) : "30d");
const MAX_CUSTOM_DAYS = 366;

export interface Period {
  range: HubRange;
  days: number;
  from: string; // YYYY-MM-DD, inclusive
  to: string; // today
  prevFrom: string;
  prevTo: string;
  fromMs: number; // UTC ms of from's local midnight
  toMs: number; // local midnight after `to` (exclusive)
  prevFromMs: number;
}

export const addDays = (d: string, n: number) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) + n * DAY).toISOString().slice(0, 10);

export function period(range: PresetRange, now: number): Period {
  const to = localParts(now).date;
  return span(range, addDays(to, 1 - RANGES[range]), to);
}

// The period of a request: a preset, or ?range=custom&from=&to= (whole Brasília days, up to today). Dates that make no
// sense keep the last 30 days on screen and say why.
export function pickPeriod(q: URLSearchParams, now: number): { p: Period; error: string } {
  if (q.get("range") !== "custom") return { p: period(parseRange(q.get("range")), now), error: "" };
  const today = localParts(now).date;
  const fallback = span("custom", addDays(today, -29), today);
  const from = q.get("from"), to = q.get("to");
  if (!from && !to) return { p: fallback, error: "" };
  if (!validDay(from) || !validDay(to)) return { p: fallback, error: "Preencha as duas datas." };
  const error = from > to ? "A data inicial precisa ser antes da final." : to > today ? "A data final não pode passar de hoje." : dayCount(from, to) > MAX_CUSTOM_DAYS ? "Escolha um período de até 12 meses." : "";
  return { p: error ? fallback : span("custom", from, to), error };
}

const dayCount = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
// What a link needs to keep the same period.
export const periodQuery = (p: Period): Record<string, string> => (p.range === "custom" ? { range: p.range, from: p.from, to: p.to } : { range: p.range });

function span(range: HubRange, from: string, to: string): Period {
  const days = dayCount(from, to);
  const prevFrom = addDays(from, -days);
  return { range, days, from, to, prevFrom, prevTo: addDays(from, -1), fromMs: zonedUtc(from, "00:00"), toMs: zonedUtc(addDays(to, 1), "00:00"), prevFromMs: zonedUtc(prevFrom, "00:00") };
}

// "7 nov"
export const dayLabel = (d: string) => `${Number(d.slice(8))} ${MES[Number(d.slice(5, 7)) - 1]}`;
export const spanLabel = (p: Period) => `${dayLabel(p.from)} a ${dayLabel(p.to)}, comparado com ${dayLabel(p.prevFrom)} a ${dayLabel(p.prevTo)}`;

// --- Numbers

export const num = (v: number | null) => (v === null ? "sem dados" : v.toLocaleString("pt-BR"));
export const pct = (v: number | null) => (v === null ? "sem dados" : `${(v * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);

// Change against the period before: counts in %, rates (0..1) in percentage points. Triangle + sign, never color alone.
export function delta(cur: number | null, prev: number | null, kind: "count" | "rate"): string {
  if (cur === null || prev === null || (kind === "count" && prev === 0)) return `<span class="dl">sem comparação</span>`;
  const d = Math.round((kind === "rate" ? (cur - prev) * 100 : ((cur - prev) / prev) * 100) * 10) / 10;
  const sr = `<span class="sr"> em relação ao período anterior</span>`;
  if (!d) return `<span class="dl"><span aria-hidden="true">=</span> igual${sr}</span>`;
  const abs = Math.abs(d).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return `<span class="dl ${d > 0 ? "up" : "dn"}"><span aria-hidden="true">${d > 0 ? "▲" : "▼"}</span> ${d > 0 ? "+" : MINUS}${abs}${kind === "rate" ? " p.p." : "%"}${sr}</span>`;
}

export const tile = (label: string, value: string, d: string) => `<div class="stat"><span class="lbl">${label}</span><b>${value}</b>${d}</div>`;

export const isNet = (n: string): n is Network => (NETWORKS as readonly string[]).includes(n);
export const netColor = (n: string) => (isNet(n) ? `var(--${n === "instagram" ? "ig" : n === "facebook" ? "fb" : "li"})` : "var(--pri)");
export const netName = (n: string) => (isNet(n) ? NET[n] : n);

// 120x32 sparkline: the period in the network color, the period before dashed. Missing days are gaps.
export function spark(cur: (number | null)[], prev: (number | null)[], color: string, label: string): string {
  const max = Math.max(1, ...[...cur, ...prev].filter((v): v is number => v !== null));
  const line = (vals: (number | null)[], attrs: string) => {
    const n = vals.length;
    const runs: string[][] = [[]];
    vals.forEach((v, i) => {
      if (v === null) return void (runs.at(-1)!.length && runs.push([]));
      const x = n > 1 ? (i / (n - 1)) * 100 : 50, y = 30 - (v / max) * 28;
      runs.at(-1)!.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    });
    return runs
      .filter((r) => r.length)
      .map((r) => `<polyline points="${(r.length === 1 ? [r[0], r[0].replace(/^[\d.]+/, (x) => String(Number(x) + 1))] : r).join(" ")}" fill="none" ${attrs} vector-effect="non-scaling-stroke"/>`)
      .join("");
  };
  return `<svg class="spk" width="120" height="32" viewBox="0 0 100 32" preserveAspectRatio="none" role="img" aria-label="${esc(label)}">${line(prev, 'stroke="var(--prev)" stroke-width="1.5" stroke-dasharray="3 3"')}${line(cur, `stroke="${color}" stroke-width="2" stroke-linejoin="round"`)}</svg>`;
}

export const qs = (o: Record<string, string>) => {
  const s = new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();
  return s ? `?${s}` : "";
};

export function segment(path: string, p: Period, extra: Record<string, string>): string {
  const item = (on: boolean, query: Record<string, string>, label: string) => `<a href="${esc(path + qs({ ...extra, ...query }))}"${on ? ' class="on" aria-current="true"' : ""}>${label}</a>`;
  const presets = (Object.keys(RANGES) as PresetRange[]).map((k) => item(k === p.range, { range: k }, `${RANGES[k]} dias`)).join("");
  return `<div class="seg" role="group" aria-label="Período">${presets}${item(p.range === "custom", { range: "custom", from: p.from, to: p.to }, "Personalizado")}</div>`;
}

// The from and to fields, under the title bar while "Personalizado" is on. A plain GET form.
export function periodForm(path: string, p: Period, error: string, extra: Record<string, string>): string {
  if (p.range !== "custom") return "";
  const hidden = Object.entries({ ...extra, range: "custom" })
    .filter(([, v]) => v)
    .map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`)
    .join("");
  const today = localParts(Date.now()).date;
  const field = (name: "from" | "to", label: string) => `<div><label for="per-${name}">${label}</label><input id="per-${name}" type="date" name="${name}" value="${p[name]}" max="${today}" required></div>`;
  return `<form class="card per" method="get" action="${path}" aria-label="Período personalizado">${hidden}${field("from", "De")}${field("to", "Até")}<button type="submit" class="b pri">Aplicar</button>${
    error ? `<p class="ferr" role="alert">${error} Mostrando os últimos 30 dias.</p>` : ""
  }</form>`;
}

// The brand in view (only one that exists) and its accounts; no brand = every account.
export async function scope(db: D1Database, req: Request): Promise<{ ws: string; space: Workspace | undefined; accounts: SocialAccount[] }> {
  const spaces = await listWorkspaces(db);
  const id = brandParam(req);
  const space = spaces.find((w) => w.id === id);
  return { ws: space?.id ?? "", space, accounts: await listAccounts(db, space?.id) };
}

export function emptyState(space: Workspace | undefined, who: Role): string {
  return `<section class="card empty"><span class="tag">${icon("info", 16, 2.2)}Vazio</span><b>Nenhuma conta conectada${space ? ` em ${esc(space.name)}` : ""}</b><p>Conecte o Instagram, o Facebook ou o LinkedIn para ver posts e números aqui.</p>${
    who === "admin" ? `<a class="b pri" href="/admin/hub/accounts">Conectar conta</a>` : `<a class="b" href="/admin/hub/accounts">Ver Contas</a>`
  }</section>`;
}

export const errorCard = (what: string, retry: string) =>
  `<section class="card empty" role="alert"><span class="tag" style="color:var(--down)">${icon("info", 16, 2.2)}Erro</span><b>Não deu para buscar ${what}</b><p>Pode ser um problema passageiro. Tente de novo em alguns minutos.</p><a class="b" href="${esc(retry)}">Tentar de novo</a></section>`;

export function dmTiles(now: DmMetrics, prev: DmMetrics | null, full: boolean): string {
  const tiles = [
    tile("Mensagens", num(now.messagesIn), delta(now.messagesIn, prev?.messagesIn ?? null, "count")),
    tile("Respondidas", pct(now.replyRate), delta(now.replyRate, prev?.replyRate ?? null, "rate")),
    tile("Cliques (CTR)", pct(now.ctr), delta(now.ctr, prev?.ctr ?? null, "rate")),
  ];
  if (full) tiles.push(tile("Novos contatos", num(now.newContacts), delta(now.newContacts, prev?.newContacts ?? null, "count")));
  return `<div class="stats${full ? " four" : ""}">${tiles.join("")}</div>`;
}

// The automations that sent to the most people, bars relative to the first.
export function topBars(rows: TopAutomation[]): string {
  if (!rows.length) return "";
  const max = rows[0].people || 1;
  return `<h3>Automações que mais enviaram</h3>${rows
    .map((r) => `<div class="fb"><div class="fb-l">${esc(r.name)}</div><div class="fb-n"><b>${num(r.people)}</b>DMs, ${pct(r.people ? r.tapped / r.people : 0)} de cliques</div><div class="fb-t" aria-hidden="true"><i style="width:${Math.round((r.people / max) * 100)}%"></i></div></div>`)
    .join("")}`;
}

export const DASH_CSS = `<style>
.hb{--ig:#b4237a;--fb:#1b5fd1;--li:#0f766e;--prev:#8a8a8a;--up:#1a7f37;--down:#c62828}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]) .hb{--ig:#f472b6;--fb:#7aa7ff;--li:#2dd4bf;--prev:#8c8c8c;--up:#4ac26b;--down:#ff6b6b}}
:root[data-theme=dark] .hb{--ig:#f472b6;--fb:#7aa7ff;--li:#2dd4bf;--prev:#8c8c8c;--up:#4ac26b;--down:#ff6b6b}
.hb .per{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:flex-end}.hb .per input{margin:0}.hb .per .ferr{flex:1 1 100%}
.hb .seg{border-color:var(--edge)}.hb .seg a{display:inline-flex;align-items:center;min-height:42px;text-decoration:none}
.hb .seg a[aria-current]{background:var(--soft);color:var(--ink);box-shadow:inset 0 -2px 0 var(--pri)}
.hb .tbar,.hb.tbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.hb .row2{display:flex;flex-wrap:wrap;gap:16px;margin:0 0 16px;align-items:flex-start}
.hb .row2>.card{margin:0;min-width:0}
.hb .ph{display:flex;align-items:baseline;justify-content:space-between;gap:4px 12px;flex-wrap:wrap;margin:0 0 14px}
.hb .ph span{font-size:12px;color:var(--mut)}
.hb .stats{grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.hb .card .stats{grid-template-columns:repeat(auto-fit,minmax(96px,1fr));margin:0 0 12px}
.hb .card .stats.four{grid-template-columns:repeat(2,minmax(0,1fr))}
.hb .card h3{font-size:14px;line-height:20px;font-weight:600;margin:0 0 8px}
.hb .more a{display:inline-flex;align-items:center;min-height:32px}
.hb .ht a.clip{line-height:32px;margin:-6px 0}
.hb .card .stat{padding:10px 12px}.hb .card .stat b{font-size:20px;line-height:26px;font-weight:700}
.hb .dl{display:block;font-size:12px;font-weight:600;line-height:16px;white-space:nowrap;color:var(--mut)}
.hb .dl.up{color:var(--up)}.hb .dl.dn{color:var(--down)}
.hb .box{position:relative;overflow-x:auto}
.hb table.ht{width:100%;border-collapse:collapse;font-size:13px;line-height:19px;overflow-wrap:normal} /* a wide table scrolls in its .box */
.hb .ht .clip{display:block;width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hb .ht .ferr{width:200px;overflow-wrap:anywhere}
.hb .ht th,.hb .ht td{text-align:left;padding:10px 12px 10px 0;border-top:1px solid var(--line);vertical-align:top}
.hb .ht thead th{font-size:12px;font-weight:600;color:var(--mut);border-top:0;white-space:nowrap}
.hb .ht .n{font-variant-numeric:tabular-nums;white-space:nowrap}
.hb .ht .n b{display:block;font-size:15px}
.hb .ht form{margin:0 0 4px}
.hb .nw{display:inline-flex;align-items:center;gap:8px;font-weight:600}
.hb .gls{display:inline-flex;gap:4px}
.hb .lim{display:block;font-size:11px;font-weight:600;color:var(--warn)}
.hb .ferr{display:block;font-size:12px;line-height:16px;color:var(--down);margin-top:2px}
.hb .att{background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--down);border-radius:8px;padding:4px 16px;margin:0 0 16px}
.hb .att>div{display:flex;align-items:center;gap:8px 12px;flex-wrap:wrap;padding:10px 0}
.hb .att>div+div{border-top:1px solid var(--line)}
.hb .att .why{flex:1 1 260px;min-width:0;font-size:13px;color:var(--mut)}
.hb .att .why,.hb .ferr{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}
.hb .week{display:flex;flex-wrap:wrap;gap:4px 20px;margin:0 0 16px;color:var(--mut)}
.hb .week b{color:var(--ink)}.hb .week .f b{color:var(--down)}
.hb .lgd2{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:10px;font-size:12px;color:var(--mut)}
.hb .lgd2 i{display:inline-block;width:18px;border-top:2px solid var(--ink);vertical-align:middle;margin-right:6px}
.hb .lgd2 i.pv{border-top-style:dashed;border-color:var(--prev)}
.hb .spk{display:block}
.hb .more{margin:12px 0 0;font-size:13px;font-weight:600}
</style>`;

// --- Início

const DOWN_REASON = "O acesso expirou ou foi revogado. Reconecte para voltar a publicar.";
const LINKEDIN = "O LinkedIn não dá métricas de perfil pessoal";
const ATT_FAILED = 5; // failed posts listed in the attention strip; the calendar has the rest

const accLabel = (a: { network: Network; name: string }) => `${NET[a.network]}: ${esc(a.name)}`;

function whenText(p: PostView, today: string): string {
  if (!p.scheduledAt) return "Sem data";
  const { date, time } = localParts(p.scheduledAt);
  return date === today ? `Hoje às ${time}` : date === addDays(today, 1) ? `Amanhã às ${time}` : fmtWhen(p.scheduledAt);
}

interface Perf {
  a: SocialAccount;
  k: KpisWithDelta;
  cur: DayPoint[];
  prev: DayPoint[];
}

function perfRow({ a, k, cur, prev }: Perf, p: Period): string {
  const head = `<th scope="row"><span class="nw">${glyph(a.network)}${NET[a.network]}</span><span class="sub clip" title="${esc(a.name)}">${esc(a.name)}</span>${a.status === "limited" || a.network === "linkedin" ? `<span class="lim">Limitado pela rede</span>` : ""}</th>`;
  if (a.network === "linkedin")
    return `<tr>${head}<td colspan="5" style="color:var(--mut)">${LINKEDIN}. Aqui só contamos o que o Ecoa publicou: ${num(k.now.posts)} ${k.now.posts === 1 ? "post" : "posts"} no período.</td></tr>`;
  const cell = (v: number | null, b: number | null, kind: "count" | "rate" = "count") => `<td class="n"><b>${kind === "rate" ? pct(v) : num(v)}</b>${delta(v, b, kind)}</td>`;
  return `<tr>${head}${cell(k.now.followers, k.before.followers)}${cell(k.now.reach, k.before.reach)}${cell(k.now.views, k.before.views)}${cell(k.now.engagementRate, k.before.engagementRate, "rate")}<td>${spark(
    cur.map((d) => d.reach),
    prev.map((d) => d.reach),
    netColor(a.network),
    `Alcance diário no ${NET[a.network]} (${a.name}) de ${dayLabel(p.from)} a ${dayLabel(p.to)}, linha cheia neste período, tracejada no anterior`,
  )}</td></tr>`;
}

export async function homePage(env: HubEnv, req: Request, who: Role): Promise<Response> {
  const db = env.DB;
  const url = new URL(req.url);
  const q = url.searchParams;
  const now = Date.now();
  const { p, error } = pickPeriod(q, now);
  const { ws, space, accounts } = await scope(db, req);
  const edit = who === "admin";
  const keep = { ws };
  const actions = `<div class="hb tbar">${segment(PATH, p, keep)}${edit ? `<a class="b pri" href="/admin/hub/compose${qs(keep)}">${icon("plus", 18, 2)}Criar post</a>` : ""}</div>`;
  const css = HUB_CSS + DASH_CSS;
  if (!accounts.length) return page("Inicio", `${css}<div class="hb">${emptyState(space, who)}</div>`, who, env, { actions });

  const wsId = ws || undefined;
  const today = p.to;
  const week = calendarRange("week", today);
  const [weekPosts, recent, next] = [
    await listPosts(db, week.from, week.to, wsId),
    await listPosts(db, now - 7 * DAY, now + 1, wsId),
    await listPosts(db, zonedUtc(today, "00:00"), zonedUtc(addDays(today, 15), "00:00"), wsId),
  ];

  // Attention: accounts to reconnect, limited accounts, and variants that failed in the last 7 days.
  const att: string[] = [];
  for (const a of accounts.filter((x) => x.status !== "ok")) {
    const bad = a.status === "reconnect";
    const chip = bad ? `<span class="chp bad">${icon("alert", 14, 2.2)}Reconectar</span>` : `<span class="chp lim2" title="${LIMITED_REASON}">${icon("info", 14, 2.2)}Limitado pela rede</span>`;
    const act = bad && edit && !a.dmEngine ? `<a class="b pri" href="/admin/hub/oauth/${a.network}/start?workspace=${esc(encodeURIComponent(a.workspaceId))}">Reconectar conta</a>` : "";
    att.push(`<div>${glyph(a.network)}<b>${accLabel(a)}</b>${chip}<span class="why">${bad ? (a.dmEngine ? "Reconecte a conta de DMs em Configurações." : DOWN_REASON) : LIMITED_REASON}</span>${act}</div>`);
  }
  const failedNow = recent.flatMap((post) => post.variants.filter((x) => x.status === "failed").map((v) => ({ post, v })));
  for (const { post, v } of failedNow.slice(0, ATT_FAILED))
      att.push(
        `<div>${glyph(v.network)}<b>${NET[v.network]}: ${esc(v.accountName)}</b><span class="chp bad">Falhou</span><span class="why">${esc(postTitle(post))}${v.error ? `: ${esc(v.error)}` : ""}</span><a class="b" href="/admin/hub/posts/${esc(encodeURIComponent(post.id))}">Ver post</a></div>`,
      );
  const rest = failedNow.length - ATT_FAILED;
  if (rest > 0) att.push(`<div><span class="why">Mais ${num(rest)} ${rest === 1 ? "falha" : "falhas"} nos últimos 7 dias.</span><a class="b" href="/admin/hub/calendar${qs(keep)}">Ver no calendário</a></div>`);
  const attention = att.length ? `<section class="att" aria-label="Precisa de atenção">${att.join("")}</section>` : "";

  const count = (...s: string[]) => weekPosts.filter((x) => s.includes(x.status)).length;
  const weekBand = `<p class="week">Esta semana: <span><b>${count("published")}</b> ${count("published") === 1 ? "publicado" : "publicados"}</span><span><b>${count("scheduled", "publishing")}</b> agendados</span><span><b>${count("draft")}</b> ${
    count("draft") === 1 ? "rascunho" : "rascunhos"
  }</span><span class="f"><b>${count("failed", "partial")}</b> ${count("failed", "partial") === 1 ? "falhou" : "falharam"}</span></p>`;

  // Performance per account.
  let perf: string;
  try {
    const rows: Perf[] = [];
    for (const a of accounts) {
      const k = await kpis(db, [a.id], p.from, p.to);
      const [cur, prev] = a.network === "linkedin" ? [[], []] : [await series(db, [a.id], p.from, p.to), await series(db, [a.id], p.prevFrom, p.prevTo)];
      rows.push({ a, k, cur, prev });
    }
    const noData = rows.every((r) => r.a.network === "linkedin" || r.cur.every((d) => d.reach === null && d.views === null && d.followers === null));
    perf = `<div class="box"><table class="ht" style="min-width:680px"><thead><tr><th scope="col">Rede</th><th scope="col">Seguidores</th><th scope="col" title="soma do alcance de cada dia">Alcance somado</th><th scope="col">Visualizações</th><th scope="col">Engajamento</th><th scope="col">Alcance por dia</th></tr></thead><tbody>${rows
      .map((r) => perfRow(r, p))
      .join("")}</tbody></table></div><div class="lgd2"><span><i></i>Este período (cor da rede)</span><span><i class="pv"></i>Período anterior</span><span>Engajamento compara em pontos percentuais (p.p.)</span></div>${
      noData ? `<p class="sub" style="margin-top:8px">Os números aparecem algumas horas depois de conectar a conta.</p>` : ""
    }`;
  } catch (e) {
    console.log("hub home perf", String(e).slice(0, 200));
    perf = errorCard("as métricas", url.pathname + url.search);
  }

  // DMs: only when the DM account is in view.
  let dm = "";
  const dmAcc = accounts.find((a) => a.dmEngine);
  if (dmAcc) {
    let inner: string;
    try {
      inner = dmTiles(await dmMetrics(db, p.fromMs, p.toMs), await dmMetrics(db, p.prevFromMs, p.fromMs), false) + topBars(await topAutomations(db, p.fromMs, p.toMs));
    } catch (e) {
      console.log("hub home dm", String(e).slice(0, 200));
      inner = `<p class="ferr" role="alert">Não deu para buscar as mensagens agora. Tente de novo em alguns minutos.</p>`;
    }
    dm = `<section class="card" style="flex:1 1 320px" aria-labelledby="h-dm"><div class="ph"><h2 id="h-dm">Mensagens diretas</h2><span>Instagram ${esc(dmAcc.name)}</span></div>${inner}<p class="more"><a href="/admin/dashboard">Ver tudo<span class="sr"> sobre mensagens diretas</span></a></p></section>`;
  }

  // Next posts.
  const nextRows = next
    .slice(0, 10)
    .map((post) => {
      const nets = [...new Set(post.variants.map((v) => v.network))];
      const failed = post.variants.filter((v) => v.status === "failed");
      const err = failed.find((v) => v.error)?.error;
      const id = esc(encodeURIComponent(post.id));
      const acts = edit
        ? failed
            .map(
              (v) =>
                `<form method="post" action="/admin/hub/posts/${id}"><input type="hidden" name="action" value="retry"><input type="hidden" name="variant" value="${esc(v.id)}"><button type="submit" class="b">Tentar de novo${failed.length > 1 ? `${glyph(v.network, true)}<span class="sr"> no ${NET[v.network]}</span>` : ""}</button></form>`,
            )
            .join("") + (post.status === "draft" ? `<a class="b" href="/admin/hub/compose?post=${id}">Continuar</a>` : "")
        : "";
      return `<tr><td class="n">${whenText(post, today)}</td><td><a class="clip" href="/admin/hub/posts/${id}" style="font-weight:600">${esc(postTitle(post))}</a>${err ? `<span class="ferr">${esc(err)}</span>` : ""}</td><td><span class="gls">${nets
        .map((n) => `${glyph(n)}<span class="sr">${NET[n]}</span>`)
        .join("")}</span></td><td>${pill(POST_STATUS[post.status], post.status)}</td><td>${acts}</td></tr>`;
    })
    .join("");
  const nextCard = `<section class="card" aria-labelledby="h-next"><div class="ph"><h2 id="h-next">Próximos posts</h2><span>Horário de Brasília</span></div>${
    nextRows
      ? `<div class="box"><table class="ht" style="min-width:720px"><thead><tr><th scope="col">Quando</th><th scope="col">Post</th><th scope="col">Redes</th><th scope="col">Status</th><th scope="col"><span class="sr">Ação</span></th></tr></thead><tbody>${nextRows}</tbody></table></div>`
      : `<p class="sub">Nada agendado para os próximos 15 dias.</p>`
  }<p class="more"><a href="/admin/hub/calendar${qs(keep)}">Ver tudo no calendário</a></p></section>`;

  const body = `${css}<div class="hb">${periodForm(PATH, p, error, keep)}${attention}${weekBand}<div class="row2"><section class="card" style="flex:2 1 600px" aria-labelledby="h-perf"><div class="ph"><h2 id="h-perf">Desempenho por rede</h2><span>${spanLabel(p)}</span></div>${perf}</section>${dm}</div>${nextCard}</div>`;
  return page("Inicio", body, who, env, { actions });
}
