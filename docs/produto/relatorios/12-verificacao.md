# Relatório 12: verificação independente do pacote `docs/produto/`

Data: 15/12/2026. Somente leitura. Skill: `verification-before-completion` (cada afirmação vem de comando ou leitura desta sessão).

## Resumo

Primeira rodada: dos 16 achados de desempenho conferidos, 14 confirmados e 2 parciais, nenhum refutado; as contas do 05 (seção 8) e do 08 (seção 4.2) batem; git, travessões e segredos limpos; 11 ressalvas de redação e marcação. Segunda rodada (seção própria): as 11 correções foram aplicadas e conferidas. Sobram duas menções antigas a "42 a 61 dias".

## Verificações

1. **Achados dos relatórios 02 e 03 (16 conferidos, por severidade).** Reli cada `caminho:linha` e, para o 02, os resultados brutos que o agente deixou em `scratchpad/perf/out-*.json` (fora do repositório).
   - A1 (crítica): **confirmado**. `src/profiles.ts:27-31` tem `(profile_at IS NULL OR profile_at < ?1) ... ORDER BY COALESCE(last_at, created_at) DESC LIMIT ?2`; o JSON guarda o plano `SCAN leads USING INDEX leads_by_recent` com 0 linhas. Tempo salvo a 200 mil leads: 32,7 ms (o relatório diz 34 a 57 ms; diferença pequena entre execuções). A conta "63% do custo ocioso" confere: 200.000 / 317.101 = 63,1%.
   - A2 (crítica): **confirmado**. `src/db.ts:187-224`, `src/setter.ts:331` e `src/health.ts:88-93` conferem. Três chamadas por minuto valem com a IA desligada (1 em `tick`, 2 em `waitingLeads`); com a IA ligada são duas (`src/health.ts:91` reaproveita). O JSON mostra "2x" e "1x" das duas formas de SQL.
   - A3 (alta): **confirmado**. `src/health.ts:102-106` grava `"0"` em todo sucesso; contei 19 `cronStep` em `src/index.ts:446-466`. JSON: 21 upserts em `settings` por tick. 19 × 1.440 = 27.360 por dia; 21 × 1.440 = 30.240.
   - A4 (crítica SaaS): **confirmado**. JSON: 84 consultas (1 mil e 20 mil leads) e 91 (200 mil) com IA desligada, 83 e 90 com IA ligada; 18 `getSetting` avulsos. `src/index.ts:457,459,460` leem `ig_token` à parte. Limite de 1.000 por invocação e 50 no Free está em `04-plataformas.md:87`. 1.000 / 91 = 10,99.
   - A5 (alta): **confirmado**. `src/home.ts:89-107` (`fresh` e `reach`) confere; JSON a 200 mil: Home 7 d 712 ms, "tudo" 6.878 ms.
   - A6 (alta): **confirmado**. `src/dashboard.ts:112-114` tem `COUNT(DISTINCT m.subscriber_id)`; `:145` e `:148-155` montam `stageRows` via `IN (SELECT subscriber_id FROM messages ...)`. JSON: IA "tudo" 5.612 ms. A equivalência 13.582 = 13.582 não refiz.
   - A7 (alta): **confirmado**. `src/dashboard.ts:276-303` (filtros `unread` e `needsYou` dentro do `WHERE` sobre `leads_by_recent`); JSON: "Precisam de você" 571,6 ms, "Não lidas" 77,9 ms, carga cheia 38,5 ms.
   - A8 (alta): **confirmado**. `src/live.ts:43` e `src/index.ts:408` usam `idFromName("inbox")`.
   - A9 (alta): **parcial**. Constantes confirmadas em `src/hub/publish.ts:24-25,29` e a desistência em `:116`. 3.000 / 10 = 300 min = 5 h confere. O limiar de 375 (25 × 15) é inferência correta pelo código (o relógio começa no primeiro "pending" e a fila de polling é de 25 por minuto), mas não foi medido.
   - W1 (média): **parcial**. O conteúdo confere (`legalPage` devolve só `Content-Type`; `secured` em `src/index.ts:307-314` só atua em `/admin` e `/login`), mas a linha citada `src/pages.ts:41-44` está errada: o `return` é `src/pages.ts:39` e a função vai de 33 a 40.
   - W2: **confirmado**. `src/theme.ts` tem 45.419 bytes (`wc -c`).
   - W3: **confirmado**. `src/admin_flows.ts:810` serve `editor.js` com `Cache-Control: no-cache`.
   - W4: **confirmado**. `src/admin_flows.ts:511`: `SELECT * FROM triggers WHERE deleted_at IS NULL`, sem `LIMIT`.
   - W5: **confirmado**. `src/dashboard.ts:578`: `ws.onclose=function(){ws=null;setTimeout(sock,2000)}`, sem `onerror` nem teto.
   - W6: **confirmado**. `src/dashboard.ts:557`: stamp `MAX(id)` global de `messages` e `drafts`.
   - W9: **confirmado**. `src/session.ts:66`: branco sobre `#0095f6`; recalculei a luminância relativa (0,2814) e o contraste dá 3,17:1.

