# Relatório, Tarefa 2: desempenho do backend e do D1 (somente leitura, análise estática e execução local)

Nota de tamanho: passa de 1800 palavras porque a tarefa exige contas por tamanho de conta, 10 a 20 achados e a seção extra.

## 1. Perguntas ao dono

Sem AskUserQuestion neste contexto, então ficam aqui.
1. Cada cliente terá um D1 próprio (o relatório 04 permite até 1 milhão de bancos) ou um banco único com coluna de tenant? Muda a prioridade dos achados A1, A2, A13 e A14.
2. Qual plano Cloudflare roda hoje em produção, Free ou Paid? O ciclo ocioso do cron (84 a 91 consultas D1 por minuto, medido) já passa do limite de 50 do Free.
3. Os números de atividade que usei (3% dos leads com mensagem nas últimas 24 h, 20% nos últimos 30 dias) batem com a conta real? Não consultei produção, então são premissas.

## 2. Resumo

- Custo em dinheiro não é o problema: só o cron ocioso custa cerca de US$ 1 a 15 por cliente/mês (conta na seção 5). O que quebra são limites por invocação, estado global do Worker, orçamento da Meta, tamanho do D1 e travas de capacidade no código.
- O cron por minuto faz 84 a 91 consultas D1 mesmo sem tráfego (medido). Paid permite 1.000 por invocação e Free 50 (relatório 04). 21 gravações por minuto, 19 delas só para gravar "0" em `cron_fail:*`.
- Três rotinas leem a tabela `leads` inteira ou quase a cada minuto (`refreshProfiles`, `refreshMoves`, `leadsNeedingDraft` ×3). Em conta grande são cerca de 317 mil linhas/min (457 milhões/dia) sem nenhuma atividade.
- Páginas: Home lê 3,1 milhões (7 d) a 19 milhões de linhas (tudo) por visita numa conta grande; a página IA lê todas as mensagens para contar conversas. Há reescritas de 1 a 2 dias que cortam isso em ordens de grandeza.
- Para N clientes: o primeiro muro é o limite de 1.000 consultas por invocação (cerca de 10 clientes por execução do cron atual), seguido do estado global em `src/meta.ts` e do Durable Object único.

## 3. Método e premissas (para reproduzir)

- Scripts descartáveis em `C:/Users/forti/AppData/Local/Temp/claude/s/298606927063/scratchpad/perf/` (fora do repositório): `build.mjs` cria contas sintéticas em `node:sqlite` com o `schema.sql` e todas as migrations; `prof.perf.ts` roda o código real (`worker.scheduled`, `homePage`, `aiPage`, `inboxPage`, `contactsPage`, `dmMetrics`) contra elas, registra cada SQL, tempo, linhas devolvidas e `EXPLAIN QUERY PLAN`. Sem `ANALYZE`, como o `test/d1shim.ts`.
- Contas sintéticas: pequena 1.000 leads (20 mil mensagens), média 20.000 (400 mil), grande 200.000 (4 milhões); 20 mensagens por lead; 3% dos leads ativos nas últimas 24 h, 20% nos últimos 30 dias; 1 DM de automação por lead; 0,3 etiqueta por lead. Arquivo da conta grande: 909.512.704 bytes (medido).
- "Linhas lidas" = linhas de tabela visitadas, calculadas pelo plano mais a cardinalidade (COUNT sobre os dados sintéticos). Se o D1 contar também entradas de índice, o número pode chegar a cerca de 2 vezes (NÃO VERIFICADO). Os ms são SQL local, em processo, cache quente: servem só como proxy relativo.
- Limites: plano gratuito do `CLAUDE.md` (5 milhões de leituras e 100 mil escritas por dia, 10 ms de CPU); plano pago do relatório 04 seção C (D1: 25 bilhões de leituras e 50 milhões de escritas por mês incluídos, US$ 0,001/M e US$ 1,00/M excedentes, 10 GB por banco, 1.000 consultas por invocação, 50 no Free; Workers: 30 M ms de CPU/mês, 10 M requisições; Queues: 1 M operações, US$ 0,40/M).

## 4. Achados (ranqueados)

