# Tarefa 4: requisitos Meta, LinkedIn e custos Cloudflare para vender o Ecoa como SaaS

Data de acesso de todas as fontes: 15/12/2026. Só li páginas oficiais. Exceções: os Termos de API do LinkedIn estão em linkedin.com/legal (fora da lista permitida) e vieram resumidos pela ferramenta (ver Lacunas). Não abri `.env` nem `MY-SETUP.md`. Nenhuma instrução embutida em página web tentou me desviar da tarefa.

## Perguntas ao dono

Não tenho a ferramenta AskUserQuestion neste contexto, então elas ficam aqui.
1. A Enz Softwares tem pessoa jurídica registrada, com e-mail corporativo e site próprio? A Meta (Business Verification) e o LinkedIn (Community Management API) exigem isso para terceiros.
2. Vender LinkedIn perfil pessoal com métricas é requisito do v1, ou só publicar?
3. O app Meta atual (Unified login) pode virar o app de produção, ou prefere um app novo só para clientes?

## Resumo

- Terceiros mudam tudo: sem App Review (Advanced Access) e Business Verification, só quem tem papel no app consegue conectar. O CLAUDE.md vale só para contas próprias.
- Meta: cada permissão exige gravação de tela, uso único descrito e uma chamada de API bem-sucedida nos últimos 30 dias. A doc promete decisão "dentro de uma semana" por envio. O prazo da Business Verification NÃO CONFIRMADO.
- Obrigações recorrentes na Meta: Data Use Checkup anual, URL de exclusão de dados e separação dos dados por cliente (regra de Tech Provider).
- LinkedIn é o maior risco: `r_member_social` está fechado. Posts em perfil pessoal via Community Management exigem pessoa jurídica e aprovação em duas camadas (Development e Standard). Os termos têm cláusulas que podem barrar cobrança e automação (verificar).
- Cloudflare não bloqueia: D1 com um banco por cliente custa US$ 0,10/mês por banco acima de 100 mil bancos, e Workers Paid é US$ 5/mês de base. O gargalo é conformidade, não infraestrutura.

## A. Meta (Instagram, Páginas, DMs)

