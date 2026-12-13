// The "Marcas" page: every brand (workspace) with its connected accounts, a form to create one, and inline rename and
// recolor. The review login sees it read-only (src/hub/routes.ts also refuses its POSTs).
import { esc, page, type Role } from "../../admin";
import { icon } from "../../theme";
import { listAccounts, listWorkspaces, saveWorkspace } from "../accounts";
import type { AccountStatus, HubEnv, SocialAccount } from "../types";
import { brandColor, HUB_CSS, NET } from "./compose";

const PATH = "/admin/hub/workspaces";
const COLOR = /^#[0-9a-f]{6}$/i;
const STATUS: Record<AccountStatus, [string, string, string]> = { ok: ["OK", "ok", "info"], reconnect: ["Reconectar", "bad", "alert"], limited: ["Limitado pela rede", "lim2", "info"] };

// Page-only bits; buttons, chips, the brand dot and field borders come from HUB_CSS.
const CSS = `<style>
.ws-h{display:flex;align-items:center;gap:10px}.hb .card h2.ws-h{margin:0}
.ws-f{display:flex;flex-wrap:wrap;gap:0 12px;align-items:flex-end}
.ws-f>div{flex:1 1 200px}.ws-f>div.c{flex:0 0 72px}
.ws-f input[type=color]{height:44px;padding:4px}
.ws-f .b{margin:0 0 10px}
.chips .chp{white-space:normal}
</style>`;

interface Draft {
  id?: string;
  name: string;
  color: string;
}

// The fields shared by the create form and each brand's edit form. `k` keeps label ids unique on the page.
const fields = (k: string, d: Draft, button: string) =>
  `<div><label for="n-${k}">Nome</label><input id="n-${k}" name="name" value="${esc(d.name)}" required maxlength="60" autocomplete="off"></div>
<div class="c"><label for="c-${k}">Cor</label><input id="c-${k}" type="color" name="color" value="${esc(d.color)}"></div>
<button type="submit" class="b pri">${button}</button>`;

const chip = (a: SocialAccount) => {
  const [label, cls, ic] = STATUS[a.status];
  return `<span class="chp ${cls}">${cls === "ok" ? "" : icon(ic, 14, 2.2)}${esc(a.name)} · ${NET[a.network]} · ${label}</span>`;
};

async function render(env: HubEnv, who: Role, err = "", draft: Draft = { name: "", color: "#5764fa" }, status = 200): Promise<Response> {
  const [spaces, accounts] = await Promise.all([listWorkspaces(env.DB), listAccounts(env.DB)]);
  const edit = who === "admin";
  const cards = spaces
    .map((w) => {
      const mine = accounts.filter((a) => a.workspaceId === w.id);
      const k = esc(w.id);
      return `<section class="card" aria-labelledby="h-${k}"><h2 class="ws-h" id="h-${k}"><span class="dot" style="background:${brandColor(w.color)}" aria-hidden="true"></span>${esc(w.name)}</h2>
${mine.length ? `<div class="chips" style="margin-top:12px">${mine.map(chip).join("")}</div>` : `<p class="note" style="margin-top:12px">Nenhuma conta conectada ainda. <a href="/admin/hub/accounts">${edit ? "Conectar conta" : "Ver Contas"}</a></p>`}
${edit ? `<form method="post" action="${PATH}" class="ws-f" aria-label="Editar ${esc(w.name)}"><input type="hidden" name="id" value="${k}">${fields(k, w, "Salvar")}</form>` : ""}</section>`;
    })
    .join("");
  const create = edit
    ? `<section class="card" aria-labelledby="h-new"><h2 id="h-new">Nova marca</h2>
${err ? `<p class="note" role="alert" style="color:var(--down);margin-top:8px">${esc(err)}</p>` : ""}
<form method="post" action="${PATH}" class="ws-f">${fields("new", draft, "Criar marca")}</form></section>`
    : "";
  const res = await page("Marcas", `${HUB_CSS}${CSS}<div class="hb">${create}${cards}</div>`, who, env);
  return status === 200 ? res : new Response(res.body, { status, headers: res.headers });
}

export async function workspacesPage(env: HubEnv, _req: Request, who: Role): Promise<Response> {
  return render(env, who);
}

export async function workspacesPost(env: HubEnv, req: Request): Promise<Response> {
  const f = await req.formData();
  const id = String(f.get("id") ?? "") || undefined;
  const name = String(f.get("name") ?? "").trim();
  const color = String(f.get("color") ?? "").trim();
  // A failed rename keeps the create form empty; the message still shows above it.
  const draft = id ? undefined : { name, color: COLOR.test(color) ? color : "#5764fa" };
  if (name.length < 1 || name.length > 60) return render(env, "admin", "O nome precisa ter de 1 a 60 caracteres.", draft, 400);
  if (!COLOR.test(color)) return render(env, "admin", "Escolha uma cor válida, no formato #rrggbb.", draft, 400);
  if (id && !(await listWorkspaces(env.DB)).some((w) => w.id === id)) return render(env, "admin", "Essa marca não existe mais.", draft, 400);
  await saveWorkspace(env.DB, { id, name, color: color.toLowerCase() }, Date.now());
  return Response.redirect(new URL(PATH, req.url).toString(), 303);
}