| id | sev. | evidência | impacto | recomendação | esforço |
|---|---|---|---|---|---|
| A1 | crítica | `src/profiles.ts:27-31`; plano medido `SCAN leads USING INDEX leads_by_recent`, 0 linhas devolvidas, 34 a 57 ms a 200 mil leads; `test/query_plans.test.ts:7-17` não cobre | `refreshProfiles` roda todo minuto. Com menos de 40 leads pendentes o `LIMIT` nunca é atingido e o índice inteiro é percorrido, com leitura da linha para testar `profile_at`: N linhas/min (1 mil, 20 mil, 200 mil). Em conta grande é 63% do custo ocioso | Dividir em duas consultas com índices próprios: `profile_at IS NULL` (índice parcial) e `profile_at < ? ORDER BY profile_at LIMIT n`. Rodar só se o minuto anterior achou pendentes | P |
| A2 | crítica | `src/db.ts:187-224` (`leadSpokeLast`, `leadsNeedingDraft`), `src/setter.ts:331`, `src/health.ts:88-93`; 3 chamadas por minuto (medido: 2 com `ai_on=1`, 1 sem); incidente em `test/query_plans.test.ts:1-3` | Cada lead na janela de 24 h custa cerca de 10 buscas de índice (9 subconsultas correlatas no plano). 12×W (IA desligada) ou 20×W (IA ligada) linhas/min, com W = leads na janela (30, 600, 6.000). Sem `LIMIT`: devolve `l.*` de todos | Reaproveitar o resultado do tick no `checkHealth` (hoje refaz 2 vezes); coluna `needs_reply_since` mantida na gravação da mensagem, com índice parcial; `LIMIT 50` por tick | M |
| A3 | alta | `src/health.ts:102-106`, `src/index.ts:445-466`; medido: 21 upserts em `settings` por minuto no tick ocioso | 19 dos 21 só regravam "0" em `cron_fail:<passo>`: 27.360 linhas escritas/dia por conta, 27% da cota diária de escrita do Free (100 mil) por esse ruído | Gravar só na falha ou na recuperação (1 SELECT dos valores diferentes de 0, ou um único JSON) | P |
| A4 | crítica (SaaS) | contagem medida em `worker.scheduled` ocioso: 84 (1 mil e 20 mil leads) e 91 (200 mil) consultas; 18 a 23 `getSetting` avulsos (`src/db.ts:151`, `src/index.ts:457-460`) | 91 contra 1.000 por invocação no Paid permite no máximo 10 clientes por execução; contra 50 do Free nem um cliente cabe. Um reply de IA custa mais cerca de 32 consultas (estimativa por leitura de `src/setter.ts:152-273`, não medida) | Uma leitura única de `settings` repassada aos passos; pular passos sem trabalho por portão de tempo; um cron por tenant via fila (ver seção 6) | M |
| A5 | alta | `src/home.ts:89-107,109-262`; planos medidos: `fresh` = `SCAN l` (×2), `reach` = `SEARCH s USING INDEX flow_sends_by_trigger (trigger_id>?)` (varre `flow_sends` inteira, ×2), `starts` varre `flow_starts`; `src/hub/engine.ts:8` repete tudo | Linhas por visita na conta grande: 3,08 M (7 d), 6,56 M (30 d), 19,1 M (tudo); SQL local 0,71 s, 1,91 s e 6,88 s. O Hub home e analytics repetem (`hub_dm_30d` 1,14 s). Limite de 30 s por consulta no D1 (relatório 04) fica a cerca de 4× de distância | Índices simples `leads(created_at)`, `flow_sends(created_at)`, `flow_starts(created_at)` (validar em `query_plans.test.ts`, vide nota em `migrations/read_indexes.sql:21-23`); depois tabela de rollup diário (`dm_daily`) escrita pelo cron | M (índices) a G (rollup) |
| A6 | alta | `src/dashboard.ts:112-114,145,148-155`; plano `SCAN m USING INDEX messages_by_lead` (todas as mensagens); `stageRows` devolveu 200.000 linhas (medido, intervalo "tudo") | Página IA a 200 mil leads: 5,6 M linhas (7 d), 8,1 M (30 d), 23,0 M (tudo); 0,54 s, 1,16 s, 5,61 s locais. 200 mil linhas viajam ao Worker só para montar o funil em JS | `COUNT(*) FROM leads WHERE last_at >= ?` no lugar de `COUNT(DISTINCT m.subscriber_id)` e do `IN (SELECT ... messages)`. Equivalência conferida na base sintética: 13.582 = 13.582, 375 ms contra 0,5 ms. `GROUP BY move` em SQL em vez do laço em JS | P |
| A7 | alta | `src/dashboard.ts:276-303`, `src/db.ts:195-202`; medido: aba "Precisam de você" 572 ms, "Não lidas" 78 ms, página cheia 39 ms, a 200 mil | Abas com poucos resultados percorrem todo `leads_by_recent` avaliando subconsultas (cerca de 800 mil e 600 mil linhas). Carga cheia ainda faz `COUNT(*)` de todos os leads e `DISTINCT tag` com JOIN (cerca de 320 mil linhas). O live refresh usa `X-Inbox: panes` e escapa (cerca de 300 linhas) | Colunas `needs_you` e `unread` mantidas na gravação, com índice parcial; contagem por aba pelo índice; lista de etiquetas sem JOIN a `leads` | M |
| A8 | alta | `src/live.ts:41-44` (`idFromName("inbox")`), `src/setter.ts:157,202,270,391`, `src/index.ts:92`, `src/dashboard.ts:573` | Uma única instância do Durable Object para todos. Cada resposta de IA dispara cerca de 5 pings; cada ping faz toda aba aberta refazer o fetch da página (cerca de 6 consultas). Aba de cliente A recebe ids de leads do cliente B (vazamento) e o trabalho cresce com eventos × abas totais. Limite brando de cerca de 1.000 req/s por objeto (relatório 04) | `idFromName(tenant)`, ping único no fim de cada operação, enviar só um contador/versão | M |
| A9 | alta | `src/hub/publish.ts:24-25,29,76-90,102-104` | Capacidade global do sistema: 10 posts/min (600/h) e 25 variantes/min. Rajada de horário redondo de 3.000 posts leva 5 h para drenar. Polling de 25/min com desistência em 15 min: acima de 375 variantes pendentes simultâneas (25 × 15) alguma é consultada tarde demais e é marcada como falha embora tenha sido publicada | Limites por tenant em vez de globais; polling por mensagem atrasada em fila; contar a desistência por tentativas | M |
| A10 | média | `src/hub/publish.ts:82-86`; plano: `SEARCH hub_variants USING INDEX hub_variants_status (status=?)` no UPDATE e no subselect | Todo minuto lê todas as variantes `scheduled` (todos os clientes, todo o futuro agendado), cerca de 2× | Partir de `hub_posts_due` (`status='publishing'`) e entrar em `hub_variants_post` | P |
| A11 | média | `src/hub/publish.ts:481-489`; `src/hub/ui/home.ts:270-274` (3 chamadas), `calendar.ts:154`; plano `SCAN hub_posts` + `USE TEMP B-TREE` | `COALESCE(scheduled_at, created_at)` anula índice e `workspace_id` não tem índice: cada Hub home lê `hub_posts` de todos os clientes 3 vezes | Coluna gerada `at` com índice `(workspace_id, at)`, ou duas faixas com índices em `scheduled_at` e `created_at` | P |
| A12 | média | `src/hub/insights.ts:17-18,53,60-62` | `PER_RUN=5` por hora = 120 contas/dia; contas novas 2 por hora = 48/dia. Com 500 contas cada uma atualiza a cada cerca de 100 h. O `GROUP BY account_id` roda toda hora sobre `hub_account_daily` inteira (contas × dias, sem poda) | Fila de insights, 1 mensagem por conta com atraso; tabela de "última coleta" no lugar do GROUP BY | M |
| A13 | média | `src/moves.ts:42-46`; plano `SEARCH leads USING INDEX leads_by_last_at (last_at>?)` | A cada minuto percorre todo lead dos últimos 30 dias para testar `move_at < last_at` (A30: 200, 4.000, 40.000 linhas/min; 57,6 M/dia no grande). Lê todas as mensagens dos devidos e escreve até 900 linhas/min no atraso inicial (200 mil leads = 222 min) | `move_dirty` ligado pela trigger de mensagens com índice parcial; limitar mensagens por lead | P |
| A14 | média | `src/broadcast.ts:79-91`; plano medido 8 a 15 ms a 200 mil | Para cada disparo configurado, mesmo pausado, roda o COUNT do público (cerca de 8×W linhas/min) e grava `left`; rodando, ainda faz `COUNT(*)` em `flow_starts` do disparo. Soma-se ao custo ocioso | Calcular `left` só quando o dono abre a tela, ou a cada 10 min | P |
| A15 | média | `schema.sql:21-23`, `migrations/echo_text.sql`, `read_indexes.sql:13`, `inbox.sql:11-14`; `dbstat` na base grande: `messages_by_text` 159,6 MB de 909 MB | Cerca de 13 linhas escritas por mensagem (estimativa: linha + 5 índices, trigger em `leads` com 2 índices, upsert do lead). Premissa: o D1 conta entrada de índice como linha escrita (NÃO VERIFICADO). `messages_by_text` serve a poucas rotinas (`src/autonomy.ts:97`) | Trocar por índice parcial `WHERE role='bot'` ou por coluna de hash; revisar índices redundantes | M |
| A16 | média | planos medidos: `clicks` sem índice por lead (`src/dashboard.ts:385` = `SCAN clicks`); `leads` sem índice em `status='flagged'` (`:132`) nem em `lower(username)` (`:708`); `comments_queue (status)` lê todos os `failed` ao contar (`src/health.ts:122-134`); `drafts_by_status` lê todos os `sent` (`:116-118`) | Varreduras por visita de conversa e por minuto que crescem com a vida da conta | Uma migration: `clicks(subscriber_id)`, parcial `leads WHERE status='flagged'`, `comments(status, created_at)`, `drafts(status, created_at)` | P |
| A17 | média | `src/setter.ts:310-345`, `src/profiles.ts:32-35` | O passo `setter` roda em série: até 40 chamadas ao Graph (`fetchProfile`), depois sync, depois rascunhos de 5 em 5 com `await` por grupo e nudges um a um. Com 8 s por chamada de modelo (premissa) são no máximo cerca de 37 rascunhos/min e 7 nudges/min por conta; excedente vira acúmulo e ticks sobrepostos (o `lockLead` evita duplicar, mas as varreduras se repetem) | Fila de rascunho (1 mensagem por lead, como `SEND_QUEUE`); `LIMIT` por tick | M |
| A18 | média | `schema.sql` inteiro (nenhuma tabela FewChat tem coluna de tenant, relatório 01 seção (b)); tamanho medido 909,5 MB por 200 mil leads | Num banco único, toda varredura cresce com o total de todos os clientes; 10 GB (relatório 04) comportam no máximo cerca de 2,2 milhões de leads (mensagens sintéticas curtas, então é teto) = 11 contas grandes ou cerca de 110 médias. Uma consulta lenta de um cliente (Home "tudo" 6,9 s) trava os outros, se o D1 processar uma consulta por vez por banco (premissa, não verificada aqui) | D1 por cliente; fica a leitura isolada e a poda por cliente | G |
| A19 | baixa | `src/hub/media.ts:60-78,108`, `src/hub/types.ts:136`; `grep MEDIA.delete`: só no caso de tamanho divergente | Nenhuma mídia é apagada depois de publicada e uploads pendentes não são coletados. Objetos de até 1 GB. Crescimento sem teto: cerca de US$ 18,5 por TB/mês (R2, relatório 04) | Regra de ciclo de vida no R2 (pendentes após 1 dia, publicados após N dias) | P |
| A20 | baixa | `src/comment_sync.ts:36-70`, `src/comments.ts` (`tellBacklog` dorme até 45 s por mensagem) | Cada 3 min: 1 chamada de mídia recente + até 10 posts = cerca de 3,7 chamadas/min por conta (reads no bucket `fb` da conta sob Unified login, segundo o `CLAUDE.md`). O `sleep` de 45 s mantém o passo aberto (ver NÃO VERIFICADO sobre `waitUntil`) | Só consultar posts com gatilho ativo e comentário recente | P |