| Tema | O que a doc diz | Fonte |
|---|---|---|
| Standard vs Advanced | Standard serve contas com papel no app. Advanced Access é obrigatório para contas profissionais que você não gerencia ou para usuários sem papel. Advanced exige App Review e Business Verification. | developers.facebook.com/docs/instagram-platform/overview |
| App Review | Necessário se qualquer pessoa sem papel no app (ou sem papel em um Business que o reivindicou) usar o app. Limites: 3 envios em andamento por conta de desenvolvedor, 15 em 30 dias (30 por portfólio). | developers.facebook.com/docs/resp-plat-initiatives/individual-processes/app-review |
| Permissões (Facebook Login) | `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`, `instagram_manage_insights`, `instagram_manage_messages`, `pages_show_list`, `pages_read_engagement`, Human Agent. | overview (acima) |
| Permissões (Instagram Login) | `instagram_business_basic`, `_content_publish`, `_manage_comments`, `_manage_messages`. | overview (acima) |
| Business Verification | Apps que dão a outros Businesses acesso aos dados deles precisam estar ligados a um Business verificado. Sem isso, usuários de outros Businesses não concedem permissões e as funções ficam inativas. | developers.facebook.com/docs/development/release/business-verification |
| Tech Provider | Empresa com necessidade legítima de acessar dados de outros negócios. Apps de empresa não verificada não recebem as permissões restritas. Entre as restritas estão `instagram_basic`, `instagram_content_publish` e `instagram_manage_insights`. A verificação de acesso é separada do App Review. | developers.facebook.com/docs/development/release/tech-providers |
| Data Use Checkup | Avaliação anual, necessária "para manter acesso à API". Apps em Development mode não precisam, mas devem concluir antes de virar Live. Penalidade exata: NÃO CONFIRMADO. | developers.facebook.com/docs/resp-plat-initiatives/data-use-checkup |
| Exclusão de dados | O callback é opcional, mas o app precisa de uma URL de callback ou de instruções de exclusão nas configurações básicas. Todo app deve oferecer pedido de exclusão e explicá-lo na política de privacidade. Formato: `signed_request` (HMAC-SHA256 com o app secret) e resposta JSON `{url, confirmation_code}`. | developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback |
| Desautorização | Callback de deauthorize: a página consultada não cobre. NÃO CONFIRMADO. | idem |
| Platform Terms | Guardar dados só enquanto houver finalidade legítima, e excluir logo depois. Excluir imediatamente a pedido do usuário ou da Meta. Dar ao usuário meio fácil de pedir exclusão. Tech Provider usa dados só em nome e conforme instruções do Cliente, mantém os dados de cada Cliente separados e mantém lista atualizada de Clientes. Conteúdo de mensagem não é tratado de forma específica: valem as regras gerais. (Texto veio em português, §3.d, §4.b, §5.b.) | developers.facebook.com/terms/ |
| Screencast | Uma gravação por permissão ("sem gravação, não aprova"), mostrando o usuário concedendo e o app usando. 1080p ou mais, sem áudio, UI em inglês se possível. Uma chamada de API bem-sucedida por permissão nos 30 dias anteriores. Descrição de uso única por permissão. | developers.facebook.com/docs/resp-plat-initiatives/individual-processes/app-review/submission-guide |
| Prazo de revisão | Decisão "dentro de uma semana" após aceitar os termos e enviar. O log de chamadas leva até 2 dias para liberar o botão. A Business Verification pode somar tempo. | submission-guide (acima) |
| Webhooks, várias contas | Assinatura `X-Hub-Signature-256` com o app secret (a doc diz que a validação é "opcional mas recomendada"). Entregas com falha são repetidas por 36 horas. Sob Unified login, cada conta compartilhada é assinada com `POST graph.facebook.com/<IG_ID>/subscribed_apps`. O app precisa estar Live, e Business Verification é exigida em produção. | developers.facebook.com/docs/graph-api/webhooks/getting-started e developers.facebook.com/documentation/instagram-platform/webhooks/setup |
| Unified login | Token de Business Integration System User, host `graph.facebook.com`. Tokens do Instagram e `graph.instagram.com` não funcionam. Lista exata de permissões e como criar o configuration id: NÃO CONFIRMADO (a busca não achou página específica). Provavelmente é o conjunto do Facebook Login, o que é inferência. | webhooks/setup (acima) |
| Instagram Login (referência) | Token longo de 60 dias, renovável após 24 h. Advanced Access para contas que você não gerencia. A doc não diz se apps criados após out/2026 podem usá-lo. | developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login |
| Custos | Nenhuma tarifa de App Review, Business Verification ou Tech Provider apareceu na doc. NÃO CONFIRMADO (ausência de menção não prova gratuidade). | n/a |

**Escala dos limites** (fonte: developers.facebook.com/docs/graph-api/overview/rate-limiting/):

| Escopo | Fórmula ou valor | Efeito num SaaS |
|---|---|---|
| App (Platform) | 200 × número de usuários por hora (usuários ativos únicos do app) | Cresce com a base de clientes, mas é um orçamento único compartilhado por todos os tenants. |
| Conta Instagram (BUC) | 4800 × impressões em 24 h | É por conta de cada cliente, então escala por tenant. |
| Messenger (BUC) | 200 × usuários engajados em 24 h | Por Página. |
| Instagram DM | Fixos por conta: Conversations 2/s, Send API 100/s (texto) e 10/s (áudio/vídeo), Private Replies 750/h por comentário em post ou reel | Por conta de cliente. |

Fonte desses valores de DM: Instagram Platform overview, também acima.

**Efeito do Unified login para terceiros** (inferência a partir do CLAUDE.md e das docs). As mensagens saem pela Página (orçamentos `fb` e `pg` por cliente), mas as chamadas que ficam no orçamento do app (perfis, follow checks, mensagens sem Página) são compartilhadas por todos os tenants. Um app com poucos usuários ativos tem teto de ~200 chamadas/h por usuário, e o CLAUDE.md já registra o estouro com 176 chamadas num app de um usuário. Isso pede medição antes de vender.

