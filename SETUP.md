# SETUP.md: desta pasta até o Ecoa no ar

O Ecoa publica no Instagram, em Páginas do Facebook e no seu perfil do LinkedIn, mostra os números de cada conta e responde DMs de uma conta do Instagram. Ele roda na sua conta da Cloudflare.

**Se você é uma pessoa:** rode `npm run setup` e siga o que aparecer. Depois faça as seções 6 a 9 desta página (publicação e redes).

**Se você é o Claude (ou outro agente de código):** a pessoa disse "configure isso". Esta página é o seu roteiro. Considere que ela nunca usou um terminal: explique cada passo em uma frase simples antes de fazer, faça tudo o que puder sozinho e entregue a ela só o que precisa das mãos dela (entrar em contas, códigos e termos, colar segredo no `.env`, liberar acesso à conta). Uma coisa de cada vez.

## Regras

- **Quem faz o trabalho é o `npm run setup`.** Não rode comandos do wrangler à mão, não edite `wrangler.jsonc` nem `src/brand.ts` (eles são gerados de `templates/` e `fewchat.config.json`) e não refaça os passos dele. Se ele parar, diz o motivo e o que fazer: resolva e rode de novo. Ele sempre continua de onde parou.
- **Segredo nunca vai para o chat.** A pessoa cola no `.env`. Nunca mostre o conteúdo do `.env` nem do `MY-SETUP.md`.
- **Nunca use `--replace`** sem a pessoa dizer que o Worker existente é uma instalação antiga dela.
- Agente não responde às perguntas do script enquanto ele roda: passe as respostas como opções (abaixo). Rodado por um agente, o script pausa, mostra o que precisa e sai.
- Os arquivos e recursos continuam com o nome `fewchat` (`fewchat.config.json`, banco `fewchat`, fila `fewchat-send`). É proposital: não renomeie. As mensagens do instalador e o `MY-SETUP.md` estão em inglês.

## 0. Antes de começar

- `node -v` mostra 22 ou mais. Se não, instale a versão LTS em nodejs.org e reabra o terminal.
- Uma conta **profissional** do Instagram (Comercial ou Criador de conteúdo). No app: Configurações → Tipo de conta e ferramentas → Mudar para conta profissional. Grátis.
- Uma conta do **Facebook** para o site de desenvolvedores da Meta.
- Uma conta da **Cloudflare** (o setup cria se não existir). Instalar e testar é grátis; **o uso de verdade exige o plano Workers Paid, US$ 5 por mês**. O armazenamento de fotos e vídeos (R2) é grátis até 10 GB, mas a Cloudflare pode pedir um cartão para ligar. Avise isso no começo.
- **Ligue o R2 uma vez:** dash.cloudflare.com → R2 Object Storage → **Enable**. Sem isso o setup para ao criar o bucket.

## 1. Baixar o código

```bash
git clone https://github.com/Luiz192512/ecoa.git
```

```bash
cd ecoa
```

## 2. Três respostas

1. O usuário do Instagram (o da conta que vai responder DMs).
2. O nome da pessoa ou da empresa (aparece na página de privacidade que a Meta exige).
3. Um e-mail de contato (também público nessa página).

Opcionais: o site e um link que as DMs possam enviar. Sem link, vale o perfil do Instagram, e dá para trocar depois em Configurações.

## 3. Rodar o setup

```bash
npm run setup -- --handle=<usuario> --business="<nome>" --email=<email>
```

Acrescente `--website=<site>` e `--link=<link https>` se houver.

Abre uma aba da Cloudflare: a pessoa entra (ou cria a conta grátis) e clica em **Allow**. Depois o setup cria o banco, as duas filas e o bucket de mídia, monta as tabelas, gera as senhas, publica o Worker, escreve o `MY-SETUP.md` e pausa em "Waiting on the Meta app".

Se ele pausar antes:

