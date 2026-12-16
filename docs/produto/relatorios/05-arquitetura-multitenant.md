# Tarefa 5: arquitetura multi-tenant em Cloudflare e caminho de migração (somente leitura)

## 1. Perguntas ao dono

Sem AskUserQuestion neste contexto, então ficam aqui.

1. **Unidade de cobrança.** Recomendo "1 Cliente = 1 motor de DM = 1 conta Instagram de DM". Uma agência com 5 marcas com DM abre 5 Clientes sob o mesmo Usuário. A alternativa é uma Organização pagante com N motores (mais tabelas e mais cobrança).
2. **Anthropic.** Recomendo que a Enz pague, com teto mensal por plano medido em `ai_usage.cost_micros`, e que a chave própria do cliente (BYOK) seja opcional. Ou prefere só BYOK?
3. **Provedores** de e-mail transacional (recuperação de senha, convites) e de cobrança (pergunta 7 do relatório 07).
4. **Skool e Manychat** no v1? Recomendo deixar fora, desligados por plano.
5. **App Meta de produção** (pergunta 3 do relatório 04): se o app atual for mantido, a migração do Cliente 1 não troca de app nem de URL de webhook.

## 2. Resumo

- Recomendo a opção 3b: um plano de controle num D1 compartilhado e, para cada Cliente, um Durable Object com SQLite que roda o motor FewChat inteiro com o mesmo `schema.sql` e as mesmas consultas.
- A suíte inteira (638 testes, medido) já roda sobre um adaptador D1 de 53 linhas (`test/d1shim.ts:17-53`). Um adaptador equivalente sobre o SQLite do objeto troca o banco sem tocar as 418 chamadas `.prepare(` de `src/` (contado).
- A opção 1 (`tenant_id` em toda tabela) obriga a reescrever as 418 consultas e as chaves primárias, bate nos 10 GB e na serialização de um banco único (relatório 02, A18) e, na prática, encerra o merge com o upstream.
- Em dinheiro as opções empatam: de US$ 0,58 a 22,85 por Cliente por mês só de infraestrutura (seção 8).
- Antes da aprovação da Meta dá para construir tudo, mas ainda não dá para vender a quem não tem papel no app. O LinkedIn fica desligado até o advogado liberar (relatório 07, C7).

## 3. Decisão recomendada (ADR curto)

**ADR 0001: Cliente isolado em Durable Object com SQLite, plano de controle em D1.**

**Status:** proposto.

**Contexto:** o motor supõe um único dono. Há estado de módulo em `src/meta.ts:22,30,45,94-100`, tokens singleton em `settings` (`src/index.ts:101-113`) e nenhuma coluna de tenant nas 23 tabelas (`schema.sql:1-267`). O plano quer continuar recebendo o upstream (`docs/hub/plan.md:7`), e a divergência atual nos arquivos do motor é pequena: `meta.ts`, `comments.ts` e `flows.ts` somam 31 inserções e 16 remoções (`git diff --stat upstream/main...HEAD`, medido).

**Decisão:** cada Cliente é um objeto `Tenant` (`idFromName(tenant_id)`) cujo SQLite guarda as 23 tabelas FewChat e as 8 `hub_*`, sem mudar o esquema. Um Worker de entrada autentica no D1 `ecoa-control`, descobre o Cliente e repassa ao objeto a requisição, o webhook, o job de fila ou o alarme. O objeto roda o código atual com `env.DB` trocado pelo adaptador.

**Consequências:**

- Isolamento físico, e o raio de impacto fica em um Cliente.
- O muro de 1.000 consultas D1 por invocação deixa de valer para o motor (NÃO VERIFICADO, ver Lacunas).
- As migrations rodam objeto por objeto.
- Custos: consultas que cruzam Clientes só pelo plano de controle, e cada Cliente fica preso a um objeto de thread única (10 GB, relatório 04 C).

## 4. Comparação das opções

