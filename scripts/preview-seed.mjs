// Sample data for the local preview (scripts/preview.sh): about 45 days of DMs from made-up people, six automations,
// tags, read receipts, button taps and link opens, plus the Ecoa hub (brands, accounts, posts, insights). Prints SQL. Deterministic apart from the clock.
let x = 42; const rnd = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const now = Date.now(), DAY = 864e5, HOUR = 36e5, MIN = 6e4;
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const out = [];
const firsts = ["Maya","Leo","Nina","Omar","Priya","Theo","Ines","Kofi","Sana","Luca","Aiko","Dex","Remy","Wes","Zoe","Noor","Eli","Tess","Hugo","Mira"];
const lasts = ["Park","Okafor","Silva","Novak","Haddad","Lindqvist","Moreau","Tanaka","Reyes","Boateng","Kaur","Fischer"];
const autos = [
  [1, "comment", "AGENT", "AI receptionist build", 0.34],
  [2, "comment", "EDIT", "Claude video editor", 0.26],
  [3, "comment", "GUIDE", "Creator starter guide", 0.18],
  [4, "story", "*", "Story reply: send the template", 0.14],
  [5, "dm", "PRICING", "Pricing question", 0.08],
];
for (const [id, source, kw, name] of autos)
  out.push(`INSERT INTO triggers (id, source, keyword, name, dm, enabled, created_at, published_at, updated_at) VALUES (${id}, ${q(source)}, ${q(kw)}, ${q(name)}, 'here you go', ${id === 5 ? 0 : 1}, ${now - 50 * DAY}, ${now - 50 * DAY}, ${now - id * DAY});`);
out.push(`INSERT INTO triggers (id, source, keyword, name, dm, enabled, created_at) VALUES (6, 'comment', 'HOOKS', 'Viral hook library (draft)', 'x', 0, ${now - 2 * DAY});`);
const tags = ["ai receptionist build", "video editor", "starter guide", "member", "hot", "agency"];
let mid = 0, sendId = 0, lead = 100;
for (let d = 44; d >= 0; d--) {
  const dow = new Date(now - d * DAY).getUTCDay();
  const base = 6 + (44 - d) * 0.45 + (dow === 0 || dow === 6 ? -3 : 2) + (d === 12 || d === 5 ? 22 : 0); // growth, weekdays, two viral days
  const n = Math.max(1, Math.round(base * (0.7 + rnd() * 0.6)));
  for (let i = 0; i < n; i++) {
    const id = String(++lead), at = now - d * DAY - Math.floor(rnd() * 20 * HOUR) - HOUR;
    if (at > now - 5 * MIN) continue;
    const first = pick(firsts), last = pick(lasts), named = rnd() < 0.75;
    const user = (first + (rnd() < 0.5 ? "." : "_") + last).toLowerCase() + (rnd() < 0.4 ? Math.floor(rnd() * 90) : "");
    out.push(`INSERT INTO leads (subscriber_id, username, first_name, created_at, last_inbound_at) VALUES (${q(id)}, ${q(user)}, ${named ? q(first + " " + last) : "NULL"}, ${at}, ${at});`);
    const r = rnd(); let acc = 0; const auto = autos.find((a) => (acc += a[4]) > r) ?? null;
    const msg = (role, text, t) => out.push(`INSERT INTO messages (subscriber_id, role, text, created_at, mid) VALUES (${q(id)}, ${q(role)}, ${q(text)}, ${t}, 'm${++mid}');`);
    if (auto && rnd() < 0.85) {
      const [tid, source, kw] = auto;
      if (source === "comment") out.push(`INSERT INTO comments (comment_id, subscriber_id, username, media_id, text, trigger_id, status, created_at) VALUES ('c${mid}', ${q(id)}, ${q(user)}, 'reel${tid}', ${q(kw + " please")}, ${tid}, ${rnd() < 0.03 ? "'failed'" : "'sent'"}, ${at});`);
      else msg("lead", source === "story" ? "[replying to your story] need this" : "pricing?", at);
      out.push(`INSERT INTO flow_starts (trigger_id, subscriber_id, status, created_at) VALUES (${tid}, ${q(id)}, 'sent', ${at + 2000});`);
      const seen = rnd() < 0.62, tapped = seen && rnd() < 0.7, linked = tapped && rnd() < 0.55, replied = rnd() < (tapped ? 0.45 : 0.12);
      out.push(`INSERT INTO flow_sends (id, trigger_id, subscriber_id, status, node_id, part, urls, seen_at, created_at) VALUES (${++sendId}, ${tid}, ${q(id)}, 'sent', 'm0', 0, NULL, ${seen ? at + 3 * MIN : "NULL"}, ${at + 2000});`);
      msg("bot", "yooo here's the thing you asked for 👇\n[buttons: Send the link]", at + 2000);
      if (tapped) {
        out.push(`INSERT INTO flow_taps (send_id, port, created_at) VALUES (${sendId}, 'nx', ${at + 4 * MIN});`);
        msg("lead", "[tapped] Send the link", at + 4 * MIN);
        out.push(`INSERT INTO flow_sends (id, trigger_id, subscriber_id, status, node_id, part, urls, seen_at, created_at) VALUES (${++sendId}, ${tid}, ${q(id)}, 'sent', 'm1', 0, '{"go":"https://example.com/guide"}', ${at + 5 * MIN}, ${at + 4 * MIN + 2000});`);
        msg("bot", "here it is\n[buttons: Open the guide (https://example.com/guide)]", at + 4 * MIN + 2000);
        if (linked) out.push(`INSERT INTO flow_taps (send_id, port, created_at) VALUES (${sendId}, 'go', ${at + 6 * MIN});`);
      }
      if (replied) { msg("lead", pick(["this is sick ty", "wait how do i set it up", "appreciate it!!", "do you have one for editors"]), at + 20 * MIN); if (rnd() < 0.6) msg("bot", "anytime, lmk how it goes", at + 40 * MIN); }
      if (rnd() < 0.8) out.push(`INSERT INTO lead_tags (subscriber_id, tag, created_at) VALUES (${q(id)}, ${q(tags[tid - 1] ?? "hot")}, ${at});`);
    } else {
      msg("lead", pick(["hey saw your reel", "how do i start", "love the content", "can you help with my channel"]), at);
      if (rnd() < 0.5) { msg("bot", "yo! what are you working on?", at + 30 * MIN); if (rnd() < 0.5) msg("lead", "trying to grow my page", at + 50 * MIN); }
    }
    if (rnd() < 0.08) out.push(`INSERT OR IGNORE INTO lead_tags (subscriber_id, tag, created_at) VALUES (${q(id)}, ${q(pick(["member", "hot", "agency"]))}, ${at});`);
  }
}
out.push(`INSERT INTO settings (key, value) VALUES ('ig_profile', ${q(JSON.stringify({ username: "yourhandle", name: "Sam Lee", pic: null, at: now + 365 * DAY }))});`);
// Ecoa hub: two brands, five accounts (no tokens), posts in every state, 60 days of insights (30 plus the period before).
const brands = [["default", "Café da Serra", "#7a4a2a"], ["atelie", "Ateliê Lua", "#6d4fc2"]];
for (const [id, name, color] of brands)
  out.push(`INSERT INTO hub_workspaces (id, name, color, created_at) VALUES (${q(id)}, ${q(name)}, ${q(color)}, ${now - 90 * DAY}) ON CONFLICT(id) DO UPDATE SET name = excluded.name, color = excluded.color;`);