- **Mais de uma conta na Cloudflare:** ele lista; pergunte qual e rode com `--account=<id>`.
- **Sem endereço workers.dev:** a pessoa escolhe um uma vez em dash.cloudflare.com → Workers & Pages. Rode de novo.
- **Já existe um Worker com esse nome:** pergunte se é uma instalação antiga. Se não, use `--name=fewchat-2`.
- **Erro sobre plano:** Workers Paid em dash.cloudflare.com → Workers & Pages → Plans.
- **Erro no bucket de mídia:** o R2 não foi ligado (seção 0).

Nos endereços abaixo, `<url>` é o endereço do Worker (campo `url` em `fewchat.config.json`).

## 4. O app da Meta (serve às DMs e à publicação)

Com um navegador da própria pessoa (Claude in Chrome ou controle do computador), faça os cliques você mesmo. Fica com ela: entrar no Facebook e digitar senhas, registrar-se como desenvolvedora (códigos e termos), criar portfólio empresarial se não houver, adicionar o Instagram ao portfólio (pede o login do Instagram), criar uma Página nova (só se ela disser que sim), aceitar o convite de testador no Instagram, colar o App secret no `.env` e confirmar a tela final de compartilhamento da Meta.

Sem navegador: a pessoa abre o `MY-SETUP.md`, que traz os passos com os endereços já preenchidos. Acompanhe um por vez.

Os nomes dos botões no site da Meta estão em inglês. A Meta muda as telas: se um rótulo não estiver onde diz, procure o mais parecido na mesma página.

1. developers.facebook.com/apps, com a conta do Facebook que administra o Instagram. Registre-se como desenvolvedor se pedir.
2. **Create app** → qualquer nome → caso de uso **Content management → Manage messaging & content on Instagram** → o portfólio empresarial (ou um novo) → **Create app**.
3. O Instagram precisa estar no portfólio (business.facebook.com/settings → Accounts → Instagram accounts) **e ligado a uma Página do Facebook do mesmo portfólio** (clique na conta → **Connected assets** deve listar uma Página). Se não houver, ligue uma; se não existir nenhuma, crie (Accounts → Pages → Add → Create a new Facebook Page, pode ficar vazia). É obrigatório: veja "A Página" abaixo.
4. Dashboard → **Customize** no caso de uso do Instagram → **API setup with Unified login** → **Create new configuration** → **Create from template**. Anote o **Configuration ID**.
5. Na mesma tela, **Register a new redirect URL**: `<url>/auth/callback` → Save.
6. **Use cases → Customize → Permissions and features**: adicione `business_management` e `pages_show_list`.
7. **Facebook Login for Business → Configurations → Edit**: ativos **Pages** ligado e **Ad accounts** desligado; permissões `business_management`, `pages_show_list`, `instagram_basic`, `instagram_manage_messages`, `instagram_manage_comments`. Save.
8. **App settings → Basic**: app domain (o endereço sem `https://`), privacidade `<url>/privacy`, termos `<url>/terms`, exclusão de dados `<url>/data-deletion`, uma categoria. Anote o **App ID** e o **App secret**. Depois **Publish** no menu lateral. Não precisa de ícone nem de App Review.
9. **App roles → Roles**: adicione o Instagram como **Instagram tester** e aceite no Instagram: Configurações → Permissões do site → Apps e sites → Convites de testador. Sem isso, em algumas contas o login funciona mas nenhuma DM chega, sem erro nenhum. Faça sempre.

O webhook não é um passo: o setup configura sozinho. Se a Meta recusar, rode o setup de novo; se continuar, a pessoa configura à mão em "3. Configure webhooks" copiando o `META_VERIFY_TOKEN` do próprio `.env`.

**A Página.** No login a Meta pede portfólio, Página e conta do Instagram; a Página aparece como opcional, mas para o Ecoa não é. Sem ela compartilhada: os comentários chegam, mas as DMs não (só pela sincronização, um minuto depois), e as mensagens saem do limite do app (cerca de 200 chamadas por hora), que um post movimentado esgota em minutos. Se faltar, ligue a Página (passo 3), entre de novo em `<url>/auth/start` e marque-a.

