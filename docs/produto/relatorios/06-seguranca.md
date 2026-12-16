# Tarefa 6: revisão de segurança para multi-tenant (somente leitura)

## 1. Perguntas ao dono

1. **`REVIEW_PASSWORD` está cadastrado em produção?** Não abri `.env` e não consultei o Worker. Se não estiver, o achado S1 vale hoje.
2. **Domínio por Cliente.** Será um subdomínio por Cliente ou um domínio único com o Cliente na sessão? Isso muda o cookie (S5), os links `/l/` e `/f/` (S8) e o CSRF (S10).
3. **Acesso da equipe Enz aos consoles dos Clientes (suporte, "entrar como").** Vai existir? Se sim, XSS e auditoria sobem de severidade (S16).
4. **Cliente inadimplente ou suspenso.** Continua gravando DMs recebidas e só para de enviar? Ou para tudo? (A9)
5. **Teto de IA no trial e nos planos**, e se BYOK entra no v1 (A5).
6. **`/manychat` no SaaS.** Recomendo retirar no v1 (S7).

## 2. Resumo

- Hoje o código é sólido para um dono só: assinatura do webhook em tempo constante, SQL parametrizado, busca de mídia presa ao CDN da Meta, `esc()` usado com disciplina, cookie HttpOnly e SameSite=Lax, CSRF por `Sec-Fetch-Site`.
- Achado atual que já vale hoje: o bloqueio após 10 senhas erradas na autenticação básica não funciona quando `REVIEW_PASSWORD` não está definido (S1).
- O que quebra no multi-tenant: estado de módulo que troca o token do chamador (S3), webhook sem filtro por `entry.id` (S4), sessão sem dono e sem Cliente (S5), papéis checados por lista de negação (S6), IA sem teto (A5), um app Meta compartilhado por todos (A4) e o risco de cair em silêncio no banco errado quando o identificador do Cliente é esquecido (A1).

## 3. Achados

### (a) Código atual