2. **Coerência do plano.** A reversão da decisão D1 está explícita (`plano-produto.md:45`), cita `docs/hub/plan.md:54` (conferido: "DM automation on ONE Instagram account only"), D4 em `plan.md:60` e as suposições de dono único em `plan.md:42-50` (conferidos). `plan.md:171` confirma que nenhuma postagem real foi feita. Não achei contradição com o `CLAUDE.md`: "App Review não é necessário" lá vale para conta própria, e o plano só o exige para vender a terceiros. Divergências da seção 3: as cinco resoluções são coerentes. Conferi a do `wrangler.jsonc`: `git check-ignore` aponta `.gitignore:10`, o arquivo não está no índice e não tem chaves com nome de segredo, token, senha ou key (só nomes de chave foram lidos). Falta registrar uma divergência: o relatório 02 (A18 e pergunta 1) e o 04 (`04-plataformas.md:96`) recomendam "D1 por cliente", e o plano adota DO SQLite do 05 sem dizer que isso supera a recomendação do 02. O relatório 05 ainda lista "Segredo exposto em `wrangler.jsonc`" (`05-arquitetura-multitenant.md:308`) sem nota de correção.

3. **Números e contas.**
   - Relatório 05, seção 8, refeito item a item. Pequeno: 0,0687 + 0,933 + 0,0009 + 0,0075 + 0,352 + 0,0151 + 0,0002 + 0,0185 + 0,05 = **1,446**; depois de A1 e A3: **0,582**. Médio: **3,572** e **1,887**. Grande: 13,699 + 6,107 + 0,182 + 0,069 + 1,626 + 0,139 + 0,048 + 0,925 + 0,05 = **22,845**; depois: **13,384**. Confere com 1,45 / 3,57 / 22,85 e 0,58 / 1,89 / 13,38. Observação: a duração usa 0,128 GB por 128 MB (deveria ser 0,125); com 0,125 a duração cai 2,3% e os totais "hoje" ficam 1,44 / 3,56 / 22,81 (1 a 4 centavos a menos), sem efeito nas margens do 08.
   - Relatório 08, seção 4.2, Pro R$ 119: 19,64 (3,57 × 5,50) + 33,00 (6 × 5,50) + 8,33 (7%) = 60,97; margem 58,03 / 119 = **48,8%**. Típico: 19,64 + 13,20 + 8,33 = 41,17; **65,4%**. Confere. Também conferi Agência (45,7% e 62,3%), Pro anual (39,8%), Agência anual (40,4%), Inicial (76,7%), Fundador (40,3% e 57,0%), teste grátis (3,72 + 5,50 = 9,22) e equilíbrio (1.500 / 70 = 21,4).
   - Relatório 02, seção 5.1: 1.000 + 200 + 360 + 30 = 1.590; 20.000 + 4.000 + 7.200 + 545 = 31.745; 200.000 + 40.000 + 72.000 + 5.101 = 317.101. Custo da seção 6 item 7 (1,1 / 2,4 / 14,7) confere.
   - Contagens citadas no plano: 418 `.prepare(` em `src/`, `test/d1shim.ts` com 53 linhas, 23 `CREATE TABLE` em `schema.sql`, 8 tabelas `hub_*` (2 + 4 + 2), 8 `let` de módulo (7 em `src/meta.ts`, 1 em `src/sync.ts:70`), 31 inserções e 16 remoções em `git diff --stat upstream/main...HEAD` nos três arquivos do motor. Todas conferem. `npx vitest run`: 58 arquivos, **638 testes passaram**.
   - Prazo: as fases do relatório 05 somam 1+5+8+10+3+10+5 = **42** e 2+5+10+15+5+15+8 = **60**, não 61 (F7 é "P de engenharia", sem número). O plano repete "42 a 61".
   - Limites e prazos da Meta (3 envios simultâneos, 15 em 30 dias, "dentro de uma semana", 2 a 6 semanas como estimativa) estão em `04-plataformas.md:15,25,116`.

4. **Afirmações sem a marca dos relatórios.**
   - `plano-produto.md:9`: os custos por cliente aparecem sem marca, mas dependem de premissas NÃO VERIFICADAS (128 MB, 5 s por alarme, 1 s por webhook; `05-arquitetura-multitenant.md:300`, `08-preco-oferta-landing.md:192`).
   - `plano-produto.md:43`: "a serialização de um banco único" é dada como fato; o relatório 02 marca "uma consulta por vez por banco" como premissa NÃO VERIFICADA (`02-desempenho-backend-d1.md:48,106`).
   - `plano-produto.md:11`: "três rotinas varrem a tabela `leads` inteira"; o 02 diz "inteira ou quase" e, pelo código, só `refreshProfiles` percorre tudo; `refreshMoves` lê 30 dias e `leadsNeedingDraft` a janela de 24 h.
   - `plano-produto.md:13` e a tabela da linha 96: "margem de 46% a 77%" vale só para o mensal; com o anual a faixa é 39,8% a 76,7% (a linha 99 avisa só o Pro anual; a Agência anual, 40,4%, também fica fora da faixa).
   - Ponto positivo: ManyChat, taxas de pagamento, Business Verification, teto de testadores, binding dinâmico e `AsyncLocalStorage` mantêm a marca.

