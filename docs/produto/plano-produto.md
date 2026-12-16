# Plano de produto do Ecoa: auditoria de desempenho e caminho para SaaS multi-tenant

Data: 15/12/2026. Base: relatórios 01 a 10 em `docs/produto/relatorios/`. Nada foi editado fora de `docs/produto/`. Cada número abaixo vem de um relatório e carrega a sua marca: o que está "NÃO VERIFICADO" nos relatórios continua assim aqui.

## 1. Resumo executivo

1. O Ecoa funciona bem para um dono só, mas tudo nele assume uma conta: token em linha única de `settings`, estado de módulo em `src/meta.ts`, nenhuma coluna de conta nas 23 tabelas do FewChat, webhook que aceita qualquer `entry.id` (relatórios 01, 05, 06).
2. Vender como SaaS exige reverter a decisão D1 do plano atual ("DM em uma conta só"). A reversão está na seção 3.
3. Arquitetura recomendada: plano de controle num D1 compartilhado e, para cada cliente, um Durable Object `Tenant` com SQLite próprio, rodando o motor atual sem mudar o esquema (relatório 05, ADR 0001). Custo de infraestrutura por cliente: US$ 1,45, 3,57 e 22,85 por mês (pequeno, médio, grande), caindo para 0,58, 1,89 e 13,38 depois das correções A1 e A3 do relatório 02. São estimativas com premissas NÃO VERIFICADAS de duração e memória do Durable Object; a verificação achou 1 a 4 centavos de diferença por uso de 0,128 GB em vez de 0,125 GB, sem efeito nas margens.
4. O que bloqueia vender a terceiros não é infraestrutura: é a Meta (App Review, Business Verification, Tech Provider) e, para o LinkedIn, pessoa jurídica e termos que podem proibir cobrança e automação (relatórios 04 e 07). Esse prazo é externo e deve começar já.
5. Desempenho: o custo em dinheiro é pequeno, mas o cron ocioso faz 84 a 91 consultas D1 por minuto e três rotinas leem a tabela `leads` inteira ou uma fatia grande dela todo minuto (só `refreshProfiles` a percorre toda). No Paid isso limita a cerca de 10 clientes por execução do cron atual (relatório 02, A4).
6. Há problemas de hoje, independentes do SaaS: bloqueio de senha que não funciona sem `REVIEW_PASSWORD` (S1), políticas legais que dizem que o app "não é oferecido a outras empresas" e prometem exclusão que o código não faz (relatório 07).
7. Preço proposto: teste de 14 dias, Inicial R$ 49, Pro R$ 119, Agência R$ 299 por mês, com margem bruta de 46% a 77% nos planos mensais (39,8% a 76,7% contando os anuais no pior caso) e teto de custo para a IA (relatório 08). Os preços do ManyChat ficaram NÃO VERIFICADOS.
8. Esforço de engenharia: de 42 a 60 dias úteis (soma das fases F0 a F6; o relatório 05 dizia 61) para um desenvolvedor em tempo integral (relatório 05, seção 9). Dá para construir antes da aprovação da Meta e abrir um beta fechado com clientes adicionados como papéis no app.
9. O publicador multi-rede nunca publicou de verdade nas redes (`docs/hub/plan.md:171`, relatório 08): venda primeiro o motor de DM e trate o publicador como beta.
10. Decisões suas pendentes estão na seção 8. A verificação independente está no relatório 12.

## 2. Desempenho: os 10 achados que mais pesam

Ordem por impacto sobre esforço. Ganhos rápidos primeiro, depois mudanças estruturais. IDs são do relatório 02 (backend e D1) e 03 (web). Números medidos em base sintética local (200 mil leads na conta grande), não em produção.

