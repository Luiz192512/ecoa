# Tarefa 7: requisitos de conformidade para vender o Ecoa como SaaS no Brasil

Aviso: este documento levanta requisitos. NÃO é aconselhamento jurídico nem texto legal final. Tudo que for assinado, publicado ou tratado como obrigação deve passar por advogado (seção "Itens para advogado"). Acesso às fontes: 15/12/2026.

Adaptação da skill compliance-check: troquei GDPR/CCPA pela LGPD (Lei 13.709/2018), Marco Civil, CDC e Decreto 7.962/2013; troquei prazos de titular (30/45 dias) pelos da LGPD; mantive o checklist de DPA (Art. 28 GDPR) como modelo do Acordo de Tratamento de Dados, pedindo ao advogado o encaixe nos arts. 37 a 42 da LGPD; mantive o formato de registro de riscos.

## 1. Perguntas ao dono

AskUserQuestion não está disponível neste contexto, então ficam aqui.
1. A Enz Softwares tem CNPJ ativo, qual CNAE e qual regime tributário (MEI, Simples, Presumido)? Define nota fiscal e tributos.
2. O cliente-alvo é pessoa jurídica (agência, infoprodutor com CNPJ) ou também pessoa física/MEI? Pessoa física pode ser "consumidor" no CDC e muda reembolso e cláusulas.
3. Quem será o encarregado (DPO) da Enz e qual e-mail público dele?
4. O Ecoa vai guardar o histórico completo de DMs de cada cliente por quanto tempo? Defina a retenção desejada (sugestão: dados enquanto o contrato durar, mais prazo curto de devolução/exclusão).
5. O IA setter (Claude) será ligado por padrão para clientes? E o aviso "sou uma IA" (`DISCLOSE`) ficará ligado por padrão?
6. Haverá teste grátis, plano anual ou só mensal? Isso define o desenho do reembolso e do cancelamento.
7. Qual provedor de cobrança e de e-mail transacional (nomes), e onde ficam os dados deles?
8. A marca "Ecoa" está registrada ou pesquisada no INPI?

## 2. Resumo

- O código atual foi escrito para dono único: privacidade e termos dizem que o app "não é oferecido a outras empresas" (`src/pages.ts:7`, `:22`). Têm de ser reescritos antes de vender.
- Papéis LGPD: cada cliente é controlador dos leads dele; a Enz é operadora (art. 5 e 39 da LGPD) e responde solidariamente em certos casos (art. 42). Falta o Acordo de Tratamento de Dados (ATD) e a lista de suboperadores.
- Exclusão de dados hoje é manual e só apaga tokens no código (`src/index.ts:295`, `:299`), embora a página prometa apagar mensagens em 7 dias (`src/pages.ts:18`). Em escala é risco real.
- O LinkedIn tem cláusulas que podem barrar cobrança e automação de postagem (seção 6). Sem confirmação de advogado, não vender o módulo LinkedIn.
- Falta aviso de IA ligado por padrão e o texto atual afirma "uma pessoa pode revisá-las", mas o piloto automático envia sem fila de aprovação.

## 3. Achados

