# Tarefa 10: onboarding self-service, central de ajuda, suporte, e-mails e status

## 1. Perguntas ao dono

Sem AskUserQuestion neste contexto, então ficam aqui.
1. **Beta fechado primeiro?** Recomendo sim: 5 a 20 clientes com papel no app (Standard Access), antes de a Meta aprovar o app para terceiros. Aceita atender o passo do convite de testador à mão?
2. **Teste grátis?** Recomendo 7 dias sem cartão no beta (relatório 07, pergunta 6). Define o e-mail 6 da sequência.
3. **Canal de suporte:** e-mail, WhatsApp ou os dois? Qual horário e qual prazo de resposta prometer (o Decreto 7.962 pede resposta em 5 dias, relatório 07, seção 4)?
4. **Quem manda e-mail:** qual provedor transacional (relatório 05, pergunta 3)? Sem ele não há verificação de e-mail.
5. **Página de status:** pode ficar fora da Cloudflare (recomendo, para não cair junto)?
6. **Cliente com conta pessoal do Instagram:** a Enz ajuda a trocar para profissional na tela do Ecoa (recomendo) ou só manda o artigo?

## 2. Resumo

- O `npm run setup` (`SETUP.md:63-115`) tem 9 passos na Meta feitos pelo dono. No SaaS a Enz é dona do app: o cliente faz só 4 coisas (cadastro, e-mail, login da Meta, escolher modelo).
- O erro que mais derruba ativação é a Página do Facebook não compartilhada no login: DM chega com atraso ou nunca (`docs/TROUBLESHOOTING.md:38,49`). Por isso a tela 5 bloqueia o avanço até a Página estar ok.
- Beta fechado (papéis no app) e lançamento aberto diferem em 2 passos: convite de testador e telas de permissão da Meta. Marcados com [BETA] e [ABERTO].
- Meta de ativação proposta: mediana de 12 minutos do cadastro à primeira DM automática real. É proposta minha, sem dado medido.
- Nada foi enviado nem criado. Os textos de e-mail são roteiro.

## 3. Fluxo da primeira visita até a primeira DM automática

Pré-requisitos do cliente, ditos na tela 1 em linguagem simples: conta do Instagram **profissional** (comercial ou criador), ligada a uma **Página do Facebook**, e a senha do Facebook à mão.

| # | Tela | O que o cliente vê e faz | Sai quando |
|---|---|---|---|
| 1 | Cadastro | Nome, e-mail, senha (mín. 10 caracteres), caixa "li os Termos e a Privacidade" (links; texto final é do advogado, relatório 07). Texto curto: "Leva cerca de 10 minutos. Você vai precisar do Facebook e do Instagram." | Cliente criado (relatório 05, seção 5.10) |
| 2 | Confirme seu e-mail | "Enviamos um link para x@. Vale 30 minutos." Botões: reenviar (após 60 s), trocar e-mail. Abre o link e cai direto na tela 3, já logado. | Link usado |
| 3 | Antes de conectar | Lista de 3 itens com marcas de verificação a confirmar: conta profissional, Página ligada, 2 minutos. Link "Como conferir" abre o artigo A2. Botão **Conectar com o Facebook**. | Clique |
| 4 | Login da Meta (tela da Meta, em inglês) | Um quadro do Ecoa antes: "A Meta vai pedir 3 coisas: seu portfólio, **sua Página** e sua conta do Instagram. Marque as três." Imagem com as caixas marcadas. A Página parece opcional na Meta, mas aqui é obrigatória (`SETUP.md:83`). | Volta ao Ecoa |
| 5 | Escolha a Página | Mostra o que veio da Meta: conta do Instagram e Páginas. Cliente escolhe a Página ligada àquela conta. Teste automático em segundos: conta profissional ok, Página compartilhada ok, permissões ok (equivalente aos itens do `npm run check`, `SETUP.md:108`). Cada item verde ou vermelho com a mensagem da seção 4. Só libera **Continuar** com tudo verde. Substitui `pickUnified` (`src/index.ts:155-164`). | Tudo verde |
| 6 | Seu link | "Qual link as automações devem enviar?" (site, loja, WhatsApp). Vira `SKOOL_LINK`. Pergunta opcional: nome do negócio. IA fica **desligada**, dita em uma linha (`CLAUDE.md`, Setter, `src/ready.ts`). | Salvo |
| 7 | Escolha um modelo | Cartões dos modelos de `src/admin_flows.ts:352-441`: Comentário → link na DM, Comentário → link para seguidores, DM → link + acompanhamento, Resposta a story, Mensagem de boas-vindas, Resposta a menção. O primeiro vem destacado ("o mais usado"). Linguagem: "Quando alguém comentar a palavra X no seu post, mandamos uma DM com o seu link." | Modelo escolhido |
| 8 | Ajuste em 3 campos | Escolher o post (lista dos últimos, com miniatura), a palavra-chave (sugestão do modelo) e a mensagem (já preenchida, trocar "genérico" pelo negócio: os modelos têm textos de exemplo, `SETUP.md:115`). Pré-visualização do celular à direita. Botão **Publicar**. Validação do editor mostra o que falta em português. | Publicado (LIVE) |
| 9 | Teste | Botão **Testar agora** gera o código de 6 dígitos do Test do editor (`CLAUDE.md`, Testing). "Do celular de outra pessoa ou de outra conta, mande este código por DM para @sua_conta." Tela espera e mostra "Chegou" quando a DM do teste for recebida. Alternativa: comentar a palavra de outra conta. Mensagem de que a conta do próprio cliente não vale (`TROUBLESHOOTING.md:52`). | Teste recebido |
| 10 | Primeira DM real | Painel "Tudo pronto": "Sua automação está no ar." Mostra o cartão **Aguardando a primeira DM**, e quando ela sai: "Sua primeira DM automática foi enviada para @fulano." Confete discreto, botão para a Caixa de entrada. | Primeira DM com sucesso |