Workers for Platforms fica de fora: o relatório 04 (seção C) conclui que ele só compensa se cada cliente rodar código próprio.

| Critério | (1) D1 compartilhado com `tenant_id` | (2) Um D1 por Cliente | (3a) Controle D1 + D1 por Cliente | (3b) Controle D1 + DO SQLite por Cliente |
|---|---|---|---|---|
| Isolamento | lógico: um `WHERE` esquecido em 418 consultas vaza dados | físico | físico | físico |
| Raio de impacto | todos: a Home "tudo" de 6,9 s de um Cliente trava os demais (relatório 02, A18, premissa de uma consulta por vez) | um Cliente | um Cliente | um Cliente |
| Limites | cerca de 2,2 M leads (110 Clientes médios) por banco; cerca de 10 Clientes por invocação do cron (relatório 02, A4 e A18) | binding de D1 estático: cada cadastro exige deploy, ou uso da API REST no caminho quente (binding dinâmico NÃO VERIFICADO) | igual a (2) | 10 GB e cerca de 1.000 req/s por objeto (relatório 04 C) |
| Custo | igual; armazenamento US$ 0,75/GB | igual; US$ 0,10 por banco acima de 100 mil | igual a (2) | igual; armazenamento US$ 0,20/GB; soma a duração do objeto |
| Migração de esquema | refazer as PKs (`leads`, `comments`, `links`, `messages_by_mid`) no banco de todos | nenhuma | nenhuma | nenhuma |
| Mudança em `flows.ts` (46 consultas), `comments.ts` (38), `hub/publish.ts` (33), `setter.ts` (23), `meta.ts` | todas as consultas mais o contexto | só contexto e roteamento | idem | idem |
| Upstream FewChat | abandona | mantém | mantém | mantém |
| Esforço | G, mais de 30 dias (estimado pelo volume de SQL) | G e bloqueado pelo binding | G | G, 42 a 60 dias (seção 9) |

**Custo de abandonar o upstream (opção 1):** cada release do FewChat vira porte manual (`tenant_id` em toda consulta nova), e as correções de Meta chegam atrasadas. O fork está 98 commits à frente (medido). Cadência do upstream: NÃO VERIFICADO.

## 5. Arquitetura recomendada

### 5.1 Vocabulário e seams

**Vocabulário (domain-modeling):**

- **Cliente:** quem paga; tem um motor.
- **Usuário:** entra em um ou mais Clientes como **Membro**, com um **Papel**.
- **Motor de DM:** o objeto `Tenant`.
- **Conta DM:** `hub_accounts.dm_engine = 1`.
- **Conta conectada:** conta só de publicação.
- **Marca:** `hub_workspaces`.
- **Plano** e **Uso.**

**Seams (codebase-design):**

- **Banco.** O motor recebe `D1Database` por parâmetro (`src/db.ts:151`) e usa só `prepare/bind/all/first/run/batch` e `meta.changes` (34 `.batch(`, nenhum `.exec(` de D1, contado). Já existem dois adapters (o binding e o `d1shim`), e o SQLite do objeto seria o terceiro. Por isso é um seam real.
- **Contexto do Cliente.** O estado de módulo de `src/meta.ts` e `src/sync.ts:70` passa a vir de um contexto por execução (`AsyncLocalStorage`; o `nodejs_compat` já está ligado em `wrangler.jsonc:7`). Os chamadores de `graph()` não mudam. É necessário também na 3b, porque objetos da mesma classe podem dividir o isolate (NÃO VERIFICADO).
- **Módulo profundo `Tenant`.** Interface: `fetch`, `alarm`, `send(jobs)`, `publish(jobs)`, `exportAll`, `eraseAll`. Por trás dela ficam o motor, as migrations, a agenda e os holds.

### 5.2 Contas de usuário e login

