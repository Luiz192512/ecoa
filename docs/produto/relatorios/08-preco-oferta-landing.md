# Tarefa 8: posicionamento, preço, oferta, página de venda e lançamento do Ecoa

Acesso às fontes web: 15/12/2026. Câmbio assumido: **R$ 5,50 por US$ 1** (premissa, NÃO VERIFICADO; um guia de terceiros usa cerca de R$ 5,40).

**O que adaptei das skills founder-*:** não há painel simulado nem pasta `founder/`. Troquei a curva Van Westendorp por preços reais de concorrentes e por custo por cliente (relatórios 02, 04, 05, 07). A pesquisa de preço com compradores reais vira o teste do plano de lançamento. Nada aqui é "provado": são hipóteses a testar.

## 1. Perguntas ao dono

AskUserQuestion não está disponível aqui, então ficam aqui.
1. **Domínio e marca.** Qual domínio final (e o INPI de "Ecoa", relatório 07)? A página de venda depende dele.
2. **CNPJ, NFS-e e contador.** Sem CNPJ ativo não há pré-venda nem Business Verification (relatórios 04 e 07).
3. **Unidade de cobrança.** Concorda com "1 plano = 1 motor de DM"; a Agência traz 3 motores e o quarto custa R$ 69 (relatório 05, pergunta 1)?
4. **Anthropic paga pela Enz com teto por plano**, como recomendado no relatório 05? O modelo atual do código é `claude-opus-5-5` (`src/brain.ts:55`). Trocar por Sonnet 5.5 corta o custo da IA pela metade.
5. **Provedor de cobrança** com Pix recorrente e NFS-e. Não escolhi nenhum.
6. **Vender o publicador antes de testá-lo?** O plano diz que nenhuma postagem real foi feita no Instagram, Facebook ou LinkedIn (`docs/hub/plan.md:171`, testes usam simulação). Recomendo vender o motor de DM (já rodou em produção como FewChat) e chamar o publicador de "beta".

## 2. Resumo

- **Posicionamento:** "publique em todas as suas marcas e transforme comentário em conversa, num painel só, em reais e com Pix". Diferenciais verificáveis: preço fixo por plano (o ManyChat cobra por contato ativo), cobrança em reais e automação ligada ao post (`hub_post_automations`, `docs/hub/plan.md:120`).
- **Escada:** teste de 14 dias, Inicial R$ 49, Pro R$ 119, Agência R$ 299 por mês (anual por mês: R$ 39, 99, 269). Margem bruta de 77% (Inicial), 49 a 65% (Pro) e 46 a 62% (Agência), do pior caso ao típico, com IA com teto em custo.
- **Gargalo real:** a IA. Sem teto por plano o Pro vira prejuízo (seção 4).
- **Não há como entregar por enquanto:** o multi-tenant leva de 42 a 61 dias de engenharia (relatório 05, seção 9) e a venda a terceiros espera a Meta. O lançamento é de validação de demanda, com 10 vagas "Fundador".

## 3. Concorrentes, cliente ideal

### 3.1 Planos e preços (a)