**Se o cliente trava**, cada tela tem "Preciso de ajuda" com chat ou e-mail e o passo em que está. O e-mail 3 (seção 9) dispara se ele parar nas telas 3 a 5.

**Diferenças [BETA] e [ABERTO]:**

| Ponto | [BETA] papéis no app, Standard Access | [ABERTO] Advanced Access, Business Verification |
|---|---|---|
| Antes da tela 3 | A Enz adiciona o Instagram do cliente como **Instagram tester** no app e o cliente aceita no Instagram (Configurações → Permissões do site → Apps e sites → Convites de testador, `SETUP.md:79`). Tela extra "Aceite o convite" com ilustração. Sem isso, o login funciona mas nenhuma DM chega, sem erro (`TROUBLESHOOTING.md:34,50`). | Não existe. Some o passo e o erro E5. |
| Webhook | Chega para contas com papel. | O app precisa estar Live e verificado (relatório 04, A). |
| Tela da Meta | Aparece o aviso de app em desenvolvimento. O Ecoa avisa antes que isso é normal. | Aviso some. |
| Teto de clientes | Teto de testadores NÃO VERIFICADO (relatório 05, seção 9). | Sem teto por papel. |
| Promessa de data | Convite manual: dizer "em até 1 dia útil". | Imediato. |

## 4. Mensagens de erro em português para os erros conhecidos

Regra: dizer o que aconteceu, quem resolve e o próximo passo, sem sigla. O código técnico fica em "Detalhes" recolhido, para o suporte.

| Id | Situação | Origem | Texto ao cliente |
|---|---|---|---|
| E1 | Limite da Meta (códigos 4, 17, 32, 80002, 80006) | `CLAUDE.md` item 9 | **"A Meta pediu uma pausa."** "O Instagram limita quantas ações cada conta faz por hora. O Ecoa parou de enviar por alguns minutos (de 5 a 60) e retoma sozinho. Nada se perdeu: as DMs ficam na fila. Não precisa desligar nem reconectar." Banner na Home enquanto durar, com horário estimado de retorno. |
| E2 | "thread does not exist" em post viral (code 100, subcode 2534001) | `TROUBLESHOOTING.md:71`, `CLAUDE.md` viral | **"Muita gente comentou ao mesmo tempo."** "O Instagram só deixa uma conta começar cerca de 300 conversas novas por hora. Quem ainda não tinha falado com você ficou na espera. Já respondemos nos comentários pedindo que mandem a palavra por DM, e tentamos de novo mais tarde. Se tiver disparo em massa rodando, pause agora. Não force novas tentativas." |
| E3 | Página do Facebook não compartilhada no login | `TROUBLESHOOTING.md:38,49` | **"Falta marcar a sua Página."** "Na tela da Meta, marque a Página do Facebook ligada ao seu Instagram, além da conta. Sem ela as mensagens chegam atrasadas ou não chegam. [Conectar de novo]" Botão refaz o login e abre o artigo A3. |
| E4 | Conta pessoal em vez de profissional (a Meta não devolve conta, code 100 subcode 33, `CLAUDE.md` item 8) | `TROUBLESHOOTING.md:37` | **"Esta conta do Instagram é pessoal."** "O Ecoa só funciona com conta profissional (comercial ou criador). É grátis e leva 1 minuto: no Instagram, Configurações → Tipo de conta e ferramentas → Mudar para conta profissional. Depois volte e conecte de novo." Link para o artigo A2. |
| E5 | Tester não aceito | `TROUBLESHOOTING.md:34,50` [BETA] | **"Falta aceitar o convite no Instagram."** "Enviamos um convite para @conta. Abra o Instagram, vá em Configurações → Permissões do site → Apps e sites → Convites de testador e toque em Aceitar. Sem isso, as DMs não chegam." Botão "Já aceitei, testar de novo". |
| E6 | Conta não está no portfólio empresarial | `TROUBLESHOOTING.md:39` | **"A Meta não mostrou o seu Instagram."** "Sua conta precisa estar no seu portfólio empresarial. [Ver como adicionar]" |
| E7 | Janela de 24 h fechada | `TROUBLESHOOTING.md:66` | **"Passou de 24 horas."** "O Instagram só deixa mensagens automáticas até 24 horas depois da última mensagem da pessoa. Você pode responder pelo app do Instagram." |
| E8 | "not the thread owner" | `TROUBLESHOOTING.md:67` | **"Outra ferramenta está atendendo esta conversa."** "Se você usa outra ferramenta de DM na mesma conta, não use a mesma palavra nas duas." |
| E9 | "Usuário não encontrado" | `TROUBLESHOOTING.md:65` | **"Essa pessoa não pode mais receber."** "A conta foi apagada ou bloqueou você. Nada a fazer." |
| E10 | Webhook mudo (nada chega) | `TROUBLESHOOTING.md:45-52` | **"Ainda não recebemos nenhuma mensagem."** Lista guiada: Página marcada? convite aceito? teste feito de outra conta? |

