// Automation binding (task 3.6): once an Instagram variant is live on the DM account, the comment automations the owner
// picked in the composer are bound to that exact media id (engine.bindAutomation), so FewChat's next-post lock never
// claims a different post. A bind that fails is logged and alerted; it never marks the post failed.
import { alert, logError } from "../health";
import { bindAutomation } from "./engine";
import type { HubEnv } from "./types";

export async function bindPublished(env: HubEnv, variantId: string, mediaId: string, now = Date.now()): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT pa.trigger_id, a.network, a.dm_engine, a.name FROM hub_post_automations pa
     JOIN hub_variants v ON v.id = pa.variant_id JOIN hub_accounts a ON a.id = v.account_id
     WHERE pa.variant_id = ? ORDER BY pa.trigger_id`,
  )
    .bind(variantId)
    .all<{ trigger_id: number; network: string; dm_engine: number; name: string }>();
  if (!results.length) return;
  // FewChat's comment webhooks only see the DM account's media: binding anything else would point an automation at a
  // post it can never hear about.
  if (results[0].network !== "instagram" || results[0].dm_engine !== 1) {
    console.log(`hub-bind: variant ${variantId} is not on the DM account, ${results.length} automation(s) left unbound`);
    return;
  }
  let failed = 0;
  for (const r of results) {
    try {
      await bindAutomation(env.DB, r.trigger_id, mediaId);
    } catch (e) {
      failed++;
      await logError(env.DB, "hub-bind", variantId, e, now);
    }
  }
  if (failed) {
    await alert(
      env,
      "hub-bind",
      "automação não vinculada",
      `${failed} automação(ões) não foram ligadas ao post publicado em ${results[0].name}. O post saiu normalmente; abra Automações e escolha o post.`,
      now,
    );
  }
}
