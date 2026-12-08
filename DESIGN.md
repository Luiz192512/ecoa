# Ecoa design: Console

The final design is the "Console" direction: a dense operator dashboard on the existing FewChat shell. Source of truth for visuals: `docs/hub/design/canvas/project/` (one artboard per screen, `Main.dc.html` is the design system, `Estados.dc.html` holds every empty, loading, error and limited state). Build it as server-rendered HTML in `src/` with CSS custom properties in `src/theme.ts`. No framework, no external fonts, no images (media placeholders are CSS gradients until real thumbnails exist), icons as inline stroke SVG (`icon()` in `src/theme.ts`), never emoji.

All UI copy is pt-BR, direct and warm. Never use the em dash or en dash; use commas, colons, periods or parentheses. Use the minus sign (U+2212) for negative deltas.

## Logo

A post with the e of Ecoa knocked out (the e ends in a DM bubble tail) and its echo behind: publish once, it echoes on every network. Master: `docs/hub/design/ecoa-logo.svg`, one evenodd path on a 256 grid; `LOGO` / `LOGO_PATH` in `src/theme.ts` draw it in `currentColor`, and the favicon flips black/white with the tab theme. Black and white only. The 300 px PNG (`ecoa-logo-300.png`, mark on white) is for the LinkedIn and Meta app pages. Clear space: 16 units of 256 on every side. Smallest: 16 px.

## Tokens

Set on `:root` (light) and `:root[data-theme=dark]` plus `prefers-color-scheme` (dark), the way `theme.ts` already does. Names below are the canvas names; map `--warn` to the existing `--amber` slot only after updating its value (the current light `#b87400` fails 4.5:1 as text).

| Token | Light | Dark | Use | Contrast on panel (light / dark) |
|---|---|---|---|---|
| `--canvas` | `#f5f5f5` | `#0a0a0a` | page and sidebar | |
| `--panel` | `#ffffff` | `#141414` | cards, panes | |
| `--ink` | `#1f1f1f` | `#f5f5f5` | main text | 16.5 / 16.9 |
| `--mut` | `#6b6b6b` | `#a8a8a8` | secondary text | 5.3 / 7.8 (4.9 on canvas) |
| `--line` | `#d9d9d9` | `#2a2a2a` | dividers | decorative |
| `--edge` | `#8a8a8a` | `#6f6f6f` | control borders | 3.5 / 3.7 (non-text 3:1) |
| `--soft` | `#efefef` | `#262626` | tracks, chips, selected row | |
| `--field` | `#fafafa` | `#121212` | inputs | |
| `--pri` | `#0064e0` | `#3b9eff` | action, focus, Agendado | 5.4 / 6.6 |
| `--onpri` | `#ffffff` | `#000000` | text on `--pri` | 5.4 / 7.5 |
| `--up` | `#1a7f37` | `#4ac26b` | rise, Publicado, OK | 5.1 / 8.1 (4.4 on `--soft`: never text there) |
| `--down` | `#c62828` | `#ff6b6b` | fall, Falhou, Reconectar, errors | 5.6 / 6.6 |
| `--warn` | `#8a5a00` | `#f5b041` | Publicando, Limitado pela rede | 5.9 / 9.8 |
| `--ig` `--fb` `--li` | `#b4237a` `#1b5fd1` `#0f766e` | `#f472b6` `#7aa7ff` `#2dd4bf` | chart series per network | all above 5.4 |
| `--prev` | `#8a8a8a` | `#8c8c8c` | previous-period line | 3.5 / 5.5 |
| `--navon` / `--navhov` | `#dcdcdc` / `#e9e9e9` | `#2c2c2c` / `#1c1c1c` | nav active / hover | |
| `--out` | `#4a5df9` | `#4a5df9` | outgoing DM bubble (white text 5.0) | |

Fixed colors (same in both themes): network glyph tiles IG `#b4237a`, FB `#1b5fd1`, LI `#0f766e` with white text (5.5:1 or more). Brand colors: Café da Serra `#7a4a2a`, Ateliê Lua `#6d4fc2`, Trilha Leve `#2f7d5b` (each brand stores its own color; calendar chips use a light tint of it, e.g. `#f3ece6`, `#efeafa`, `#e8f2ec`, with `#1f1f1f` text at 14:1; compute the tint as about 88% white mixed into the brand color, and in dark use a 25% brand mix over `--panel` with `--ink` text).

## Type

System stack: `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`. Numbers use `font-variant-numeric: tabular-nums`.

| Role | Size/line, weight |
|---|---|
| Title bar h1 | 22/28, 700, letter-spacing -0.01em (18/24 on phone) |
| Section heading | 18/24, 600 |
| Card heading h2 | 16/22, 600 |
| Big stat | 26/32, 600 (22/28 on phone) |
| Tile stat | 20/26, 700 |
| Body | 14/20, 400 |
| Table, help text | 13/19, 400 |
| Label, caption, delta | 12/16, 600 for labels |
| Badge | 11/16, 700 |

## Spacing and radii

