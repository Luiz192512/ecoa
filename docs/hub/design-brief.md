# Hub design brief

Input for the design track (Phase 1, task 1.5). The UI must be built from server-rendered HTML in TypeScript with the CSS custom properties in `src/theme.ts` (no React, no Tailwind, no component library today). Designs that need a framework are out of scope unless the owner approves adding one.

## Who and how

- One owner, a Brazilian content creator managing several brands. Uses the console on desktop to plan and on the phone to check and reply.
- All copy in pt-BR, direct and warm, no jargon ("Agendar", "Publicado", "Reconectar conta"). No em dash or en dash.
- Existing shell to keep: sidebar (bottom tab bar on phones), title bar, white panels on gray canvas, light and dark themes.

## Global elements

- Workspace (brand) switcher at the top of the sidebar, with each brand's color.
- Account chips with network icon and status: ok, Reconectar, Limitado pela rede (tooltip says why, e.g. TikTok sem auditoria).
- Date range control shared by Início and Analytics (7d, 30d, 90d, personalizado), local days (America/Sao_Paulo).

## Screens

| Screen | Shows | Main actions | States to design |
|---|---|---|---|
| Início | per brand: posts this week, next scheduled, reach and engagement vs previous period, DM metrics (messages, reply rate, CTR, top automations), accounts needing attention | open Composer, open Calendário | empty (no accounts), loading, partial (one network failing), limited |
| Composer | one draft, per-network tabs with caption, media, network fields (IG first comment if supported, LinkedIn author profile or page, TikTok privacy level chosen by the owner), live character and media checks, preview per network, "ao publicar, ativar automação" (Instagram) | save draft, schedule, publish now | validation errors per network, upload progress, media rejected, network limited |
| Calendário | month and week views, posts as chips colored by brand, network icons, status (rascunho, agendado, publicando, publicado, falhou) | drag to reschedule, click to open in Composer, filter by brand/network | empty week, failed post with error text, many posts in one day |
| Analytics | per brand and network: followers, reach, views, engagement rate, clicks, top posts, best time to post heatmap, DM metrics alongside | change range, export CSV (optional) | not enough history, network without insights, metric deprecated |
| Contas | connected accounts per brand, token expiry, scopes, limits per network | conectar, reconectar, desconectar, move account to another brand | expired, limited, never connected |
| Caixa de entrada | FewChat inbox plus account switcher and filters | reply, tag, pause AI | no DM engine for this account (link to setup) |
| Automações | FewChat automations list plus account filter and the post each automation is bound to | open editor | automation waiting for a scheduled post |

## Exploration (emil:prototype)

Three genuinely different directions for Início and Composer, behind the picker, in one self-contained HTML file, published as a private artifact. Suggested axes: dense operator dashboard vs calm editorial cards vs calendar-first layout. The owner picks one; the design artifact is built from it.

## Gates before the owner sees the design artifact

WCAG 2.1 AA (contrast, focus, keyboard, touch targets 44 px), every chart follows `dataviz`, every screen has its empty, loading, error and limited states, pt-BR copy reviewed with `design:ux-copy`.
