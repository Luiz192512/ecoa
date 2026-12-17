# F0: validação do adaptador D1 sobre o SQLite do Durable Object

Protótipo em `docs/produto/spikes/do-adapter/` (caminhos `src/adapter.ts`, `src/worker.ts` e `out/` abaixo são dessa pasta). Rodou no workerd local (`wrangler dev --local`, wrangler 4.154.0, `nodejs_compat`), Windows 11, em 16/12/2026, sobre o commit `572caee` sem alterações locais em `src/` e `test/` na coleta. Números de `out/results-run4.json` a `run6.json` (`node run.mjs`, três rodadas).

## Resumo

1. O adaptador (`src/adapter.ts`, 108 linhas) aplica `schema.sql` e as 31 migrations sem mudar nenhuma, e as funções reais de `src/db.ts`, `src/autonomy.ts` e `src/profiles.ts` rodam nele sem mudança.
2. Com `ctx.storage.sql.exec` cru, 4 migrations falham por terminarem em comentário, e falham **depois** de aplicar tudo; o adaptador corta esse final.
3. `batch` atômico via `transactionSync`: rollback provado. Os 81 comandos quentes têm planos idênticos no objeto, no D1 local e no `node:sqlite` da suíte.
4. Não há limite de contagem de consultas no local: 1.000.000 consultas num request completaram. O teto real passa a ser CPU e duração (produção NÃO VERIFICADA).
5. Dois objetos dividem o isolate e a variável de módulo (confirmado no local); `AsyncLocalStorage` separa o contexto corretamente.
6. Alarmes disparam e se reagendam com 19 a 26 ms de atraso. Decisão: a 3b continua de pé.

## Uso real da API do D1 em `src/`

Contado com `grep` em `src/`: 421 `.prepare(` (o relatório 05 contou 418), 34 `.batch(`, 0 `.exec(` de D1, 0 `.raw(`, 15 `.meta.changes`, 0 `last_row_id`. Resultados de `batch` lidos por posição em `src/db.ts:127`, `src/hub/publish.ts:405` e `src/hub/ui/calendar.ts:282`. Parâmetros numerados (`?1`, repetidos), `RETURNING` e gatilhos (`migrations/inbox.sql:10,15`). `DB_BLIP` (`src/health.ts:46`) decide novas tentativas pelo texto `D1_ERROR`. O adaptador cobre isso e também `first(col)`, `raw()`, `last_row_id` e `exec`; ficam de fora `withSession` e `dump`, que `src/` não usa.

## Resultados

| # | Pergunta | Resultado | Evidência |
|---|---|---|---|
| 1 | Adaptador aplica esquema e migrations sem alterações? | **Confirmado, com ajuste no adaptador** | 32 de 32 arquivos, 33 tabelas, igual ao D1 local (`wrangler d1 execute DB --local`: `"n": 33`). Sem o ajuste: `autonomy.sql`, `flows.sql`, `groups.sql`, `media.sql` dão `SQL code did not contain a statement.` (primeira rodada). `api`: 20 de 20 checagens (`worker.ts:174`). `engine`: 11 passos reais sem erro (`worker.ts:270`) |
| 2 | Atomicidade de `batch` | **Confirmado** | `rollback` (`worker.ts:236`): batch de 3 com choque de chave no 2º dá `D1_ERROR: UNIQUE constraint failed...` e 0 linhas; `storage.transaction` com `await` e `throw` dá 0 linhas; batch bom dá 2 |
| 3 | Mesmos índices? | **Confirmado no local** | 81 comandos: 81 iguais objeto x D1 local, 81 iguais objeto x `node:sqlite` 3.52.0, 0 erros; 9 de 9 expectativas de `test/query_plans.test.ts:63-121` batem no objeto |
| 4 | Limite de consultas por invocação | **Parcial** (sem limite de contagem no local; produção NÃO VERIFICADA) | `loop?n=1000000`: `done: 1000000`, 45,3 a 56,7 s medidos dentro do objeto |
| 5 | `AsyncLocalStorage` em DO | **Confirmado no local** | 5 requisições concorrentes em 2 objetos (esperas de 10 a 300 ms, `setTimeout`, consulta e `scheduler.wait`): `before` e `after` iguais ao enviado em 5 de 5, nas três rodadas (`alsOk: true`) |
| 6 | Estado de módulo entre objetos | **Confirmado: é compartilhado** (no local) | contador nos objetos A, B, A, C, B: 6, 7, 8, 9, 10, mesmo `isolate` |
| 7 | Custo | **Medido** (tabela abaixo) | `cost`, `migrate`, `loop` em `out/results-run*.json` |
| 8 | Alarme como cron | **Confirmado no local** | alarme a 2 s que se reagenda 2 vezes: 3 disparos, atraso de 19 a 26 ms; cada disparo roda `engine.leadsNeedingDraft` pelo adaptador (`worker.ts:160`) |