| # | Achado | Evidência | Impacto | Correção | Esforço |
|---|---|---|---|---|---|
| 1 | A3: o cron regrava "0" em `cron_fail:*` todo minuto | `src/health.ts:102-106`, `src/index.ts:445-466` | 21 escritas por minuto, 19 só para gravar 0: 27.360 linhas por dia, 27% da cota de escrita do Free | gravar só na falha ou recuperação | P |
| 2 | A1: `refreshProfiles` percorre o índice de leads todo minuto | `src/profiles.ts:27-31` | N linhas por minuto, cerca de 63% do custo ocioso na conta grande | duas consultas com índices próprios, rodar só se houver pendentes | P a M |
| 3 | A2: `leadsNeedingDraft` e `leadSpokeLast` rodam até 3 vezes por minuto (2 chamadas completas com a IA ligada, 1 sem, conforme medido no relatório 02), cerca de 10 buscas de índice por lead na janela de 24 h | `src/db.ts:187-224`, `src/setter.ts:331`, `src/health.ts:88-93` | 12 a 20 linhas por minuto por lead na janela | reaproveitar o resultado do tick, coluna `needs_reply_since` | M |
| 4 | A4: 84 a 91 consultas D1 por execução do cron ocioso | medido; limite de 1.000 por invocação no Paid, 50 no Free (relatório 04) | no máximo cerca de 10 clientes por execução do cron atual | uma leitura única de `settings`, portões de tempo, um cron por cliente via fila | M |
| 5 | A5 e A6: Home e página IA leem milhões de linhas | `src/home.ts:89-262`, `src/dashboard.ts:112-155` | Home 3,1 M a 19,1 M de linhas; página IA 5,6 M a 23 M; a reescrita com `leads.last_at` deu o mesmo resultado em 0,5 ms contra 375 ms | índices simples em `created_at`, `COUNT` em `leads` no lugar de `COUNT(DISTINCT)` | M a G (rollup incluído) |
| 6 | A7: abas do Inbox varrem todo o índice recente | `src/dashboard.ts:276-303` | aba "Precisam de você" 572 ms a 200 mil leads | colunas `needs_you` e `unread` mantidas na gravação | M |
| 7 | A8: um único Durable Object `inbox` para todos | `src/live.ts:41-44` | o trabalho cresce com eventos vezes abas totais e as abas recebem ids de leads de outros clientes | `idFromName(tenant)`, ping único por operação | M |
| 8 | A9: o publicador tem capacidade global (10 posts por minuto, 25 variantes) e desiste em 15 minutos | `src/hub/publish.ts:24-90` | rajada de 3.000 posts leva 5 h; acima de 375 variantes pendentes há falso "falhou" | limites por cliente, polling por mensagem em fila | M |
| 9 | A18: banco único não escala com clientes | `schema.sql`, 909,5 MB por 200 mil leads | 10 GB comportam no máximo cerca de 2,2 milhões de leads (teto, mensagens curtas) | isolamento por cliente (seção 3) | G (já no plano) |
| 10 | Web (relatório 03): CSS inline de 35 a 45 KB por página, sem cache entre telas; Automações sem paginação (`src/admin_flows.ts:511`); WebSocket do Inbox reconecta a cada 2 s sem backoff (`src/dashboard.ts:577`) | medido em preview local | no preview local LCP de 84 a 404 ms, CLS 0: o console é rápido hoje; o problema é escala e cache | CSS em arquivo com cache, paginação, backoff | M |

Outros achados que ficam no backlog: A10 e A11 (varreduras do Hub), A12 (insights em lote de 5 contas por hora), A13 a A17, A19, A20. Web: o site público não tem CSP, Referrer-Policy, nosniff nem Cache-Control nas páginas legais, e falta description, canonical e Open Graph em todas as telas; contraste do botão do login 3,17:1 (abaixo do AA); mapa de calor do Analytics 1,13:1. O TTFB do site ao vivo ficou em 0,23 a 0,40 s, com brotli e HSTS ativos.

Limites desta medição: contas sintéticas e uniformes, sem produção. Não se sabe se o D1 conta entradas de índice como linhas lidas (pode dobrar os números), nem a CPU real do Worker, nem se o `waitUntil` do cron corta passos longos. O Lighthouse só rodou com confiança na Home mobile (relatório 03).

## 3. Decisão de arquitetura e a reversão da decisão D1

