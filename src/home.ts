// Home: how the DMs are doing. Messages in and out per day, who's new, and what people did with the automation DMs
// (opened, tapped, clicked a link, replied), for a range and against the range before it. Nothing here is about the AI
// setter: that has its own page (src/dashboard.ts aiPage). The reviewer login sees test threads only.
//
// Days are the viewer's own: the browser leaves its UTC offset in a `tz` cookie (theme.ts HEAD) and a range is whole
// local days ending today, so "7 days" is today plus the six before it and the chart's buckets match the calendar.

import { esc, page, type Role } from "./admin";
import { barRow, CHART_JS, lineChart } from "./charts";
import { agoLong, RANGE_LABEL, RANGES, type Range } from "./dashboard";
import * as db from "./db";
import { recentProblems } from "./health";
import type { Env } from "./setter";
import { icon } from "./theme";

const DAY = 24 * 60 * 60 * 1000;
const SCOPE = `(?2 = 'admin' OR l.test = 1) AND l.members IS NULL`; // group chats aren't contacts
const NOT_TAP = `m.text NOT LIKE '[tapped]%'`; // a button tap lands as a lead message; it isn't one
// Display names for the kinds stored in `errors` (and the ones recentProblems builds); the stored values don't change.
const PROBLEM: Record<string, string> = {
  "comment DM": "DM de comentário", "comment DM waiting to retry": "DM de comentário aguardando nova tentativa", "flow message": "Mensagem de automação", "AI reply send": "Envio de resposta da IA",
  "public reply": "Resposta pública", "refused comment reply": "Resposta pública a DM recusada", "backlog public reply": "Resposta pública atrasada", "auto DM trigger": "Gatilho automático de DM",
  "next post lock": "Vínculo com o próximo post", "fast reply": "Resposta imediata", "DM flow": "Automação de DM", "button tap": "Toque em botão", "flow run": "Execução de automação",
  broadcast: "Envio em massa", "send job": "Fila de envio", "DM sync": "Sincronização de DMs", profiles: "Perfis", "token refresh": "Renovação do acesso ao Instagram",
  "AI draft": "Rascunho da IA", "AI follow-up": "Acompanhamento da IA", request: "Pedido ao Ecoa", "hub-publish": "Publicação de post", "hub-bind": "Automação no post publicado",
  "hub-insights": "Métricas das contas", "hub-oauth": "Conexão de conta", "hub-refresh": "Renovação de acesso das contas",
};

const SOURCE: Record<string, string> = { comment: "Palavra-chave em comentário", dm: "Palavra-chave na DM", story: "Resposta ao story", mention: "Menção no story", welcome: "Mensagem de boas-vindas", none: "Iniciada por outra automação" };

export interface Inbound {
  msgs: number;
  people: number;
}
export interface Reach {
  people: number; // got at least one automation DM
  opened: number; // a read receipt covered it (only people who share receipts: a floor)
  tapped: number; // tapped any button or quick reply, link buttons included
  hadLink: number; // got a message with a link button (the only links that can be counted)
  linked: number; // opened one
  replied: number; // wrote back after it
}

export interface HomeWindow {
  since: number; // ms, start of the range (0 = all time)
  prev: number | null; // start of the range before it, null for all time
  days: number | null;
  today: number; // local day number of `now`
  off: number; // the viewer's UTC offset in ms (positive = behind UTC)
}

// The range as whole local days ending today.
export function homeWindow(range: Range, now: number, tzMin: number): HomeWindow {
  const off = tzMin * 60_000;
  const today = Math.floor((now - off) / DAY);
  if (range === "all") return { since: 0, prev: null, days: null, today, off };
  const days = RANGES[range] / DAY;
  const since = (today - days + 1) * DAY + off;
  return { since, prev: since - days * DAY, days, today, off };
}

const num = (n: number) => n.toLocaleString("pt-BR");
const rate = (part: number, whole: number) => (whole ? (100 * part) / whole : null);
const pct = (v: number | null) => (v === null ? "-" : `${num(Math.round(v * 10) / 10)}%`);

