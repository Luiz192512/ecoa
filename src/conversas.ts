// Prospecting threads for the Curbside CRM, read over a service binding (RPC, no HTTP route). The only message text
// that leaves is the latest reply of a thread the owner tagged; never the history.

import { WorkerEntrypoint } from "cloudflare:workers";
import { ORIGIN } from "./brand";
import type { Env } from "./setter";

export interface Conversa {
  usuario: string | null;
  primeiraEm: number | null; // our first message, ms
  respondidaEm: number | null; // their latest message, ms
  etiquetas: string[];
  link: string;
  ultimaResposta: string | null; // their latest message, cut at 500 characters
}

interface Row {
  subscriber_id: string;
  username: string | null;
  first_at: number | null;
  last_inbound_at: number | null;
  tags: string;
  last_reply: string | null;
}

export class ConversasCurbside extends WorkerEntrypoint<Env> {
  async listar(): Promise<Conversa[]> {
    const { results } = await this.env.DB.prepare(
      `SELECT l.subscriber_id, l.username, l.last_inbound_at,
         (SELECT MIN(created_at) FROM messages WHERE subscriber_id = l.subscriber_id AND role = 'bot') AS first_at,
         (SELECT substr(text, 1, 500) FROM messages WHERE subscriber_id = l.subscriber_id AND role = 'lead' ORDER BY id DESC LIMIT 1) AS last_reply,
         (SELECT json_group_array(tag) FROM (SELECT tag FROM lead_tags WHERE subscriber_id = l.subscriber_id ORDER BY tag)) AS tags
       FROM leads l JOIN lead_tags p ON p.subscriber_id = l.subscriber_id AND p.tag = 'prospecto'
       WHERE l.test = 0 AND l.subscriber_id NOT LIKE 'g:%'
       ORDER BY COALESCE(l.last_at, l.created_at) DESC LIMIT 200`,
    ).all<Row>();
    return results.map((r) => ({
      usuario: r.username,
      primeiraEm: r.first_at,
      respondidaEm: r.last_inbound_at,
      etiquetas: JSON.parse(r.tags) as string[],
      link: `${ORIGIN}/admin/inbox/${encodeURIComponent(r.subscriber_id)}`,
      ultimaResposta: r.last_reply,
    }));
  }
}