// [id, brand, network, name, status, token expiry, dm account]
const accounts = [
  ["ig-cafe", "default", "instagram", "@cafedaserra", "ok", null, 1],
  ["fb-cafe", "default", "facebook", "Café da Serra Torrefação Artesanal e Cafeteria da Mantiqueira", "limited", null, 0],
  ["li-marina", "default", "linkedin", "Marina Prado", "reconnect", now - 2 * DAY, 0],
  ["ig-lua", "atelie", "instagram", "@atelie.lua", "ok", now + 5 * DAY, 0],
  ["fb-lua", "atelie", "facebook", "Ateliê Lua", "ok", now + 48 * DAY, 0],
];
for (const [id, ws, net, name, status, expires, dm] of accounts)
  out.push(`INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, status, token_expires_at, dm_engine, scopes, created_at, updated_at) VALUES (${q(id)}, ${q(ws)}, ${q(net)}, ${q("preview-" + id)}, ${q(name)}, ${q(status)}, ${expires ?? "NULL"}, ${dm}, ${q(JSON.stringify(dm ? [] : net === "linkedin" ? ["openid", "profile", "w_member_social"] : net === "facebook" ? ["pages_show_list", "pages_manage_posts", "read_insights"] : ["instagram_basic", "instagram_content_publish"]))}, ${now - 60 * DAY}, ${now});`);
const long = "Torra nova chegando: o microlote da fazenda Santa Rita, colhido à mão a 1.350 metros, com notas de chocolate, rapadura e laranja. " +
  "Separamos só 40 pacotes, cada um com a data da torra escrita à mão.\n\nQuem quiser reservar, comenta CAFE aqui embaixo que a gente manda o link por DM. ".repeat(4) + "\n\n#cafeespecial #torrafresca #mantiqueira";