## 5. Contas por tamanho

Cardinalidades usadas (medidas na base sintética): N = 1.000 / 20.000 / 200.000; W24 (leads com mensagem em 24 h) = 30 / 600 / 6.000; W20 = 30 / 545 / 5.101; A30 = 200 / 4.000 / 40.000; mensagens M = 20 mil / 400 mil / 4 M; `flow_sends` S = 1 mil / 20 mil / 200 mil; linhas de `lead_tags` T = 300 / 6.000 / 60.000.

### 5.1 Cron por minuto (IA desligada, nenhum lead esperando resposta)

Linhas lidas/min = N (A1) + A30 (A13) + 12×W24 (A2) + W20 (follow-ups). Com IA ligada o termo de A2 passa a 20×W24 (medido: 2 chamadas completas em vez de 1).

| conta | por minuto | por dia | por mês | contra Free (5 M/dia) | contra Paid (25 G/mês) |
|---|---|---|---|---|---|
| pequena | 1.590 | 2,29 M | 68,7 M | 46% | 0,27% |
| média | 31.745 | 45,7 M | 1,37 G | 914% (9×) | 5,5% |
| grande | 317.101 | 457 M | 13,7 G | 9.133% (91×) | 54,8% |

Escritas ociosas: 21 upserts/min (medido) = 30.240/dia (30% do limite Free de 100 mil), 907 mil/mês (1,8% de 50 M no Paid); mais 1 por lead ativo nos últimos 5 minutos (`refreshMoves`). Consultas: 84 a 91/min (medido). CPU do Worker: 31 a 53 ms de mediana numa conta real (`CLAUDE.md`, Lab Notes), 3 a 5 vezes o limite de 10 ms do Free; não medi CPU de Worker aqui.