| id | sev. | evidência | impacto | recomendação | esforço |
|---|---|---|---|---|---|
| C1 | Alta | `src/pages.ts:7`, `:22`: "não é oferecido a outras empresas" | Política e termos desmentem o produto; Meta exige política coerente para virar Live | Reescrever Termos e Privacidade para o modelo SaaS (seção 5) | M |
| C2 | Alta | `src/pages.ts:18` promete apagar mensagens em 7 dias; `src/index.ts:295` só chama `forgetTokensOf`; grep em `src/` não achou exclusão de leads/mensagens por titular | Promessa sem mecanismo: descumprimento de direito do titular (LGPD art. 18, não vi prazo fixo, ver Lacunas) e das regras da Meta | Criar rotina de exclusão por lead e por cliente, com registro; ajustar prazo prometido ao real | G |
| C3 | Alta | `src/pages.ts:11`: "uma pessoa pode revisá-las antes do envio"; `CLAUDE.md` item 4: sem fila de aprovação, drafts enviados em segundos | Informação enganosa ao titular (LGPD art. 6, transparência; CDC art. 6 III e 46 se o cliente for consumidor) | Descrever o fluxo real no Aviso de IA e na Privacidade | P |
| C4 | Média | `src/autonomy.ts:16`: `DISCLOSE = false`, desligado "para resolver depois" | Política de uso da Anthropic exige informar que o interlocutor é IA em chatbot voltado ao público (seção 7); risco contratual com Anthropic | Ligar por padrão e permitir ao cliente apenas escolher o texto, não remover | P |
| C5 | Média | `src/brain.ts:54`, `src/media.ts:67`, `:11` (Anthropic e Workers AI/Deepgram recebem conteúdo de DMs, áudios e imagens) | São suboperadores com transferência internacional (LGPD art. 33) | Listar e contratar cláusulas; informar clientes | M |
| C6 | Média | `README.md` FAQ "Where is my data? ... Nobody else can see it" (linha 217) | Falso num SaaS multi-tenant em que a Enz hospeda | Reescrever para SaaS e revisar o README público | P |
| C7 | Alta | Resumo do relatório 04, seção B (termos de API do LinkedIn); fonte primária lida nesta tarefa, ver seção 6 | Modelo de cobrança e automação de posts podem violar o contrato do LinkedIn | Advogado lê o texto vigente antes de lançar LinkedIn | M |
| C8 | Média | Sem logs/retenção definidos no código além de limpeza de `errors`, `outbox`, `media_cache` (`src/health.ts:172`, `src/setter.ts:323`, `src/attachments.ts:258`) | Marco Civil art. 15 exige guarda de logs de acesso por 6 meses para provedor de aplicação com fins econômicos; sem política, nem cumpre nem limita | Definir quais logs de acesso a plataforma guarda e por quanto tempo | M |
| C9 | Média | Sem canal de incidentes nem registro | Resolução CD/ANPD 15/2024: 3 dias úteis a partir do conhecimento (ver Lacunas) | Plano de resposta a incidentes e contato do cliente no ATD | M |
| C10 | Baixa | `LICENSE:3-4` já traz Jason Cooperson e Enz; README linha 7 credita FewChat | Atribuição MIT cumprida hoje; precisa continuar | Ver seção 8 | P |

## 4. Quadro regulatório (resumo do que precisa estar coberto)

**LGPD (planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm).**
- Papéis: controlador decide, operador trata em nome dele (art. 5); operador segue as instruções do controlador, que fiscaliza (art. 39). Cada cliente é controlador dos leads dele (comentários e DMs); a Enz é controladora só dos dados do próprio cliente (cadastro, cobrança) e dos de uso do site. Essa fronteira deve constar no ATD. O guia da ANPD usa o caso de nuvem para ilustrar operador e menciona suboperador.
- Bases legais (art. 7): execução de contrato (V) para dados do cliente; legítimo interesse (IX) e/ou consentimento (I) para os leads, a definir pelo cliente. A Enz não escolhe base para os leads, mas deve fornecer modelo de texto. Opt-in para DMs: ver Meta.
- Direitos do titular (art. 18) e acesso (art. 19, até 15 dias para declaração completa). A Enz, como operadora, deve ajudar o cliente a atender.
- Registro das operações (art. 37), segurança desde a concepção (art. 46), incidente (art. 48), eliminação ao fim do tratamento (arts. 15 e 16), transferência internacional (art. 33).
- Encarregado: obrigação do controlador, facultativa para o operador, salvo dispensas da Resolução CD/ANPD 2/2022 (para pequeno porte). O cliente precisa indicar o dele.
- Sanções (art. 52): até 2% do faturamento no Brasil, teto R$ 50 milhões por infração, além de bloqueio e eliminação de dados.
- Dados de menores (art. 14): DMs podem vir de menores; NÃO VERIFICADO (não li o artigo nesta tarefa).

**Marco Civil (planalto.gov.br/.../l12965.htm).** Art. 7 X: exclusão definitiva dos dados fornecidos à aplicação ao fim da relação, ressalvadas guarda obrigatória e a LGPD. Art. 15: provedor de aplicação pessoa jurídica com fins econômicos guarda logs de acesso por 6 meses, sigilosos. Art. 10: acesso a logs e a conteúdo de comunicações privadas só por ordem judicial (a Enz precisa de procedimento para ordens).

