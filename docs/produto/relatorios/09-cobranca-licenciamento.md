# Tarefa 9: cobrança, assinatura e licenciamento (desenho, sem implementação)

Não é aconselhamento jurídico nem fiscal. Acesso a fontes em 15/12/2026. Nenhuma chave, conta ou chamada de pagamento foi usada.

## 1. Perguntas ao dono

AskUserQuestion não está disponível aqui, então ficam no topo.

1. **Provedor.** Recomendo Stripe Billing como padrão (proração e portal prontos) e Asaas como alternativa se a nota fiscal integrada pesar mais. Qual prefere? A interface `BillingProvider` (seção 3) permite trocar depois.
2. **Teste grátis:** com ou sem cartão? Recomendo 7 dias sem cartão e sem IA nem broadcast (corta custo e abuso). Valores finais vêm do relatório 08.
3. **Cliente PF/MEI ou só PJ?** Define se o arrependimento de 7 dias vale para tudo (relatório 07, pergunta 2). Recomendo aplicá-lo a todos na primeira compra.
4. **Reembolso após os 7 dias:** nenhum (cancela no fim do ciclo) ou proporcional? Recomendo nenhum, por simplicidade.
5. **Marca branca para agências:** recomendo adiar. Se vier, será revenda por contas-filhas, não chave de licença (seção 9).
6. **Prazo de carência** após inadimplência (recomendo 3 dias de aviso, 7 de atraso pleno, suspensão no 8º) e **retenção após cancelar** (recomendo 30 dias somente leitura, depois exclusão).

## 2. Resumo

- Hoje não há nada de cobrança no código: o grep em `src/` por `stripe|asaas|billing|subscription|plan_key|entitle` só achou ocorrências sem relação (`src/health.ts:141`, `src/index.ts:268`).
- Cartão nunca entra no sistema: checkout hospedado e portal do provedor; o Ecoa guarda só `customer_ref` e `subscription_ref`.
- O motor de estados vive no plano de controle (D1 `ecoa-control`) e empurra um **snapshot de entitlements** ao objeto `Tenant`. O motor FewChat só lê o snapshot, sem saber de preço.
- Regra de ouro por estado: **inbound sempre é gravado**; o que para na inadimplência é o envio que custa (IA, broadcast, publicação), nunca o recebimento nem a exportação.
- Licença: **não faz sentido chave de licença em SaaS hospedado**. Marca branca vira `resellers` e `tenants.reseller_id`.

## 3. Provedores para o Brasil

Taxas: as páginas de preço são renderizadas por JavaScript e não consegui extrair valores. **Todas as taxas, prazos de repasse e preços de NFS-e estão NÃO VERIFICADOS**; cotar direto com cada um.

| Critério | Stripe Billing | Asaas | Mercado Pago | Pagar.me |
|---|---|---|---|---|
| Cartão recorrente | sim (Billing) | sim (assinaturas) | sim (NÃO VERIFICADO) | sim (NÃO VERIFICADO) |
| Pix | sim; avulso e recorrente via Pix Automático (docs.stripe.com/payments/pix, lido 15/12/2026) | sim, cobrança Pix (docs.asaas.com, índice lido) | NÃO VERIFICADO | NÃO VERIFICADO |
| Boleto | NÃO VERIFICADO (página de boleto não retornou conteúdo) | sim (índice dos docs) | NÃO VERIFICADO | NÃO VERIFICADO |
| Trial, proração, upgrade e downgrade | nativos (NÃO VERIFICADO nesta tarefa, conhecimento prévio; confirmar em docs.stripe.com/billing) | proração manual (NÃO VERIFICADO) | NÃO VERIFICADO | NÃO VERIFICADO |
| Checkout e portal hospedados | sim | link de pagamento (NÃO VERIFICADO portal de autoatendimento) | NÃO VERIFICADO | NÃO VERIFICADO |
| Webhook assinado | `Stripe-Signature` sobre o corpo bruto (docs.stripe.com/webhooks, lido) | token configurável (NÃO VERIFICADO) | NÃO VERIFICADO | NÃO VERIFICADO |
| NFS-e integrada | não; integrador externo (NÃO VERIFICADO) | possível nativo (NÃO VERIFICADO) | NÃO VERIFICADO | NÃO VERIFICADO |

