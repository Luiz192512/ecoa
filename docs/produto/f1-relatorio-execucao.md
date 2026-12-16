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