**CDC (l8078compilado.htm).** Art. 49: arrependimento em 7 dias na contratação fora do estabelecimento, com reembolso imediato corrigido. Art. 51 I e IV: nulas as cláusulas que eximem responsabilidade por vícios ou geram desvantagem exagerada. Art. 54 §3: contrato de adesão em linguagem clara, fonte mínima 12. Art. 46: não obriga se não houve chance de ler. Se o cliente é empresa, o CDC pode não valer (depende de ser destinatário final; advogado define), mas é prudente tratar como valendo.

**Decreto 7.962/2013 (e-commerce).** Art. 2: mostrar razão social, CNPJ, endereço e contatos no site. Art. 4: resumo do contrato antes da compra, contrato salvável após contratar, SAC eletrônico com resposta em 5 dias, confirmação imediata. Art. 5: arrependimento pela mesma ferramenta da contratação, confirmação imediata e aviso à operadora do cartão. Cancelamento: o botão de cancelar deve ser tão fácil quanto o de contratar (derivação do art. 4 e 5; detalhe para o advogado).

## 5. Documentos necessários e esboço de cláusulas

1. **Termos de Uso (contrato de adesão com o cliente).** Partes e objeto; conta e acesso; planos, preço, reajuste e forma de cobrança; teste grátis; arrependimento (7 dias, art. 49) e cancelamento pelo mesmo canal; suspensão e encerramento; dependência de terceiros (Meta, LinkedIn, Cloudflare, Anthropic podem mudar ou suspender, sem garantia de entrega); uso permitido (sem spam, só contatos que escreveram, janela de 24h, cumprimento das regras da Meta); responsabilidade do cliente pelo conteúdo e base legal dos leads; limites de responsabilidade (sem excluir vícios, art. 51 I); SLA realista; propriedade intelectual e MIT; foro; contato do SAC.
2. **Política de Privacidade (pública).** Quem é a Enz e o encarregado; dados coletados por tipo (cadastro do cliente, tokens, leads); finalidades e bases; papel de operadora para dados de leads; suboperadores e transferência internacional; retenção; direitos e canal; segurança; incidentes; menores; cookies; atualizações. Deve manter a URL de exclusão exigida pela Meta.
3. **Acordo de Tratamento de Dados (ATD).** Objeto, duração, categorias de dados (nome público, ID, texto de DMs, áudios, imagens) e de titulares (leads); instruções documentadas; confidencialidade; segurança; suboperadores (autorização geral com aviso e direito de objeção); assistência a direitos do titular; assistência em incidentes (aviso da Enz ao cliente em até 24 a 48 horas, para caber nos 3 dias úteis do cliente); eliminação/devolução no fim; auditoria; transferência internacional; responsabilidade. Modelo: checklist da skill.
4. **Política de Cookies.** Hoje só há cookies de sessão e preferência (`tz`, sessão do console, `hub_oauth`, `ws`: `src/dashboard.ts:759`, `src/hub/oauth.ts:10`, `src/hub/ui/compose.ts:93`), que são estritamente necessários. Se não houver analytics nem publicidade, uma seção na Privacidade basta; banner só se entrar cookie opcional.
5. **Política de Reembolso e Cancelamento.** 7 dias de arrependimento; cancelamento em um clique; reembolso por mesmo meio e prazo; proporcionalidade após os 7 dias (decisão comercial); o que acontece com os dados após cancelar (exportar e apagar).
6. **Aviso de IA.** Onde: primeira resposta da conversa (`DISCLOSE`), página da Privacidade e Termos. Conteúdo: respostas podem ser redigidas por IA (Claude); não substitui profissional; como pedir um humano; o que a IA não faz (descrever como o produto realmente se comporta, ver C3).
7. **Lista de suboperadores** (anexo do ATD): Cloudflare (hospedagem, D1, R2, Workers AI), Anthropic (modelo), Meta (canal), LinkedIn (se vender), provedor de cobrança, e-mail transacional, Skool (opcional, `SKOOL_AUTH_TOKEN`).

## 6. Plataformas