// "+12%", colored by direction, against the same number of days just before (the line above the tiles says so once).
// Rates compare in points. No prior range (all time) = the range's name.
function delta(cur: number | null, prev: number | null | undefined, kind: "count" | "pts", w: HomeWindow, label: string): string {
  if (w.days === null || prev === undefined) return `<small>${label}</small>`;
  if (cur === null || prev === null) return `<small>Sem dados anteriores</small>`;
  if (kind === "count" && !prev) return cur ? `<small class="up">${icon("up", 12, 2.4)}Antes era 0</small>` : `<small>Sem mudança</small>`;
  const d = kind === "pts" ? Math.round((cur - prev) * 10) / 10 : Math.round((100 * (cur - prev)) / prev);
  if (!d) return `<small>Sem mudança</small>`;
  return `<small class="${d > 0 ? "up" : "down"}">${icon(d > 0 ? "up" : "down", 12, 2.4)}${d > 0 ? "+" : d < 0 ? "\u2212" : ""}${num(Math.abs(d))}${kind === "pts" ? " p.p." : "%"}</small>`;
}

const first1 = async <T>(D: D1Database, sql: string, ...binds: unknown[]) => (await D.prepare(sql).bind(...binds).first<T>()) as T;

// The range's tile numbers, [from, to). Exported for the Hub (src/hub/engine.ts dmMetrics).
export const inbound = (D: D1Database, who: Role, from: number, to: number) =>
  first1<Inbound>(
    D,
    `SELECT COUNT(*) AS msgs, COUNT(DISTINCT m.subscriber_id) AS people FROM messages m JOIN leads l ON l.subscriber_id = m.subscriber_id
     WHERE m.role = 'lead' AND m.created_at >= ?1 AND m.created_at < ?3 AND ${NOT_TAP} AND ${SCOPE}`,
    from,
    who,
    to,
  );
export const fresh = async (D: D1Database, who: Role, from: number, to: number) =>
  (await first1<{ n: number }>(D, `SELECT COUNT(*) AS n FROM leads l WHERE l.created_at >= ?1 AND l.created_at < ?3 AND ${SCOPE}`, from, who, to)).n;
export const reach = (D: D1Database, who: Role, from: number, to: number) =>
  first1<Reach>(
    D,
    `SELECT COUNT(DISTINCT s.subscriber_id) AS people,
       COUNT(DISTINCT CASE WHEN s.seen_at IS NOT NULL THEN s.subscriber_id END) AS opened,
       COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM flow_taps t WHERE t.send_id = s.id) THEN s.subscriber_id END) AS tapped,
       COUNT(DISTINCT CASE WHEN s.url IS NOT NULL OR (s.urls IS NOT NULL AND s.urls NOT IN ('', '{}')) THEN s.subscriber_id END) AS hadLink,
       COUNT(DISTINCT CASE WHEN s.clicked_at IS NOT NULL OR EXISTS (SELECT 1 FROM flow_taps t WHERE t.send_id = s.id
         AND (t.port = 'url' OR json_extract(s.urls, '$."' || t.port || '"') IS NOT NULL)) THEN s.subscriber_id END) AS linked,
       COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM messages m WHERE m.subscriber_id = s.subscriber_id AND m.role = 'lead'
         AND m.created_at > s.created_at AND ${NOT_TAP}) THEN s.subscriber_id END) AS replied
     FROM flow_sends s JOIN leads l ON l.subscriber_id = s.subscriber_id
     WHERE s.status = 'sent' AND s.trigger_id > 0 AND s.created_at >= ?1 AND s.created_at < ?3 AND ${SCOPE}`,
    from,
    who,
    to,
  );