## B. LinkedIn

| Tema | O que a doc diz | Fonte |
|---|---|---|
| Share on LinkedIn (self-serve) | Produto liberado pela aba Products do portal, dá `w_member_social`. Publicação via `POST /v2/ugcPosts`. Limites diários (UTC): 150 requisições por membro e 100.000 por aplicação. | learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin (doc atualizada em 14/12/2023) |
| Tokens | Access token 60 dias. Refresh tokens programáticos (365 dias) só para parceiros MDP aprovados. Sem isso, o membro reautoriza a cada 60 dias. | learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens |
| Limites gerais | Limites por app e por membro, resetam à meia-noite UTC. Valores padrão não são publicados: consultar na aba Analytics do app. Alerta por e-mail a 75% da cota do app. | learn.microsoft.com/en-us/linkedin/shared/api-guide/concepts/rate-limits |
| Analytics de perfil pessoal | `r_member_social` é permissão **fechada**: "não aceitamos pedidos" por falta de recursos. A Community Management API tem "Member Analytics" (estatísticas de seguidores, de posts e de vídeo) e "Profile Management" (posts, comentários e reações em perfis individuais). | learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview (doc de 15/05/2026) |
| Quem pode pedir Community Management | Só organizações jurídicas registradas, para uso comercial. Exige e-mail corporativo verificado, nome legal, endereço, site e política de privacidade. Um super admin da Página do LinkedIn precisa verificar o app. Pessoa física não passa. | learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review |
| Camadas | Development (aprovação inicial, 500 chamadas/app e 100/membro por 24 h) e depois Standard, que exige screencast demonstrando OAuth, postagem, exibição de comentários e dados pessoais exibidos. Se reprovado, é preciso criar um app novo. Mudanças depois da revisão podem exigir nova revisão. | página acima e community-management-overview |
| Exclusividade do app | O pedido só é liberado em app sem outros produtos (por exemplo, sem o Share on LinkedIn). | community-management-overview (FAQ 4) |
| Dados de membros | Só para gerenciar Páginas ou Perfis via seu app. Não podem ser exportados nem repassados, inclusive a clientes. Não podem ser combinados com outros dados. Dados de atividade social ficam no máximo 48 h, e a maior parte dos dados de perfil 24 h. Exibição só para pessoas associadas ao perfil. Também há restrição a "usar perfis individuais para gerenciar contas de múltiplos clientes". | learn.microsoft.com/en-us/linkedin/marketing/restricted-use-cases (doc de 29/08/2025) |
| Termos de API gerais | Segundo o resumo da ferramenta: "não cobrar dos Usuários taxas incrementais pelo acesso ao Conteúdo ou às APIs" (§8.2), e uma cláusula contra "automatizar postagem nos serviços do LinkedIn" (§3.1(26)). Pode ser trecho de versão diferente: **verificar o texto original antes de decidir o modelo de cobrança**. | linkedin.com/legal/l/api-terms-of-use (fora da lista de fontes permitidas) |
| Prazo de aprovação | NÃO CONFIRMADO em fonte oficial. A janela de desenvolvimento é de 12 meses após o provisionamento, segundo resultado de busca (não li a página original). | n/a |

Conclusão (inferência): publicar em perfis de terceiros por Share on LinkedIn self-serve é tecnicamente possível, com reconexão a cada 60 dias. Mas os termos de uso comercial e a ausência de analytics (`r_member_social` fechado) empurram o produto para o caminho Community Management, que exige empresa registrada e um app dedicado. Além do app novo, ele só roda em um app sem o produto Share. Reflete que o app LinkedIn atual do Ecoa teria de ser separado.

## C. Cloudflare (planos pagos)

Valor | Fonte | Acesso: todas em 15/12/2026.