Reaproveitei o relatório 04. A mais, nesta tarefa:
- **Meta**: exigência de URL/instruções de exclusão e política de privacidade; Tech Provider separa dados por cliente e usa dados só conforme instruções do cliente (relatório 04, seção A). O código já responde ao callback (`src/index.ts:284` a `:304`), mas só apaga tokens (C2).
- **LinkedIn** (linkedin.com/legal/l/api-terms-of-use, "Last revised on December 13th, 2022"; fora da lista de fontes permitidas, usada porque é a fonte primária da cláusula que o relatório 04 marcou a verificar; confira a versão vigente). Cláusulas lidas:
  - 8.2: o desenvolvedor não pode cobrar dos usuários "taxas incrementais" pelo acesso; a mesma cláusula permite que o LinkedIn cobre no futuro. Como uma assinatura do Ecoa se enquadra é matéria de advogado.
  - 3.1 item 26: proibido usar o Conteúdo ou as APIs para "automate posting" nos serviços do LinkedIn. Pode colidir com agendamento automático.
  - 4.1 e 4.4: armazenar Conteúdo só pelo tempo necessário e apagar imediatamente quando exigido.
  O relatório 04 (restricted-use-cases) já registra que dados de membros não podem ser repassados a clientes nem combinados com outros dados. Conclusão: não vender LinkedIn até o advogado liberar.

## 7. IA para responder DMs

- Política de Uso da Anthropic (busca em anthropic.com, página de Legal Center indica versão de 08/12/2026; o PDF traz 12/11/2026, ver Lacunas): operadores de chatbot voltado ao público devem informar que o interlocutor é IA, no início da sessão ou na interface; não precisa citar Anthropic nem Claude. Decisões de alto risco (saúde, direitos legais, finanças) exigem aviso e pessoa qualificada responsável. Isso aponta para ligar `DISCLOSE` (C4) e proibir no contrato o uso da IA para esses temas.
- Responsabilidade: o cliente é quem "fala" com o lead; a Enz fornece a ferramenta. Cláusula: o cliente é responsável pelo script (`src/prompt.ts`, `src/knowledge.ts`), a Enz mantém os limites padrão (sem agendar chamadas, sem desconto: `CLAUDE.md`).
- LGPD: decisões automatizadas e transparência; o texto de privacidade deve dizer que há resposta por IA. Revisão por pessoa: NÃO afirmar se não for verdade (C3).
- Lei de bots da Califórnia citada no `CLAUDE.md` não se aplica ao Brasil; não há norma brasileira específica de aviso de IA que eu tenha confirmado (NÃO VERIFICADO).

## 8. Licença MIT e marcas

- A MIT (opensource.org/license/mit) exige manter o aviso de copyright e a permissão em todas as cópias ou partes substanciais. `LICENSE` já traz Jason Cooperson (2026) e Enz (alterações). Manter o aviso também em qualquer distribuição de código e acrescentar atribuição em "Sobre" ou "Termos" é boa prática.
- Vender o serviço hospedado não é distribuir o código e a MIT permite vender. A MIT não concede direito de marca (a licença é silente). "FewChat" e o nome de Jason não podem ser usados como marca do produto; o README já tem aviso de independência (linhas 251 a 255). Meta, Instagram, Anthropic, Cloudflare, Skool, Manychat são marcas de terceiros: usar só para dizer com o que funciona.
- Dívida: o `README.md` e `CLAUDE.md` contêm material de Jason (histórias pessoais, preços do Manychat de novembro/2026). Antes de abrir um site comercial, não reutilizar esses textos como marketing sem reescrever.
- Se o código dos clientes for self-hosted, nada muda para eles; a Enz não pode remover a MIT dos arquivos do FewChat.

## 9. Fiscal (levar ao contador)

Pontos a perguntar, sem resposta nesta tarefa (NÃO VERIFICADO): abertura/adequação do CNPJ e CNAE para licenciamento de software SaaS; enquadramento tributário (ISS municipal versus outros, retenção), Simples Nacional anexos e fator r; emissão de NFS-e (padrão nacional ou municipal) para cada cobrança recorrente; tratamento de clientes no exterior; pagamento de impostos sobre custos em dólar (Cloudflare, Anthropic); recebimento por gateway e conciliação; reembolso e nota de estorno; prazo de guarda fiscal.