| id | sev. | evidência | impacto | recomendação | esforço |
|---|---|---|---|---|---|
| S1 | média hoje; crítica como padrão no SaaS | `src/admin.ts:15-18` (`password.length` sem guarda), `:47-48`; `scripts/setup.mjs:477` (segredo vazio não é enviado, então fica `undefined`); `test/hardening.test.ts:8` usa `""` e esconde o caso | Com `REVIEW_PASSWORD` ausente, `samePassword(pass, undefined)` lança TypeError dentro de `role()`, e `noteFailure` nunca roda. Resultado: tentativas ilimitadas pela autenticação básica (503 no erro, 200 no acerto). Cada tentativa grava em `errors` (`src/index.ts:324`). A senha gerada pelo setup tem cerca de 79 bits (`scripts/setup.mjs:202-205`), o que segura hoje; uma senha trocada à mão, não | `if (!password) return false` no início de `samePassword`, e um teste com `undefined` | P |
| S2 | média | `src/admin.ts:30-39` | Contador por IP com leitura e escrita separadas: rajadas paralelas passam do limite. Linhas `login_fail:<ip>` crescem sem limpeza. Trocar de IP (IPv6) burla o bloqueio | No SaaS: limite por conta e por IP com contador atômico (binding de Rate Limiting ou contador no DO), mais limpeza | M |
| S3 | crítica (SaaS) | `src/meta.ts:22,30,45,94-100`; `:533-535` (troca o token do chamador por `page.token` do módulo); `:567-574` (reenvia com `other`); `:141-162,565` (grava em `store`) | Com dois Clientes no mesmo isolate, a mensagem de A sai pela Página e pelo token de B, e holds e `page_token` são gravados no banco de outro Cliente. Amplia o M1 do relatório 05 | Contexto explícito passado a `graph()` (checado pelo tipo) em vez de depender só de `AsyncLocalStorage`. Mais um teste que falha se aparecer `let` de módulo em `src/` (hoje há 8, incluindo `src/sync.ts:70`) | M |
| S4 | média hoje; crítica (SaaS) | `src/meta.ts:449-457`, `:491-497` (só ignora o próprio remetente); `src/index.ts:64-94` | Qualquer conta inscrita no app grava no banco do dono e dispara fluxos com o token do dono. No SaaS, é o M2 do relatório 05 | Dividir por `entry.id` antes de TODOS os parsers (`parseComments`, `flowSignals`, `parsePostbacks`, `parseParts`, `parseReplies`, `parseMessageUpdates`, `parseReads`), não só antes de `parseWebhook` | M |
| S5 | alta (SaaS) | `src/session.ts:15-16` (mensagem fixa `owner:`, chave global), `src/admin.ts:45` (cookie válido vira `admin`) | Sem usuário e sem Cliente no cookie. Com segredos globais, um cookie valeria em qualquer Cliente | Como em 5.2 do relatório 05: sessão em tabela, Cliente ativo na sessão, membro reconferido a cada requisição, cookie `__Host-` só do host | dentro de F2 |
| S6 | média | `src/admin.ts:181` (padrão `who: Role = "admin"`); `:186`, `:206`; `src/dashboard.ts:798`; `src/index.ts:404` | Checagens do tipo `who === "review"` liberam qualquer papel novo. Exemplo: um papel `viewer` poderia criar e apagar gatilhos (`src/admin.ts:186-202`). Quem chamar sem `who` ganha `admin` | Uma tabela central rota para papel mínimo, negando por padrão, e tirar o valor padrão do parâmetro | M |
| S7 | média | `src/index.ts:369-390` | Uma chave global, comparada com `!==`, sem Cliente. Quem tiver a chave injeta DMs com `subscriber_id` qualquer, e a IA pode responder | Fora do v1. Se ficar: chave por Cliente na URL mais HMAC do corpo | P |
| S8 | média (SaaS) | `src/dashboard.ts:740` (aceita qualquer `https`); `src/links.ts:78,86`; `src/flows.ts:735-741` | Um Cliente mal-intencionado usa o domínio da Ecoa para redirecionar a phishing. Se a Meta bloquear o domínio, caem os links de todos os Clientes | Links com o Cliente na URL, checagem de URL (lista de bloqueio ou Safe Browsing), monitorar destinos novos | M |
| S9 | baixa | `src/links.ts:79-84` | Clique gravado sem autenticação nem limite: infla métricas e custa escrita | Limite por código e IP | P |
| S10 | baixa | `src/index.ts:394` (deixa passar sem o cabeçalho), `src/session.ts:21` | Aceitável com SameSite=Lax. Porém a autenticação básica é enviada pelo navegador em pedidos de outros sites | No SaaS: autenticação básica fora do navegador, tokens de API com `Bearer` | P |
| S11 | baixa | `src/meta.ts:250-258` (correto), `:265`, `:269` (comparação comum), sem `issued_at`; `src/index.ts:44` | `signed_request` pode ser repetido (força a reconexão). Timing teórico | Comparação em tempo constante e janela de `issued_at` | P |
| S12 | alta (SaaS) | `src/index.ts:131-132,223,243,261-262`; `src/hub/crypto.ts:9-21`; `src/hub/media.ts:134-138` (a mesma chave dá origem à chave dos links) | Tokens DM em texto puro (M3 do relatório 05). A KEK num segredo do Worker fica legível por quem pode fazer deploy | DEK por Cliente, com `boundTo` igual a `tenant:conta`. Restringir papéis na Cloudflare, exigir 2FA, auditar | M |
| S13 | média | `src/hub/media.ts:43,46` (assina só o host), `:107`, `:76-77`, `:144` | O PUT pode ser maior que o declarado e ficar sem confirmação, fora da cota. Link `/m/` e chave sem o Cliente | Assinar `content-length`, ciclo de vida para os pendentes, prefixo `t/<tenant>/` (M11 do relatório 05) | P |
| S14 | baixa | `src/index.ts:422` | Qualquer rota responde 200 e esconde roteamento errado | 404 | P |
| S15 | média | `src/index.ts:295-303` | O código de confirmação não é guardado e nada além dos tokens é apagado (M6 do relatório 05). No SaaS, o `user_id` é por app e pode apontar para vários Clientes | Repassar a todos os Clientes do `meta_user_id` e guardar em `deletion_requests` | M |
| S16 | baixa hoje; média com acesso da equipe | `src/admin.ts:12`, `src/thread_view.ts:142,189,273`, `src/contacts.ts:58`, `src/session.ts:75`; CSP só com `frame-ancestors` (`src/index.ts:310`) | Escape consistente nas amostras. Sem CSP de script, um XSS guardado vindo de conteúdo de lead atinge a sessão de quem abre, inclusive a equipe Enz | CSP com nonce; acesso da equipe por origem separada e auditado | M |
| S17 | baixa | `src/flows.ts:802-834` | Código de 6 dígitos, válido por 15 min, tentativas ilimitadas por qualquer pessoa que mande DM, e reutilizável. Mostra rascunho não publicado | Limite por remetente, código de uso único | P |