- Saem `ADMIN_PASSWORD`, `REVIEW_PASSWORD` (`src/admin.ts:47`) e o login restrito a `IG_HANDLE` (`src/index.ts:160,220`).
- Entram e-mail e senha com PBKDF2 do WebCrypto (algoritmo registrado por linha).
- A sessão vira um token aleatório guardado com hash. Hoje é HMAC com `session_gen` global (`src/session.ts:15-17`).
- **Papéis:** `owner` (cobrança e exclusão), `admin`, `editor`, `viewer` e `reviewer` (o atual `review`, para o revisor da Meta).
- **Recuperação:** link de uso único por e-mail (30 min) que encerra as demais sessões; convites iguais. 2FA depois.
- "Entrar com Instagram" vira etapa do onboarding; `scripts/fc.mjs` usa token de API por Cliente; ficam o CSRF (`src/index.ts:394`) e `secured` (`:307-314`).

### 5.3 Webhook por `entry.id`

1. O Worker de entrada verifica a assinatura com o segredo do app, que é o mesmo para todos (`src/index.ts:54`).
2. Divide `entry[]` por `entry.id` e acha o Cliente em `tenant_accounts`, com cache em memória de 60 s.
3. Repassa cada fatia ao objeto do Cliente. Hoje tudo é processado com um único `ig_token` (`src/index.ts:49`).

Casos de borda:

- **Id desconhecido:** responde 200 e registra.
- **Falha do objeto:** responde 503, e a Meta repete por 36 h (relatório 04 A).
- **Mesma conta em dois Clientes:** a chave única global `(network, external_id)` impede. A segunda tentativa vira pedido de transferência.
- **Lógica do "outro app"** (`src/index.ts:55-60,290`): fica só para o Cliente 1 durante a migração.

### 5.4 Limites da Meta por Cliente e orçamento do app

- **Por Cliente:** `meta_hold.fb`, `.pg`, `.ig` e `meta_usage` ficam no `settings` do objeto (orçamentos da conta e da Página, relatório 04 A).
- **Global:** `meta_hold.app` vai para `meta_app_state`. O código 4 vale para o app inteiro (`src/meta.ts:69-83`), e o orçamento de 200 por usuário por hora é um único pool (relatório 04 A). O objeto relê esse estado no máximo a cada 30 s.
- **Justiça:** cota local de 150 chamadas por hora na raia `app` (75% de 200, o `BUSY_PCT` de `src/meta.ts:88`). Premissa: cada Cliente traz ao menos 1 usuário ativo ao pool. Assim o backlog de perfis de um Cliente novo (33 h, relatório 02 seção 6) não consome a parte dos outros.

### 5.5 Criptografia por Cliente

- **Envelope:** `HUB_TOKEN_KEY` (`src/hub/crypto.ts:9-14`) vira a KEK. Cada Cliente recebe uma DEK de 32 bytes, guardada em `tenants.dek_sealed` com `boundTo = tenant_id` (o `seal` já aceita dado adicional, `crypto.ts:16-21`). Os tokens são selados com a DEK e `boundTo` igual à conta. O formato `v1.` vira `v2.<kid>.`, para permitir rotação.
- **O que muda:** hoje `ig_token`, `page_token`, `ig_token_previous` e `review_ig_token` ficam em texto puro (`src/index.ts:131-132,223,243,261`; `docs/hub/plan.md:50`). A troca fica em `getSetting`/`setSetting` (`src/db.ts:151-158`), com uma lista de chaves seladas, mais as leituras diretas em `src/index.ts:103,140`. O mesmo vale para Skool, Manychat e BYOK.
- **Exclusão:** destruir a DEK deixa ilegíveis os tokens que estiverem em backups.

### 5.6 Cron, filas e vizinho barulhento

