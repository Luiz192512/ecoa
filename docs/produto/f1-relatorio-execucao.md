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

- **M1 (média), decisão sua:** o `refreshProfiles` agora atende primeiro todos os leads nunca consultados e só depois os vencidos, do `profile_at` mais antigo. Se um post viral ou uma importação criar milhares de leads sem perfil, os leads ativos do Inbox podem ficar horas ou dias com foto vencida (a URL do CDN expira). Opções: reservar parte do lote (por exemplo um quarto) para vencidos, ou uma terceira busca de vencidos com conversa recente. Não alterei, porque muda a prioridade que você conhece melhor.
- **B1 e B4:** corrigidos em `e79a68c`.
- **B2 (baixa):** se duas execuções do cron se sobrepõem, um sucesso pode não zerar o contador de falhas até a execução seguinte. Aceito e anotado.
- **B3 (baixa):** são 4 índices novos em `leads`, e o D1 cobra escrita de índice como linha escrita. Medir as linhas escritas por dia antes e depois do deploy.
- **Cosmético:** `authorized` em `src/admin.ts` ainda declara `password: string`.

## O que você precisa fazer

1. Decidir o M1.
2. Testar `migrations/perf_1_indexes.sql` em um D1 real antes de aplicar (o D1 remoto usa estatísticas próprias e pode escolher outro índice). Aplique por `npm run update` quando decidir. Nada foi aplicado em remoto.
3. Conferir se `REVIEW_PASSWORD` está definido em produção. Com o S1 corrigido o bloqueio de 10 tentativas passa a funcionar mesmo sem ele.
4. Revisar a branch e abrir o pull request quando quiser. Nada foi mesclado.

## Não verificado

Planos de consulta e latência em D1 remoto; planos das outras consultas sobre `leads` depois do novo índice `leads_by_created` (só as consultas quentes têm teste); os números de produção.