5. **Git.** `git status --porcelain` é idêntico à linha de base (`?? baseline-test.log`, `?? npm-ci.log`, `?? posts-semana/`, `?? prompts/`), também depois de rodar os testes. `git show --name-only HEAD`: 11 arquivos, 0 fora de `docs/produto/`. Nenhum ramo remoto contém `b751c74` e o ramo não tem upstream: sem push.

6. **Travessão e meia-risca.** Grep com `[\x{2013}\x{2014}]` em `docs/produto`: 0 ocorrências.

7. **Segredos.** Busca por `EAA`, `EAG`, `IGAA`, `sk-`, `Bearer `, `ADMIN_PASSWORD=` ou `REVIEW_PASSWORD=` com valor, sequências hexadecimais de 32 ou mais, números de 9 ou mais dígitos, e-mails e `senha|token|secret: valor`. Achados: só o identificador da pasta temporária em `02-desempenho-backend-d1.md:22` e o id público de um artigo de ajuda do ManyChat em `08-preco-oferta-landing.md:206`. Nenhum segredo, token ou ID de conta. O caminho temporário expõe o nome de usuário do Windows: baixo risco.

## Segunda rodada (correções do orquestrador)

Reli só os pontos corrigidos. Situação de cada item da primeira lista:

1. Custos marcados como estimativa com premissas NÃO VERIFICADAS (`plano-produto.md:9`): **corrigido**.
2. "Serialização de um banco único" marcada como premissa (`plano-produto.md:43`): **corrigido**.
3. "Inteira ou uma fatia grande", só `refreshProfiles` toda (`plano-produto.md:11`): **corrigido**.
4. Faixa mensal e anual (`plano-produto.md:13`) e as duas margens anuais (Pro 39,8%, Agência 40,4%) na seção 6: **corrigido**.
5. Total de 42 a 60 em `plano-produto.md:14,72` e `05-arquitetura-multitenant.md:242`: **corrigido**. Residual: `05-arquitetura-multitenant.md:51` (tabela de opções) e `08-preco-oferta-landing.md:22` ainda dizem "42 a 61 dias".
6. A2 "até 3 vezes" com 2 chamadas completas (IA ligada) e 1 (IA desligada) (`plano-produto.md:26`): **corrigido**; confere com o código e com o JSON medido.
7. Divergência "D1 por cliente" registrada, com a inferência do adaptador a validar em F0: **corrigido**.
8. Nota de segredo falso em `05-arquitetura-multitenant.md:308`: **corrigido**.
9. W1 agora `src/pages.ts:33-40` (`03-desempenho-web.md:20`): **corrigido**.
10. 0,125 GB: **corrigido como nota** (`05-arquitetura-multitenant.md:309`, totais 1,44 / 3,56 / 22,81); a tabela da seção 8 segue com 0,128. Aceitável: a nota está ao lado e o plano cita a diferença.
11. Esforço de A5 e A6 "M a G (rollup incluído)" (`plano-produto.md:28`): **corrigido**.

Checagens repetidas: travessão e meia-risca em `docs/produto` com `[\x{2013}\x{2014}]`, 0 ocorrências. `git status --porcelain`: a linha de base mais `M` em `plano-produto.md`, `03-desempenho-web.md`, `05-arquitetura-multitenant.md` e `??` neste relatório, todos em `docs/produto/`. HEAD continua `b751c74`, sem commit novo e sem push. As correções ainda não estão commitadas.

## Veredito final

**APROVADO COM RESSALVAS.** As 11 correções foram aplicadas e conferidas. Restam só duas menções antigas ao prazo, que não mudam nenhuma decisão.

## O que corrigir

1. `05-arquitetura-multitenant.md:51`: trocar "42 a 61 dias" por "42 a 60 dias".
2. `08-preco-oferta-landing.md:22`: trocar "42 a 61 dias" por "42 a 60 dias".

## Lacunas e não verificado

- Medições do 02 lidas dos resultados salvos pelo agente, sem reexecutar o perfilador (NÃO VERIFICADO); a base grande tem hoje 4 KB a menos que o citado.
- Medições do 03 (Playwright, Lighthouse, axe, GETs ao vivo) não refeitas; W10 não recalculado.
- Preços web não reconferidos na origem; só conferi que o plano os copia certo.
- A viabilidade de um adaptador D1 sobre o SQLite do Durable Object é inferência do relatório 05 (o `d1shim` roda sobre `node:sqlite`, não sobre o objeto). Não houve protótipo.
- Relatórios 01, 04, 06, 07, 09 e 10 conferidos só nos trechos que o plano usa (S1 em `src/admin.ts:15-18` confirmado: `password.length` sobre `undefined` lança erro antes de `noteFailure`).
- O plano (3.407 palavras) e vários relatórios passam de 1.800 palavras; se o limite valia para eles é NÃO VERIFICADO.