## 5. Métricas de ativação

Eventos e onde já existem: `flow_starts` e `flow_sends` registram a primeira execução e o envio (`CLAUDE.md`, Stats); o resto vira tabela nova no plano de controle (`audit_log` ou `activation_events`, relatório 05, seção 7).

| Evento | Marca |
|---|---|
| signup | tela 1 enviada |
| email_verified | tela 2 |
| ig_connected | token salvo |
| page_ok | teste da tela 5 verde |
| automation_published | tela 8 |
| test_received | tela 9 |
| **first_auto_dm_sent** | primeiro envio com sucesso de automação real (não teste) |

- **Tempo até a primeira DM** = `first_auto_dm_sent` menos `signup`. Mediana, p75 e por [BETA]/[ABERTO]. Meta proposta: mediana ≤ 12 min só até o passo 8 (publicado), pois a DM real depende de alguém comentar. Por isso medir também **tempo até a automação publicada** (≤ 10 min) e **taxa que recebe a primeira DM em 7 dias** (≥ 60%).
- **Funil** por tela (queda de uma para a próxima) e **erros por tipo** (E1 a E10). Se E3 passar de 15%, reforçar a tela 4.
- NÃO VERIFICADO: valores base. Nada medido, é a primeira versão.
- Dados do cliente em métricas internas: só contagens e tempos, sem conteúdo de DM (relatório 07, ATD).

## 6. Central de ajuda: índice

1. **Primeiros passos**
   - A1 O que o Ecoa faz e o que ele não faz (sem promessa de resultado; IA desligada por padrão)
   - A2 Como mudar o Instagram para conta profissional
   - A3 Como ligar o Instagram a uma Página do Facebook e marcar a Página no login
   - A4 Conectar o Instagram (com imagens da tela da Meta)
   - A5 [BETA] Aceitar o convite de testador
   - A6 Criar a primeira automação a partir de um modelo
   - A7 Testar sem gastar o limite (botão Testar, código de 6 dígitos)
2. **Automações**: palavra-chave (palavra inteira, sem diferenciar maiúscula, `TROUBLESHOOTING.md:57`), post certo, uma vez por pessoa, botões só no celular, atrasos, etiquetas
3. **Caixa de entrada e contatos**: responder à mão, pausar a IA, janela de 24 horas, etiquetas, exportar
4. **Publicação** (Ecoa): conectar contas, agendar, formatos por rede, o que falhou. LinkedIn só quando liberado (relatório 07, C7)
5. **IA (beta)**: ligar, roteiro, testar em uma conversa, o que ela nunca faz (`docs/AI.md`)
6. **Se algo deu errado**: uma página por erro E1 a E10, "Minhas DMs não chegam", "Automação não dispara", "Tudo parou de uma vez"
7. **Conta e cobrança**: plano, trocar cartão, cancelar (um clique, relatório 07), exportar e apagar dados, adicionar pessoas
8. **Segurança e privacidade**: onde ficam os dados, quem vê, como pedir exclusão