### Detalhes da pergunta 1

- **Comentário no fim do arquivo.** `ctx.storage.sql.exec("SELECT 1 AS a; -- trailing comment")` dá erro; com comentário no início, funciona (sonda `rawProbes`). As 4 migrations terminam com `; -- comentário`, e os comandos antes do erro ficam aplicados (`pragma_table_info` mostrou `paused_reason`, `members`, `sender`, `unsent_at` e `quick_replies` depois da falha). Um executor ingênuo marcaria a migration como falha e, ao repetir, tomaria `duplicate column`. O adaptador remove o final só de comentário (`adapter.ts:100`).
- **Prefixo de erro.** O D1 local responde `D1_ERROR: UNIQUE constraint failed: settings.key: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_PRIMARYKEY)`. O objeto cru não tem o prefixo. O adaptador o acrescenta (`adapter.ts:9`) e produz o mesmo formato. Sem isso, `DB_BLIP` muda de comportamento em `src/comments.ts:336` e `src/flows.ts:557,644` (linhas de hoje; outro agente edita `src/`).
- **`meta.changes`.** O cursor só expõe `rowsWritten`, que conta índices e gatilhos: o INSERT de um lead deu `rows_written: 8, changes: 1`, e o de uma mensagem com gatilho, `11` e `1`. O adaptador lê `changes()` e `last_insert_rowid()` logo após drenar o cursor (`adapter.ts:38`), e as checagens de INSERT OR IGNORE, UPDATE sem linha e SELECT depois de escrita dão 0.
- **Recusados pelo objeto:** `BEGIN` (a mensagem manda usar `transaction()` ou `transactionSync()`), `CREATE TEMP TABLE` (`SQLITE_AUTH`, como o D1 segundo `CLAUDE.md`) e `sqlite_version()`. Funcionam `json_each`, `strftime`, `pragma_table_info`, `ANALYZE` e gatilhos.
- **Motor real:** `recordInbound` deduplicou por `mid` e `recordEcho` desestruturou o batch com `RETURNING`.

### Detalhes da pergunta 2

`batch` usa `storage.transactionSync` (`adapter.ts:87`); como os comandos são síncronos, dois batches não se intercalam. Para DDL (`worker.ts:79`), `CREATE TABLE x; CREATE TABLE x; CREATE TABLE y` deixa `x` criada fora de transação e nada dentro de `transactionSync`: cada migration e seu registro em `_fewchat_migrations` podem ser atômicos.

### Detalhes da pergunta 3

O SQL veio de `collect-sql.spike.ts`, que repete as chamadas de `test/query_plans.test.ts` (13 grupos, 75 comandos distintos), somado aos 18 do `engine` (81 distintos no total). Os dois motores recusam `EXPLAIN` com parâmetro sem valor (`Wrong number of parameter bindings`), então todos recebem `NULL`, como o `node:sqlite` faz. Ressalva: o D1 local do Miniflare recusa `sqlite_version()` com a mesma mensagem de autorizador do objeto, sinal de que é o mesmo SQLite do workerd. A comparação prova paridade com os testes, não com o D1 de produção.

### Pergunta 7: custo (tempo no cliente, mediana de 5; três rodadas)

| Medida | Rodada 4 | Rodada 5 | Rodada 6 |
|---|---|---|---|
| Sobrecarga HTTP (`reads?n=0`) | 16,7 ms | 10,9 ms | 14,9 ms |
| Esquema + 31 migrations, objeto novo (5 objetos) | 259 a 508,8 ms | 71,1 a 167,7 ms | 73,1 a 144,5 ms |
| Mesmo, medido dentro do objeto | 110 a 154 ms | 35 a 43 ms | 24 a 41 ms |
| 1.000 consultas simples, 1 por vez (`loop`), dentro / cliente | 87 / 733,5 ms | 34 / 148,9 ms | 41 / 199,6 ms |
| 1.000 leituras por chave em `leads` | 434,9 ms | 204,7 ms | 316,2 ms |
| Batch de 1.000 INSERT em `leads` | 1.584,5 ms | 384,8 ms | 583 ms |
| 100.000 consultas, dentro do objeto | 6.550 ms | 4.373 ms | 5.070 ms |