**Recomendação:** Stripe Billing no v1 por dar ciclo, trial, proração e portal prontos (menos código nosso). Pix e boleto em recorrência pesam no Brasil; se a cotação do boleto ou do Pix Automático não fechar, Asaas. Em qualquer caso a nota fiscal sai por integrador (ex.: Focus NFe, eNotas; NÃO VERIFICADO) disparado pelo evento de pagamento confirmado.

**Interface isolada (módulo `Billing`):** `createCheckout(tenant, plan_key)`, `createPortalSession(tenant)`, `changePlan(sub, plan_key, when)`, `cancel(sub, when)`, `refund(invoice, amount)` e `parseWebhook(rawBody, headers)` que devolve um evento normalizado. Dois adaptadores só se de fato trocar de provedor.

## 4. Planos e entitlements

Divergência com o relatório 05: ele usa `tenants.plan_id` e `plans.id`. Proponho manter `plans.id` interno e acrescentar `plan_key` (texto estável, ex.: `starter`, `pro`), e que `tenants` guarde `plan_key`. Limites continuam em `plans.limits_json` com as chaves do 05 (contas, posts_mes, automacoes, contatos, ia_respostas, ia_micros, midia_gb, assentos), mais `dm_engines` (motores por Cliente, hoje 1) e `features` (liga/desliga: `ai_setter`, `broadcast`, `linkedin`, `skool`, `byok`, `api_tokens`). Valores finais: relatório 08.

**Resolução:** `entitlements(tenant) = limites do plano ⊕ entitlement_overrides ⊕ máscara do estado` (seção 6). O plano de controle grava o resultado no `settings` do `Tenant` como `entitlement_snapshot` com `valid_until` de 48 h e renova a cada mudança e a cada 6 h. Se o controle cair, o objeto continua com o último snapshot, nunca trava o inbound.

Pontos de imposição já listados no 05 (seção 5.8): `saveAccount` (`src/hub/accounts.ts:62`), compositor e `publishTick`, Publish do editor, `aiBlocker` (`src/ready.ts:11`), upload e convite. Contatos: só aviso e bloqueio de automação nova, nunca recusar inbound (05 5.8).

**Downgrade acima do limite:** não apagar nada. Bloqueia criar coisas novas do que excede e mostra faixa; o excedente existente segue até o dono ajustar (30 dias, parametrizável), depois as automações excedentes mais recentes são desligadas, nunca apagadas.

## 5. Fluxos de cobrança

- **Cadastro e trial.** Cadastro cria `tenants.status = trial` com `trial_ends_at`. Sem cartão. Antes do fim, o e-mail leva ao checkout hospedado. Anti-abuso: um trial por `tenant_accounts (network, external_id)` único global (05 5.3) e por e-mail verificado; reincidência pede cartão.
- **Upgrade:** imediato, cobra a diferença proporcional no ciclo atual (proração do provedor). Entitlements mudam quando o evento `paid` chega, não no clique.
- **Downgrade:** vale no fim do ciclo, sem reembolso (evita cálculo de crédito e fraude de vai e volta). Agendado em `subscriptions.pending_plan_key` e `pending_at`.
- **Falha de pagamento (dunning):** cartão: tentativas do provedor (cronograma NÃO VERIFICADO) mais e-mails nossos em D0, D3, D5, D7. Pix e boleto: o provedor emite nova cobrança com vencimento; sem auto-tentativa, então lembretes em D-3, D0, D+3, D+7. Pagar a cobrança em atraso reativa na hora, pelo webhook.
- **Cancelamento:** botão no console, mesma facilidade da contratação (relatório 07, seção 4, Decreto 7.962 art. 4 e 5). Por padrão ao fim do período (`cancel_at_period_end`).
- **Arrependimento (CDC art. 49, 7 dias):** botão "desistir" visível nos 7 dias da primeira cobrança; reembolso integral pelo mesmo meio via `refund`, cancela na hora, entra em somente leitura e exportação por 7 dias. Renovações e upgrades: decisão do advogado. Registrar em `refunds`.
- **Nota fiscal:** evento `invoice.paid` grava em `invoices` com `nfse_status = pending`, enfileira a emissão no integrador, reprocessa até `issued`; reembolso gera cancelamento ou nota de estorno conforme o contador (relatório 07, seção 9, tudo NÃO VERIFICADO).
- **Conciliação:** cron diário no controle lista assinaturas e faturas do provedor e compara com `subscriptions` e `invoices`; diferenças viram `audit_log` e alerta. Mensal: extrato do provedor contra `invoices` pagas e contra as NFS-e emitidas.

