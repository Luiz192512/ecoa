# Relatório 3: desempenho web, acessibilidade e metadados (somente leitura)

## 1. Perguntas ao dono

1. As páginas públicas (`/privacy`, `/terms`, `/data-deletion`) vão virar a vitrine legal do SaaS? Hoje o texto diz que o app "não é oferecido a outras empresas" (conteúdo vivo em ecoa.enzsoftwares.com/privacy, lido em 15/12/2026). Isso contradiz a venda e o Meta App Review olha essas páginas. Pergunta de produto, não corrigi nada.
2. O console deve ficar fora de buscadores (noindex) e a página `/login` também? Recomendo sim; confirme.

## 2. Resumo

- Desempenho do console no preview local é excelente: LCP de 84 a 404 ms, CLS 0, TBT de 0 a 17 ms nas 7 telas, em 375 e 1280 px. Mas é localhost, sem rede nem latência de D1 real. Não prova nada sobre produção.
- O gargalo estrutural é de arquitetura, não de velocidade: todo HTML leva de 35 a 45 KB de CSS inline e até 14 KB de JS inline, sem cache entre páginas; listas sem paginação (Automações) e um stamp global de polling/WebSocket que não separa clientes.
- Site ao vivo: TTFB de 0,23 a 0,40 s (Cloudflare GRU), brotli ativo, HSTS ativo. Páginas legais não têm CSP, Referrer-Policy, nosniff, nem meta description, canonical ou Open Graph.
- Acessibilidade: base boa (lang pt-BR, um `main`, rótulos, foco visível 2 px), mas 5 achados de axe, botão primário do login com contraste 3,17:1 e ausência de link "pular para o conteúdo".
- Lighthouse só rodou com confiança em Home (mobile): desempenho 100, acessibilidade 100, boas práticas 100, SEO 82 (falta meta description).

## 3. Achados

