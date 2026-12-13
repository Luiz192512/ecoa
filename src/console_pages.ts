// My Profile, at the bottom of the sidebar (the connected Instagram account, light / dark, a link to Help, log out), and
// Help, reached from it (the questions that come up running DM automations on Instagram, a line or two each).

import { me, meAvatar, esc, page, type Role } from "./admin";
import type { Env } from "./setter";
import { icon } from "./theme";

export async function profilePage(env: Env, who: Role): Promise<Response> {
  const acct = await me(env);
  const account = acct?.username
    ? `<div class="acct">${meAvatar(acct)}<div><b>${esc(acct.name || acct.username)}</b><br><small>@${esc(acct.username)} · a conta do Instagram pela qual o Ecoa envia</small></div></div>`
    : `<div class="acct">${meAvatar(null)}<div><b>Nenhuma conta do Instagram conectada</b><br><small>Conecte uma para começar a receber DMs e comentários.</small></div></div>`;
  return page(
    "Profile",
    `<div class="card"><div class="ph"><div><h2>Conta do Instagram</h2></div>${who === "admin" ? `<a href="/auth/start">${acct?.username ? "Reconectar" : "Conectar Instagram"}</a>` : ""}</div>${account}</div>
<div class="card"><div class="ph"><div><h2>Aparência</h2><p>Salva neste navegador.</p></div></div>
<div class="seg" role="group" aria-label="Tema"><button type="button" data-theme-btn="" onclick="setTheme('')">Do sistema</button><button type="button" data-theme-btn="light" onclick="setTheme('light')">Claro</button><button type="button" data-theme-btn="dark" onclick="setTheme('dark')">Escuro</button></div></div>
<div class="card"><div class="ph"><div><h2>Ajuda e sessão</h2><p>${who === "admin" ? "Você entrou como proprietário." : "Você entrou com o login de revisor: só conversas de teste."}</p></div></div>
<a class="li" href="/admin/help" style="margin:0 -12px">${icon("help", 20, 1.8)}<div class="grow"><div class="t">Ajuda</div><div class="s">Dúvidas comuns sobre DMs e automações</div></div>${icon("chevron")}</a>
<a class="li" href="/logout" style="margin:0 -12px">${icon("logout", 20, 1.8)}<div class="grow"><div class="t">Sair</div></div></a></div>`,
    who,
    env,
  );
}

const HELP: [q: string, a: string][] = [
  [
    "Por que uma DM não foi enviada?",
    "O Instagram só permite que automações enviem mensagem a alguém até 24 horas depois da última mensagem, comentário ou toque em botão dessa pessoa. Depois disso, a janela fica fechada até ela escrever de novo. Você ainda pode responder manualmente pelo app do Instagram, que não tem limite.",
  ],
  [
    "Por que o número de Abertas parece baixo?",
    "Abertas conta confirmações de leitura, e o Instagram só as envia para quem as compartilha. Considere um mínimo: pelo menos essa quantidade de pessoas abriu.",
  ],
  ["Por que meus botões não aparecem no computador?", "O Instagram só mostra botões e respostas rápidas no app do celular. No instagram.com a mensagem aparece como texto simples. Teste as automações pelo celular."],
  [
    "Como testo uma automação sem mexer nas estatísticas?",
    "Abra a automação, clique em Testar e envie o código de 6 dígitos por DM para a sua conta a partir de outra conta do Instagram. A versão que está na tela roda em uma cópia oculta, quantas vezes você quiser.",
  ],
  [
    "O que os números da página DMs contam?",
    "Mensagens recebidas não inclui toques em botões. Alcance das automações conta pessoas que receberam uma DM de automação, não mensagens. Taxa de resposta é a parcela delas que escreveu depois. Taxa de cliques é a parcela que tocou em algum botão ou link. As setas comparam com o mesmo número de dias imediatamente antes do período.",
  ],
  ["Posso mandar DM para novos seguidores?", "Não pela API do Instagram: ela não tem evento de novo seguidor. Os gatilhos que existem são palavra-chave em comentário, resposta a story, palavra-chave em DM e mensagem de boas-vindas."],
  [
    "Um comentário não recebeu DM. O que aconteceu?",
    "Cada pessoa recebe uma DM por automação, então um segundo comentário é ignorado. O Instagram também limita as respostas privadas por hora: acima do limite, elas esperam em uma fila e saem conforme abre espaço. As falhas aparecem em Problemas de entrega, na página DMs.",
  ],
  ["Onde foi parar a chave da IA?", "O setter de IA agora tem uma página própria. Ligue ou desligue por lá, para a conta toda, ou em qualquer conversa da Caixa de entrada, só para aquela conversa."],
];

export async function helpPage(env: Env, who: Role): Promise<Response> {
  return page("Help", `<div class="card">${HELP.map(([q, a]) => `<div class="qa"><h3>${q}</h3><p>${a}</p></div>`).join("")}</div>`, who, env);
}