Scale: 4, 8, 12, 16, 20, 24, 32. Icon gaps 4 to 8, button gaps 8, card gaps 16, card padding 20 (16 on phone), page padding 24 top and 32 sides (16 on phone), `.wrap` max-width 1280. Radii: 4 (16 px glyph), 6 (22 px glyph, calendar chip, heatmap cell), 8 (card, button, input, segment), 10 (nav item, network tab), 999 (pills, chips, search, DM bubble 22). No shadows except the switch knob.

## Shell

Kept from `src/admin.ts` `page()`: sidebar 215 px (64 px icon rail below 1264 px, bottom tab bar below 768 px), sticky 60 px title bar with h1 left and actions right (wraps), panels on canvas. Sidebar top to bottom: Ecoa logo (stroke mark: a dot and two arcs, in `--pri`), brand switcher (`<details>` with brand dot, name, chevron; menu of brands as `aria-pressed` buttons), nav (Início, Criar post, Calendário, Analytics, Contas, Caixa de entrada, Automações; active item `aria-current="page"`, `--navon` background, weight 600), spacer, theme toggle naming the target theme. On phones the logo, switcher and toggle hide, the brand name moves above the title bar h1, the nav becomes a 60 px bottom bar of 44 px icon links with labels kept for screen readers. The Inbox hides the title bar and fills the screen, as today.

## Components

- **Button**: min-height 44, padding 0 16, radius 8, 14/600. Primary `--pri`/`--onpri`; ghost `--panel` with `--edge` border; danger ghost with `--down` text (Desconectar). Hover brightness 94%. Disabled opacity .5. Icon-only buttons are 44x44 with `aria-label`.
- **Segmented control** (period 7 dias / 30 dias / 90 dias / Personalizado, Mês / Semana): `role="group"` with `aria-label`, buttons with `aria-pressed`; selected = `--soft` background and a 2 px `--pri` bottom inset.
- **Input, select, textarea**: label above (12/600 `--mut`), min-height 44, border `--edge`, background `--field`. Error: border `--down` plus message below linked by `aria-describedby`. Counters below text: "412 de 2.200 caracteres", over limit in `--down`.
- **Switch**: real `<input type="checkbox" role="switch">` visually hidden inside its `<label>`; 40x24 track (`--pri` on, `--prev` off), 20 px white knob; focus ring on the track; whole row 44 px.
- **Post status pill**: outlined, 12/600, text always written. Rascunho `--mut`, Agendado `--pri`, Publicando `--warn`, Publicado `--up`, Falhou `--down`.
- **Account status chip**: outlined with icon. OK (`--up`, check), Reconectar (`--down`, triangle), Limitado pela rede (`--warn`, info). Limited chips carry `title` with the reason and the reason is also written next to the chip.
- **Network glyph**: 22 px (16 px in dense places) rounded tile with IG/FB/LI. `aria-hidden`; add a visually hidden network name unless the name is printed next to it.
- **Brand dot**: 14 px circle with a 2 px panel ring and a 1 px `--edge` ring.
- **Stat tile**: label 12 `--mut`, value 20/700 (or 26/600 in the KPI band), delta below. KPI band = grid of tiles separated by 1 px `--line` gaps, `auto-fit, minmax(150px, 1fr)`.
- **Delta**: 12/600, triangle glyph (`aria-hidden`) plus signed value, `--up` / `--down` / `--mut`, with hidden " em relação ao período anterior". Rates compare in "p.p.". When no comparison: "sem comparação" in `--mut`.
- **Sparkline**: 120x32 SVG, current line 2 px in the network color, previous dashed `--prev`, `role="img"` with a sentence `aria-label`.
- **Line chart**: SVG with HTML axis labels, 4 gridlines in `--line`, baseline in `--edge`, current line 2.5 px, previous dashed, legend below, `aria-label` that states the trend. Missing data is a gap, never a zero.
- **Heatmap** (best time to post): table, rows weekdays, columns 07h to 21h, each cell shows the value as text over `rgba(--pri, .06 to .56)`; the top 3 cells get a 2 px `--ink` inset ring and bold text plus hidden ", melhor horário".
- **Table row**: 13 px, 10 px vertical padding, `--line` top border, header 12/600 `--mut`. Wide tables live in an `overflow-x: auto` box with `position: relative`.
- **Attention strip**: panel with 4 px `--down` left border; one row per account needing action: glyph, "Rede: conta", chip, reason, action.
- **Calendar chip**: button, 4 px brand-color left border on the brand tint, 12/16: time + glyphs + grip icon, title (one line, ellipsis), status dot + word ("Falhou: imagem recusada" in `--down`). `cursor: grab`. While dragging: the source chip at 50% opacity with dashed border, the target day shows a 2 px dashed `--pri` drop zone with the sentence "Solte para mover ... para qui, 10 dez, 19:00". Keyboard path: open the post and change the date.
- **Media tile**: 120x150 gradient thumb, file name, meta, Remover button; upload uses `role="progressbar"`; rejected media gets a 2 px `--down` outline and the reason in text.
- **Verification list**: check / triangle / x icons in `--up` / `--warn` / `--down`, hidden prefix "Pronto:", "Aviso:", "Erro:".
- **Skeleton**: `--soft` blocks inside `role="status" aria-busy="true"` with hidden text "Carregando ..."; no spinner alone.

