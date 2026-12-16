# Relatório da execução da fase F1 (desempenho em dono único)

Data: 16/12/2026. Branch `luiz/f1-desempenho`, a partir de `luiz/ultima-resposta`. Rodada executada em sessão assistida (a tarefa agendada das 02:35 disparou mas não deixou branch nem commits). Nada foi implantado.

## Feito

| # | Item | Commit |
|---|---|---|
| 1 | A3: `cron_fail:<passo>` só grava na falha e na recuperação | `8522613` |
| 2 | A1: `refreshProfiles` em duas consultas por índice | `6f7cd1a` |
| 3 | Migration `migrations/perf_1_indexes.sql` (A5 e A16) | `0a43aaf` |
| 4 | A4 parcial: falhas do cron lidas uma vez por execução | `2da4a85` |
| 5 | S1: `samePassword` rejeita senha esperada vazia ou não definida | `67f9b69` |
| 6 | Lab Notes do `CLAUDE.md` | `f0e4d97` |
| 7 | Correções da revisão: faixa de chave no lugar de LIKE (B1), consulta de vencidos pulada quando não há espaço (B4) | `e79a68c` |

Índices criados: `leads_unprofiled` (parcial), `leads_by_profile`, `leads_by_created`, `flow_sends_by_created`, `flow_starts_by_created`, `clicks_by_lead`, `leads_flagged` (parcial), `comments_failed` e `drafts_failed` (parciais em `status='failed'`). Cada um foi conferido com `EXPLAIN QUERY PLAN` em `test/query_plans.test.ts`.

## Medição do cron ocioso (shim local, bancos sintéticos da auditoria)

| Leads | Consultas antes | depois | Escritas em `settings` antes | depois |
|---|---|---|---|---|
| 1 mil e 20 mil | 84 | 67 | 21 | 2 |
| 200 mil | 91 (relatório 02) | 74 | 21 (relatório 02) | 2 |

O "antes" a 200 mil usa os números do relatório 02, não foi rodado de novo. A consulta de perfis a 200 mil leads caiu de cerca de 151 ms para cerca de 0,14 ms cada uma das duas novas, numa amostra local única. Os 14 índices e consultas acima foram medidos em SQLite local, não em D1 remoto. Depois do commit `e79a68c` a suíte tem 651 testes em 59 arquivos, todos passando, e o typecheck está limpo.

## Adiado

- **A4 completo** (leitura única de `settings` com write-through): os 18 `getSetting` avulsos estão em cerca de 15 arquivos, acima do limite de 8 arquivos que a rodada fixou. Continuam 18 leituras avulsas.
- Fora de escopo desde o início: A2 (coluna `needs_reply_since`), rollups, A6 a A20, multi-tenant. A consulta "top automações" da Home continua lendo todos os envios.

## Revisão independente (Opus, só leitura)

Veredito: **APROVADO COM RESSALVAS**. Sem achados críticos nem altos. Achados:

- **M1 (média):** o `refreshProfiles` atendia primeiro todos os leads nunca consultados e só depois os vencidos, o que podia deixar leads ativos com foto vencida num post viral ou numa importação. Você decidiu reservar parte do lote: um quarto de cada lote (10 de 40, 2 de 10 no Unified login) vai para os vencidos mais antigos, e a sobra de um lado vai para o outro. Corrigido no commit seguinte a este relatório, com dois testes novos (inundação de leads novos e troca de sobra); 652 testes passando.
- **B1 e B4:** corrigidos em `e79a68c`.
- **B2 (baixa):** se duas execuções do cron se sobrepõem, um sucesso pode não zerar o contador de falhas até a execução seguinte. Aceito e anotado.
- **B3 (baixa):** são 4 índices novos em `leads`, e o D1 cobra escrita de índice como linha escrita. Medir as linhas escritas por dia antes e depois do deploy.
- **Cosmético:** `authorized` em `src/admin.ts` ainda declara `password: string`.

## Verificações feitas depois da revisão