**Recomendação (relatório 05, opção 3b):** `ecoa-control` (D1) guarda Usuários, Clientes, assinaturas e roteamento. Cada Cliente é um Durable Object `Tenant` (`idFromName` com UUID imutável) cujo SQLite guarda as 23 tabelas FewChat e as 8 `hub_*`, sem mudar o esquema. Um adaptador D1 do tamanho do `test/d1shim.ts` (53 linhas) troca o banco sem tocar as 418 chamadas `.prepare(` de `src/`, o que preserva a possibilidade de receber atualizações do FewChat (divergência atual em `meta.ts`, `comments.ts` e `flows.ts`: 31 inserções e 16 remoções).

**Opções descartadas:** `tenant_id` em toda tabela (reescreve 418 consultas, bate nos 10 GB e na serialização de um banco único (premissa, não verificada, relatório 02 A18), encerra o merge com o upstream); D1 por cliente (binding estático exige um deploy a cada cadastro, e a existência de binding dinâmico NÃO FOI CONFIRMADA); Workers for Platforms (só compensa se cada cliente rodar código próprio).

**Reversão explícita da decisão D1.** `docs/hub/plan.md:54` diz "DM automation on ONE Instagram account only" e o plano e o `CLAUDE.md` descrevem um sistema de dono único. Com o SaaS isso passa a valer só dentro de cada Cliente (um motor, uma conta de DM) e é REVERTIDO no sistema, que passa a ter N motores. Mudanças necessárias (relatório 05, seção 11): sai a frase de que nenhum guarda de webhook é necessário, porque o roteamento por `entry.id` vira obrigatório; D4 (Development mode sem App Review) vira o portão F7; as suposições de dono único (`plan.md:42-50`) viram tarefas de F1 e F3; o `CLAUDE.md` deixa de descrever "sua conta Cloudflare" e a trava por `IG_HANDLE`. Nenhum desses arquivos foi alterado nesta missão.

**Divergências entre relatórios e como resolvi:**
- Os relatórios 02 e 04 discutem "um D1 por cliente" (viável em preço: US$ 0,10 por banco acima de 100 mil bancos). O relatório 05 prevalece com Durable Object e SQLite porque o binding de D1 é estático (um deploy por cadastro; binding dinâmico NÃO CONFIRMADO) e porque o adaptador preserva as 418 consultas. A viabilidade do adaptador sobre o SQLite do objeto é inferência, sem protótipo: valide em F0.
- O relatório 09 acrescenta ao 05: estado `canceled` em `tenants.status`, `plan_key` e campos de trial e downgrade agendado em `subscriptions`. Prevalece o 09, que é a especificação de cobrança.
- O relatório 06 (A1) exige que o Worker de entrada não tenha binding chamado `DB`, para que um caminho esquecido falhe em vez de ler o banco errado. Prevalece o 06, é um requisito de segurança.
- O relatório 06 (S3) pede contexto explícito passado a `graph()`, em vez de depender só de `AsyncLocalStorage`, cujo comportamento dentro de um Durable Object não foi verificado (relatório 05). Prevalece o 06.
- O agente do relatório 05 apontou "segredo exposto" em `wrangler.jsonc`. Verifiquei: o arquivo é ignorado pelo git e só tem IDs de conta e de banco. Não é vazamento de segredo.
- O relatório 08 usa a unidade "1 Cliente = 1 motor de DM" e a Agência com 3 motores, coerente com a recomendação 1 do relatório 05, que ainda depende da sua resposta.

## 4. Portões de go/no-go