## Screens

1. **Início** (title bar: period segment, Criar post). Attention strip (LinkedIn Reconectar with button, Facebook Limitado pela rede), week band (publicado, agendados, rascunho, falhou), "Desempenho por rede" table (followers, reach, views, engagement with deltas, daily-reach sparkline; LinkedIn row says the network gives no personal-profile metrics), "Mensagens diretas" card for the DM account (messages, reply rate, CTR, top automations bars), "Próximos posts" table (when, post, networks, status, action: Tentar de novo, Continuar; inline red error text).
2. **Criar post** (title bar: Voltar ao Início). Three flexible columns: editor (network tabs with ready/warning/error badge, "Publicar no ..." switch, per-network caption with counters, Instagram format and first comment, counters for all networks) and media (upload progress, rejected file); checks for the active network, "Ao publicar, ativar automação" (Instagram DM account only) with automation select, scheduling (date, time in Brasília, disconnected-network warning, Salvar rascunho, Publicar agora, Agendar, `role="status"` message); per-network preview.
3. **Calendário** (title bar: Mês/Semana, Criar post). Month heading with previous / Hoje / next, brand select, network toggles, drag hint, 7-column month grid (Monday first, outside days on `--soft`, today with a `--pri` top bar), chips by brand color, "mais 4 posts" overflow link, legend for brands and statuses.
4. **Analytics** (title bar: period, Exportar CSV). Network tabs per account (Facebook and LinkedIn show Limitado pela rede), deprecated-metric note, KPI band (followers, reach, views, engagement, link clicks, posts), daily reach line chart, best-time heatmap, top posts table, DM block for the DM account.
5. **Contas** (title bar: Conectar conta). One card per brand; each account row: glyph, name, type (Instagram professional, Facebook Page, LinkedIn personal profile), DM badge on the DM account, permissions disclosure, status chip, token expiry text (`--warn` within 7 days, `--down` expired), "Mover para a marca" select, Reconectar / Renovar acesso / Desconectar; never-connected networks show "Conectar ...".
6. **Caixa de entrada** (FewChat inbox, no title bar). List pane (h1, "Conta" select with only the DM account and a note that other accounts only publish, tabs Todas / Não lidas / Precisam de você, search, conversations with stage and unread dot), thread (header with Pausar IA, origin note, bubbles, composer with 44 px pill and send button, 24-hour window note), details (avatar, stage, tags with remove buttons, origin fields).
7. **Automações** (FewChat list; title bar: Nova automação). "Conta" select (DM account only) with the one-waiting-trigger rule, count band, table (name and trigger, bound post with thumb and schedule or "Esperando o próximo post", status chip, DMs, clicks, on/off switch, Abrir editor), recent comments feed with outcome.

Every screen has the four states in `Estados.dc.html`: empty (what is missing and the one action), loading (skeleton), error (what happened, what to do, retry), limited by network (the limit belongs to the network, with the concrete number or window).

## Phone layout (below 768 px)

Bottom tab bar, content padding 16, `main` padded 64 px at the bottom. Title bar actions wrap under the h1. Multi-column areas use `flex-wrap` with flex bases (e.g. `flex: 2 1 600px` and `flex: 1 1 320px`) or `grid-template-columns: repeat(auto-fit, minmax(Npx, 1fr))`, so they stack without breakpoints. Wide tables and the month grid scroll inside `overflow-x: auto` (min-width 640 to 980 px for tables, 800 px for the calendar). Inbox panes stack: list, then thread, then details (the build keeps today's single-pane switching from `theme.ts`). Between 768 and 1263 px the sidebar is the 64 px rail.

## Accessibility rules

- WCAG 2.1 AA: text 4.5:1 with the tokens above; control borders, chart lines and focus 3:1. Never put `--up` text on `--soft`; never put `--mut` text on brand tints other than as tested (4.5:1).
- Touch targets 44 px minimum (buttons, nav, tabs, switches, chips that act); dense link rows may be 32 px only when they are not the only path.
- Visible focus: 2 px `--pri` outline, 2 px offset, on every interactive element (and on the switch track).
- Real elements only: `<button>`, `<a href>`, `<input>` with `<label>`, `<select>`, `<details>`; pressed state with `aria-pressed`, current page with `aria-current`, tabs with `role="tab"` and `aria-selected`.
- Color is never the only signal: statuses are written, deltas have a triangle and a sign, best heatmap cells are ringed and labeled.
- Charts are `role="img"` with a sentence label; decorative SVG is `aria-hidden`.
- Status messages after actions use `role="status"`; loading uses `aria-busy`.
- Respect `prefers-reduced-motion` (no transitions); the static design has no animation beyond switch and nav transitions already in `theme.ts`.
- `lang="pt-BR"` on every page.