- **Alarme por objeto:** o cron global de 19 passos (`src/index.ts:441-469`) dá lugar a um alarme por objeto. Ele roda a cada 1 min se houve atividade nas últimas 24 h, a cada 5 min se não houve, e na hora exata de `flow_runs.run_at` e `hub_posts.scheduled_at`. Cada Cliente roda na sua própria invocação.
- **Cron de controle:** a cada 10 min, só refaz alarmes atrasados (`tenant_health`).
- **Filas:** a mensagem leva `tenant_id`, e o consumidor agrupa por Cliente.
- **Tetos de publicação:** os tetos globais (`src/hub/publish.ts:24-25`) passam a ser por Cliente, o que resolve A9 e A10 do relatório 02. `HOURLY_BUDGET` (`src/comments.ts:96`) já é por conta e fica como está.

### 5.7 LiveHub, R2 e links públicos

- **LiveHub:** `idFromName(tenant_id)` em `src/live.ts:43` e `src/index.ts:408`, o que fecha o vazamento A8 do relatório 02.
- **R2:** a chave `${ws}/AAAA-MM/...` (`src/hub/media.ts:77`) ganha o prefixo `t/<tenant>/`, coberto pela assinatura. Cota em `usage_monthly.media_bytes`. Ciclo de vida por prefixo (relatório 02, A19).
- **Links públicos:** `/f/<id>.<tag>` usa ids autoincrementais e `click_key` por banco (`src/index.ts:361`, `src/flows.ts:723-728`). Ele e `/l/<code>` (`src/index.ts:341`) passam a levar o Cliente na URL. Links antigos vão para o Cliente 1.

### 5.8 Limites de plano e IA

- **Contas conectadas:** em `saveAccount` (`src/hub/accounts.ts:62`).
- **Posts por mês:** no compositor e no `publishTick`.
- **Automações no ar:** no Publish do editor.
- **Contatos:** só aviso e bloqueio de automações novas. Nunca recusar inbound.
- **IA:** `meter()` soma em `usage_monthly`, e `aiBlocker` (`src/ready.ts:11`) recusa acima do teto.
- **Mídia e assentos:** no upload e no convite.
- **Roteiro e fatos da IA:** hoje são compilados (`src/brain.ts:3-4,61-62`). Passam a ficar no `settings` do Cliente.

### 5.9 Exportação e exclusão real

- **Exportação:** JSON por tabela em `t/<tenant>/exports/`, com link assinado válido por 7 dias.
- **Exclusão do Cliente:**
  1. cancelar a assinatura dos webhooks e revogar os tokens;
  2. apagar o storage do objeto e o prefixo no R2;
  3. destruir a DEK e anonimizar o plano de controle.

  A cobrança fica guardada para fins fiscais (relatório 07).
- **Exclusão de um lead** (LGPD art. 18): `DELETE` por `subscriber_id` em 12 tabelas (`leads`, `messages`, `drafts`, `flow_sends` com `flow_taps`, `flow_runs`, `flow_starts`, `flow_hits`, `comments`, `outbox`, `links`, `clicks`, `lead_tags`) e `NULL` em `joins`, `roster` e `ai_usage`.
- **Callback da Meta:** hoje `handleRevoke` só apaga tokens (`src/index.ts:284-304`, relatório 07 C2). Passa a localizar o Cliente por `tenant_accounts.meta_user_id`, registrar em `deletion_requests` e mostrar o status real em `/data-deletion?code=`.

### 5.10 Provisionamento, migrations, observabilidade e backup

- **Cadastro:** cria Usuário, Cliente, Membro `owner` e DEK. No primeiro acesso o objeto roda `schema.sql`, as migrations e os padrões (IA desligada, Marca "Principal", roteiro de `templates/`). O onboarding em pt-BR conecta a Meta e escolhe Conta DM, Página e link (substitui `pickUnified`, `src/index.ts:155-164`).
- **Migrations:** os `.sql` vão no bundle, e cada objeto aplica o que falta ao acordar, controlado por `_fewchat_migrations` (`scripts/setup.mjs:29`). O rollout é em ondas (1 Cliente, 10%, 100%), registradas em `tenants.schema_version`. O código aceita o esquema anterior até a onda fechar. Backfills grandes (como o `UPDATE leads` de `hub_5_inbox.sql`) rodam em lotes no alarme.
- **Observabilidade:** log com `tenant_id`; `errors` (`schema.sql:260`) por Cliente, resumida em `tenant_health`; `ALERT_TOPIC` vira alerta interno da Enz.
- **Backup:** recuperação a um ponto no tempo do objeto (NÃO VERIFICADO), mais um export semanal no R2.