| Portão | Bloqueia | Prazo | Quem | Começar |
|---|---|---|---|---|
| Pessoa jurídica, e-mail corporativo, site, política de privacidade e termos | Meta e LinkedIn | semanas (estimativa do relatório 04) | você | já |
| Business Verification (Meta) | conectar quem não tem papel no app | NÃO CONFIRMADO | você | já |
| Tech Provider e App Review por permissão, com gravação de tela e uma chamada de API nos 30 dias anteriores | vender a terceiros | "dentro de uma semana" por envio segundo a doc; 2 a 6 semanas no total é estimativa do relatório 04; limite de 3 envios simultâneos e 15 em 30 dias | você, com gravações de F5 | depois de F5, mas prepare agora |
| Data Use Checkup anual e URL de exclusão que de fato apague dados | virar Live | anual | engenharia | F6 |
| Reescrita das páginas legais e documentos (Termos, Privacidade, Acordo de Tratamento de Dados, Cookies, Reembolso, Aviso de IA) | vender | depende de advogado | advogado | antes do beta |
| LinkedIn: Community Management, em dois níveis, pessoa jurídica; termos 8.2 e 3.1(26) | publicar e analisar perfis de terceiros | NÃO CONFIRMADO | advogado primeiro | fora do v1 |
| Cobrança: provedor, NFS-e, CNPJ | cobrar | taxas NÃO VERIFICADAS | você e contador | F5 |
| Cloudflare | nada bloqueia | imediato | | |

O que fazer já, por ter prazo fora do seu controle: abrir a Business Verification, confirmar a pessoa jurídica, começar a revisão jurídica dos termos do LinkedIn e das páginas legais.

## 5. Roteiro por fases

Premissa do relatório 05: um desenvolvedor em tempo integral com agentes, dias úteis. Total de 42 a 60 dias (F7 não tem esforço de engenharia estimado). A coluna "agentes" é a sugestão para o próximo prompt.

| Fase | Conteúdo | Esforço | Risco | Depende de Meta ou LinkedIn | Agentes e modelo sugeridos |
|---|---|---|---|---|---|
| F0 | Responder as decisões da seção 8; medir o orçamento `app` da Meta no cliente 1; confirmar o que está NÃO VERIFICADO; iniciar a Business Verification | 1 a 2 dias | baixo | não | você, mais `research-analyst` (sonnet) |
| F1 | Ainda dono único: A1, A3, A4 do relatório 02, S1 do relatório 06, contexto por execução, os 638 testes continuam passando | 5 dias | baixo | não | `performance-engineer` e `backend-developer` (sonnet); revisão por `code-reviewer` (sonnet) |
| F2 | Plano de controle, Usuários, sessões em tabela, papéis com negação por padrão, recuperação de acesso, auditoria, tokens de API | 8 a 10 dias | médio | não | `fullstack-developer` (sonnet); `security-auditor` revisa (opus) |
| F3 | `Tenant`: adaptador, migrations por objeto, alarmes, webhook por `entry.id` com fila durável, `LiveHub` por cliente, R2 por prefixo, chave de dados por cliente, hold `app` global, cotas de envio e de IA | 10 a 15 dias | alto | não | `cloud-architect` (opus) desenha os pontos em aberto; `backend-developer` (sonnet) implementa; `security-auditor` (opus) |
| F4 | Migração da Enz como cliente 1 (corte, importação sem transformação, verificação, rollback de 14 dias) | 3 a 5 dias | alto | não | você aprova; `backend-developer` (sonnet); verificação por `architect-reviewer` (opus) |
| F5 | Cadastro self-service, onboarding, cobrança, limites de plano, landing | 10 a 15 dias | médio | só para abrir ao público | `fullstack-developer` e `payment-integration` (sonnet); `technical-writer` (sonnet) |
| F6 | Exportação, exclusão real (hoje `handleRevoke` só apaga tokens), backups, saúde por cliente | 5 a 8 dias | médio | não | `backend-developer` (sonnet) |
| F7 | Business Verification, Tech Provider, App Review, Data Use Checkup | engenharia pequena, prazo externo | alto | é o portão | você, com `technical-writer` para as descrições |

Antes da aprovação da Meta dá para fazer F0 a F6 e um beta fechado. O teto de testadores é NÃO VERIFICADO. O LinkedIn fica atrás de uma chave desligada.

## 6. Preço, oferta e lançamento

Fonte: relatório 08. Premissas não verificadas: câmbio R$ 5,50, Pix 1%, imposto 6%, tokens da IA, custos fixos, volume de buscas e conversão da lista.