| id | sev. | evidência | impacto | recomendação | esforço |
|---|---|---|---|---|---|
| W1 | média | `src/pages.ts:41-44` (`legalPage` devolve só `Content-Type`); `src/index.ts:307-314` (`secured` só atua em `/admin` e `/login`); resposta viva de `/privacy`, `/terms`, `/data-deletion` sem CSP, Referrer-Policy, X-Content-Type-Options, Cache-Control | Páginas públicas exigidas pela Meta ficam sem cabeçalhos de segurança e sem cache de borda (cada GET passa pelo Worker, TTFB 0,23 a 0,27 s) | Aplicar `secured` e um `Cache-Control: public, max-age` às três rotas | P |
| W2 | média | `src/theme.ts` (45 419 bytes de fonte); medido 35 041 a 45 297 chars de `<style>` inline por página; `src/admin.ts:143-144` injeta o tema em todo HTML | Cada navegação rebaixa o CSS inteiro (cerca de 15 a 20 KB comprimidos por página, medido via Resource Timing). Sem cache entre telas, mesmo em plano pago de Workers vira banda e CPU por tenant | Servir o CSS como `/admin/app.css` com hash e `Cache-Control: immutable` (CSP `style-src` ficaria viável) | M |
| W3 | média | `src/admin_flows.ts:810` serve `editor.js` (65 388 bytes) com `Cache-Control: no-cache` e sem ETag (medido em curl local) | Cada abertura do editor baixa os 65 KB de novo, sem revalidação condicional | Adicionar ETag ou nome com hash e `immutable` | P |
| W4 | média | `src/admin_flows.ts:511` (`SELECT * FROM triggers WHERE deleted_at IS NULL`, filtra e ordena em JS); medido 30 `.row` e 82 749 chars de HTML com 6 automações de exemplo; `src/dashboard.ts:255` e `src/contacts.ts:10` paginam a 50, Automações não | Em tenant com centenas de automações a página cresce linearmente (HTML, DOM, CPU de Worker). Hub: `src/hub/ui/calendar.ts` renderiza 53 `li` sem limite verificado (NÃO VERIFICADO se há LIMIT) | Paginar no SQL (LIMIT/OFFSET) e filtrar no banco | M |
| W5 | média | `src/dashboard.ts:577-578` (`ws.onclose=function(){ws=null;setTimeout(sock,2000)}`) | Reconexão do WebSocket a cada 2 s fixos, sem backoff nem jitter. Se o Worker cair, ou a sessão expirar (upgrade recusado), cada aba abre uma requisição a cada 2 s indefinidamente; ao voltar, todas reconectam juntas (rebanho). Não há `onerror` nem teto de tentativas | Backoff exponencial com jitter (2 s até 60 s) e parar em 401/403 | P |
| W6 | alta (para SaaS) | `src/dashboard.ts:557` (stamp `MAX(id)` global de messages e drafts); `src/live.ts:41` (instância fixa `"inbox"`, do inventário); `src/dashboard.ts:596-597` (ping a 25 s, `tick` a cada 3 s, consulta de fallback a 15 s com WS aberto) | O pulso do Inbox é global: no multi-tenant, atividade de um cliente acorda o Inbox de todos, e cada aba refaz `fetch` da página inteira (93 288 chars medidos no Inbox) por mudança. Um único Durable Object concentra todas as conexões | Uma instância do `LiveHub` por tenant, stamp por tenant e atualização incremental (JSON de deltas) em vez de re-renderizar o HTML | G |
| W7 | baixa | `src/dashboard.ts` INBOX_JS: com WS aberto o Inbox ainda faz 1 consulta ao stamp a cada 15 s; `prefers` já respeitado em `src/theme.ts:188` | Custo de D1 por aba aberta (4 req/min por aba só de fallback) | Ao receber `pong` recente, desligar o `tick` | P |
| W8 | média | Metadados: títulos existem em todas as telas (ex.: `src/admin.ts:144`, "DMs · Ecoa") mas nenhuma tem meta description, canonical, OG, `robots` nem `theme-color` (medido nas 7 telas); Lighthouse SEO 82 por `meta-description` e `robots-txt` | Console privado: o relevante é noindex. `/login` e legais são públicas e sem descrição/OG/canonical. `robots.txt` cai na rota coringa que responde "ok" (inventário, `src/index.ts:422`; o conteúdo vivo de `/robots.txt` NÃO VERIFICADO, para respeitar o limite de GETs) | `<meta name="robots" content="noindex">` no console e `/login`; description, canonical e OG só nas legais; `/robots.txt` válido | P |
| W9 | média | `src/session.ts:66` (`a.btn` branco sobre `#0095f6`): contraste calculado 3,17:1; mensagem de erro `#ed4956` sobre branco 3,69:1; Lighthouse reprovou `color-contrast` na página de login | Reprova WCAG AA (mínimo 4,5:1) na tela mais vista por qualquer cliente novo | Escurecer o azul (ex.: abaixo de `#0072c4`) e o vermelho do erro | P |
| W10 | média | `src/theme.ts:209` (`.off{opacity:.5}`): axe mediu 2,05:1 (texto `#b5b5b5` sobre `#fff`) em `/admin/automations`; `src/hub/ui/analytics.ts:146` (cartão `h-heat`): axe mediu 1,13:1 (`#6b6b6b` sobre `#b4237a`) nas células do mapa de calor | Estados "desligado" e mapa de calor ilegíveis para baixa visão | Usar cor explícita em vez de opacity; escolher cor do texto pela luminosidade da célula | P |
| W11 | média | Axe em `/admin/hub/analytics`: `scrollable-region-focusable` em `section[aria-labelledby="h-heat"] > .box`; `/admin/hub/accounts`: `link-in-text-block` em `#d-ig-cafe > a[href$="settings"]`; `/admin/contacts`: `heading-order` (um `h3` sem `h2`) | Região rolável sem acesso por teclado; link só distinguível por cor; hierarquia de títulos quebrada | `tabindex="0"` e `role="region"` com nome na caixa rolável; sublinhar o link; ajustar nível do título | P |
| W12 | baixa | Medido em todas as telas: nenhum link "pular para o conteúdo" (`skip`), e a primeira parada do Tab é um `SUMMARY` (menu lateral) com outline sólido de 2 px; Inbox tem 2 `h1` (axe não reprovou); Lighthouse `label-content-name-mismatch` em `header.tb > nav.seg > a` da Home | Usuário de teclado atravessa o menu em toda página; rótulos acessíveis dos filtros 7d/30d/90d diferem do texto visível | Adicionar skip link como primeiro foco; alinhar `aria-label` ao texto visível; um só `h1` | P |
| W13 | baixa | Alvos de toque menores que 24 px: 6 na Home, 12 em Automações (contagem no 375 e 1280; seletores não inspecionados) | Dificulta o uso no celular (a navegação inferior mobile existe, `src/theme.ts:484`) | Aumentar áreas clicáveis dos interruptores | P |
| W14 | baixa | Site ao vivo: `HTTP/1.1` com `Connection: keep-alive` no curl (o servidor anuncia `h3`; o curl usado não negociou HTTP/2) | Não é problema do app; cliente de teste limitado | Nenhuma | P |
| W15 | informativa | Verificação positiva: `/login` ao vivo tem `Cache-Control: no-store`, CSP `frame-ancestors 'self'`, nosniff, Referrer-Policy `same-origin`, HSTS 1 ano com includeSubDomains, brotli (3 823 bytes para 1 731); `lang="pt-BR"`, viewport e título presentes | Boa base | Preservar ao introduzir multi-tenant (a CSP não restringe script, só moldura) | P |

Medições no preview local (Edge headless, Playwright, localhost:8791, dados de exemplo; todas as telas deram HTTP 200). Valores iguais em 375 e 1280 px exceto onde indicado:

| tela | TTFB ms | LCP ms (375/1280) | TBT ms (375/1280) | CLS | transferido KB | nós DOM | HTML chars | JS inline | CSS inline |
|---|---|---|---|---|---|---|---|---|---|
| Home `/admin/dashboard` | 46 | 108/100 | 0/0 | 0 | 14,9 | 378 | 59 983 | 4 397 | 35 041 |
| Contatos | 24 | 84/112 | 0/7 | 0 | 14,9 | 766 | 71 661 | 3 269 | 35 041 |
| Automação | 49 | 404/124 | 17/7 | 0 | 18,3 | 578 | 82 749 | 4 165 | 45 297 |
| Inbox | 27 | 120/112 | 12/10 | 0 | 20,8 | 778 | 93 288 | 14 405 | 43 920 |
| Calendário | 23 | 144/88 | 0/0 | 0 | 17,1 | 567 | 83 685 | 4 569 | 42 801 |
| Contas | 23 | 88/84 | 0/0 | 0 | 15,2 | 321 | 65 359 | 3 269 | 40 630 |
| Analytics | 48 | 124/140 | 0/0 | 0 | 18,5 | 837 | 82 979 | 4 397 | 43 316 |

- Imagens: zero `<img>` em todas as telas (ícones são SVG inline), portanto "imagem sem dimensões" não se aplica.
- Scripts externos: zero; nenhuma requisição de subrecurso além do WebSocket (Inbox). Isso explica o desempenho, mas também o W2.
- WebSocket: o Inbox abre `/admin/live/ws` com sucesso em cerca de 70 ms após o carregamento (evento `open` registrado). Não simulei queda do servidor; a política de reconexão (W5) é análise estática.
- Ao vivo, mesmos cabeçalhos: `/privacy`, `/terms`, `/data-deletion` pesam 1 304, 1 136 e 849 bytes em brotli (2 468, 2 075 e 1 542 sem compressão), CSS inline de 1 469 chars, nenhum script.
- Lighthouse (Home, mobile): desempenho 100, acessibilidade 100, boas práticas 100, SEO 82; LCP 0,9 s, TBT 0 ms, CLS 0, peso total 15 KiB. Em Inbox, Analytics e Calendário as execuções receberam a tela de login (2 KiB), portanto descartei esses números.

## 4. Lacunas e não verificado

- Todo número de desempenho do console é de localhost com D1 local e 45 dias de dados de exemplo. Latência real de D1, Durable Object e cold start de Worker em produção NÃO VERIFICADOS; não consultei produção autenticada, conforme a regra 4.
- Lighthouse desktop e as execuções de Inbox, Analytics e Calendário falharam (a ferramenta caiu na página de login; a primeira tentativa via lançador padrão travou com Edge). Os números dessas telas vêm só do Playwright.
- A reconexão do WebSocket após queda, o comportamento com sessão expirada e listas com milhares de linhas não foram exercitados, só lidos no código.
- `/robots.txt`, `/favicon.ico` e `/sitemap.xml` ao vivo não foram requisitados (limite de 20 GETs; usei 12). Conteúdo de `/robots.txt` NÃO VERIFICADO.
- Contraste do tema escuro, estados de hover e foco do editor de automações (canvas, `src/flow_editor.ts`) e formulários do compositor (`/admin/hub/compose`) não foram auditados; só as 7 telas pedidas mais Home do hub não incluída (`/admin/hub`).
- Leitor de tela real não usado; só axe-core 4.x com regras WCAG 2.2 AA e boas práticas, mais teclado simples (2 Tabs).
- Bundle de produção, minificação e tamanho real do Worker não medidos.

## 5. Fontes e adaptações

Arquivos lidos: `docs/produto/relatorios/01-inventario.md`, `CLAUDE.md`, `scripts/preview.sh`, `scripts/preview-seed.mjs`, `src/pages.ts`, `src/session.ts`, `src/index.ts` (linhas 298 a 316, 340 a 366), `src/dashboard.ts` (linhas 555 a 597), `src/live.ts`, `src/admin.ts` (143 a 144), `src/admin_flows.ts` (505 a 520, 810), `src/theme.ts` (trechos), `src/hub/ui/analytics.ts` (146), `src/contacts.ts`. Não abri `.env`, `MY-SETUP.md`; li só os nomes de chave de `.dev.vars` e a senha foi usada apenas em localhost, sem ser registrada aqui.

Skills: `playwright-skill`, `fixing-accessibility`, `fixing-metadata`. Adaptações: o `run.js` do playwright-skill não foi usado (exigiria `npm run setup` na pasta da skill); instalei `playwright-core`, `axe-core` e `lighthouse` na pasta temporária do sistema (`%TEMP%\ecoa-perf`), fora do repositório, usando o Microsoft Edge já instalado. As duas skills de correção foram aplicadas só como lista de verificação, sem corrigir nada.

Ao vivo (acessado em 15/12/2026, 12 GETs de 20, sem login, sem POST): `https://ecoa.enzsoftwares.com/login`, `/privacy`, `/terms`, `/data-deletion`.

Processos: o preview (`npm run preview`, porta 8791) foi encerrado pelos identificadores de processo que iniciei (36628 e 42056 com seus filhos); o Edge de depuração na porta 9444 também. A porta 8791 foi confirmada livre. `git status` ficou igual ao do início. Artefatos temporários (resultados JSON, perfis do Edge) estão em `%TEMP%\ecoa-perf`.