| Ferramenta | Plano e preço | O que limita | Fonte |
|---|---|---|---|
| **ManyChat** (DM) | Pro US$ 29/mês anual ou US$ 39 mensal (cerca de R$ 160 a 215), 2.500 contatos ativos; excedente US$ 0,05 (mensal) ou 0,038 (anual) por contato. Business US$ 69, Advanced US$ 139. Cobra em dólar | Preço sobe com contatos ativos; Free restrito a 2 canais. **Fontes divergem:** terceiros citam Pro US$ 15 (antigo) e escada Essential 17, Pro 39, Business 99, Advanced 199. A página oficial retornou 403, então NÃO VERIFICADO na origem | resultado de busca que cita help.manychat.com; eesel.ai (abaixo) |
| **Metricool** (agendar e analisar) | Grátis: 1 marca, 20 posts/mês, 30 dias de histórico. Starter anual US$ 20 (5 marcas) ou mensal US$ 25; 10 marcas US$ 36/45. Advanced anual US$ 53 (15 marcas), mensal US$ 67; 25 marcas US$ 85/107; 50 marcas US$ 159/210. Sem preço em R$ | Marcas; posts ilimitados sujeitos a uso justo; sem DM | https://metricool.com/pricing/ |
| **mLabs** (BR) | Base R$ 29,90/mês no anual (R$ 358,80 à vista, Pix). Add-on Inbox e Automações R$ 19,90/mês (anual) ou R$ 39,90 (mensal), **por marca**. Base mensal não aparece. Pix até 15% de desconto, 7 dias grátis sem cartão | 1 perfil por rede por marca; usuários ilimitados; contatos ilimitados; a partir de 10 marcas, venda assistida | https://www.mlabs.com.br/planos |
| **Buffer** | Grátis: 3 canais, 10 posts por canal. Essentials US$ 5/canal/mês, Team US$ 10/canal/mês (valores do anual, mensal pouco claro) | Preço por canal; sem DM | https://buffer.com/pricing |
| **InstantDM** (só DM) | Grátis (500 automações/mês), US$ 9,99 e US$ 24,99, contatos ilimitados. Dados da própria empresa, jul/2026 | Foca em Instagram; Inbox "em breve" | https://instantdm.com/pt-br/vs/manychat |

**Leitura:** o concorrente mais próximo em reais é a mLabs (R$ 49,80 por marca com DM, no anual). Quem faz DM e agenda ao mesmo tempo hoje paga duas ferramentas (ManyChat em dólar mais Metricool ou mLabs), cerca de R$ 270 a 350 por mês para uma marca (soma dos valores acima, câmbio assumido). Não achei ferramenta brasileira de comentário para DM com preço em reais claro (BotConversa e outras: NÃO VERIFICADO).

### 3.2 Cliente ideal (b)

- **Criador e infoprodutor** com 1 a 3 perfis: "comenta EU QUERO e recebe o link", responde story, perde lead no direct.
- **Agência ou social media** com 3 a 15 marcas: separa cliente por marca, quer um login só, precisa cobrar e declarar em reais.
- **Dores** (hipótese, a validar em 5 entrevistas, seção 8): pagar em dólar com IOF; preço que cresce conforme o público cresce; duas ferramentas que não se falam; perder DM fora do horário; medo de a Meta limitar a conta.
- **Objeções esperadas:** "é oficial ou vai bloquear meu Instagram?"; "a IA vai falar besteira?"; "é novo, e se sumir?"; "meus dados"; "dá para trazer minhas palavras-chave do ManyChat?".
- **Linguagem:** "DM", "direct", "automação", "palavra-chave", "marca", "cliente", "agendar", "story". Evitar "omnichannel", "funil de conversão", "growth". Não reaproveitar textos do README (histórias de Jason e preços do ManyChat, relatório 07, seção 8).

## 4. Economia unitária e escada (c)

### 4.1 Custo mensal por perfil (por cliente)

Infraestrutura, do relatório 05, seção 8 (conferido contra o 02: leituras ociosas de 1.590, 31.745 e 317.101 por minuto, seção 5.1, e contra o 04: preços Cloudflare de 15/12/2026). A coluna "hoje" é o cálculo sem otimização; "depois" supõe as correções A1 e A3 do relatório 02. **Uso "hoje" como piso de preço**, porque as correções ainda não existem.

| Perfil (contatos) | US$ hoje | R$ hoje | US$ depois | R$ depois |
|---|---|---|---|---|
| Pequeno (1 mil) | 1,45 | 7,98 | 0,58 | 3,19 |
| Médio (20 mil) | 3,57 | 19,64 | 1,89 | 10,40 |
| Grande (200 mil) | 22,85 | 125,68 | 13,38 | 73,59 |

Atenção: a tabela é custo marginal depois das cotas incluídas (o Cloudflare agrega as cotas na conta). O perfil grande não é vendável nestes planos: o limite de contatos o impede.