## 6. Webhooks idempotentes em Worker

Endpoint `POST /billing/webhook/<provider>` no **Worker de entrada**, não no `Tenant` (o cliente não existe ainda ou está suspenso). Padrão já usado no webhook da Meta: corpo bruto lido uma vez e assinatura verificada antes de qualquer parse (`src/index.ts:47-56`).

1. Ler `req.text()`; verificar a assinatura do provedor com HMAC em tempo constante e tolerância de timestamp (5 min); falha: 401.
2. `INSERT OR IGNORE` em `billing_events (provider, event_id)`. Se já existe com `processed_at`, responde 200 sem refazer (deduplicação).
3. Enfileirar o `event_id` na Queue de cobrança e responder 200 em milissegundos; o consumidor processa. Falha de infraestrutura devolve 5xx para o provedor reenviar.
4. O consumidor **busca o objeto atual na API do provedor** (assinatura/fatura) em vez de confiar no payload, e aplica a transição por comparação de estado. Isso torna eventos fora de ordem e duplicados inofensivos.
5. Transição e `processed_at` numa transação `batch`; efeitos externos (e-mail, NFS-e) só depois, com chave de idempotência `event_id:efeito`.
6. Reenvio manual: painel interno reenfileira um `event_id`; o cron reprocessa `billing_events` com `status = failed` e `attempts < 8`, com recuo exponencial.
7. Segredos do webhook em Worker secrets, nunca no D1. Retenção de payloads: 90 dias (sem dado de cartão por construção).

## 7. Máquina de estados

`tenants.status` (05: trial, active, past_due, suspended, deleting, deleted). **Divergência:** faltam `canceled` (cancelada, ainda em somente leitura) e, para clareza, trato `suspended` como "envio parado por inadimplência ou disputa". Proponho `trial, active, past_due, suspended, canceled, deleting, deleted` (acrescentar `canceled`).

| De | Evento | Para |
|---|---|---|
| trial | checkout pago | active |
| trial | `trial_ends_at` sem pagamento | canceled (somente leitura 30 d) |
| active | fatura falhou/venceu | past_due |
| past_due | pago | active |
| past_due | 7 dias de atraso | suspended |
| suspended | pago | active |
| suspended | 30 dias | canceled |
| active | cancelamento pedido | active com `cancel_at` |
| active, past_due | `cancel_at` atingido ou arrependimento | canceled |
| qualquer | chargeback ou disputa aberta | suspended (liberação manual) |
| canceled | reativar e pagar | active |
| canceled | `retention_days` | deleting, depois deleted (05 5.9) |

**O que o sistema faz por estado** (flags no snapshot):