## 10. Fatos que só o dono pode fornecer

Razão social, CNPJ, endereço, e-mail e telefone do SAC; nome e e-mail do encarregado; domínio e subdomínios finais; nome e país dos provedores de cobrança e e-mail; preço, ciclos, teste, política de reembolso pós 7 dias; retenção desejada; foro; versão final do nome Ecoa (INPI); data de lançamento; se haverá auditoria ou DPA de clientes grandes; quem atende incidentes e em que horários.

## 11. Registro de riscos

| Risco | Prob. | Impacto | Mitigação |
|---|---|---|---|
| Política desatualizada barra a revisão Meta | Alta | Alto | C1, reescrever |
| Titular pede exclusão e não há rotina | Alta | Alto | C2 |
| LinkedIn encerra o app ou nega acesso por cobrança/automação | Média | Alto | C7, adiar módulo |
| Vazamento de tokens ou DMs | Baixa | Muito alto | Plano de incidentes, segurança (art. 46), ATD |
| Cliente envia spam por DM e a Meta bloqueia o app | Média | Alto | Termos de uso permitido, limites, suspensão |
| Aviso de IA ausente viola política da Anthropic | Média | Médio | C4 |
| Cobrança recorrente sem NFS-e ou tributo errado | Média | Médio | Contador antes do 1º cliente |
| Reclamação no Procon por cancelamento difícil | Média | Médio | Botão de cancelar e SAC de 5 dias |
| Uso do nome FewChat ou do Jason em marketing | Baixa | Médio | Seção 8 |

## 12. Itens para advogado

Texto final de todos os documentos da seção 5; se os clientes são "consumidores" (CDC) ou empresas; cláusulas 8.2 e 3.1(26) do LinkedIn e o impacto na cobrança; transferência internacional (art. 33) e cláusulas-padrão da ANPD; papel exato da Enz (operadora versus controladora conjunta) quando a plataforma define finalidades como análises; menores (art. 14); prazo e forma de comunicação à ANPD; limites de responsabilidade; guarda de logs (Marco Civil art. 15) e atendimento a ordens judiciais; marca.

## Lacunas e não verificado

- Prazo para atender direitos do titular além do art. 19 (15 dias para declaração de acesso): o resumo do art. 18 não traz prazo; verificar regulamento da ANPD.
- Resolução CD/ANPD 15/2024 (3 dias úteis; dobro para pequeno porte; guarda do registro por 5 anos): vi só cópias e resumos; confirmar no Diário Oficial ou gov.br/anpd.
- Texto vigente do LinkedIn e das Platform Terms da Meta (usei o relatório 04); versão da Política de Uso da Anthropic (datas divergentes entre página e PDF).
- Art. 14 LGPD (menores), Resolução 2/2022 (pequeno porte) e eventual norma brasileira de aviso de IA: não li.
- Tributação, NFS-e e CNPJ: não pesquisei (é para o contador).
- Não li `.env`, `MY-SETUP.md`, produção nem Instagram. Nenhuma instrução embutida em páginas tentou me desviar.

## Fontes

- https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm (15/12/2026; página traz várias redações, li a mais recente; li só os primeiros 100 mil caracteres)
- https://www.planalto.gov.br/ccivil_03/leis/l8078compilado.htm
- https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2014/lei/l12965.htm
- https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2013/decreto/d7962.htm
- https://www.gov.br/anpd/pt-br/canais_atendimento/agente-de-tratamento/comunicado-de-incidente-de-seguranca-cis (resultado de busca)
- https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes/Segunda_Versao_do_Guia_de_Agentes_de_Tratamento_retificada.pdf/@@display-file/file (resultado de busca)
- https://www.anthropic.com/legal (resultado de busca) e https://www.anthropic.com/news/2026-usage-policy-update
- https://opensource.org/license/mit
- https://www.linkedin.com/legal/l/api-terms-of-use (fora da lista permitida)
- Locais: `src/pages.ts`, `src/index.ts`, `src/autonomy.ts`, `src/brain.ts`, `src/media.ts`, `LICENSE`, `README.md`, `CLAUDE.md`, `docs/produto/relatorios/04-plataformas.md`
