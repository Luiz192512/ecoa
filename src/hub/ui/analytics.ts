// Analytics (task 4.3): per-account KPIs, daily reach, best time heatmap, top posts, DM block; ?format=csv exports.
import { esc, page, type Role } from "../../admin";
import { CHART_JS, lineChart } from "../../charts";
import { icon } from "../../theme";
import { bestTimes, exportCsv, kpis, series, topPosts, type DayPoint } from "../analytics";
import { dmMetrics, topAutomations } from "../engine";
import type { HubEnv } from "../types";
import { glyph, HUB_CSS, LIMITED_REASON, localParts, NET } from "./compose";
import { DASH_CSS, dayLabel, delta, dmTiles, emptyState, errorCard, isNet, netColor, netName, num, pct, periodForm, periodQuery, pickPeriod, qs, scope, segment, spanLabel, tile, topBars } from "./home";

const PATH = "/admin/hub/analytics";
const DIAS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const DIAS_LONGOS = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];
const LINKEDIN_NOTE = "O LinkedIn não entrega métricas de perfil pessoal para apps. Mostramos só quantos posts saíram pelo Ecoa.";

const CSS = `<style>
.an .tabs{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px;border:0}
.an .tabs a{flex:0 1 auto;margin:0;display:inline-flex;flex-wrap:wrap;align-items:center;gap:4px 8px;max-width:100%;min-height:44px;padding:0 12px;border-radius:10px;border:1px solid var(--line);background:var(--panel);color:var(--ink);font-weight:600;text-decoration:none}
.an .tabs a[aria-current]{border-color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink)}
.an .note{display:flex;gap:8px;align-items:flex-start;font-size:13px;line-height:19px;color:var(--mut);margin:0 0 12px}
.an .hm{border-collapse:separate;border-spacing:0;font-size:12px;overflow-wrap:normal}
.an .hm th{font-weight:600;color:var(--mut);padding:0 0 6px;text-align:center}
.an .hm th[scope=row]{padding:2px 8px 2px 0;text-align:left}
.an .hm td{padding:2px}
.an .hm td span{display:grid;place-items:center;min-width:36px;height:32px;border-radius:6px;font-variant-numeric:tabular-nums;color:var(--ink)}
.an .hm td span.top{box-shadow:inset 0 0 0 2px var(--ink);font-weight:700}
.an .lc{min-height:220px}
.an .lc-plot line:last-of-type{stroke:var(--edge)}
.an .ht a{display:inline-flex;align-items:center;min-height:32px}
</style>`;

// Rising, falling or flat, from the first and last day with data: the chart's accessible sentence.
function trend(points: DayPoint[]): string {
  const vals = points.map((d) => d.reach).filter((v): v is number => v !== null);
  if (vals.length < 2) return "ainda sem dados suficientes";
  const [a, b] = [vals[0], vals.at(-1)!];
  if (Math.abs(b - a) <= Math.max(1, a * 0.05)) return `estável perto de ${num(b)}`;
  return `${b > a ? "subindo" : "caindo"} de ${num(a)} para ${num(b)}`;
}

function heatmap(grid: (number | null)[][]): string {
  const cells = grid.flatMap((row, d) => row.map((v, h) => ({ d, h, v })));
  const have = cells.filter((c): c is { d: number; h: number; v: number } => c.v !== null);
  if (!have.length) return `<p class="sub">Ainda não há posts publicados no período para comparar horários.</p>`;
  const max = Math.max(...have.map((c) => c.v)) || 1;
  const best = new Set(have.filter((c) => c.v > 0).sort((x, y) => y.v - x.v).slice(0, 3).map((c) => `${c.d}:${c.h}`));
  // DESIGN.md shows 07h to 21h; widened when posts went out earlier or later.
  const hours = have.map((c) => c.h);
  const lo = Math.min(7, ...hours), hi = Math.max(21, ...hours);
  const hs = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  const hh = (h: number) => `${String(h).padStart(2, "0")}h`;
  const fmt = (v: number) => v.toLocaleString("pt-BR", { notation: v >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 });
  const rows = grid
    .map(
      (row, d) =>
        `<tr><th scope="row"><span aria-hidden="true">${DIAS[d]}</span><span class="sr">${DIAS_LONGOS[d]}</span></th>${hs
          .map((h) => {
            const v = row[h] ?? null;
            if (v === null) return `<td><span><span class="sr">sem posts</span></span></td>`;
            const top = best.has(`${d}:${h}`);
            const mix = Math.round((0.06 + 0.5 * (v / max)) * 100);
            return `<td><span${top ? ' class="top"' : ""} style="background:color-mix(in srgb,var(--pri) ${mix}%,transparent)">${fmt(v)}${top ? '<span class="sr">, melhor horário</span>' : ""}</span></td>`;
          })
          .join("")}</tr>`,
    )
    .join("");
  const tops = [...best].map((k) => {
    const [d, h] = k.split(":").map(Number);
    return `${DIAS[d].toLowerCase()} ${hh(h)}`;
  });
  return `<div class="box"><table class="hm" aria-label="Engajamentos médios por post, por dia da semana e hora (horário de Brasília)"><thead><tr><th scope="col"><span class="sr">Dia</span></th>${hs
    .map((h) => `<th scope="col">${hh(h)}</th>`)
    .join("")}</tr></thead><tbody>${rows}</tbody></table></div><p class="sub" style="margin-top:10px">${tops.length ? `Contorno = ${tops.length === 1 ? "o melhor horário" : `os ${tops.length} melhores horários`}: ${tops.join(", ")}. ` : ""}Quanto mais azul, mais engajamento.</p>`;
}