**FAQ curta (10):**
1. Preciso de conta profissional? Sim, é grátis.
2. Por que a Meta pede a Página? Para as DMs chegarem na hora e não esgotarem o limite do app.
3. O Ecoa envia DM para qualquer pessoa? Não. Só quem comentou ou escreveu, até 24 horas depois.
4. Posso perder minha conta do Instagram? Usamos só a API oficial; o risco que a Meta considera é spam e denúncia (`CLAUDE.md`, Broadcasts). Peça permissão e não envie link na primeira mensagem de uma campanha.
5. Por que a DM não chegou? Ver a página "Minhas DMs não chegam".
6. A IA responde sozinha? Só se você ligar. Ela envia sem fila de aprovação (relatório 07, C3), então fale disso com clareza.
7. Posso usar outra ferramenta de DM junto? Não com a mesma palavra.
8. O que acontece se eu cancelar? Exportar e apagar (relatório 05, seção 5.9).
9. Quanto custa? Ver plano; a Meta não cobra nada.
10. Meu post viralizou e muita gente não recebeu: é o limite de conversas novas (E2).

## 7. Playbook de suporte

**Nunca pedir:** senha do Facebook ou do Instagram, códigos de verificação, token, segredo do app. Se o cliente mandar, apagar a mensagem e orientar a trocar a senha. Prints devem ter dados de terceiros cobertos.

**Pedir sempre:**
- e-mail da conta no Ecoa e @ do Instagram;
- hora aproximada do problema (com fuso);
- print da tela e do banner de erro;
- link do post e a palavra usada;
- se a conta é profissional, se há Página ligada e se o convite foi aceito.

**Verificar do lado da Enz (painel interno, nunca no banco de produção do cliente sem necessidade):**

| Sintoma | Verificar | Referência |
|---|---|---|
| Nada chega | `tenant_health.last_webhook_at`; conta em `tenant_accounts`; Página compartilhada (`page_id` salvo) | relatório 05, seção 7; `CLAUDE.md` item 8 |
| DM chega com 1 min de atraso | Página não compartilhada (só a sincronização pega) | `TROUBLESHOOTING.md:49` |
| Automação não dispara | Estado LIVE, palavra inteira, post, "já recebeu" | `TROUBLESHOOTING.md:54-61` |
| Envios param | `meta_hold` por faixa (`ig`, `fb`, `pg`, `app`) e `meta_usage` acima de 75% | `CLAUDE.md` item 9 |
| Falha de envio | `errors` do Cliente e a razão da Meta na Home ("Delivery problems") | `schema.sql:260` |
| Pós-viral | Fila de comentários `queued` e novos comentários recusados por hora | `CLAUDE.md`, viral |
| Pagamento | `subscriptions.status` | relatório 05, seção 7 |

**Regras:** não reiniciar nem refazer deploy para "consertar" limite da Meta (`TROUBLESHOOTING.md:82`); nunca forçar novas tentativas em massa; se a Meta responder 613, 368 ou "ação bloqueada", avisar o cliente para parar tudo por 1 dia. Incidente com dados: seguir o plano do relatório 07 (C9, 3 dias úteis, aviso da Enz ao cliente em 24 a 48 h).

**Prazos propostos** (decisão do dono): primeira resposta em 1 dia útil [BETA] e 2 [ABERTO]; máximo 5 dias, como pede o decreto.

Lacuna que o suporte precisa: o `npm run check` é um comando de terminal e o cliente não o usa. Recomendo uma página **Diagnóstico** no console com os mesmos itens (webhook respondendo, Página compartilhada, tester, Página ligada), que o suporte também lê. Custo e esforço não estimados.

## 8. Página de status

- **Local:** `status.<domínio>`, fora da Cloudflare (recomendo), para não cair junto. Provedor: NÃO VERIFICADO (decisão do dono).
- **Componentes:** Console (site), Recebimento de mensagens (webhook), Envio de DMs, Publicação de posts, Respostas da IA, Instagram e Meta (externo), LinkedIn (quando existir).
- **Fontes:** cron de controle e `tenant_health` por Cliente (relatório 05, seção 5.6), `meta_app_state` para o limite global do app, erros por componente.
- **O que mostrar:** estado atual, histórico de 90 dias, incidentes com linguagem simples. Exemplo: "Limite da Meta: algumas contas podem ter envios atrasados. Nada se perde." Ao ocorrer E1 em muitas contas, publicar incidente sem culpar a Meta.
- **Por cliente:** o banner da Home (E1, E2) mostra a situação da conta. A página pública mostra só a plataforma.
- **Inscrição:** e-mail para avisos de incidente e manutenção. Migrations em ondas (relatório 05, seção 5.10) avisadas com antecedência.