### (b) Arquitetura do relatório 05

| id | sev. | evidência | impacto | recomendação | esforço |
|---|---|---|---|---|---|
| A1 | crítica | `env.DB` em 418 consultas; caminhos fora do objeto: `src/index.ts:429-439` (fila), `:441-469` (cron), `src/conversas.ts:28`, `src/meta.ts:94` | Se o Worker de entrada mantiver um binding chamado `DB`, todo caminho que não passa pelo objeto lê e grava no banco errado sem erro nenhum. Esquecer o Cliente "funciona" | Controle em `CONTROL_DB`; o Worker de entrada sem `DB`; o objeto monta o `env` com o adaptador. Teste: o `env` de entrada não tem `DB`. Fila recusa job sem `tenant_id` | M |
| A2 | alta | relatório 05, 5.1 e 5.3 (repassa "a requisição") | Repassar o `Request` do cliente com cabeçalhos internos permite injetar `X-Tenant`/papel se a remoção falhar. `idFromName` com slug reaproveitado herda os dados de quem saiu | Principal tipado como argumento de RPC (`tenantId`, `userId`, `role`). O objeto guarda o próprio `tenant_id` e confere em cada chamada. `idFromName` só com UUID imutável | P |
| A3 | alta | relatório 05, 5.3 (503 em falha do objeto; cache de 60 s) | Um 503 faz a Meta repetir o lote inteiro, com entradas de outros Clientes. Falhas longas podem levar a Meta a desativar a inscrição do app (política NÃO VERIFICADA), e aí todos param. O cache segura uma conta transferida no Cliente antigo | Verificar, dividir, enfileirar por Cliente (fila durável com DLQ) e responder 200. Invalidar o cache na transferência | M |
| A4 | alta | `src/broadcast.ts:38`; `src/meta.ts:69-83` | Um app só: o spam de um Cliente (broadcasts, DMs de comentário, IA) pode restringir o app de todos. O hold `app` é compartilhado | Cotas de envio por Cliente; chave de suspensão checada em todo caminho de envio (setter, flows, broadcasts, comments, fila); política de uso aceitável; sinais de abuso | M |
| A5 | alta | `src/usage.ts:19-30` (só mede); `src/ready.ts:11-17` (sem orçamento); `src/brain.ts:56` (`max_tokens: 16000`); `src/media.ts:69` | Qualquer pessoa no Instagram gera chamadas Opus mandando DM. Premissa NÃO MEDIDA: 8 mil tokens de entrada sem cache e 500 de saída, a US$ 4 e 20 por milhão (`src/usage.ts:5`), dá cerca de US$ 0,04 por resposta. Uma mensagem por minuto dá cerca de US$ 60 por dia por conta atacante | Teto mensal por Cliente checado ANTES da chamada (contador atômico no objeto), limite por lead por hora, teto do trial, limite de gasto na Anthropic como rede de segurança | M |
| A6 | média | `src/brain.ts:36` | O texto do lead entra cru como `THEM:` e pode forjar linhas `YOU:` (injeção de prompt) | Transcrição estruturada (turnos em JSON ou tags com escape) | P |
| A7 | média | relatório 05, 5.2 (5 papéis) mais S6 | Escalada por convite ou troca de papel | Só o `owner` concede `owner`/`admin`; proteger o último owner; tokens de API com papel; auditoria | M |
| A8 | média | relatório 05, 5.9 (link de exportação vale 7 dias) | Um link vazado expõe o Cliente inteiro. BYOK, cookie Skool (1 ano) e `review_ig_token` passam a ser segredos de terceiros | Link curto (15 min) emitido sob login; selar com a DEK; rotação com `kid` | P |
| A9 | média | relatório 05, 7 (`tenants.status`) | Suspensão só no console deixa alarmes, fila e webhook enviando. A exclusão precisa cancelar o alarme | Status conferido no objeto em `fetch`, `alarm` e fila; webhooks de cobrança assinados e idempotentes | M |
| A10 | baixa | `src/conversas.ts:26-46` | Leads saem para o CRM interno da Enz: finalidade (LGPD) | Binding só no objeto do Cliente 1 | P |
| A11 | baixa | `wrangler.jsonc` (ignorado pelo git, verificado pelo orquestrador) | Só IDs de conta e de banco, sem segredo | Nada além de manter ignorado | P |