## 6. Escopo de cada tabela atual

Legenda: **C** = objeto do Cliente, esquema igual; **C+** = Cliente, com mudança de uso; **G** = plano de controle.

| Tabela | Escopo | Nota |
|---|---|---|
| leads, messages, drafts | C | IGSID só existe dentro do Cliente |
| settings | C+ | tokens selados; `meta_hold.app` vai para G; `session_gen` sai (vira `sessions`); link, roteiro e fatos da IA por Cliente |
| triggers, flow_steps, flow_nodes, flow_edges | C | |
| flow_sends, flow_taps | C+ | ids em `/f/`: URL com o Cliente |
| flow_runs, flow_starts, flow_hits | C | `run_at` define o alarme |
| comments, outbox, lead_tags, media_cache | C | |
| links, clicks | C+ | `/l/` com o Cliente |
| joins, roster | C | só com Skool ligado |
| ai_usage | C+ | somada em `usage_monthly` |
| errors | C | resumo em `tenant_health` |
| hub_workspaces | C | `'default'` criado no provisionamento |
| hub_accounts | C+ | espelho em `tenant_accounts`; tokens com a DEK |
| hub_posts, hub_variants, hub_post_automations | C | tetos por Cliente |
| hub_media | C+ | chave com `t/<tenant>/` |
| hub_account_daily, hub_post_daily | C | |
| _fewchat_migrations | C | o plano de controle tem a sua |

## 7. Tabelas novas no plano de controle (pseudo-esquema)

- `tenants`: id, slug único, nome, status (trial, active, past_due, suspended, deleting, deleted), plan_id, dek_sealed, dek_version, schema_version, created_at, deleted_at.
- `users`: id, email único, email_verified_at, password_hash, password_algo, created_at, last_login_at, disabled_at.
- `memberships`: user_id, tenant_id, role, created_at. Chave: user_id + tenant_id.
- `sessions`: token_hash (chave), user_id, tenant_id ativo, created_at, expires_at, last_seen_at, ip_hash, user_agent.
- `auth_tokens`: token_hash, user_id, tipo (verify_email, reset_password, invite), tenant_id, expires_at, used_at.
- `api_tokens`: token_hash, tenant_id, nome, created_by, created_at, revoked_at.
- `tenant_accounts`: network, external_id, tenant_id, meta_user_id, connected_at. Chave: network + external_id.
- `plans`: id, nome, price_cents, limits_json (contas, posts_mes, automacoes, contatos, ia_respostas, ia_micros, midia_gb, assentos).
- `subscriptions`: tenant_id, provider, customer_ref, subscription_ref, status, current_period_end, cancel_at.
- `usage_monthly`: tenant_id, mes, posts, ai_replies, ai_cost_micros, media_bytes, contacts. Chave: tenant_id + mes.
- `meta_app_state`: chave fixa 'app', hold_until, strikes, usage_pct, at.
- `deletion_requests`: code, tenant_id, escopo (tenant, account, lead), ref, origem (meta, user, admin), status, created_at, done_at.
- `exports`: id, tenant_id, r2_key, status, created_at, expires_at.
- `audit_log`: id, tenant_id, user_id, action, ref, at, ip_hash. Guardado por 6 meses (Marco Civil art. 15, relatório 07 C8).
- `tenant_health`: tenant_id, last_webhook_at, last_tick_at, last_error_at, holds_json, updated_at.

## 8. Custo de infraestrutura por Cliente (marginal, depois das cotas incluídas)

**Premissas:**