const captions = [
  "Bastidores da torra de hoje cedo", long, "Como moer para cada método, em 30 segundos", "Novo horário: agora abrimos aos domingos",
  "Coleção de cerâmica de inverno", "A receita de coado que mais pedem no balcão", "UmaPalavraSemEspacoNenhumParaQuebrarALinha_" + "cafe".repeat(20),
  "Sorteio da semana: um kit de degustação para quem marcar um amigo",
];
const REFUSED = "A imagem foi recusada: a proporção precisa ficar entre 4:5 e 1,91:1.";
const EXPIRED = "Conta desconectada: reconecte em Contas";
const at = (days, hour) => Math.floor((now + days * DAY) / DAY) * DAY + (hour + 3) * HOUR; // Brasília wall clock
// [status, when, brand, caption, [[account, variant status, error]]]
const posts = [
  ["published", at(-27, 9), "default", 0, [["ig-cafe", "published"], ["fb-cafe", "published"]]],
  ["published", at(-21, 19), "default", 5, [["ig-cafe", "published"], ["li-marina", "published"]]],
  ["published", at(-16, 12), "atelie", 4, [["ig-lua", "published"], ["fb-lua", "published"]]],
  ["published", at(-11, 18), "default", 2, [["ig-cafe", "published"]]],
  ["published", at(-6, 8), "default", 1, [["ig-cafe", "published"], ["fb-cafe", "published"]]],
  ["published", at(-3, 20), "atelie", 6, [["ig-lua", "published"]]],
  ["failed", at(-1, 10), "default", 7, [["li-marina", "failed", EXPIRED]]],
  ["partial", at(-1, 17), "default", 1, [["ig-cafe", "failed", REFUSED], ["fb-cafe", "published"]]],
  ["scheduled", at(1, 9), "default", 3, [["ig-cafe", "scheduled"], ["fb-cafe", "scheduled"]]],
  ["scheduled", at(1, 12), "atelie", 4, [["ig-lua", "scheduled"]]],
  ["scheduled", at(1, 15), "default", 5, [["ig-cafe", "scheduled"]]],
  ["scheduled", at(1, 18), "default", 0, [["fb-cafe", "scheduled"]]],
  ["scheduled", at(1, 20), "atelie", 2, [["fb-lua", "scheduled"]]],
  ["scheduled", at(6, 19), "default", 1, [["ig-cafe", "scheduled"], ["li-marina", "scheduled"]]],
  ["draft", null, "default", 1, [["ig-cafe", "draft"], ["fb-cafe", "draft"], ["li-marina", "draft"]]],
  ["draft", null, "atelie", 6, [["ig-lua", "draft"]]],
];
posts.forEach(([status, when, ws, cap, variants], i) => {
  const id = "post-" + (i + 1), made = when === null ? now - HOUR : Math.min(when, now) - DAY;
  out.push(`INSERT INTO hub_posts (id, workspace_id, status, scheduled_at, created_at, updated_at) VALUES (${q(id)}, ${q(ws)}, ${q(status)}, ${when ?? "NULL"}, ${made}, ${made});`);
  for (const [acc, st, error] of variants) {
    const vid = `${id}-${acc}`, done = st === "published";
    out.push(`INSERT INTO hub_variants (id, post_id, account_id, caption, status, url, error, published_at, updated_at) VALUES (${q(vid)}, ${q(id)}, ${q(acc)}, ${q(captions[cap])}, ${q(st)}, ${done ? q("https://example.com/p/" + vid) : "NULL"}, ${error ? q(error) : "NULL"}, ${done ? when : "NULL"}, ${made});`);
    if (done && acc !== "li-marina") {
      const views = 400 + Math.floor(rnd() * 5000);
      out.push(`INSERT INTO hub_post_daily (variant_id, day, views, reach, likes, comments, shares, saves, clicks, updated_at) VALUES (${q(vid)}, ${q(new Date(now - 3 * HOUR).toISOString().slice(0, 10))}, ${views}, ${Math.floor(views * 0.7)}, ${Math.floor(views * 0.06)}, ${Math.floor(views * 0.01)}, ${Math.floor(views * 0.005)}, ${Math.floor(views * 0.008)}, ${Math.floor(views * 0.01)}, ${now});`);
    }
  }
});
for (const [acc, base] of [["ig-cafe", 900], ["fb-cafe", 350], ["ig-lua", 520], ["fb-lua", 180]])
  for (let d = 59; d >= 0; d--) {
    if (acc === "ig-lua" && d === 9) continue; // a day with no data: charts and sparklines must cope with the gap
    const reach = Math.round(base * (0.7 + rnd() * 0.6) * (1 + (59 - d) / 120));
    out.push(`INSERT INTO hub_account_daily (account_id, day, followers, reach, views, engagements, clicks, updated_at) VALUES (${q(acc)}, ${q(new Date(now - d * DAY - 3 * HOUR).toISOString().slice(0, 10))}, ${base * 4 + (59 - d) * 7}, ${reach}, ${Math.round(reach * 1.6)}, ${Math.round(reach * (0.04 + rnd() * 0.04))}, ${Math.round(reach * 0.01)}, ${now});`);
  }
console.log(out.join("\n"));