- **Migration no motor D1 local (workerd, via `wrangler d1 execute --local`):** o schema e as 30 migrations rodaram em ordem sem erro, os 9 índices foram criados e reaplicar `perf_1_indexes.sql` não dá erro. Esse motor escolheu um plano diferente do `node:sqlite` dos testes: para "nunca consultados" usou `leads_by_profile` com ordenação temporária em vez do índice parcial. Corrigi: `leads_by_profile` agora é parcial (`WHERE profile_at IS NOT NULL`) e o plano passou a `SCAN leads USING INDEX leads_unprofiled` (sem ordenação temporária) para os novos e `SEARCH ... leads_by_profile` para os vencidos. Os planos de `comments_failed` e `drafts_failed` (índices de cobertura) conferiram. O teste de plano agora exige esses índices. Continua sem teste em D1 remoto, que tem estatísticas próprias.
- **`REVIEW_PASSWORD` em produção:** `wrangler secret list` (só nomes) mostra 10 secrets e NÃO inclui `REVIEW_PASSWORD`. Ou seja, o bug do S1 estava ativo em produção: o bloqueio de 10 tentativas na autenticação básica não funcionava. A correção só vale depois do deploy desta branch.

## O que você precisa fazer

1. Aplicar `migrations/perf_1_indexes.sql` e fazer o deploy quando decidir (`npm run update`). Nada foi aplicado em remoto; a migration roda antes do código, e o código antigo continua funcionando com os índices.
2. Revisar a branch e abrir o pull request quando quiser. Nada foi mesclado.

## Não verificado

Planos de consulta e latência em D1 remoto; planos das outras consultas sobre `leads` depois do novo índice `leads_by_created` (só as consultas quentes têm teste); os números de produção.

## Segunda rodada (branch `luiz/f1-restante`, 16/12/2026)

Decisões registradas: 1 cliente = 1 motor de DM; a Enz paga a IA com teto por plano e BYOK como opção; o app Meta atual vira o de produção.

**A4 completo** (`bdef967`): o `scheduled()` cria um instantâneo `Settings` (`src/settings.ts`) com um único `SELECT` das chaves fixas, passado como parâmetro opcional aos passos, com gravação direta no D1 e depois no instantâneo. Se a leitura falhar, cada passo lê sozinho. Sem estado de módulo novo. Cron ocioso conectado (shim local): 61 para 39 instruções preparadas, `getSetting` avulsos de 18 para 0, `leadsNeedingDraft` de 3 chamadas para 1.

**Parte barata do A2** (`3102ad9`): o `checkHealth` reaproveita a lista de leads esperando rascunho que o `tick` já calculou (espera de até 30 s; se passar, consulta sozinho). Sem coluna nova: `needs_reply_since` continua para uma rodada futura.

**Revisão independente (Opus): APROVADO COM RESSALVAS.** Corrigidos: A1, o alerta "leads esperando a IA" podia disparar à toa quando a sincronização recuperava DMs antigas (`5dca658`, e depois só conta como respondido quem recebeu rascunho de fato, assim o alerta de IA quebrada, sem chave de API, continua valendo); A2, falha da leitura única agora vai para `errors` (`f02a563`); A3, chave fora do instantâneo vai ao D1 e há teste que trava as listas de `login` e `ensurePage` (`21345f3`); nota sobre `webhook_at` e `ig_token` no instantâneo (`8c49cc7`). 675 testes em 62 arquivos passando, typecheck limpo.

**Adiado:** leituras avulsas no caminho de resposta da IA e do Hub (`setter.ts` envio, `learn.ts`, `friendHandles`, `click_key`, `hub/accounts.ts`) e as leituras em SQL puro do `comments.ts`, que outros caminhos gravam e que um instantâneo deixaria velhas num post viral. Coluna `needs_reply_since` do A2.

**Não verificado:** o plano de consulta do instantâneo em D1 remoto e a duração real do `tick` em produção. Nada desta rodada foi implantado.

## F0: validação do adaptador de Durable Object

Relatório: `docs/produto/f0-validacao-adaptador-do.md`; protótipo em `docs/produto/spikes/do-adapter/`. Decisão: a opção 3b do relatório 05 continua de pé. Confirmado no `wrangler dev --local`: esquema e migrations aplicam sem alteração (33 tabelas), `batch` atômico, planos de consulta idênticos, `AsyncLocalStorage` isolado por objeto, alarme como cron. Ajustes que o plano não previa: migrations que terminam em comentário falham depois de aplicar tudo (executor do F3 roda cada arquivo dentro de transação junto com o registro), prefixo `D1_ERROR` ausente (afeta `DB_BLIP`), `meta.changes` precisa vir de `changes()`, e o estado de módulo é compartilhado entre objetos no mesmo isolate. Só local: produção não foi provada.