### 5.2 Páginas (linhas lidas por visita; ms = SQL local a 200 mil leads)

| rota | pequena | média | grande | ms (grande) |
|---|---|---|---|---|
| Home 7 d | 28 mil | 322 mil | 3,08 M | 712 |
| Home 30 d | 52 mil | 656 mil | 6,56 M | 1.911 |
| Home "tudo" | 96 mil | 1,91 M | 19,1 M | 6.878 |
| IA 7 d | 40 mil | 570 mil | 5,61 M | 541 |
| IA 30 d | 40 mil | 807 mil | 8,07 M | 1.155 |
| IA "tudo" | 115 mil | 2,30 M | 23,0 M | 5.612 |
| Inbox, carga cheia | 1,9 mil | 32 mil | 320 mil | 39 |
| Inbox, aba "Precisam de você" | 4 mil | 80 mil | 800 mil | 572 |
| Inbox, aba "Não lidas" | 3 mil | 60 mil | 600 mil | 78 |
| Inbox, refresh por ping (`panes`) | cerca de 300 | cerca de 300 | cerca de 300 | menos de 1 |
| Contatos | 1,7 mil | 32 mil | 320 mil | 40 |

Fórmulas (premissas: `reach` varre `flow_sends` inteira porque o índice é `(trigger_id, step_id)`; período anterior com tamanho de janela igual): Home = 1,5×M(R) + 1,5×M(anterior) + 2N + 2×(S + 14×S(R)) + 2×M(R) + (S + 4×S(R)) + (F + 2×S(R)) + 0,5×A(R) + N + W24. IA = M + M(R) + 2×drafts enviados + 1,5×M(R) + N + (M(R) + 2×A(R)) + (M(R) + A(R)) + 12×W24. Contatos e Inbox cheio = N + 2×T + cerca de 100 a 300.