export async function homePage(env: Env, who: Role, range: Range, now: number, tzMin = 0): Promise<Response> {
  const D = env.DB;
  const w = homeWindow(range, now, tzMin);
  const one = async <T>(sql: string, ...binds: unknown[]) => (await D.prepare(sql).bind(...binds).first<T>()) as T;

  const end = now + 1;
  const [inNow, newNow, reachNow] = [await inbound(D, who, w.since, end), await fresh(D, who, w.since, end), await reach(D, who, w.since, end)];
  const [inPrev, newPrev, reachPrev] =
    w.prev === null ? [null, null, null] : [await inbound(D, who, w.prev, w.since), await fresh(D, who, w.prev, w.since), await reach(D, who, w.prev, w.since)];

  // Messages per local day, both directions.
  const { results: daily } = await D.prepare(
    `SELECT CAST((m.created_at - ?3) / ${DAY} AS INTEGER) AS d, m.role, COUNT(*) AS n FROM messages m JOIN leads l ON l.subscriber_id = m.subscriber_id
     WHERE m.created_at >= ?1 AND ${NOT_TAP} AND ${SCOPE} GROUP BY d, m.role`,
  )
    .bind(w.since, who, w.off)
    .all<{ d: number; role: string; n: number }>();
  const first = w.days === null ? Math.min(w.today, ...daily.map((r) => r.d)) : w.today - w.days + 1;
  const span = w.today - first + 1;
  const weekly = span > 120; // all time on a long history: one point a week
  const size = weekly ? 7 : 1;
  const buckets = Math.ceil(span / size);
  const got = new Array<number>(buckets).fill(0);
  const sent = new Array<number>(buckets).fill(0);
  for (const r of daily) {
    const i = Math.floor((r.d - first) / size);
    if (i >= 0 && i < buckets) (r.role === "lead" ? got : sent)[i] += r.n;
  }
  const dayLabel = (d: number) => new Date(d * DAY).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" });
  const labels = got.map((_, i) => (weekly ? `Semana de ${dayLabel(first + i * size)}` : dayLabel(first + i)));
  const sentTotal = sent.reduce((a, b) => a + b, 0);

  // The automations that reached the most people in the range.
  const { results: top } = await D.prepare(
    `SELECT s.trigger_id AS id, COUNT(DISTINCT s.subscriber_id) AS people,
       COUNT(DISTINCT CASE WHEN s.seen_at IS NOT NULL THEN s.subscriber_id END) AS opened,
       COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM flow_taps t WHERE t.send_id = s.id) THEN s.subscriber_id END) AS tapped
     FROM flow_sends s JOIN leads l ON l.subscriber_id = s.subscriber_id
     WHERE s.status = 'sent' AND s.trigger_id > 0 AND s.created_at >= ?1 AND ${SCOPE} GROUP BY s.trigger_id ORDER BY people DESC LIMIT 8`,
  )
    .bind(w.since, who)
    .all<{ id: number; people: number; opened: number; tapped: number }>();
  const { results: triggers } = await D.prepare(`SELECT id, name, keyword, source, enabled, deleted_at FROM triggers WHERE id > 0`).all<{
    id: number;
    name: string | null;
    keyword: string;
    source: string;
    enabled: number;
    deleted_at: number | null;
  }>();
  const byId = new Map(triggers.map((t) => [t.id, t]));
  const live = triggers.filter((t) => t.enabled && !t.deleted_at).length;

  const { results: starts } = await D.prepare(
    `SELECT t.source, COUNT(*) AS n FROM flow_starts f JOIN triggers t ON t.id = f.trigger_id JOIN leads l ON l.subscriber_id = f.subscriber_id
     WHERE f.status = 'sent' AND f.trigger_id > 0 AND f.created_at >= ?1 AND ${SCOPE} GROUP BY t.source ORDER BY n DESC`,
  )
    .bind(w.since, who)
    .all<{ source: string; n: number }>();
  const startTotal = starts.reduce((a, s) => a + s.n, 0);
  const comments = await one<{ total: number; sent: number | null; failed: number | null; queued: number | null }>(
    `SELECT COUNT(*) AS total, SUM(c.status = 'sent') AS sent, SUM(c.status = 'failed') AS failed, SUM(c.status = 'queued') AS queued
     FROM comments c WHERE c.created_at >= ?1 AND (?2 = 'admin' OR c.text LIKE '%settertest%')`,
    w.since,
    who,
  );

  const contacts = (await one<{ n: number }>(`SELECT COUNT(*) AS n FROM leads l WHERE ?1 = ?1 AND ${SCOPE}`, 0, who)).n;
  const open = (await one<{ n: number }>(`SELECT COUNT(*) AS n FROM leads l WHERE l.last_inbound_at > ?1 AND ${SCOPE}`, now - db.WINDOW_MS, who)).n;
  const problems = who === "admin" ? await recentProblems(D, now - DAY) : [];

  const label = RANGE_LABEL[range];
  const stat = (name: string, value: string, sub: string) => `<div class="stat"><div class="lbl">${name}</div><b>${value}</b>${sub}</div>`;
  const replyNow = rate(reachNow.replied, reachNow.people);
  const ctrNow = rate(reachNow.tapped, reachNow.people);
  const kpis = [
    stat("Mensagens recebidas", num(inNow.msgs), delta(inNow.msgs, inPrev?.msgs, "count", w, label)),
    stat("Quem mandou mensagem", num(inNow.people), delta(inNow.people, inPrev?.people, "count", w, label)),
    stat("Novos contatos", num(newNow), delta(newNow, newPrev ?? undefined, "count", w, label)),
    stat("Alcance das automações", num(reachNow.people), delta(reachNow.people, reachPrev?.people, "count", w, label)),
    stat("Taxa de resposta", pct(replyNow), delta(replyNow, reachPrev ? rate(reachPrev.replied, reachPrev.people) : undefined, "pts", w, label)),
    stat("Taxa de cliques", pct(ctrNow), delta(ctrNow, reachPrev ? rate(reachPrev.tapped, reachPrev.people) : undefined, "pts", w, label)),
  ].join("");

  const chart = lineChart(
    [
      { name: "Recebidas", color: "var(--pri)", values: got, fill: true },
      { name: "Enviadas", color: "var(--series2)", values: sent },
    ],
    labels,
    {
      label: `Mensagens por ${weekly ? "semana" : "dia"}, ${label.toLowerCase()}: ${num(inNow.msgs)} recebidas, ${num(sentTotal)} enviadas`,
      empty: "Nenhuma mensagem no período ainda. Elas aparecem aqui assim que alguém mandar DM.",
    },
  );

  const share = (n: number) => (reachNow.people ? n / reachNow.people : null);
  const funnel = reachNow.people
    ? [
        barRow("Recebeu DM de automação", reachNow.people, 1),
        barRow("Abriu", reachNow.opened, share(reachNow.opened), "no mínimo"),
        barRow("Tocou em um botão", reachNow.tapped, share(reachNow.tapped)),
        // Only link buttons go through our redirect; a link typed into the message text can't be counted.
        reachNow.hadLink ? barRow("Abriu um botão de link", reachNow.linked, reachNow.linked / reachNow.hadLink, `de ${num(reachNow.hadLink)} que receberam um`) : "",
        barRow("Respondeu", reachNow.replied, share(reachNow.replied)),
        reachNow.hadLink ? "" : `<p class="foot-note">Aberturas de link não aparecem: nenhum botão de link foi enviado. Um link digitado na mensagem não pode ser contado, um botão de link pode.</p>`,
      ].join("")
    : `<p class="none">Nenhuma DM de automação saiu no período.${who === "admin" ? ` <a href="/admin/automations">Configure uma automação</a> e os números dela aparecem aqui.` : ""}</p>`;

  const topRows = top
    .map((r) => {
      const t = byId.get(r.id);
      const name = t ? t.name || t.keyword : `Automação ${r.id}`;
      const state = !t || t.deleted_at ? "Na Lixeira" : t.enabled ? "NO AR" : "DESLIGADA";
      return `<tr><td><a class="nm" href="/admin/flows/${r.id}">${esc(name)}</a><small>${esc(t ? (SOURCE[t.source] ?? t.source) : "")}${t?.keyword && t.keyword !== "*" && t.source !== "none" ? ` · ${esc(t.keyword)}` : ""} · ${state}</small></td>
<td class="r">${num(r.people)}</td><td class="r wide">${pct(rate(r.opened, r.people))}</td><td class="r wide">${num(r.tapped)}</td><td class="r">${pct(rate(r.tapped, r.people))}</td></tr>`;
    })
    .join("");
  const topTable = top.length
    ? `<table class="tbl"><thead><tr><th>Automação</th><th class="r">Pessoas</th><th class="r wide">Abriram</th><th class="r wide">Clicaram</th><th class="r">CTR</th></tr></thead><tbody>${topRows}</tbody></table>`
    : `<p class="none">Nada rodou no período. Quando uma automação enviar a primeira DM, ela entra neste ranking pelo número de pessoas alcançadas.</p>`;

  const startRows = starts.map((s) => barRow(SOURCE[s.source] ?? s.source, s.n, startTotal ? s.n / startTotal : null, "", true)).join("");
  const commentLine = comments.total
    ? `<p class="foot-note">Comentários lidos: ${num(comments.total)} · com DM: ${num(comments.sent ?? 0)}${comments.queued ? ` · na fila de envio: ${num(comments.queued)}` : ""}${
        comments.failed ? ` · com falha: ${num(comments.failed)}` : ""
      }</p>`
    : "";

  const problemsCard = problems.length
    ? `<div class="card"><div class="ph"><div><h2>Problemas de entrega</h2><p>O que não foi enviado nas últimas 24 horas. Seu celular recebe um alerta quando um deles continua acontecendo.</p></div></div>
${problems.map((p) => `<div class="row"><span><b>${esc(PROBLEM[p.kind] ?? p.kind)} ×${p.n}</b><br><small>${esc((p.detail ?? "").split("\n")[0].slice(0, 200))}</small></span><span class="st">${agoLong(now - p.last_at)}</span></div>`).join("")}</div>`
    : "";

  const ranges = (Object.keys(RANGES) as Range[])
    .map((r) => `<a href="?range=${r}"${r === range ? ' class="on" aria-current="true"' : ""} aria-label="${RANGE_LABEL[r]}"><span class="w">${r === "all" ? "Todo o período" : r.replace("d", " dias")}</span><span class="n">${r === "all" ? "Tudo" : r}</span></a>`)
    .join("");

  return page(
    "Dashboard",
    `<p class="meta"><span><b>${num(contacts)}</b> contatos</span><span><b>${num(live)}</b> automações no ar</span><span><b>${num(open)}</b> conversas abertas para resposta</span>${w.days ? `<span class="cmp">As setas comparam com os ${w.days} dias anteriores</span>` : ""}</p>
<div class="stats">${kpis}</div>
<div class="cols"><div class="card"><div class="ph"><div><h2>Mensagens por ${weekly ? "semana" : "dia"}</h2></div>
<div class="lgd"><span><i style="background:var(--pri)"></i>Recebidas<b>${num(inNow.msgs)}</b></span><span><i style="background:var(--series2)"></i>Enviadas<b>${num(sentTotal)}</b></span></div></div>
${chart}</div>
<div class="card"><div class="ph"><div><h2>O que fizeram com as DMs das automações</h2><p>Proporção de todos que receberam uma.</p></div></div>${funnel}</div></div>
<div class="cols"><div class="card"><div class="ph"><div><h2>Principais automações</h2></div><a href="/admin/automations">Todas as automações</a></div>${topTable}</div>
<div class="card"><div class="ph"><div><h2>O que as iniciou</h2><p>Execuções de automações por gatilho.</p></div></div>${startRows || `<p class="none">Nenhuma execução no período.</p>`}${commentLine}</div></div>
${problemsCard}${CHART_JS}`,
    who,
    env,
    { actions: `<nav class="seg" aria-label="Período">${ranges}</nav>` },
  );
}