## 9. Sequência de e-mails de boas-vindas (roteiro, nada enviado)

Tom: segunda pessoa, frases curtas, sem jargão. Assunto e gancho; corpo final é do dono.

| # | Quando | Assunto | Conteúdo |
|---|---|---|---|
| 1 | Cadastro, na hora | Confirme seu e-mail | Link de 30 minutos. O que vem a seguir em 3 linhas. |
| 2 | Após verificar | Vamos conectar seu Instagram | 3 itens que precisa ter (profissional, Página, Facebook). Botão para a tela 3. [BETA] avisa que vai chegar um convite do Instagram. |
| 3 | 1 dia sem conectar | Ficou alguma dúvida na conexão? | Os dois erros mais comuns (E3, E4) com os artigos A2 e A3, e botão de resposta. |
| 4 | Conectou | Escolha seu primeiro modelo | Passo 7, dica de palavra curta, link do artigo A6. |
| 5 | Publicou | Teste antes de divulgar | Como usar o Testar (A7), lembrar a janela de 24 horas. |
| 6 | Primeira DM real | Sua primeira DM automática saiu | Parabéns, 1 próximo passo (segundo post ou boas-vindas). Se houver teste grátis, dias restantes. |
| 7 | 3 dias depois | Como está indo | Número de DMs enviadas, link para a Home, convite a responder. |
| 8 | 7 dias, sem DM real | Precisa de ajuda? | Oferta de ajuda guiada e as 3 causas mais comuns (palavra, post, janela). |

Regras: toda mensagem tem opção de sair (apenas as de relacionamento, não as transacionais) e o endereço da empresa (Decreto 7.962, relatório 07). Cadência e consentimento de marketing: advogado.

## 10. Documentação a mudar ou criar

- `SETUP.md` e `docs/TROUBLESHOOTING.md` ficam como guia do operador (Enz) e para quem hospeda por conta própria. Acrescentar neles que o cliente SaaS não precisa dessas páginas.
- Reescrever em pt-BR, linguagem simples: A1 a A7 e a página de cada erro E1 a E10 a partir de `TROUBLESHOOTING.md`. `docs/HOW-IT-WORKS.md` e `docs/AI.md` estão em inglês: não lidos por inteiro (li o começo de HOW-IT-WORKS e os títulos de AI), traduzir e trocar "seu Cloudflare" por "o Ecoa".
- `README.md` (FAQ "Where is my data?") deve ser reescrito (relatório 07, C6).
- Os modelos de `src/admin_flows.ts:352-441` já estão em pt-BR. Textos de exemplo ("YouTube, IA, guia grátis", `SETUP.md:115`) devem ser trocados por exemplos neutros.

## 11. Lacunas e não verificado

- Não li `docs/AI.md` e o resto de `HOW-IT-WORKS.md` por inteiro, nem o texto de `src/admin_flows.ts` além dos nomes dos modelos. Não abri `.env` nem `MY-SETUP.md`.
- NÃO VERIFICADO: teto de testadores no beta; texto exato das telas atuais da Meta (mudam, `SETUP.md:69`); se `tenant_health`, `activation_events` e a página Diagnóstico existirão (são propostas, F5 do relatório 05); tempo de convite aceito pela Meta; texto de login da Meta para clientes de terceiros; prazos de suporte; provedor de status.
- As metas da seção 5 e os prazos da seção 7 são propostas minhas, sem dado.
- O limite de 300 conversas novas por hora não é documentado pela Meta (`CLAUDE.md`, viral): a mensagem E2 diz "cerca de".
- O comportamento de E4 (conta pessoal) é inferência: o repositório só registra o sintoma "Meta didn't share an Instagram account" (`TROUBLESHOOTING.md:37`), não a causa por conta pessoal. Testar com conta real.
- Não verifiquei se a Meta ainda permite a rota "Instagram Login" para clientes sem Página (relatório 04 não confirma).

## 12. Fontes

- Locais: `docs/produto/relatorios/04-plataformas.md`, `05-arquitetura-multitenant.md`, `07-conformidade.md`; `SETUP.md:63-115`; `docs/TROUBLESHOOTING.md`; `docs/HOW-IT-WORKS.md` (início); `docs/AI.md` (títulos); `CLAUDE.md`; `src/admin_flows.ts:352-441`.
- Nenhuma fonte web nova. Nenhum conteúdo lido tentou desviar a tarefa.
