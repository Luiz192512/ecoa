// Calendário (task 3.5): month and week views of scheduled and published posts, and one post's page.
import type { Role } from "../../admin";
import type { HubEnv } from "../types";

export async function calendarPage(env: HubEnv, req: Request, who: Role): Promise<Response> {
  throw new Error("calendar: calendarPage not implemented yet");
}

// GET /admin/hub/posts/:id: the post on every account, its status, links and errors.
export async function postPage(env: HubEnv, req: Request, who: Role, postId: string): Promise<Response> {
  throw new Error("calendar: postPage not implemented yet");
}

// POST /admin/hub/posts/:id (admin only), form field action = cancel | retry (with variant) | delete.
export async function postAction(env: HubEnv, req: Request, postId: string): Promise<Response> {
  throw new Error("calendar: postAction not implemented yet");
}