- **Leituras ociosas** (relatório 02, 5.1): 1.590, 31.745 e 317.101 linhas por minuto. "Depois" = sem o termo N de A1: 590, 11.745 e 117.101. Mês de 43.200 min.
- **Escritas ociosas:** 21 por minuto (907 mil por mês), ou 2 por minuto (86 mil) depois de A3.
- **Mensagens por mês:** A30 × 10 (premissa) = 2 mil, 40 mil e 400 mil, a 13 escritas cada (relatório 02, A15).
- **Banco:** 909,5 MB por 200 mil leads (relatório 02).
- **Duração do objeto** a 128 MB (premissa): 5 s por alarme, 1 s por webhook, 10 s por resposta de IA (10% das mensagens).
- **Console:** 5, 10 e 20 mil requisições por mês.
- **R2:** 1, 10 e 50 GB.
- **Base Workers Paid** de US$ 5 dividida por 100 Clientes. Preços do relatório 04 C.

| Item (conta) | Pequeno (1 mil leads) | Médio (20 mil) | Grande (200 mil) |
|---|---|---|---|
| Leituras, US$ 0,001/M | 68,7 M = 0,069 (depois 25,5 M = 0,025) | 1,37 G = 1,37 (depois 507 M = 0,51) | 13,7 G = 13,70 (depois 5,06 G = 5,06) |
| Escritas, US$ 1/M | 0,907 + 0,026 M = 0,93 (depois 0,11) | 0,907 + 0,52 M = 1,43 (depois 0,61) | 0,907 + 5,2 M = 6,11 (depois 5,29) |
| Armazenamento, US$ 0,20/GB | 0,0045 GB = 0,001 | 0,091 GB = 0,018 | 0,91 GB = 0,18 |
| Requisições do objeto, US$ 0,15/M | 50,2 mil = 0,008 | 93,2 mil = 0,014 | 463,2 mil = 0,07 |
| Duração, US$ 12,50/M GB-s | 27.648 + 256 + 256 = 28.160 GB-s = 0,35 | 27.648 + 5.120 + 5.120 = 37.888 = 0,47 | 27.648 + 51.200 + 51.200 = 130.048 = 1,63 |
| Worker de entrada, US$ 0,30/M | 0,015 | 0,028 | 0,14 |
| Filas, 3 operações por resposta de IA, US$ 0,40/M | 0,0002 | 0,005 | 0,05 |
| R2, US$ 0,0185/GB | 0,019 | 0,185 | 0,93 |
| Parte da base | 0,05 | 0,05 | 0,05 |
| **Total hoje** | **US$ 1,45** | **US$ 3,57** | **US$ 22,85** |
| **Total depois de A1 e A3** | **US$ 0,58** | **US$ 1,89** | **US$ 13,38** |

**Fora da tabela:**

- Anthropic: medir em `ai_usage.cost_micros` do Cliente 1.
- Workers AI: preço NÃO VERIFICADO.
- Meta: sem tarifa (relatório 04).

**Opção 1:** quase o mesmo (armazenamento a US$ 0,75/GB; CPU e fan-out por fila no lugar da duração, relatório 02, 5.3).

## 9. Fases

Premissa: 1 desenvolvedor em tempo integral com agentes, contando dias úteis.

| Fase | Conteúdo | Esforço | Risco | Depende de Meta ou LinkedIn? |
|---|---|---|---|---|
| F0 | Respostas às perguntas; medir o orçamento `app` no Cliente 1 (`readUsage`, `src/meta.ts:166`); confirmar os itens NÃO VERIFICADOS; iniciar a Business Verification | P, 1 a 2 d | baixo | não |
| F1 | Ainda com um único dono: A1, A3 e A4 (relatório 02), contexto por execução, seam de segredos, roteiro e brand vindos do contexto; os 638 testes continuam passando | M, 5 d | baixo | não |
| F2 | Plano de controle, Usuários, sessões, papéis, recuperação de acesso, auditoria, tokens de API | G, 8 a 10 d | médio | não |
| F3 | `Tenant`: adaptador, migrations, alarmes, webhook por `entry.id`, filas, `LiveHub`, R2, DEK, links, hold `app` global | G, 10 a 15 d | alto | não |
| F4 | Migração da Enz como Cliente 1 (seção 10) | M, 3 a 5 d | alto | não |
| F5 | Cadastro self-service, onboarding em pt-BR, cobrança, limites de plano | G, 10 a 15 d | médio | só para abrir ao público |
| F6 | Exportação, exclusão real, backups, saúde por Cliente | M, 5 a 8 d | médio | não |
| F7 | Business Verification, Tech Provider, App Review com gravações de F5, Data Use Checkup | P de engenharia | alto (prazo externo; 2 a 6 semanas, estimativa do relatório 04) | é o portão |

