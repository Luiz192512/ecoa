# Spike F0: D1 sobre o SQLite de um Durable Object

Protótipo descartável que responde às 8 perguntas da validação F0 do relatório 05. Resultado e análise em `docs/produto/f0-validacao-adaptador-do.md`. Só roda local: nunca faça deploy deste Worker.

## Arquivos

- `src/adapter.ts`: o adaptador `D1Database` sobre `ctx.storage.sql` (prepare, bind, first, all, run, raw, batch, exec).
- `src/worker.ts`: Worker de entrada mais a classe `Tenant` (Durable Object com SQLite). Cada rota `/t/<objeto>/<op>` é um teste. Importa `src/db.ts`, `src/autonomy.ts` e `src/profiles.ts` do repositório, sem mudança.
- `collect-sql.spike.ts` e `vitest.config.ts`: repetem as chamadas de `test/query_plans.test.ts` e gravam o SQL quente em `out/hot-queries.json`. A extensão `.spike.ts` deixa o arquivo fora do `npm test` da raiz.
- `run.mjs`: aplica o esquema no D1 local, chama todas as rotas, mede no cliente e grava `out/results.json`.

Usa o `wrangler` e o `vitest` da raiz: nada a instalar.

## Como rodar (Git Bash, a partir desta pasta)

```bash
npm run collect          # 1. SQL quente das rotas de test/query_plans.test.ts -> out/hot-queries.json
node run.mjs d1          # 2. schema.sql + migrations/ no D1 LOCAL (servidor parado)
npm run dev              # 3. em outro terminal: wrangler dev --local na porta 8799
node run.mjs             # 4. roda tudo e grava out/results.json; depois pare o passo 3 (Ctrl+C)
```

## Rotas do objeto

| rota | pergunta |
|---|---|
| `POST migrate` (corpo: arquivos) | 1 e 7: esquema e migrations, por arquivo |
| `GET api` | 1: 20 checagens da API (changes, last_row_id, raw, first(col), bind, erros) |
| `GET engine` | 1: funções reais de `src/` rodando no objeto |
| `GET rollback`, `GET ddl` | 2: batch com falha, `storage.transaction`, DDL dentro e fora de `transactionSync` |
| `POST plans` (e `/d1/plans` no Worker) | 3: `EXPLAIN QUERY PLAN` no objeto e no D1 local |
| `GET loop?n=` | 4: n consultas num único request |
| `GET als?tag=&wait=` | 5: `AsyncLocalStorage` com `await` no meio |
| `GET counter` | 6: variável de módulo vista por objetos diferentes |
| `GET reads?n=`, `GET bulk?n=` | 7: leituras por chave e inserção em lote |
| `GET alarm?ms=&times=`, `GET alarm-log` | 8: alarme que se reagenda |
| `POST sql` | sonda crua de `ctx.storage.sql.exec`, sem adaptador |

`out/` e `.wrangler/` ficam fora do git (`.gitignore`).