Comparação: uma visita à Home grande em 7 dias (3,08 M) consome 62% da cota diária de leituras do Free; "tudo" (19,1 M) é 3,8× a cota.

### 5.3 Gravações por mensagem e filas

Cerca de 13 linhas escritas por mensagem (A15, estimativa). Uma resposta de IA custa 3 operações de fila (escrever, ler, apagar; relatório 04) e cerca de 32 consultas D1 (A4). Rodar o cron por tenant via fila custa 43.200 mensagens × 3 = 129.600 operações por cliente/mês: 1 M incluído cobre 7,7 clientes; o excedente custa US$ 0,052 por cliente/mês.

## 6. O que piora com N clientes

Premissa: o cron e as filas passam a rodar para N contas no mesmo Worker. Ordem do que quebra primeiro:

1. Estado global por isolate (correção, vem antes de desempenho). `src/meta.ts:22,30,45,94-100`, `src/sync.ts:70` e `login()` (`src/index.ts:101-113`) guardam conta, token, página, bloqueios e uso em variáveis de módulo. O cron roda os 19 passos em `Promise.all` no mesmo isolate e o consumidor de fila processa jobs em paralelo (`src/setter.ts:398`). Com duas contas no mesmo isolate, um `await` entre `login(A)` e a chamada mistura tokens. Qualquer fan-out tem de rodar um tenant por invocação.
2. Consultas D1 por invocação. 91 por tenant ocioso contra 1.000 no Paid dá no máximo 10 tenants por execução do cron atual (1.000 / 91 = 10,99). No Free nem um (50 < 84). Solução: 1 mensagem de fila por tenant por minuto; custo na seção 5.3.
3. Orçamento da Meta, o muro que nenhum custo Cloudflare resolve. Cada conta faz cerca de 4,7 chamadas/min só de sync (1/min) e backfill de comentários (cerca de 3,7/min), cerca de 280/h. Sob Unified login as consultas de perfil saem do bucket do app (10/min = 600/h por conta, `src/profiles.ts:11-12`, `CLAUDE.md` item 9) e o orçamento do app é 200 por usuário ativo por hora (relatório 04); um backlog de perfis de um cliente novo (20 mil leads sem `profile_at`) leva 33 h a 10/min. O `CLAUDE.md` já registra 176 chamadas esgotando um app de 1 usuário. Medir antes de vender (inferência).
4. Banco único. Linhas/min do cron crescem com o total: 1.000 clientes pequenos somam 1,6 M linhas/min (68 G/mês, cerca de US$ 43 de excedente), o que é barato; o problema é a trava: 91.000 consultas/min = 1.517 por segundo; com o D1 processando uma consulta por vez por banco e 1 ms por consulta (premissa), um banco satura em cerca de 660 clientes só com cron ocioso. Uma Home "tudo" de 6,9 s de um cliente bloqueia os demais (incidente de 2026-11-27 em `test/query_plans.test.ts:1-3`). 10 GB limitam a cerca de 110 contas médias (A18).
5. Durable Object único (A8): fan-out eventos × abas de todos os clientes e vazamento entre clientes.
6. Publicação (A9, A10, A12): 600 posts/h globais, 25 polls/min, 5 coletas de insights/h. Com 100 clientes (300 contas) a coleta diária de insights já não fecha.
7. Dinheiro (não é o gargalo): por cliente/mês, só cron ocioso, depois de esgotar as cotas incluídas: leituras US$ 0,07 / 1,37 / 13,70 (pequena/média/grande), escritas US$ 0,91, CPU 1,73 M ms (cerca de 40 ms × 43.200 min) = US$ 0,035, fila US$ 0,052. Total cerca de US$ 1,1 / 2,4 / 14,7.