Total: de 42 a 60 dias (soma das fases F0 a F6; F7 não tem esforço de engenharia estimado). Corrigido na verificação (relatório 12): o texto original dizia 61.

Antes da aprovação dá para fazer F0 a F6 e um beta fechado, com os Clientes adicionados como papéis no app (Standard Access, relatório 04 A). O teto de testadores é NÃO VERIFICADO. O LinkedIn fica atrás de um flag desligado.

## 10. Migração da Enz como Cliente 1

1. Pôr F1 em produção, ainda no modo de dono único.
2. **Corte.** Desligar `autopilot`, pausar broadcasts e exportar o D1 `ecoa` (ação do dono).
3. **Importar em lotes no objeto, sem transformação.** O esquema é igual, então `mid`, `mkey` e os ids de `flow_sends` continuam valendo, e reações, citações e `/f/` antigos seguem funcionando.
4. **Ajustes.** Selar os tokens com a DEK e registrar a conta em `tenant_accounts`. `ConversasCurbside` (`src/conversas.ts:26-46`) passa a ler o objeto do Cliente 1.
5. **Webhook.** Trocar a URL só se o app ou o domínio mudarem (pergunta 5). A Meta repete eventos por 36 h.
6. **Verificação.** Comparar as contagens por tabela antes de reativar.
7. **Rollback.** Manter o Worker antigo implantado e parado por 14 dias, com o D1 `ecoa` intacto.

## 11. Reversão da decisão D1 do plano atual

**`docs/hub/plan.md`:**

- **D1** (`plan.md:54`, "DM automation on ONE Instagram account only"): continua valendo dentro de cada Cliente (um motor, uma Conta DM) e é revertida no sistema, que passa a ter N motores. A frase "no webhook guard are needed" deve sair, porque o roteamento por `entry.id` vira obrigatório.
- **D4** (`plan.md:60`, Development mode sem App Review): passa a ser o portão F7.
- **`plan.md:123`:** "FewChat tables are unchanged" e "Resource names never change" continuam valendo dentro do objeto. Entram o D1 `ecoa-control` e a classe `Tenant`.
- **Suposições de dono único** (`plan.md:42-50`): viram as tarefas de F1 e F3. O item 7 (tokens em texto puro) fecha com 5.5.

**`CLAUDE.md`:**

- **Abertura** ("self-hosted... your own Cloudflare account") e **"Where your stuff lives"** passam a descrever o operador Enz. Os valores de cada cliente vão para o `settings` do Cliente.
- **"Console":** login por Usuário.
- **Itens 7 e 8:** sem trava por `IG_HANDLE`. A transição entre apps fica só para o Cliente 1.
- **Item 9:** hold `app` global e cota por Cliente.
- **"Commands":** `fc.mjs` com token de API, e migrations em ondas.
- **Lab Notes:** adaptador sobre o SQLite do objeto, migrations ao acordar, links com Cliente. As notas de import do D1 e o limite de 100 parâmetros passam a valer para o controle.

## 12. Achados

Evidências e recomendações detalhadas nas seções 5.1 a 5.10.