| Estado | Console | Inbound (webhook, sync) | Automações e flows | IA | Publicação, broadcast | Dados |
|---|---|---|---|---|---|---|
| trial | total, limites de trial | grava | roda | desligada | limite baixo | mantidos |
| active | total | grava | roda | por plano | por plano | mantidos |
| past_due D0 a D3 | total, faixa | grava | roda | roda | roda | mantidos |
| past_due D4 a D7 | total, faixa | grava | roda | **pausada** (custo Anthropic) | broadcast e posts novos pausados | mantidos |
| suspended | somente leitura, exporta | grava | **pausa envio** (flows parked como `rl:`, 05/CLAUDE.md), comentários não são respondidos | pausada | pausado | mantidos |
| canceled | somente leitura, exporta | **para**: webhooks revogados | parados | desligada | parada | mantidos até `retention_days` |
| deleting, deleted | sem acesso | n/a | n/a | n/a | n/a | exclusão real (05 5.9); cobrança e fiscal guardados |

Cuidado de produto: suspender no meio de conversa deixa o lead sem resposta; por isso a faixa avisa o dono desde D0 e a mensagem de "parada" é do dono, não do lead. A janela de 24 h da Meta limita o dano. Comentários na fila têm janela de 7 dias para retomar (CLAUDE.md, "When a post goes viral"): ao reativar, a fila continua só dentro dela.

## 8. Tabelas novas (pseudo-esquema, plano de controle)

Reaproveita `tenants`, `plans`, `subscriptions`, `usage_monthly`, `audit_log` do 05.

- `plans` (estende): id, **plan_key** único, nome, price_cents, currency, interval (month, year), limits_json, features_json, trial_days, ativo, provider_price_ref.
- `subscriptions` (estende): tenant_id, provider, customer_ref, subscription_ref, status do provedor, current_period_end, cancel_at, **cancel_at_period_end, trial_ends_at, pending_plan_key, pending_at, past_due_since, last_event_at, retention_until**.
- `billing_customers`: tenant_id, provider, customer_ref, tipo_doc (cpf, cnpj), doc_mascarado, razao_social, endereço fiscal, email_cobranca. Documento completo fica só no provedor ou selado com a DEK (05 5.5).
- `billing_events`: provider, event_id (chave com provider), tipo, tenant_id, received_at, processed_at, status (new, done, failed, ignored), attempts, last_error.
- `invoices`: id, tenant_id, provider_ref, periodo, valor_cents, metodo (card, pix, boleto), status (open, paid, void, refunded, disputed), due_at, paid_at, nfse_status, nfse_ref.
- `refunds`: id, invoice_id, valor_cents, motivo (arrependimento, manual), solicitado_em, concluido_em, por quem.
- `disputes`: id, invoice_id, provider_ref, status, aberto_em, prazo_resposta, resultado.
- `entitlement_overrides`: tenant_id, chave, valor, motivo, expira_em, criado_por (cortesia, atendimento).
- `dunning_log`: tenant_id, invoice_id, etapa, enviado_em, canal.
- `resellers` e `licenses`: só se a seção 9 for aprovada.

## 9. Licença e marca branca

**Faz sentido chave de licença?** Não no modelo hospedado: o código roda só na conta Cloudflare da Enz, então o controle é o próprio `subscriptions`. Em auto-hospedagem a chave seria contornável, porque o núcleo é MIT (relatório 07, seção 8) e quem hospeda altera o código. Chave só serviria como contrato e suporte, não como proteção técnica.

**Para agências, o desenho certo é revenda hospedada:**
- `resellers` (id, nome, plan_key de atacado, domínio, marca json, status) e `tenants.reseller_id`; a agência paga um plano que inclui N Clientes-filhos (`max_children` no `limits_json`) ou paga por filho.
- Cada filho continua 1 motor, 1 conta DM (decisão do 05); o isolamento não muda.
- Marca (logo, cores, domínio) só na interface do console; o login da Meta mostra o nome do app da Enz (limite de plataforma, NÃO VERIFICADO; checar relatório 04).
- Se um dia houver instalação privada: `licenses` (id, reseller_id, plan_key, limites, domínios, `expires_at`, chave pública de verificação) com token assinado em Ed25519, validado offline e revalidado por "phone home" semanal; expirou, vira modo somente leitura, nunca apaga. Adiar.