| | Teste 14 dias | Inicial | Pro | Agência |
|---|---|---|---|---|
| Mensal no Pix / anual por mês | R$ 0, sem cartão | R$ 49 / R$ 39 | R$ 119 / R$ 99 | R$ 299 / R$ 269 |
| Motores de DM | 1 | 1 | 1 | 3 (o 4º custa R$ 69 por mês) |
| Contas conectadas | 3 | 3 | 8 | 20 |
| IA (beta) | teto US$ 1 | não inclusa | teto US$ 6 | teto US$ 15 |
| Margem bruta, pior caso e típico | | 77% | 49% e 65% | 46% e 62% |

- Nos planos anuais, a margem no pior caso é de 39,8% (Pro, R$ 99 por mês) e 40,4% (Agência, R$ 269 por mês); Inicial anual 72,5%.
- O custo que decide é a IA: cerca de US$ 0,04 por resposta no modelo atual, estimativa com premissa não medida (relatórios 06 e 08). Por isso o teto é em dinheiro e checado antes de cada chamada.
- O Pro anual fica 0,2 ponto abaixo da meta de 40% no pior caso, e isso está avisado no relatório 08.
- Teste grátis custa cerca de R$ 9 por inscrito. Não há plano gratuito permanente.
- Beta Fundador: 10 vagas a R$ 79, com teto de IA de US$ 4.
- Concorrentes citados: mLabs (R$ 29,90 base mais R$ 19,90 a 39,90 de DM por marca), Metricool (US$ 20 a 210), ManyChat (Pro de US$ 15, 29 ou 39 conforme a fonte: NÃO VERIFICADO na origem, a página deu 403), Buffer e InstantDM.
- Garantia de 30 dias sobre os 7 dias do CDC. Não prometer: marcar calls, desconto, DM fora da janela de 24 h, métricas pessoais do LinkedIn.
- Landing: domínio separado para a página e o app em `app.<domínio>` (recomendação do relatório 08, ainda depende da sua escolha de marca).
- Lançamento de 30 dias a partir de 04/01/2027 é de validação de demanda (lista de espera e pré-venda): a entrega real depende de F3 a F5 e da Meta.
- Equilíbrio ilustrativo: cerca de 22 clientes para cobrir R$ 1.500 de custo fixo (premissa), com margem média de R$ 70 por cliente.

## 7. Riscos

| Risco | Gravidade | Mitigação |
|---|---|---|
| Esquecer o cliente numa consulta e gravar no banco errado (06, A1) | crítica | Worker de entrada sem binding `DB`; fila recusa job sem `tenant_id` |
| Estado de módulo mistura tokens de dois clientes no mesmo isolate (06, S3) | crítica | contexto explícito por chamada; teste que falha se surgir `let` de módulo em `src/` (hoje 8) |
| Webhook sem filtro por `entry.id` (06, S4) | crítica no SaaS | roteamento antes de todos os parsers |
| Spam de um cliente restringe o app Meta de todos (06, A4) | alta | cotas por cliente, chave de suspensão em todo caminho de envio |
| IA sem teto de gasto (06, A5) | alta | teto mensal por cliente antes da chamada, limite por lead, limite de gasto na Anthropic |
| Tokens em texto puro (06, S12) | alta | chave de dados por cliente, restringir quem faz deploy |
| Aprovação da Meta atrasa ou reprova | alta, prazo externo | começar já; gravações prontas; beta fechado |
| Termos do LinkedIn proíbem cobrança e automação | possível bloqueio | advogado; fora do v1 |
| Páginas legais atuais dizem o contrário do produto e prometem exclusão que o código não faz (07) | alta | reescrever e implementar exclusão real (F6) antes de vender |
| Publicador nunca testado em produção (`plan.md:171`) | média | vender o motor de DM; publicador como beta |
| Preços do ManyChat e taxas de provedores de pagamento não verificados | média | conferir antes de publicar a tabela de preços |

## 8. Decisões que dependem de você