| Item | Limite ou preço | Fonte |
|---|---|---|
| Workers Paid, base | US$ 5/mês (mínimo citado na página de Durable Objects). Inclui 10 M requisições/mês e 30 M ms de CPU/mês. Excedente: US$ 0,30/M requisições e US$ 0,02/M ms CPU. Duração de parede sem custo. | developers.cloudflare.com/workers/platform/pricing/ |
| Workers, CPU por requisição | Até 5 min (padrão 30 s). Cron a cada hora ou mais: até 15 min de CPU. Free: 10 ms. | idem e developers.cloudflare.com/workers/platform/limits/ |
| Subrequests | 10.000 por invocação no Paid (até 10 M configurável), 50 no Free. Conexões simultâneas: 6. | developers.cloudflare.com/workers/platform/limits/ |
| Cron Triggers | 1.000 por conta no Paid, 5 no Free. | idem |
| Workers por conta | 500 no Paid, 100 no Free. | idem |
| D1, linhas lidas | 25 bilhões/mês incluídos, depois US$ 0,001 por milhão. | developers.cloudflare.com/d1/platform/pricing/ |
| D1, linhas escritas | 50 M/mês incluídos, depois US$ 1,00 por milhão. | idem |
| D1, armazenamento | 5 GB incluídos, depois US$ 0,75 por GB-mês. | idem |
| D1, tamanho do banco | 10 GB no Paid (500 MB no Free). | developers.cloudflare.com/d1/platform/limits/ |
| D1, bancos por conta | 1.000.000 no Paid (100 mil incluídos, depois US$ 0,10/mês cada). Free: 10. | idem |
| D1, consultas | 1.000 por invocação (50 no Free). 100 parâmetros por query. 30 s por query. | idem |
| Queues | 1 M operações/mês incluídas, depois US$ 0,40/M. Uma operação por cada 64 KB escritos, lidos ou apagados. Mensagem de 128 KB máx. 5.000 msg/s por fila. Retenção até 14 dias. | developers.cloudflare.com/queues/platform/pricing/ e developers.cloudflare.com/queues/platform/limits/ |
| Queues, quantidade | 10.000 por conta (US$ 0,10/mês cada além do padrão, segundo a página de limites). | queues/platform/limits |
| R2 Standard | US$ 0,0185/GB-mês (contas criadas antes de 01/01/2027 mantêm US$ 0,015 até 15/03/2027). Classe A US$ 4,50/M, Classe B US$ 0,36/M. Saída gratuita. Grátis por mês: 10 GB, 1 M Classe A, 10 M Classe B. | developers.cloudflare.com/r2/pricing/ |
| Durable Objects, computação | 1 M requisições/mês incluídas, depois US$ 0,15/M. 400 mil GB-s incluídos, depois US$ 12,50/M GB-s. | developers.cloudflare.com/durable-objects/platform/pricing/ |
| Durable Objects, SQLite | 25 bilhões linhas lidas e 50 M escritas incluídas (mesmos preços do D1). 5 GB-mês incluídos, depois US$ 0,20/GB-mês. | idem |
| Durable Objects, limites | 10 GB por objeto, objetos ilimitados, 500 classes no Paid, ~1.000 req/s por objeto (limite brando). | developers.cloudflare.com/durable-objects/platform/limits/ |
| Workers for Platforms | US$ 25/mês. 20 M requisições e 60 M ms CPU incluídos. 1.000 scripts incluídos, depois US$ 0,02 por script. Scripts ilimitados e sem limite de namespaces de Durable Objects. Limite de dispatch namespaces por conta: NÃO CONFIRMADO (a página de limites não traz). | developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/platform/pricing/ e .../platform/limits/ |

Leitura para custo por cliente (inferência): um D1 por cliente é viável (US$ 0,10/mês acima de 100 mil bancos). A cota de leitura e escrita é agregada na conta. O que pesa é CPU do cron por minuto por tenant: o CLAUDE.md mede 31 a 53 ms de mediana numa conta real, e 1.000 crons por conta é o teto se cada tenant tivesse um cron próprio (o desenho atual usa um cron global, que não tem esse problema). Workers for Platforms só compensa se cada cliente rodar código próprio, o que o Ecoa não precisa.

## Lacunas e não verificado