## 10. Riscos

| Risco | Prob. | Mitigação |
|---|---|---|
| Chargeback (cartão) ou devolução de Pix | média | prova de uso no `audit_log`, suspensão imediata, taxa de disputa NÃO VERIFICADA |
| Fraude por teste de cartão ou trials em série | média | checkout hospedado do provedor, 1 trial por conta Instagram e e-mail, reincidência pede cartão |
| Cliente inadimplente com automação ativa gerando custo (Anthropic, Workers AI) | alta | IA pausa em D4, teto `ia_micros` já no 05, suspensão em D8 |
| Webhook forjado ou duplicado | média | assinatura em corpo bruto, dedupe por `event_id`, releitura do objeto no provedor |
| Webhook perdido | média | conciliação diária |
| Suspender e deixar lead sem resposta | média | aviso desde D0, lead nunca recebe mensagem de cobrança |
| NFS-e atrasada ou errada | média | fila com reprocesso, contador antes do 1º cliente (07) |
| Exclusão por LGPD versus guarda fiscal | baixa | `invoices` e `billing_customers` ficam; conteúdo de DM não |

## 11. Achados

| id | sev. | evidência | impacto | recomendação | esforço |
|---|---|---|---|---|---|
| B1 | alta | nenhuma lógica de cobrança em `src/` (grep) | sem receita nem limite imposto | módulo `Billing` no plano de controle (seções 3, 8) | G |
| B2 | alta | `src/index.ts:47-56` só verifica assinatura da Meta | webhook de cobrança precisa do mesmo cuidado com idempotência | endpoint dedicado, `billing_events` (seção 6) | M |
| B3 | alta | `src/ready.ts:11` (`aiBlocker`, via 05) só olha prontidão, não plano | IA de inadimplente gasta Anthropic | `aiBlocker` lê o snapshot de entitlements | P |
| B4 | média | 05 seção 7: `tenants.status` sem `canceled`; `plan_id` sem `plan_key`; `subscriptions` sem trial, pendência, carência | estados e downgrade agendado não cabem | estender conforme seções 7 e 8 | P |
| B5 | média | relatório 07, seção 9 | NFS-e sem definição | integrador de nota, validar com contador | M |
| B6 | média | 05 seção 5.9 | exclusão sem ligação com cobrança | `retention_days` por estado `canceled` | P |
| B7 | baixa | relatório 07, seção 4 | arrependimento 7 dias sem fluxo | botão e `refunds` (seção 5) | P |

## 12. Lacunas e não verificado

- Todas as taxas e prazos de repasse dos quatro provedores; Pix Automático e boleto na Stripe; Mercado Pago e Pagar.me por inteiro; portal do Asaas; cronograma de retentativa; NFS-e integrada e integradores.
- Chargeback de Pix (MED) e taxa de disputa.
- Valores dos planos e limites: relatório 08, em paralelo.
- Não li `docs/hub/plan.md` além do índice (seção do plano não afeta cobrança). Não abri `.env` nem `MY-SETUP.md`. Nenhum texto lido tentou desviar a tarefa.

## 13. Fontes

- https://docs.stripe.com/payments/pix (15/12/2026): Pix avulso e recorrente via Pix Automático.
- https://docs.stripe.com/webhooks (15/12/2026): `Stripe-Signature` e corpo bruto.
- https://docs.asaas.com/docs/webhooks (15/12/2026): só o índice (Pix, boleto, assinaturas).
- Páginas de preço (stripe.com/br/pricing, asaas.com/precos-e-taxas, mercadopago.com.br): sem conteúdo extraível.
- Locais: `docs/produto/relatorios/05-arquitetura-multitenant.md`, `07-conformidade.md`, `src/index.ts`, `src/health.ts`.
