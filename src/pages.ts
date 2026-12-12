// Public pages Meta requires before the app can go Live (privacy policy, terms, data deletion instructions).
import { BUSINESS, CONTACT_EMAIL, IG_HANDLE, SITE } from "./brand";
import { FAVICON } from "./theme";

const PRIVACY = `<h1>Política de Privacidade</h1>
<p>Última atualização: 28 de outubro de 2026.</p>
<p>Este app é operado por ${BUSINESS} (${SITE}) para gerenciar mensagens diretas e comentários do Instagram da conta @${IG_HANDLE}. Ele não é oferecido a outras empresas ou usuários.</p>
<h2>O que coletamos</h2>
<p>Quando você envia uma mensagem direta para @${IG_HANDLE}, ou comenta em uma das publicações, reels ou vídeos ao vivo da conta, recebemos o texto da mensagem ou do comentário, seu ID de usuário no escopo do Instagram e seu nome de usuário e nome públicos, por meio da API oficial do Instagram.</p>
<h2>Como usamos</h2>
<p>Apenas para ler e responder às suas mensagens, e para enviar o material que você pediu quando seu comentário inclui uma palavra-chave que a conta divulgou (por exemplo, "Comente IA e eu envio o guia"). As respostas podem ser redigidas por um modelo de IA (Claude, da Anthropic), e uma pessoa pode revisá-las antes do envio. Não vendemos seus dados, não os usamos para publicidade nem os compartilhamos com mais ninguém.</p>
<h2>Retenção</h2>
<p>O histórico das conversas é mantido pelo tempo necessário para continuar a conversa e é excluído mediante solicitação.</p>
<h2>Contato</h2>
<p>${CONTACT_EMAIL}</p>`;

const DELETION = `<h1>Exclusão de Dados</h1>
<p>Para excluir tudo o que este app armazenou sobre você (suas mensagens, nome de usuário e ID), envie um e-mail para ${CONTACT_EMAIL} a partir de qualquer endereço, ou envie a DM "excluir meus dados" para @${IG_HANDLE}, e inclua seu nome de usuário do Instagram. Excluímos em até 7 dias e confirmamos em resposta.</p>`;

const TERMS = `<h1>Termos de Serviço</h1>
<p>Última atualização: 28 de outubro de 2026.</p>
<p>O FewChat é uma ferramenta interna operada por ${BUSINESS} (${SITE}) para a conta do Instagram @${IG_HANDLE}. Ele não é oferecido a outras empresas ou usuários, e não há nada para se cadastrar.</p>
<p>Se você enviar mensagem ou comentar em @${IG_HANDLE}, poderá receber respostas escritas ou redigidas com a ajuda de IA e revisadas por uma pessoa. As respostas são informativas e não constituem aconselhamento profissional, financeiro ou jurídico. Você pode parar a qualquer momento, simplesmente não respondendo, ou pedir que uma pessoa assuma, basta dizer.</p>
<p>Seus dados são tratados conforme descrito na nossa <a href="/privacy">Política de Privacidade</a>. Para excluí-los, veja <a href="/data-deletion">Exclusão de Dados</a>.</p>
<p>Dúvidas: ${CONTACT_EMAIL}</p>`;

const PAGES: Record<string, [string, string]> = {
  "/privacy": ["Política de Privacidade", PRIVACY],
  "/terms": ["Termos de Serviço", TERMS],
  "/data-deletion": ["Exclusão de Dados", DELETION],
};

export function legalPage(path: string): Response {
  const [title, body] = PAGES[path] ?? PAGES["/privacy"];
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>${FAVICON}
<style>body{margin:0;background:#fff;color:#1b1b1b;font:16px/1.6 system-ui,sans-serif}main{max-width:680px;margin:0 auto;padding:24px 16px}</style>
</head><body><main>${body}</main></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