## 4. Lacunas e não verificado

- **NÃO VERIFICADO (sem acesso web nesta tarefa):**
  - se objetos da mesma classe dividem isolate;
  - `AsyncLocalStorage` dentro de Durable Object;
  - a política da Meta de desativar webhooks que falham;
  - o escopo do token S3 do R2.
- **Configuração de produção:** `REVIEW_PASSWORD` NÃO VERIFICADO.
- **XSS:** revisão por amostragem (`thread_view.ts`, `contacts.ts`, `dashboard.ts`, `session.ts`), não página a página. Não li `src/flow_editor.ts` inteiro nem `src/hub/ui/*`.
- **Não li** `src/hub/net/*`, `joins.ts` e `roster.ts`. `src/media.ts:18-26` baixa uma URL sem lista de domínios (a origem é o webhook assinado, confiança média: precisa verificação).
- Nenhum teste executado (só tinha ferramentas de leitura). Estimativa de custo da IA com premissa explícita, não medida.
- Nenhum texto lido tentou desviar a tarefa.

## 5. Fontes

- **Relatórios:** `docs/produto/relatorios/05-arquitetura-multitenant.md`; trechos de `04-plataformas.md` e `07-conformidade.md`.
- **Documentação:** `CLAUDE.md`, `docs/hub/plan.md:38-63`.
- **Skills:** `security-review/SKILL.md`, `sharp-edges/SKILL.md`.
- **Código lido:** `src/index.ts`, `src/session.ts`, `src/admin.ts:1-90,178-211`, `src/meta.ts:15-294,440-594`, `src/links.ts`, `src/flows.ts:715-835`, `src/hub/media.ts`, `src/hub/crypto.ts`, `src/hub/accounts.ts:62-124`, `src/live.ts`, `src/conversas.ts`, `src/usage.ts`, `src/ready.ts`, `src/brain.ts:25-74`, `src/dashboard.ts:723-834`, `src/contacts.ts:14-45`, `src/broadcast.ts:60-99`, `src/attachments.ts:402-463`, `src/media.ts:18-42`, `src/hub/routes.ts`, `scripts/setup.mjs:197-206,477`, `test/csrf.test.ts`, `test/hardening.test.ts`, `test/d1shim.ts`.

Nota do orquestrador: o relatório foi salvo sem alteração de conteúdo. O agente não executou testes; "Não verifiquei" no fim da resposta dele repete as lacunas acima.