**App antigo.** Um app criado antes do fim de outubro de 2026 que ainda mostre "API setup with Instagram login" usa outros passos: rode `npm run setup -- --login=instagram` e siga o `MY-SETUP.md`.

Depois, a pessoa cola o **App secret** no `.env`, depois de `META_APP_SECRET=`, e você roda:

```bash
npm run setup -- --app-id=<App ID> --config-id=<Configuration ID>
```

Ele guarda o segredo, publica de novo e pausa em "Connect your Instagram account".

## 5. Conectar as DMs e provar que funciona

No computador (o botão não aparece no celular):

1. Abra `<url>/login` e clique em **Entrar com Instagram**.
2. Entre com a conta da seção 2 e aprove. Na tela de compartilhamento: o portfólio, **a Página ligada ao Instagram** e só aquela conta. O primeiro login conecta a conta; outras são recusadas.

Também dá para entrar com a senha do `MY-SETUP.md` e clicar em **Conectar Instagram** no canto superior esquerdo. Depois:

```bash
npm run check
```

Tudo com ✓, menos "Nothing has ever arrived from Instagram". "Your Facebook Page is shared" precisa do ✓ antes de seguir.

Agora, de uma **segunda** conta do Instagram:

1. **Uma DM.** Ela aparece na Caixa de entrada em segundos. Se não chegar: o app não está publicado (passo 8), o webhook não está configurado (`npm run check` avisa) ou o convite de testador não foi aceito (passo 9). Se chegar só depois de um minuto, a Página não foi compartilhada no login.
2. **Uma automação de comentário.** Automações → **Nova automação** → modelo **Comentário → link na DM** → escolha o post, uma palavra de teste e o link → **Publicar**. Comente a palavra pela segunda conta: a DM chega em segundos.

Os modelos vêm com textos genéricos (YouTube, IA, guia grátis): ajuste para o seu negócio antes de publicar de verdade.

## 6. Ligar a publicação: chaves do Ecoa

Os valores abaixo vão no `.env`, colados pela pessoa. Depois, um `npm run setup` guarda tudo criptografado no Worker.

**Chave que cifra os tokens das redes** (`HUB_TOKEN_KEY`). Gere uma vez:

```bash
openssl rand -base64 32
```

No PowerShell sem openssl:

```powershell
[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
```

O segundo comando exige PowerShell 7. Guarde a chave: **se ela mudar, todas as contas precisam ser reconectadas.**

**Envio de fotos e vídeos** (`R2_ACCESS_KEY_ID` e `R2_SECRET_ACCESS_KEY`). dash.cloudflare.com → R2 Object Storage → **Manage R2 API Tokens** → **Create API token** → permissão **Object Read & Write**, restrita ao bucket `fewchat-media` (ou `<nome>-media`, se usou `--name`). Copie o **Access Key ID** e o **Secret Access Key**: o segundo só aparece uma vez.

## 7. Páginas do Facebook e contas do Instagram

No mesmo app da Meta:

1. **Add use cases** → "Manage everything on your Page".
2. **Facebook Login for Business → Configurations → Create configuration**: tipo **User access token**, ativos Pages e Instagram accounts, permissões `business_management`, `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `read_insights`, `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights`. O ID vai no `.env` como `META_HUB_LOGIN_CONFIG_ID` (não é o mesmo da seção 4).
3. Em **Valid OAuth redirect URIs**, acrescente `<url>/admin/hub/oauth/facebook/callback`.

4. Em **Facebook Login for Business → Settings**, preencha **Deauthorize callback URL** com `<url>/deauthorize`. Assim, se alguém remover o app, o Ecoa apaga os tokens das contas que essa pessoa conectou. Contas conectadas antes de dezembro de 2026 precisam ser reconectadas uma vez para isso valer.

**Só se houver conta do Instagram sem Página:** no produto Instagram do app, cadastre o redirect `<url>/admin/hub/oauth/instagram/callback`, o deauthorize `<url>/deauthorize`, a exclusão de dados `<url>/data-deletion` e coloque o Instagram app ID e secret no `.env` como `INSTAGRAM_APP_ID` e `INSTAGRAM_APP_SECRET`.

Para contas que são suas, o acesso padrão da Meta basta: **não precisa de App Review**.

## 8. Perfil do LinkedIn

1. www.linkedin.com/developers/apps → **Create app**: nome "Ecoa", uma Página do LinkedIn (o LinkedIn exige, mesmo que você só publique no perfil pessoal) e um logo (`docs/hub/design/ecoa-logo-300.png`).
2. Aba **Products**: adicione "Sign In with LinkedIn using OpenID Connect" e "Share on LinkedIn".
3. Aba **Auth**: redirect `<url>/admin/hub/oauth/linkedin/callback`. O Client ID e o Client Secret vão no `.env` como `LINKEDIN_CLIENT_ID` e `LINKEDIN_CLIENT_SECRET`.

## 9. Conectar as redes e publicar um teste

```bash
npm run setup
```

No console:

1. **Marcas:** crie uma marca para cada negócio (ou use a padrão).
2. **Contas:** **Conectar Facebook** (traz as Páginas e os Instagrams ligados a elas) e **Conectar LinkedIn**.
3. **Criar post:** escolha a conta, escreva a legenda, envie uma imagem e clique em **Publicar agora**. Confira na rede. Depois agende um para daqui a alguns minutos e veja no **Calendário**.

## O que cada rede limita

| Rede | Publicação | Números (Analytics) | Validade do acesso |
|---|---|---|---|
| Instagram | imagem só em JPEG; carrossel de 2 a 10; reel de 3 s a 15 min, até 300 MB; vídeo de story até 60 s | disponíveis (carrossel não tem números por item; story só por 24 h) | pelo Facebook não expira; pelo login do Instagram, 60 dias, renovados sozinhos |
| Página do Facebook | imagem até 4 MB; vídeo até 1 GB e 20 min; reel até 90 s | disponíveis, menos métricas que antes (a Meta removeu várias) | não expira |
| LinkedIn (perfil pessoal) | até 20 imagens; vídeo MP4 até 500 MB e 30 min | **não disponíveis** (exigiriam a Community Management API, com aprovação) | 60 dias: **reconecte em Contas quando o Ecoa pedir** |

TikTok não está nesta versão: as regras da API não permitem ferramenta de uso próprio. Página de empresa do LinkedIn também não. DMs e automações funcionam em **uma** conta do Instagram; as outras só publicam e mostram números.

## Extras

- **Alertas no celular** (recomendado): instale o app ntfy, assine um tópico longo e aleatório, coloque em `ALERT_TOPIC=` no `.env` e rode `npm run setup`.
- **Respostas por IA (beta):** veja `docs/AI.md`.
- **Também usa Manychat nesta conta?** Leia "Manychat" no `CLAUDE.md` antes de mover qualquer palavra-chave.
- **Conversas antigas:** `scripts/backfill.mjs` importa o histórico (`CLAUDE.md`, Lab Notes).

## Atualizar

```bash
npm run update
```

Baixa a versão nova, aplica as mudanças do banco (inclusive as `migrations/hub_*.sql`) e publica. `npm run deploy` publica o código **sem** aplicar mudanças do banco.

Se algo não funcionar: `npm run check` e `docs/TROUBLESHOOTING.md`.

## Domínio próprio (opcional)

O domínio precisa estar na mesma conta da Cloudflare. Em `fewchat.config.json`, ponha `"domain": "ecoa.exemplo.com"` e troque `"url"` para `https://ecoa.exemplo.com`, depois rode `npm run update`. A Cloudflare cria o DNS e o certificado sozinha. O endereço `workers.dev` continua no ar para os links já enviados. Cadastre os endereços de retorno (`/auth/callback`, `/admin/hub/oauth/<rede>/callback`, `/deauthorize`, `/data-deletion`) com o domínio novo nos apps da Meta e do LinkedIn: o login só funciona pelo endereço cadastrado.

