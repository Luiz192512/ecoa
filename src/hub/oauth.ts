// Connecting a social account: /admin/hub/oauth/:network/start redirects to the network's consent screen,
// /admin/hub/oauth/:network/callback stores what comes back. The network-specific parts live in the adapters
// (src/hub/net/<network>.ts); this file owns the state check and the storage.
import { logError } from "../health";
import { saveAccount } from "./accounts";
import { importKey } from "./crypto";
import { adapters } from "./net";
import type { HubEnv, Network } from "./types";

const COOKIE = "hub_oauth";
const TTL_S = 10 * 60;
const ACCOUNTS = "/admin/hub/accounts";

export const redirectUri = (req: Request, network: Network) => `${new URL(req.url).origin}/admin/hub/oauth/${network}/callback`;

const back = (req: Request, query: string, cookie?: string) =>
  new Response(null, { status: 303, headers: { Location: `${new URL(req.url).origin}${ACCOUNTS}?${query}`, ...(cookie ? { "Set-Cookie": cookie } : {}) } });
const clear = `${COOKIE}=; Path=/admin/hub/oauth; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

// state = network.workspace.nonce, kept in an HttpOnly cookie scoped to the oauth paths and echoed by the network.
// The callback only accepts a state equal to the cookie's: a forged callback from another site has no cookie value to match.
export async function oauthStart(env: HubEnv, req: Request, network: Network): Promise<Response> {
  const adapter = adapters[network];
  if (!adapter) return back(req, `erro=${encodeURIComponent("Essa rede ainda não pode ser conectada.")}`);
  const ws = new URL(req.url).searchParams.get("workspace") ?? "default";
  if (!/^[\w-]{1,64}$/.test(ws)) return new Response("marca inválida", { status: 400 });
  const exists = await env.DB.prepare("SELECT 1 FROM hub_workspaces WHERE id = ?").bind(ws).first();
  if (!exists) return new Response("marca inválida", { status: 400 });
  const state = `${network}.${ws}.${crypto.randomUUID().replace(/-/g, "")}`;
  let url: string;
  try {
    url = adapter.authUrl(env, state, redirectUri(req, network));
  } catch (e) {
    await logError(env.DB, "hub-oauth", network, e);
    return back(req, `erro=${encodeURIComponent("O app dessa rede ainda não foi configurado no Ecoa (veja o SETUP).")}`);
  }
  return new Response(null, {
    status: 303,
    headers: { Location: url, "Set-Cookie": `${COOKIE}=${state}; Path=/admin/hub/oauth; HttpOnly; Secure; SameSite=Lax; Max-Age=${TTL_S}` },
  });
}

export async function oauthCallback(env: HubEnv, req: Request, network: Network, now = Date.now()): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const cookie = (req.headers.get("Cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w.-]+)`))?.[1];
  const state = q.get("state");
  if (!cookie || !state || cookie !== state || !state.startsWith(`${network}.`)) return back(req, `erro=${encodeURIComponent("A conexão expirou ou não veio daqui. Tente conectar de novo.")}`, clear);
  if (q.get("error")) return back(req, `erro=${encodeURIComponent("A conexão foi cancelada na rede.")}`, clear);
  const code = q.get("code");
  const adapter = adapters[network];
  if (!code || !adapter) return back(req, `erro=${encodeURIComponent("A rede não devolveu a autorização.")}`, clear);
  const ws = state.split(".")[1];
  try {
    const key = await importKey(env.HUB_TOKEN_KEY);
    const { tokens, accounts } = await adapter.exchange(env, code, redirectUri(req, network));
    if (!accounts.length) return back(req, `erro=${encodeURIComponent("Nenhuma conta veio na autorização. Marque as contas quando a rede perguntar.")}`, clear);
    for (const a of accounts) await saveAccount(env.DB, ws, a, a.tokens ?? tokens, key, now);
    return back(req, `ok=${accounts.length}`, clear);
  } catch (e) {
    // Adapters never put tokens in their error messages (their contract); log the failure, show a plain message.
    await logError(env.DB, "hub-oauth", network, e);
    return back(req, `erro=${encodeURIComponent("Não deu para conectar agora. Tente de novo em alguns minutos.")}`, clear);
  }
}