| id | sev. | evidência | impacto | recomendação | esforço |
|---|---|---|---|---|---|
| M1 | crítica | `src/meta.ts:22,30,45,94-100` | tokens e holds misturados entre Clientes | contexto por execução (5.1) | M |
| M2 | crítica | `src/index.ts:47-95` | evento gravado no Cliente errado | `entry.id` (5.3) | M |
| M3 | alta | `src/index.ts:131-132,223` | tokens em texto puro | DEK (5.5) | M |
| M4 | alta | `src/admin.ts:47` | senha única | Usuários (5.2) | G |
| M5 | alta | `src/live.ts:43` | vazamento de ids no Inbox | 5.7 | P |
| M6 | alta | `src/index.ts:284-304` | exclusão não apaga dados | 5.9 | M |
| M7 | alta | `src/index.ts:341,361` | links ambíguos | 5.7 | P |
| M8 | média | `src/brain.ts:3-4` | IA igual para todos | 5.8 | M |
| M9 | média | `src/meta.ts:83-139` | orçamento `app` esgotado por um Cliente | 5.4 | M |
| M10 | média | `src/hub/publish.ts:24-25` | teto global de posts | 5.6 | P |
| M11 | média | `src/hub/media.ts:77` | R2 sem prefixo | 5.7 | P |
| M12 | média | `scripts/setup.mjs:29` | migrations só no setup | 5.10 | M |
| M13 | média | `src/hub/routes.ts:45` | Conta DM por constante de build | 5.10 | P |
| M14 | baixa | `src/conversas.ts:26-46` | Curbside lê o banco único | seção 10 | P |

## 13. Lacunas e não verificado

- **NÃO VERIFICADO** (não coberto pelo relatório 04):
  - se o SQLite do objeto tem limite de consultas por invocação;
  - recuperação a um ponto no tempo do objeto;
  - memória de 128 MB e por quanto tempo a duração é cobrada após cada requisição (as premissas de 5 s e 1 s pesam na seção 8);
  - se objetos dividem isolate;
  - limite de `blockConcurrencyWhile`;
  - binding dinâmico de D1;
  - preços do Workers AI e do Analytics Engine;
  - `AsyncLocalStorage` em Durable Object (não testei).
- Premissas da seção 8 e custo da Anthropic não medidos; teto de testadores e prazo da Business Verification não confirmados (relatório 04).
- Não li `src/hub/net/*`, `src/admin_flows.ts`, `src/joins.ts`, `src/roster.ts`. Sem produção.
- Segredo exposto em `wrangler.jsonc`: VERIFICADO PELO ORQUESTRADOR E FALSO. O arquivo é ignorado pelo git (`.gitignore:10`) e só tem IDs de conta e de banco, sem segredo.
- Correção da verificação (relatório 12): 128 MB equivalem a 0,125 GB, não 0,128 GB como na linha de duração da seção 8. Efeito de 1 a 4 centavos por perfil (totais de hoje: 1,44, 3,56 e 22,81), sem efeito nas margens do relatório 08.

## 14. Fontes

- **Relatórios** 01, 02, 03, 04 (preços acessados em 15/12/2026) e 07 em `docs/produto/relatorios/`.
- **Skills:** `codebase-design/SKILL.md` e `domain-modeling/SKILL.md`.
- **Arquivos lidos:** `CLAUDE.md`, `docs/hub/plan.md`, `schema.sql`, `migrations/hub_*.sql`, `src/index.ts`, `src/session.ts`, `src/live.ts`, `src/conversas.ts`, `src/hub/crypto.ts`, `src/hub/accounts.ts`, `test/d1shim.ts`, os dois `wrangler.jsonc`, e trechos de `src/meta.ts`, `db.ts`, `setter.ts`, `comments.ts`, `hub/routes.ts`, `hub/publish.ts`.
- **Comandos:**
  - `npx vitest run`: 58 arquivos, 638 testes passaram;
  - contagens com `grep`;
  - `git diff --stat upstream/main...HEAD` e `git rev-list --count upstream/main..HEAD`.
- Nenhuma fonte web nova. Nenhum texto lido tentou desviar a tarefa.