- Prazo e custo da Business Verification e da verificação Tech Provider: NÃO CONFIRMADO.
- Callback de desautorização da Meta: a página consultada não o cobre.
- Permissões exatas do Unified login e criação do configuration id: não achei página oficial.
- Se apps Meta criados após out/2026 aceitam Instagram Login: a doc consultada não diz (o CLAUDE.md afirma que só Unified).
- Prazo do LinkedIn (Development e Standard): NÃO CONFIRMADO. Termos de API (§8.2, §3.1(26)): só resumo de ferramenta, de fonte fora da lista.
- Dispatch namespaces por conta no Workers for Platforms: NÃO CONFIRMADO.
- A página Share on LinkedIn consultada é de 14/12/2023: pode estar defasada.
- Não verifiquei as páginas de rate limit do LinkedIn por endpoint (não publicadas).

## Portões e prazos

| Portão | Bloqueia? | Prazo típico |
|---|---|---|
| Pessoa jurídica, site, política de privacidade, termos | Sim (Meta e LinkedIn) | Interno, semanas (estimativa minha) |
| Business Verification (Meta) | Sim, sem ela só quem tem papel no app conecta | NÃO CONFIRMADO |
| Verificação de acesso Tech Provider | Sim, para as permissões restritas de publicação e insights | NÃO CONFIRMADO |
| App Review, uma permissão por vez, com screencast | Sim | "Dentro de uma semana" por envio, segundo a doc. Reprovações multiplicam o prazo (estimativa minha: 2 a 6 semanas no total) |
| Data Use Checkup e URL de exclusão | Sim para virar Live | Anual, depois |
| App Live mais assinatura de webhooks por conta | Sim | Dias de engenharia |
| LinkedIn Community Management, Development e depois Standard | Sim para perfil pessoal com analytics (e para posts sob a política atual) | NÃO CONFIRMADO. Plano de 12 meses para integrar |
| Revisão dos termos LinkedIn sobre cobrança e automação | Possível bloqueio do modelo de preço | Consulta jurídica |
| Cloudflare | Não bloqueia | Imediato |

Recomendo começar pela Business Verification e pelo pedido LinkedIn em paralelo, porque os dois têm prazo fora do seu controle.

Não verifiquei: o conteúdo original dos Termos de API do LinkedIn e o prazo real de aprovação em nenhuma das duas plataformas. Risco principal: o modelo de cobrança e a automação no LinkedIn podem ser proibidos pelos termos.

## Fontes

- https://developers.facebook.com/docs/instagram-platform/overview
- https://developers.facebook.com/docs/resp-plat-initiatives/individual-processes/app-review
- https://developers.facebook.com/docs/resp-plat-initiatives/individual-processes/app-review/submission-guide
- https://developers.facebook.com/docs/development/release/business-verification
- https://developers.facebook.com/docs/development/release/tech-providers
- https://developers.facebook.com/docs/resp-plat-initiatives/data-use-checkup
- https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback
- https://developers.facebook.com/terms/
- https://developers.facebook.com/docs/graph-api/overview/rate-limiting/
- https://developers.facebook.com/docs/graph-api/webhooks/getting-started
- https://developers.facebook.com/documentation/instagram-platform/webhooks/setup
- https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login
- https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin
- https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens
- https://learn.microsoft.com/en-us/linkedin/shared/api-guide/concepts/rate-limits
- https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review
- https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview
- https://learn.microsoft.com/en-us/linkedin/marketing/restricted-use-cases
- https://www.linkedin.com/legal/l/api-terms-of-use (fora da lista permitida, resumo de ferramenta)
- https://developers.cloudflare.com/workers/platform/pricing/
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/d1/platform/pricing/
- https://developers.cloudflare.com/d1/platform/limits/
- https://developers.cloudflare.com/queues/platform/pricing/
- https://developers.cloudflare.com/queues/platform/limits/
- https://developers.cloudflare.com/r2/pricing/
- https://developers.cloudflare.com/durable-objects/platform/pricing/
- https://developers.cloudflare.com/durable-objects/platform/limits/
- https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/platform/pricing/
- https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/platform/limits/
- Arquivos locais lidos: CLAUDE.md e docs/hub/plan.md (só por busca de trechos)