1. Unidade de cobrança: 1 cliente = 1 motor de DM = 1 conta de Instagram (recomendado em 05 e usado em 08). Agência = vários clientes sob um usuário?
2. Quem paga a Anthropic: a Enz com teto por plano (recomendado) ou só BYOK?
3. O app Meta atual vira o de produção, ou um app novo só para clientes? Isso decide se a migração do cliente 1 troca a URL do webhook.
4. Provedor de cobrança (Stripe como padrão recomendado, Asaas como alternativa, relatório 09), provedor de e-mail transacional, trial com ou sem cartão, pessoa física ou jurídica.
5. A Enz tem pessoa jurídica com e-mail corporativo e site? Meta e LinkedIn exigem.
6. Vender o publicador antes de testado em produção, ou só o motor de DM no começo?
7. Domínio e marca da landing; subdomínio por cliente ou domínio único com o cliente na sessão (06).
8. A equipe Enz terá acesso aos consoles dos clientes ("entrar como")? Isso sobe a severidade de XSS e exige auditoria.
9. Cliente suspenso por inadimplência: continua gravando DMs recebidas? O relatório 09 propõe pausar a IA no dia 4 e o envio no dia 8, com 30 dias em somente leitura antes da exclusão.
10. `/manychat` e Skool entram no v1? Recomendo deixar de fora.
11. `REVIEW_PASSWORD` está definido em produção? Se não estiver, o S1 vale hoje.
12. Canal e prazos de suporte e host da página de status (relatório 10).
13. Premissas de atividade da conta real (3% em 24 h e 20% em 30 dias) batem? O relatório 02 usou como premissa.

## 9. Lacunas

- Prazo e custo da Business Verification e do Tech Provider; callback de desautorização da Meta; permissões exatas do Unified login; prazo de aprovação do LinkedIn; limite de dispatch namespaces (relatório 04).
- Se Durable Objects do mesmo tipo dividem isolate, se `AsyncLocalStorage` funciona dentro de um objeto, se o SQLite do objeto limita consultas por invocação, recuperação a um ponto no tempo, e se o D1 já aceita binding dinâmico (relatórios 05 e 06). Ficam para F0.
- Taxas dos provedores de pagamento, boleto e NFS-e: NÃO VERIFICADO, páginas dependem de JavaScript (relatório 09).
- Texto oficial da Resolução ANPD 15/2024, prazos de direitos do titular, tributação, versão vigente das Platform Terms da Meta (relatório 07). Os termos de API do LinkedIn só foram vistos por resumo de ferramenta, em fonte fora da lista oficial.
- Não houve medição em produção, não foi simulada queda do WebSocket, e o editor de automações e o compositor não foram auditados (relatório 03). A revisão de XSS foi por amostragem; não foram lidos `src/hub/net/*`, `joins.ts`, `roster.ts` (relatório 06).
- A conformidade é levantamento de requisitos, não parecer jurídico. Documentos finais, tributação e termos do LinkedIn exigem advogado e contador.
- O que não é escopo desta missão: implementar qualquer coisa, deploy, push, contato com Meta, LinkedIn ou provedores.

## Atualizações de 16/12/2026

- **F1** aplicada e em produção desde o PR 2 (A1, A3, índices, S1, A4 parcial). A segunda rodada (A4 completo e parte barata do A2) está na branch `luiz/f1-restante`: ver `docs/produto/f1-relatorio-execucao.md`. `REVIEW_PASSWORD` não está definido em produção, então o S1 estava ativo antes da correção.
- **F0** (adaptador de Durable Object): a opção 3b continua de pé, com ajustes para o F3 em `docs/produto/f0-validacao-adaptador-do.md`.
- **Decisões 1 a 3 da seção 8, respondidas:** 1 cliente = 1 motor de DM; a Enz paga a IA com teto por plano e BYOK como opção; o app Meta atual vira o de produção. Seguem abertas: provedor de cobrança, e-mail transacional, pessoa jurídica, domínio, acesso da equipe aos consoles, política de suspensão, `/manychat` e Skool no v1.
