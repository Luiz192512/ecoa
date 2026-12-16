# Relatório, Tarefa 1 (inventário, somente leitura)

Base lida: CLAUDE.md, docs/hub/plan.md, src/index.ts, src/hub/routes.ts, src/meta.ts, src/settings.ts, src/hub/accounts.ts, src/live.ts, src/conversas.ts, schema.sql, migrations/hub_1_accounts.sql, wrangler.jsonc da raiz e templates/wrangler.jsonc. Não abri .env nem MY-SETUP.md. Valores de brand.ts e da configuração não foram copiados.

## (a) Rotas e páginas

| Caminho | Atende (arquivo:linha) | Acesso | Tipo |
|---|---|---|---|
| GET e POST /meta | src/index.ts:40 handleMeta | assinatura X-Hub-Signature-256 (index.ts:54) | webhook |
| /l/:código | src/links.ts:76 handleClick | público | redirect |
| /f/:id.tag/botão | src/flows.ts:732 flowClick | público, tag HMAC | redirect |
| /m/* | src/hub/media.ts serveMedia (index.ts:364) | URL assinada | arquivo |
| /auth/start | src/index.ts:177-197 | só admin (index.ts:180) | redirect |
| /auth/login, /auth/callback | src/index.ts:198-275 handleAuth | state em cookie | redirect ou HTML |
| /login (GET, POST), /logout | src/session.ts:50 loginPage, index.ts:344-359 | público | HTML |
| POST /deauthorize, /data-deletion | src/index.ts:284 handleRevoke | signed_request | API |
| GET /privacy, /terms, /data-deletion | src/pages.ts:33 legalPage | público | HTML |
| POST /manychat | src/index.ts:369-390 | cabeçalho X-Setter-Key | API JSON |
| Qualquer outra rota | src/index.ts:422 | público | responde "ok" |
| /admin/media/* | src/attachments.ts:423 mediaRoute | login | arquivo |
| /admin/live/ws | src/index.ts:405-409, src/live.ts:12 | login | WebSocket |
| /admin/dashboard, /ai, /contacts, /inbox, /profile, /help, /live, /settings, /settings/learned, /settings/friends | src/dashboard.ts:757-786 consoleRoute | login | HTML (/admin/live é JSON, dashboard.ts:767) |
| /admin/automations, /admin/flows/* | src/admin_flows.ts (index.ts:413-418) | login | HTML e JSON |
| POST /admin/triggers | src/admin.ts:187 | login; papel review bloqueado (admin.ts:186) | redirect |
| GET e POST /admin/hub | src/hub/routes.ts:46 homePage, :49 workspacesPost | POST só admin | HTML |
| /admin/hub/analytics, /workspaces, /accounts | routes.ts:47-52 | login | HTML |
| POST /admin/hub/accounts/:id com disconnect ou move | routes.ts:53-54 | admin | redirect |
| /admin/hub/oauth/instagram, facebook ou linkedin, com start ou callback | routes.ts:55-60, src/hub/oauth.ts | admin | redirect |
| /admin/hub/compose, /calendar, /posts/:id | routes.ts:61-70 | POST só admin | HTML |
| POST /admin/hub/media/upload-url e /confirm | routes.ts:71-72 | admin | JSON |
| /admin/password | src/index.ts:403 | login | redirect |

Não verificado: a rota GET de uma conversa (/admin/inbox/<id>, usada em dashboard.ts:175 e flow_editor.ts:393). Não localizei o trecho que a atende. Cada chamada a /admin/hub roda ensureDmAccount (routes.ts:45, src/hub/accounts.ts:117).

## (b) Acoplamento a dono único

| Área | Onde (arquivo:linha) |
|---|---|
| ig_token, lido ou gravado em cerca de 35 pontos | index.ts:49,187,223,248,287,457-460; setter.ts:75,298-302; sync.ts:78; flows.ts:662; hub/accounts.ts:104; session.ts:39; admin.ts:94 |
| Outros singleton de conta | ig_account_id (index.ts:159,228,265; session.ts:37; comment_sync.ts:45), ig_user_id (index.ts:229,264), ig_token_at, ig_token_previous (index.ts:261), review_ig_token (index.ts:243), ig_profile (admin.ts:88,99), session_gen (session.ts:16), page_id, page_token, page_checked_at, page_route (index.ts:109-140), meta_hold, meta_usage (index.ts:103; meta.ts:142-159) |
| Estado de sincronia e do dono | sync_at, sync_step, sync_step_at (sync.ts:73-90); comments_sync_at, comments_watermark (comment_sync.ts:24-71); joins_sync_at, joins_watermark (joins.ts:290-305); roster_at, roster_cursor (roster.ts:182-194); community_at, community_facts (community.ts:119-124); learned_knowledge (dashboard.ts:674; learn.ts:113); friends (db.ts:272); click_key (flows.ts:725); ice_breakers, main_menu (flows.ts:767,794); automation_folders (admin_flows.ts:325); webhook_at (health.ts:97); comment_sent_hour, comment_throttled_at, backlog_replies_paused_until, backlog_reply_n (comments.ts:116-337); mkey_id (db.ts:163); hub_insights_at, hub_insights_full_at, hub_insights_tried (hub/insights.ts:46-108); hub_refresh_at (hub/refresh.ts:86); prefixos test_code:, broadcast:, alert_at:, cron_fail: (flows.ts:819, broadcast.ts:70, health.ts:20-109). Configuração em settings.ts:16-24 (autopilot, skool_link, track_links, pause_on_manual_reply, auto_resume_hours, reply_delay_min_s, reply_delay_max_s). |
| Estado de módulo | src/meta.ts:22 account, :30 other, :45 page, :94 store, :95 inUse, :97-100 holds, setAt, usage, usageSaved; src/sync.ts:70 richFields. login() (index.ts:101-113) preenche tudo a cada request, lote de fila e execução do cron. |
| Tabelas FewChat | 23 tabelas em schema.sql (CREATE TABLE nas linhas 1-260). Nenhuma tem coluna de conta ou workspace. leads tem PK subscriber_id (schema.sql:2). |
| Tabelas Hub | hub_workspaces, hub_accounts (workspace_id, dm_engine; hub_1_accounts.sql:4-25), hub_posts (workspace_id), hub_variants, hub_account_daily, hub_post_daily (account_id ou variant_id), hub_media, hub_post_automations (hub_3, hub_4). hub_6 acrescenta meta_user_id. Não existe hub_2. |
| Nomes de segredos e variáveis | HUB_TOKEN_KEY, META_APP_SECRET, META_UNIFIED_APP_SECRET, META_VERIFY_TOKEN, META_IG_APP_ID, META_UNIFIED_APP_ID, META_LOGIN_CONFIG_ID, META_HUB_LOGIN_CONFIG_ID, SKOOL_AUTH_TOKEN, MANYCHAT_API_KEY, ANTHROPIC_API_KEY, ADMIN_PASSWORD, REVIEW_PASSWORD, INBOUND_SECRET, ALERT_TOPIC, LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET, INSTAGRAM_APP_ID, INSTAGRAM_APP_SECRET, AUTOPILOT, SKOOL_LINK, TRANSPORT, TYPING, REPLY_DELAY_MIN_S, REPLY_DELAY_MAX_S. Bindings: DB, AI, MEDIA, LIVE, SEND_QUEUE, PUBLISH_QUEUE. Quais são secret e quais são var: não verificado. |
| Pontos do dono | IG_HANDLE (brand.ts:8, valor não copiado) em index.ts:160-161 e 220-221 (login restrito a essa conta), hub/routes.ts:45, session.ts:54, pages.ts:7-23 (textos legais). brand.ts:7-12 (ORIGIN, BUSINESS, SITE, CONTACT_EMAIL, COMMUNITY). Skool: SKOOL_GROUPS vazio em brand.ts:15, e GROUP = SKOOL_GROUPS[0] em community.ts:10, joins.ts:10, roster.ts:11, o que deixa GROUP indefinido nesta cópia. Curbside: src/conversas.ts:26-46 (ConversasCurbside.listar, tag "prospecto", LIMIT 200, texto só da última resposta, cortado em 500), exportado em index.ts:38. Binding de serviço Curbside: não encontrado no wrangler.jsonc da raiz (sem chave services). Não verificado em outra configuração. |
| Nomes de recursos | wrangler.jsonc da raiz usa ecoa, ecoa-send, ecoa-publish, ecoa-media e o D1 ecoa (linhas 3-28). templates/wrangler.jsonc usa fewchat (linhas 2 e 14-26). O plano (docs/hub/plan.md) diz que os nomes FewChat não mudam. Divergência registrada, não avaliada. |

## (c) Trabalho agendado

Um cron, "* * * * *" (wrangler.jsonc da raiz:33). index.ts:441-469 executa 19 passos, cada um em cronStep (health.ts:102). Uma falha é contada em cron_fail:<nome> e alerta após CRON_STRIKES falhas seguidas.

| Passo | Função (arquivo:linha) | O que faz por execução |
|---|---|---|
| setter | tick (setter.ts:305) | Se TRANSPORT=meta e sem hold: renova token, busca perfis e sincroniza DMs perdidas (sync.ts:77). Expira rascunhos com janela de 24 h fechada, limpa outbox e cache de mídia, rascunha conversas paradas há 45 s (setter.ts:106). |
| flow delays, resume | runDueFlows (flows.ts:682), resumeInbound (flows.ts:652) | Continua passos com atraso; retoma DMs e toques interrompidos. |
| broadcasts | runBroadcasts (broadcast.ts:78) | Poucos envios por minuto, dentro da janela de 24 h. Para se metaBusy. |
| skool joins, roster, facts | syncJoins (joins.ts:277), syncRoster (roster.ts:180), refreshCommunity (community.ts:117) | Só com SKOOL_AUTH_TOKEN. Cruza novos membros, lista e fatos da comunidade. |
| learn | learnFromHandoffs (learn.ts:71) | Extrai fatos das respostas do dono a handoffs. |
| funnel moves | refreshMoves (moves.ts:41) | Recalcula a etapa de até 900 leads. |
| comment queue, backfill, backlog, next post | drainComments (comments.ts:349), syncComments (comment_sync.ts:23), tellBacklog (comments.ts:301), lockNextPost (comments.ts:40) | Reenvia DMs de comentário recusadas, busca comentários que o webhook perdeu, responde os atrasados, prende o próximo post. |
| page, message keys | ensurePage (index.ts:138), fillMessageKeys (db.ts:162) | Página Facebook do login unificado; preenche messages.mkey. |
| hub publish | publishTick (src/hub/publish.ts:69) | Reivindica posts vencidos, enfileira variantes em PUBLISH_QUEUE, consulta os pendentes. |
| hub insights | runInsights (src/hub/insights.ts:45) | Snapshots diários. Gate de 1 h, passe completo a cada 6 h. |
| hub refresh | refreshTokensHourly (src/hub/refresh.ts:85) | Renova tokens que vencem em 7 dias (comentário em index.ts:465). |
| health | checkHealth (health.ts:115) | Alertas: limite da Meta, falhas recentes, webhook silencioso. |

Filas. Consumidor de envio (index.ts:436-438): login(), runSendJobs (setter.ts:397), depois ackAll. Consumidor de publicação (index.ts:431-434): se o nome termina em "-publish", runPublishJobs (src/hub/publish.ts:273), depois ackAll. A raiz define max_retries 3 para a publicação (wrangler.jsonc:24), mas o código chama ackAll em todo lote.

LiveHub (src/live.ts:12-38): não usa storage. Guarda só os WebSockets abertos, responde ping/pong automático e, a cada POST, repassa o id do lead a todos os sockets (live.ts:23-31). ping() (live.ts:41) usa a instância fixa "inbox".

## Resumo

- O sistema inteiro assume uma conta: login() carrega globais por request, o token é ig_token e o login é restrito a IG_HANDLE.
- O motor FewChat não tem coluna de conta. As tabelas hub_ têm workspace_id e account_id, e a ponte entre os dois é ensureDmAccount (hub/accounts.ts:117-133) e loadTokens (hub/accounts.ts:99-111).
- hub_1_accounts.sql não insere a conta DM (o plano previa esse INSERT). A linha só nasce em tempo de execução, pela ensureDmAccount.
- Nomes de recursos divergem entre a raiz e templates/.
- Binding Curbside não encontrado na configuração da raiz (não verificado fora dela).
- Nenhum segredo foi impresso.

## Arquivos de teste (test/, 62 arquivos; 4 são apoio: brand.ts, knowledge.ts, prompt.ts, d1shim.ts)

- Webhook, auth, Meta (8): meta, pageroute, ratelimit, session, csrf, setup_account_id, hardening, health
- Setter, IA, autonomia (6): setter, autonomy, voice, learn, moves, ready
- Comentários, fluxos, broadcast (6): comment_queue, flows, automations, flowchart, broadcast, mkey
- Sync, Inbox, console, dados (12): sync, inbox, live, console_smoke, dashboard, home, media_view, query_plans, joins, roster, community, conversas
- Hub (26): hub_routes, hub_accounts_page, hub_oauth, hub_workspaces, hub_home_page, hub_analytics, hub_analytics_page, hub_calendar, hub_compose, hub_designed, hub_contracts, hub_validate, hub_bind, hub_engine, hub_media, hub_publish, hub_publish_instagram, hub_publish_facebook, hub_publish_linkedin, hub_net_instagram, hub_net_facebook, hub_net_linkedin, hub_insights, hub_insights_instagram, hub_insights_facebook, hub_refresh

Pulei: corpo dos passos do cron que não citei (só li nome e comentário em index.ts:446-466), os handlers de hub/oauth e de hub/ui, e a rota GET de conversa. Risco que o dono precisa saber: a divergência de nomes de recursos (ecoa x fewchat) pode afetar um deploy de instalação nova, e não verifiquei isso.