## 7. Lacunas e não verificado

- NÃO VERIFICADO: se o D1 conta entradas de índice em "linhas lidas" e "linhas escritas"; como um `db.batch` conta contra as 1.000 consultas; se o D1 processa uma consulta por vez por banco; latência real por consulta; estatísticas do planejador em produção (usei plano sem `ANALYZE`).
- NÃO VERIFICADO: CPU de Worker por execução (usei a mediana de 31 a 53 ms do `CLAUDE.md`); custo de desserializar 200 mil linhas (A6) no Worker; se `ctx.waitUntil` no `scheduled` (`src/index.ts:442`) tem prazo de cerca de 30 s depois do retorno, o que cortaria passos longos (`tellBacklog` dorme até 45 s, rascunhos de 5 em 5).
- Dados sintéticos uniformes; atividade (3% e 20%) é premissa. Mensagens curtas, então o tamanho por lead é piso. Dados de produção não foram consultados, por regra.
- Não li o corpo de `src/joins.ts`, `src/roster.ts`, `src/community.ts` (Skool, só com token, `SKOOL_GROUPS` vazio na cópia) nem profilei o webhook `POST /meta` por evento nem o pico de comentário viral. Tabelas `hub_*` ficaram sem dados (só planos, não tempos). Durable Object e R2 analisados só por leitura. Não rodei `npm test` nem `npm run typecheck`.
- "8 s por chamada de modelo" (A17) é premissa.

## 8. Fontes

Arquivos lidos: `CLAUDE.md`, `docs/produto/relatorios/01-inventario.md`, `docs/produto/relatorios/04-plataformas.md` (limites e preços Cloudflare, acessados em 15/12/2026), `C:/Users/forti/.claude/skills/ponytail-audit/SKILL.md`, `schema.sql`, `migrations/*.sql` (índices, `hub_*`, `inbox.sql`, `mkey.sql`), `src/index.ts`, `setter.ts`, `sync.ts`, `comment_sync.ts`, `broadcast.ts`, `profiles.ts`, `moves.ts`, `db.ts`, `autonomy.ts`, `health.ts`, `home.ts`, `contacts.ts`, `dashboard.ts` (trechos), `live.ts`, `flows.ts` (`runDueFlows`, `resumeInbound`), `comments.ts` (`drainComments`, `tellBacklog`, `lockNextPost`), `settings.ts`, `hub/engine.ts`, `hub/refresh.ts`, `hub/analytics.ts`, `hub/publish.ts`, `hub/insights.ts`, `hub/media.ts`, `hub/ui/home.ts` (trechos), `test/d1shim.ts`, `test/query_plans.test.ts`, `wrangler.jsonc`. Sem fontes web nesta tarefa; os limites vêm do relatório 04.
