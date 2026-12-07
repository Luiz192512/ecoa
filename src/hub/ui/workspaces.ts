// The "Marcas" page: every brand (workspace) with its connected accounts, a form to create one, and inline rename and
// recolor. The review login sees it read-only (src/hub/routes.ts also refuses its POSTs).
import { esc, page, type Role } from "../../admin";
import { listAccounts, listWorkspaces, saveWorkspace } from "../accounts";
import type { AccountStatus, HubEnv, Network, SocialAccount } from "../types";

const PATH = "/admin/hub/workspaces";
const COLOR = /^#[0-9a-f]{6}$/i;
const NET: Record<Network, string> = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn" };
const STATUS: Record<AccountStatus, string> = { ok: "OK", reconnect: "Reconectar", limited: "Limitado pela rede" };

// Page-only bits; everything else comes from theme.ts, so light and dark both work.
const CSS = `<style>
.ws-dot{display:inline-block;width:14px;height:14px;border-radius:50%;flex:none;border:1px solid var(--line)}
.ws-h{display:flex;align-items:center;gap:10px}
.ws-f{display:flex;flex-wrap:wrap;gap:0 12px;align-items:flex-end}
.ws-f>div{flex:1 1 200px}.ws-f>div.c{flex:0 0 72px}
.ws-f input[type=color]{height:40px;padding:4px}
.ws-f button{margin:0 0 10px}
.chip.reconnect{color:var(--red)}.chip.limited{color:var(--amber)}
@media (max-width:767px){.ws-f input,.ws-f button{min-height:44px}.ws-f input[type=color]{height:44px}}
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
<button type="submit">${button}</button>`;

const chip = (a: SocialAccount) => `<span class="chip ${a.status}">${esc(a.name)} · ${NET[a.network]} · ${STATUS[a.status]}</span>`;

async function render(env: HubEnv, who: Role, err = "", draft: Draft = { name: "", color: "#5764fa" }, status = 200): Promise<Response> {
  const [spaces, accounts] = await Promise.all([listWorkspaces(env.DB), listAccounts(env.DB)]);
  const edit = who === "admin";
  const cards = spaces
    .map((w) => {
      const mine = accounts.filter((a) => a.workspaceId === w.id);
      const k = esc(w.id);
      return `<section class="card" aria-labelledby="h-${k}"><h2 class="ws-h" id="h-${k}"><span class="ws-dot" style="background:${esc(w.color)}" aria-hidden="true"></span>${esc(w.name)}</h2>
${mine.length ? `<div class="chips" style="margin-top:12px">${mine.map(chip).join("")}</div>` : `<p class="note" style="margin-top:12px">Nenhuma conta conectada ainda. Conectar contas chega na próxima fase.</p>`}
${edit ? `<form method="post" action="${PATH}" class="ws-f" aria-label="Editar ${esc(w.name)}"><input type="hidden" name="id" value="${k}">${fields(k, w, "Salvar")}</form>` : ""}</section>`;
    })
    .join("");
  const create = edit
    ? `<section class="card" aria-labelledby="h-new"><h2 id="h-new">Nova marca</h2>
${err ? `<p class="note" role="alert" style="color:var(--red);margin-top:8px">${esc(err)}</p>` : ""}
<form method="post" action="${PATH}" class="ws-f">${fields("new", draft, "Criar marca")}</form></section>`
    : "";
  const res = await page("Marcas", CSS + create + cards, who, env);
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