A variação de até 4 vezes entre rodadas coincide com o outro agente usando a máquina; essa causa é NÃO VERIFICADA. A diferença entre o tempo interno e o do cliente no `loop` de 1.000 (por exemplo 34 contra 148,9 ms) não foi explicada (NÃO VERIFICADO).

## Riscos novos para o plano

1. **Migrations aplicadas pela metade.** O `exec` do objeto executa até o erro e para, e 4 arquivos atuais terminam do jeito que dispara o erro. O executor de F3 precisa cortar o final só de comentário, aplicar cada arquivo em `transactionSync` junto com o registro em `_fewchat_migrations` e ter um teste que passe todo arquivo de `migrations/` por ele. Migration nova com `/* */` no final quebra o atalho do adaptador (marcado no código).
2. **Semântica de erro.** O adaptador precisa imitar o prefixo `D1_ERROR`, senão as novas tentativas de `comments.ts` e `flows.ts` mudam em silêncio.
3. **Estado de módulo compartilhado.** No local, objetos diferentes leram e escreveram a mesma variável de módulo. M1 do relatório 05 e S3 do relatório 06 deixam de ser hipótese: o contexto por execução é obrigatório antes do primeiro segundo Cliente.
4. **Sem o "disjuntor" das 1.000 consultas.** Um laço que hoje parava no limite do D1 agora consome CPU e duração do objeto, e o objeto atende um Cliente por vez. Cada passo do alarme precisa de orçamento de tempo próprio.
5. **Escrita em massa custa.** De 385 a 1.585 ms por 1.000 linhas no local. A importação do Cliente 1 (relatório 05, seção 10, passo 3) deve ir em lotes pequenos, fora do caminho de webhooks.
6. **Uma consulta extra por escrita** (`changes()`), de custo não medido à parte.

## O que muda no relatório 05

- **5.1, Banco:** confirmado; 421 `.prepare(`; o seam inclui prefixo `D1_ERROR` e `changes()`.
- **3, Consequências** (muro de 1.000 consultas): sem limite de contagem no local; o limite a planejar é CPU e duração.
- **5.1, Contexto do Cliente:** isolate compartilhado confirmado no local; `AsyncLocalStorage` funciona no objeto.
- **5.10, Migrations:** risco 1 e aplicação atômica por arquivo.
- **13, Lacunas:** sai `AsyncLocalStorage`; isolate compartilhado fica parcial (local sim, produção não).

## Continua NÃO VERIFICADO

- Tudo em produção: limite de CPU por request e por alarme do objeto, cobrança de duração, desempenho no hardware da Cloudflare, objeto frio com banco grande, os 10 GB.
- Como a produção distribui objetos em isolates (o local prova que pode haver compartilhamento, não com que frequência).
- `AsyncLocalStorage` através de chamadas RPC (`stub.metodo()`): só testei `fetch`.
- Planos no D1 e no SQLite do objeto de produção; planos depois de `ANALYZE` ou `PRAGMA optimize` com dados reais (os dois comandos são aceitos no objeto); versão do SQLite do objeto (`sqlite_version()` recusada).
- Semântica de nova tentativa do alarme quando ele falha; alarme sob carga.
- Batch maior que 1.000 comandos em `transactionSync`; limite de `blockConcurrencyWhile`.
- Se o `exec` do D1 é transacional (o adaptador não depende disso).
- O resto de `src/` dentro do objeto: rodaram `db.ts`, `autonomy.ts`, `profiles.ts` e, por importação, `meta.ts`. `src/index.ts` inteiro não foi empacotado no objeto, e só 81 comandos passaram por `EXPLAIN`.
- Recuperação a um ponto no tempo do objeto.

## Decisão

**A opção 3b continua de pé.** O que o relatório 05 supunha sobre o banco se confirmou no motor real: a interface usada por `src/` cabe em um adaptador de 108 linhas, o esquema entra sem mudança, `batch` mantém a atomicidade, e os planos das consultas quentes não mudam. Os três ajustes encontrados (final de comentário nas migrations, prefixo `D1_ERROR`, `changes()`) ficam todos no adaptador e no executor de migrations, sem tocar em `src/`. O risco que sobe de patamar é o estado de módulo compartilhado entre objetos, que já era trabalho previsto em F1 e agora tem prova local de que é obrigatório. O que falta provar depende de produção (CPU, isolates, alarmes), e um objeto de teste numa conta de desenvolvimento, autorizado pelo dono, é o próximo passo natural antes de F3.