export async function analyticsPage(env: HubEnv, req: Request, who: Role): Promise<Response> {
  const db = env.DB;
  const url = new URL(req.url);
  const q = url.searchParams;
  const { p, error } = pickPeriod(q, Date.now());
  const when = periodQuery(p);
  const { ws, space, accounts } = await scope(db, req);
  const sel = accounts.find((a) => a.id === q.get("account"));
  const chosen = sel ? [sel] : accounts;
  const ids = chosen.map((a) => a.id);
  const keep = { ws, account: sel?.id ?? "" };

  if (q.get("format") === "csv") {
    const csv = await exportCsv(db, ids, p.from, p.to);
    return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="ecoa-analytics-${p.from}-${p.to}.csv"`, "Cache-Control": "no-store" } });
  }

  const actions = `<div class="hb tbar">${segment(PATH, p, keep)}${
    accounts.length ? `<a class="b" href="${esc(PATH + qs({ ...keep, ...when, format: "csv" }))}" download>${icon("down", 18, 2)}Exportar CSV</a>` : ""
  }</div>`;
  const css = HUB_CSS + DASH_CSS + CSS;
  if (!accounts.length) return page("Analytics", `${css}<div class="hb an">${emptyState(space, who)}</div>`, who, env, { actions });

  const tab = (href: string, on: boolean, inner: string) => `<a href="${esc(href)}"${on ? ' aria-current="page"' : ""}>${inner}</a>`;
  const tabs = `<nav class="tabs" aria-label="Contas">${tab(PATH + qs({ ws, ...when }), !sel, "Todas as contas")}${accounts
    .map((a) => {
      const lim = a.network === "linkedin" || a.status === "limited";
      return tab(
        PATH + qs({ ws, ...when, account: a.id }),
        sel?.id === a.id,
        `${glyph(a.network)}${NET[a.network]} ${esc(a.name)}${lim ? `<span class="chp lim2" title="${a.network === "linkedin" ? "Sem métricas de perfil pessoal" : "A rede limita o que o Ecoa consegue ler"}">${icon("info", 14, 2.2)}Limitado pela rede</span>` : ""}`,
      );
    })
    .join("")}</nav>`;

  const notes: string[] = [];
  if (chosen.some((a) => a.network === "linkedin")) notes.push(`<b>LinkedIn sem métricas.</b> ${LINKEDIN_NOTE}`);
  if (chosen.some((a) => a.network === "instagram"))
    notes.push(`O Instagram trocou "Impressões" por "Visualizações" na API. Antes de abril de 2025, a comparação usa impressões e pode variar um pouco.`);

  for (const a of chosen.filter((x) => x.status === "limited")) notes.push(`<b>${NET[a.network]} ${esc(a.name)}: limitado pela rede.</b> ${LIMITED_REASON}`);

  let main: string;
  try {
    const k = await kpis(db, ids, p.from, p.to);
    const [cur, prev] = [await series(db, ids, p.from, p.to), await series(db, ids, p.prevFrom, p.prevTo)];
    const grid = await bestTimes(db, ids, p.from, p.to);
    const top = await topPosts(db, ids, p.from, p.to, 10);
    const { now, before } = k;
    if (cur.every((d) => d.reach === null && d.views === null && d.followers === null)) notes.push("Os números aparecem algumas horas depois de conectar a conta.");

    const band = `<div class="stats" role="group" aria-label="Números do período">${[
      tile("Seguidores", num(now.followers), delta(now.followers, before.followers, "count")),
      tile('<span title="soma do alcance de cada dia">Alcance somado</span>', num(now.reach), delta(now.reach, before.reach, "count")),
      tile("Visualizações", num(now.views), delta(now.views, before.views, "count")),
      tile("Engajamento", pct(now.engagementRate), delta(now.engagementRate, before.engagementRate, "rate")),
      tile("Cliques no link", num(now.clicks), delta(now.clicks, before.clicks, "count")),
      tile("Posts", num(now.posts), delta(now.posts, before.posts, "count")),
    ].join("")}</div>`;

    const color = sel ? netColor(sel.network) : "var(--pri)";
    const chart = lineChart(
      [
        { name: "Período anterior", color: "var(--prev)", values: prev.map((d) => d.reach), dashed: true },
        { name: "Este período", color, values: cur.map((d) => d.reach), width: 2.5 },
      ],
      cur.map((d) => dayLabel(d.day)),
      { label: `Alcance diário de ${dayLabel(p.from)} a ${dayLabel(p.to)}, ${trend(cur)}; período anterior tracejado`, empty: "Ainda não há alcance registrado neste período." },
    );
    const reachCard = `<section class="card" style="flex:2 1 560px" aria-labelledby="h-reach"><div class="ph"><h2 id="h-reach">Alcance por dia</h2><span>${spanLabel(p)}</span></div>${chart}<div class="lgd2"><span><i style="border-color:${color}"></i>Este período</span><span><i class="pv"></i>Período anterior</span></div></section>`;
    const heatCard = `<section class="card" style="flex:1 1 360px" aria-labelledby="h-heat"><div class="ph"><h2 id="h-heat">Melhor horário para postar</h2><span>Engajamentos médios por post, horário de Brasília</span></div>${heatmap(grid)}</section>`;

    const topRows = top
      .map((t) => {
        const link = t.url && /^https:\/\//.test(t.url) ? `<a href="${esc(t.url)}" target="_blank" rel="noopener noreferrer">Abrir<span class="sr"> o post no ${esc(netName(t.network))} (abre em outra aba)</span></a>` : "";
        const line = (t.caption.split("\n").map((l) => l.trim()).find(Boolean) ?? "").slice(0, 80);
        const d = localParts(t.publishedAt).date;
        return `<tr><td>${line ? `<span class="clip">${esc(line)}</span>` : '<span class="sub">Sem legenda</span>'}</td><td><span class="nw">${isNet(t.network) ? glyph(t.network) : ""}${esc(netName(t.network))}</span></td><td class="n">${dayLabel(d)} ${d.slice(0, 4)}</td>${[t.views, t.reach, t.engagements].map((v) => `<td class="n">${num(t.network === "linkedin" ? null : v)}</td>`).join("")}<td>${link}</td></tr>`;
      })
      .join("");
    const topCard = `<section class="card" style="flex:2 1 560px" aria-labelledby="h-top"><div class="ph"><h2 id="h-top">Posts com mais engajamento</h2><span>No período</span></div>${
      topRows
        ? `<div class="box"><table class="ht" style="min-width:720px"><thead><tr><th scope="col">Post</th><th scope="col">Rede</th><th scope="col">Data</th><th scope="col">Visualizações</th><th scope="col">Alcance</th><th scope="col">Engajamentos</th><th scope="col"><span class="sr">Link</span></th></tr></thead><tbody>${topRows}</tbody></table></div>`
        : `<p class="sub">Nenhum post publicado no período.</p>`
    }</section>`;

    let dm = "";
    const dmAcc = chosen.find((a) => a.dmEngine);
    if (dmAcc)
      dm = `<section class="card" style="flex:1 1 360px" aria-labelledby="h-dm"><div class="ph"><h2 id="h-dm">Mensagens diretas</h2><span>${glyph("instagram", true)} ${esc(dmAcc.name)}, a conta com DMs</span></div>${dmTiles(
        await dmMetrics(db, p.fromMs, p.toMs),
        await dmMetrics(db, p.prevFromMs, p.fromMs),
        true,
      )}${topBars(await topAutomations(db, p.fromMs, p.toMs))}<p class="more"><a href="/admin/dashboard">Ver tudo<span class="sr"> sobre mensagens diretas</span></a></p></section>`;

    main = `${band}<div class="row2">${reachCard}${heatCard}</div><div class="row2">${topCard}${dm}</div>`;
  } catch (e) {
    console.log("hub analytics", String(e).slice(0, 200));
    main = errorCard("as métricas", url.pathname + url.search);
  }

  const noteHtml = notes.map((n) => `<p class="note">${icon("info", 16, 2)}<span>${n}</span></p>`).join("");
  return page("Analytics", `${css}<div class="hb an">${periodForm(PATH, p, error, keep)}${tabs}${noteHtml}${main}</div>${CHART_JS}`, who, env, { actions });
}