**IA (Anthropic).** Modelo do código: Opus 5.5, US$ 4 por milhão de tokens de entrada e US$ 20 de saída (https://platform.claude.com/docs/en/about-claude/pricing, 15/12/2026). Premissas (estimativa, não medida): 8.000 tokens de entrada (roteiro, fatos, histórico) e 300 de saída.
- Sem cache: 8.000 × 4 / 1.000.000 + 300 × 20 / 1.000.000 = 0,032 + 0,006 = **US$ 0,038 por resposta** (cerca de R$ 0,21).
- Com cache de prompt (leitura a 0,05 do preço de entrada): 0,0016 + 0,006 = **US$ 0,0076**.
- Voz e imagem (Workers AI, visão) não entram: preço NÃO VERIFICADO. Medir `ai_usage.cost_micros` do Cliente 1 antes de fechar o teto.
- Por isso o teto é **em dinheiro**, não em número de respostas: US$ 6 no Pro (cerca de 150 respostas sem cache, até 780 com cache) e US$ 15 na Agência.

**Taxas e impostos (estimativas):** Pix 1% do valor (NÃO VERIFICADO, varia por provedor); imposto 6% (Simples, premissa, ver contador, relatório 07, seção 9). Somo 7% do preço. Cartão custa mais, e por isso o preço de tabela vale para Pix.

### 4.2 Margem por plano (conta à vista)

| Plano (preço mensal) | Infra | IA, pior caso (teto) | IA, típico (40% do teto) | 7% de taxa e imposto | Custo pior | Margem pior | Custo típico | Margem típica |
|---|---|---|---|---|---|---|---|---|
| Inicial R$ 49 | 7,98 | 0 | 0 | 3,43 | 11,41 | **76,7%** | 11,41 | 76,7% |
| Pro R$ 119 | 19,64 | 33,00 | 13,20 | 8,33 | 60,97 | **48,8%** | 41,17 | 65,4% |
| Agência R$ 299 (3 motores) | 58,92 (3 × 19,64) | 82,50 | 33,00 | 20,93 | 162,35 | **45,7%** | 112,85 | 62,3% |
| Pro anual R$ 99/mês | 19,64 | 33,00 | 13,20 | 6,93 | 59,57 | **39,8%** | 39,77 | 59,8% |
| Agência anual R$ 269/mês | 58,92 | 82,50 | 33,00 | 18,83 | 160,25 | **40,4%** | 110,75 | 58,9% |
| Inicial anual R$ 39/mês | 7,98 | 0 | 0 | 2,73 | 10,71 | 72,5% | 10,71 | 72,5% |

**Meta:** margem bruta de pelo menos 60% no uso típico e 40% no pior caso. **Aviso:** o Pro anual (39,8%) fica um décimo abaixo da meta no pior caso. Aceito, porque o pior caso exige o teto de IA esgotado todo mês. O preço do beta Fundador (seção 5) só fecha com teto de IA de US$ 4 (R$ 22): a R$ 79, pior caso 19,64 + 22,00 + 5,53 = 47,17 (margem 40,3%); típico, com IA a 40% do teto (R$ 8,80), 19,64 + 8,80 + 5,53 = 33,97 (margem 57,0%).

**Não incluído (precisa do dono):** custos fixos (domínio, e-mail transacional, contador, advogado, suporte). Para ilustrar: com R$ 1.500 de custo fixo mensal (premissa) e margem média de R$ 70 por cliente, o equilíbrio fica em cerca de 22 clientes (1.500 / 70). Trocar pelos valores reais.

**Teste grátis:** custa por inscrito cerca de R$ 9 (infra pequena por 14 dias, 7,98 × 14 / 30 = 3,72, mais IA limitada a US$ 1 = 5,50; total 9,22). Com 10% de conversão, cada cliente pago "paga" R$ 92 de testes. Não proponho plano gratuito permanente: o cron ocioso custa R$ 3 a 8 por mês por conta e o orçamento do app na Meta é compartilhado (relatório 05, seção 5.4).

### 4.3 Escada e limites (coerentes com o relatório 05, seções 5.8 e 8)

| | Teste 14 dias | Inicial | Pro | Agência |
|---|---|---|---|---|
| Preço mensal (Pix) / anual por mês | R$ 0, sem cartão | R$ 49 / R$ 39 | R$ 119 / R$ 99 | R$ 299 / R$ 269 |
| Motores de DM (Conta Instagram de DM) | 1 | 1 | 1 | 3 (4º: R$ 69/mês) |
| Contas conectadas (Instagram, Páginas do Facebook) | 3 | 3 | 8 | 20 |
| Marcas | 1 | 2 | 5 | 15 |
| Posts agendados por mês | 30 | 60 | 300 | 1.000 |
| Automações no ar (por motor) | 3 | 5 | 25 | 25 |
| Contatos (por motor) | 500 | 2.000 | 20.000 | 20.000 |
| IA setter (beta, desligada por padrão) | teto US$ 1 | não inclusa | teto US$ 6 | teto US$ 15 (soma) |
| Mídia | 1 GB | 2 GB | 10 GB | 30 GB |
| Assentos | 1 | 1 | 3 | 10 |

Regras de limite (relatório 05, 5.8): contatos nunca recusam inbound, só bloqueiam automações novas; posts e contas bloqueiam no `saveAccount` e no compositor. **LinkedIn fora do v1** (relatório 07, C7: termos 8.2 e 3.1(26) a revisar por advogado; relatório 04, seção B). Se entrar depois, é Pro e Agência, sem prometer métricas pessoais (`r_member_social` fechado).

**Comparação honesta:** o Inicial a R$ 49 empata com a mLabs com DM (R$ 49,80 no anual, uma marca). O Pro a R$ 119 fica abaixo do ManyChat Pro mensal (cerca de R$ 215 no câmbio assumido) e inclui agendamento. A Agência a R$ 299 (3 motores e 15 marcas) fica perto de 5 marcas com DM na mLabs (cerca de R$ 249 sem desconto por volume, cálculo meu: 5 × 49,80).

## 5. Oferta (d)

**Nome:** "Ecoa Fundador" (beta fechado).

**Problemas que a oferta resolve** (resumo dos 15 a 30 possíveis): migrar do ManyChat; medo de bloqueio; preço em dólar; IA que erra; instalar sozinho; ver tudo de várias marcas; pagar com nota fiscal.

| Item | Valor ao comprador | Custo para entregar | Mata a objeção |
|---|---|---|---|
| Núcleo: DM por comentário, story e palavra-chave, inbox, agendamento (beta) | alto | infra da seção 4 | duas ferramentas |
| Preço travado de Fundador: Pro R$ 79/mês (lista R$ 119, cobrada depois do beta) enquanto assinar; IA com teto de US$ 4 | alto | margem de 40% no pior caso | "e se subir?" |
| Onboarding de 30 minutos com o dono (conectar conta, 1ª automação) | alto | cerca de 0,5 h do dono por vaga | "não sei instalar" |
| Migração assistida de até 5 palavras-chave do ManyChat (manual, não importa fluxos) | médio | cerca de 1 h por vaga | "perco o que montei" |
| 5 modelos de automação em pt-BR e roteiro-base da IA (`templates/`) | médio | quase zero | "não sei o que montar" |
| Garantia de 30 dias no primeiro pagamento, sem perguntas | alto | ver abaixo | "e se não servir?" |

**Garantia.** Mínimo legal: arrependimento de 7 dias na compra online (CDC art. 49; relatório 07 diz tratar o cliente como consumidor por prudência). Proposta comercial: 30 dias de reembolso integral no 1º pagamento (Pix, mesmo meio e prazo) e, no anual, proporcional depois disso (decisão comercial, advogado confirma). Custo esperado: com 10% de reembolso (premissa), 0,10 × R$ 79 = R$ 7,90 por Fundador, mais o custo de infra já gasto (R$ 47 no pior caso). Aceitável para 10 vagas.

**Urgência verdadeira:** as 10 vagas existem porque o convite de testador no app da Meta é manual e o teto de testadores é NÃO VERIFICADO (relatório 05, seção 9). Sem contador regressivo falso.

**O que NÃO prometer:**
- Resultado de vendas, número de leads ou "aumentar engajamento".
- "Sem risco de bloqueio". A Meta limita por volume (cerca de 300 DMs de primeiro contato por hora após post viral, `CLAUDE.md`) e por denúncias.
- DM em massa ou fora da janela de 24 h: o produto nunca envia fora dela (`CLAUDE.md`, regras). Broadcast só alcança quem escreveu nas últimas 24 h.
- IA que marca call, dá desconto ou promete o que não está no roteiro (`CLAUDE.md`, abertura); a IA não é humana e responde sem fila de aprovação (relatório 07, C3). Aviso de IA ligado (C4).
- "Aprovado pela Meta" ou "parceiro Meta" antes da App Review e da Business Verification.
- LinkedIn, TikTok, WhatsApp, follow-to-DM (só ManyChat, `CLAUDE.md`).
- Importação de fluxos do ManyChat, SLA de 99,9% e suporte 24 h.
- Uso das marcas Meta, Instagram, ManyChat só para dizer com o que funciona (relatório 07, seção 8).

## 6. Página de venda (e)

**Hospedagem.** Recomendo **domínio separado**: a página institucional em `<domínio>` como ativos estáticos (Cloudflare Pages ou Workers static assets, mesma conta) e o app em `app.<domínio>`. Motivos: o console injeta 35 a 45 KB de CSS por página e não tem cache (relatório 03, W2), a página de venda não deve carregar o Worker do app nem seu tema, e a multi-tenancy muda rotas do Worker (relatório 05). Os URLs `/privacy`, `/terms` e `/data-deletion` ficam no app (a Meta exige) e a página de venda os linka. Alternativa mais barata no estágio de lista de espera: rota `/` no mesmo Worker (zero infraestrutura nova), a trocar antes da campanha paga.

**Seções e esqueleto de texto (pt-BR):**
1. **Hero.** H1: "Publique em todas as suas marcas e transforme comentário em conversa." Sub: "Agendador, caixa de entrada e automação de DM do Instagram num painel só, com preço fixo em reais e Pix." CTA: "Entrar na lista de espera". Selo: "Beta fechado, 10 vagas Fundador".
2. **Problema.** Três dores (dólar, duas ferramentas, preço por contato). Sem números não verificados.
3. **Como funciona.** 3 passos: conecte a conta, escolha a palavra-chave no post, responda pela caixa de entrada. Captura de tela real do console (Home, Automação).
4. **Para quem.** Dois cartões: criador e agência.
5. **O que está incluído e o que não está.** Tabela com os limites da seção 4.3 e "o que o Ecoa não faz" (seção 5).
6. **Preço.** Os planos reais, com Pix e anual. Fundador identificado como preço de beta.
7. **Segurança e dados.** API oficial da Meta, dados por cliente, exclusão a pedido (só depois de C2 estar pronto, relatório 07), suboperadores.
8. **Garantia.** 30 dias (7 dias é lei).
9. **FAQ** (abaixo).
10. **CTA final** e rodapé com razão social, CNPJ, endereço e SAC (Decreto 7.962, relatório 07), links de Termos e Privacidade.

**CTAs:** "Entrar na lista de espera" (dias 1 a 7), "Reservar vaga Fundador com Pix" (dias 8 a 21), "Começar teste de 14 dias" (depois do portão da Meta). Um CTA principal por tela.

**FAQ (perguntas e resposta curta):** Posso ser bloqueado pela Meta? (usa só API oficial, respeita janela de 24 h e limites, mas ninguém garante). A IA responde sozinha? (só se ligar; avisa que é IA; nunca marca call nem dá desconto). Posso trazer minhas palavras-chave do ManyChat? (migração assistida de até 5 para Fundadores). Como pago? (Pix, cartão; nota fiscal). E se eu cancelar? (um clique; exportação e exclusão dos dados). Funciona com LinkedIn? (não no início). Preciso de conta comercial? (sim, conta profissional do Instagram ligada a uma Página do Facebook, `CLAUDE.md` item 8). Meus contatos ficam seguros? (isolamento por cliente, relatório 05).

**Palavras-chave** (volumes NÃO VERIFICADOS, sem ferramenta de SEO): "automação de DM Instagram", "comentário para DM", "agendador de posts Instagram", "alternativa ao ManyChat", "gerenciar várias marcas redes sociais", "automação Instagram API oficial". Uma página, uma intenção principal: automação de DM (menor concorrência esperada em pt-BR, hipótese).

**Metadados (o site atual não tem, relatório 03):**
- `<html lang="pt-BR">`, `<title>` até 60 caracteres: "Ecoa: automação de DM e agendador para Instagram".
- `meta description` de 140 a 155 caracteres, `link rel=canonical`, `og:title`, `og:description`, `og:image` 1200 por 630, `og:locale pt_BR`, `twitter:card`.
- JSON-LD `SoftwareApplication` com `offers` em BRL só quando o preço for cobrado de verdade, e `FAQPage`.
- `robots.txt`, `sitemap.xml`, favicon (já existe `/favicon.ico` no Worker, `src/index.ts:365`).

**Orçamento de desempenho (meta; o painel do relatório 03 mede Home em 15 KiB):** primeiro carregamento até 300 KB transferidos; HTML até 30 KB, CSS até 15 KB, JS até 20 KB (só o formulário); LCP até 2,0 s no p75 em 4G; CLS até 0,05; INP até 150 ms; fontes do sistema; imagens AVIF ou WebP, hero até 150 KB, com `width` e `height`; sem script de terceiro. Medição de audiência sem cookie e com aviso na Privacidade (ferramenta e enquadramento LGPD: NÃO VERIFICADO). O formulário da lista de espera guarda e-mail e consentimento explícito (LGPD).

## 7. Lançamento em 30 dias (f)

Janela sugerida: preparação de 16/12/2026 a 03/01/2027 (paralela), **Dia 1 = segunda 04/01/2027**, dia 30 = 02/02/2027. Se o dono preferir evitar o recesso de fim de ano, o Dia 1 sobe uma semana. O teste é de demanda: entrega real depende de F3 e F4 do relatório 05 e da aprovação da Meta.

**Linha de sucesso (escrita antes):** 150 inscritos qualificados na lista, 10 pré-vendas pagas (Fundador) e 5 entrevistas concluídas em 30 dias. A taxa de inscrição e a meta de 10 são hipóteses minhas (sem painel simulado para comparar). Se vierem menos de 4 pré-vendas pagas, volta-se a preço, oferta e cliente-alvo **antes** de investir em F5.

| Quando | Tarefa | Responsável | Caminho crítico |
|---|---|---|---|
| 16/12 a 03/01 | Resolver perguntas 1 a 5; CNPJ, conta, NFS-e; iniciar Business Verification (prazo NÃO CONFIRMADO, relatório 04) | dono | sim |
| 16/12 a 03/01 | Construir página (seção 6), formulário, textos de Termos, Privacidade e ATD com advogado (relatório 07, seção 12) | dono + agentes | sim |
| 16/12 a 03/01 | Lista de 30 pessoas para entrevistar (criadores e agências conhecidos) | dono | não |
| Dias 1 a 7 | Publicar a página com lista de espera, sem preço de teste; 5 entrevistas; posts orgânicos em perfis do dono | dono | |
| Dia 7 | **Revisão 1:** inscritos (meta 50), perguntas e objeções reais. Mudar o texto se a taxa de inscrição for menor que a esperada | dono | |
| Dias 8 a 21 | Pré-venda Fundador com Pix de R$ 79 (1º mês), reembolsável 100% até a ativação; avisar que a entrega depende da engenharia e da Meta e que a data é uma previsão | dono | portão: provedor de cobrança |
| Dia 14 | **Revisão 2:** pré-vendas (meta 5), conversão da página, pergunta "quanto você pagaria?" nas entrevistas | dono | |
| Dias 15 a 21 | Teste de dois preços dentro da faixa (Pro R$ 99 e R$ 119) em duas versões da página, divisão manual do tráfego | dono | |
| Dias 22 a 30 | Decidir: seguir F5 (se linha de sucesso batida), ajustar preço ou oferta, ou devolver os Pix | dono | |
| Dia 30 | **Revisão 3:** números abaixo | dono | |

**Números por semana:** visitas, inscrição por visita, pré-vendas, reembolsos, perguntas repetidas no FAQ, custo de IA projetado.
**Gatilhos de mudança:** inscrição abaixo de 5% das visitas qualificadas muda o hero; menos de 4 pré-vendas muda preço ou cliente-alvo; qualquer objeção citada em 3 entrevistas vira linha da oferta.

**Respeitando os portões:** a pré-venda não promete data nem uso por quem não tenha papel no app. O beta com Clientes reais só começa com eles adicionados como papéis no app (Standard Access, relatório 05, seção 9), até a App Review. Venda aberta ao público só depois de Business Verification, App Review e Data Use Checkup (relatório 04, "Portões e prazos"). Nenhuma mensagem é enviada a terceiros nesta etapa. **Dia de abertura:** não há run sheet hora a hora, porque não há "abertura" pública antes da Meta; o equivalente é o dia de ativação de cada Fundador (30 minutos com o dono).

## 8. Lacunas e não verificado

- Preços do ManyChat na origem (403); fontes divergem (US$ 15, 29 e 39 para o Pro). Preço de BotConversa e de ferramentas brasileiras de DM não obtido. Base mensal da mLabs não aparece.
- Câmbio, taxa Pix e imposto de 6% são premissas. Provedor de cobrança, Pix recorrente e NFS-e: não escolhi.
- Custo da IA com tokens estimados; voz, imagem e Workers AI sem preço; precisa de medição em `ai_usage.cost_micros`.
- Custo de infraestrutura herdado do relatório 05, que tem premissas próprias (duração do objeto e outras NÃO VERIFICADO).
- Custos fixos do negócio, volume de buscas, ferramenta de analytics e sua conformidade LGPD.
- Teto de testadores no app da Meta e prazo da Business Verification.
- Taxa de inscrição, conversão e 10% de reembolso são hipóteses sem dado.
- O produto em português: a interface do hub é pt-BR no plano (tarefa 1.3), o restante do console ainda é inglês (não verifiquei tela a tela).
- Não abri `.env` nem `MY-SETUP.md`; sem dados de produção. Nenhum texto lido tentou me desviar.

## 9. Fontes

- https://metricool.com/pricing/ (15/12/2026; página truncada, li 100 mil de 175 mil caracteres)
- https://www.mlabs.com.br/planos (15/12/2026)
- https://buffer.com/pricing (15/12/2026)
- https://instantdm.com/pt-br/vs/manychat (15/12/2026, fonte da própria empresa)
- https://www.mlabs.com.br/blog/principais-alternativas-ao-manychat (15/12/2026, sem preços)
- https://help.manychat.com/hc/en-us/articles/25800228332572 e https://manychat.com/pricing (403; só resultados de busca, 15/12/2026)
- https://www.eesel.ai/pt/blog/precos-manychat (resultado de busca, terceiro)
- https://platform.claude.com/docs/en/about-claude/pricing (15/12/2026)
- Relatórios 02, 03, 04, 05, 07; `CLAUDE.md`; `docs/hub/plan.md`; `src/brain.ts:55`; `src/index.ts:365`.
