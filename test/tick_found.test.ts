import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";

vi.mock("../src/brain", async (orig) => ({ ...(await orig<typeof import("../src/brain")>()), decide: vi.fn() }));

import { decide } from "../src/brain";
import * as db from "../src/db";
import { waitingLeads } from "../src/health";
import { tick, type Env } from "../src/setter";

const T0 = 1_800_000_000_000;
const MIN = 60_000;
const makeEnv = (over: Partial<Env> = {}) =>
  ({ DB: makeD1(), AI: {} as Ai, ANTHROPIC_API_KEY: "test", MANYCHAT_API_KEY: "mc", INBOUND_SECRET: "s", ADMIN_PASSWORD: "pw", REVIEW_PASSWORD: "rv", SKOOL_LINK: "https://x", AUTOPILOT: "true", REPLY_DELAY_MIN_S: "60", REPLY_DELAY_MAX_S: "240", TRANSPORT: "manychat", META_IG_APP_ID: "1", META_APP_SECRET: "s", META_VERIFY_TOKEN: "v", ...over }) as Env;
const inbound = (id: string) => ({ subscriber_id: id, username: id, first_name: id, text: "oi" });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ status: "success" })));
  vi.mocked(decide).mockReset();
  vi.mocked(decide).mockResolvedValue({ action: "reply", bubbles: ["yooo"], stage: "lead", note: "" });
});
afterEach(() => vi.unstubAllGlobals());

describe("what tick hands to the health check", () => {
  it("a lead the sync recovered after 40 quiet minutes and the AI answers in the same tick is not left waiting", async () => {
    const env = makeEnv();
    await db.recordInbound(env.DB, inbound("late"), T0);
    const now = T0 + 40 * MIN;
    let given: db.Lead[] | undefined;
    await tick(env, now, undefined, (l) => (given = l));
    expect(decide).toHaveBeenCalledTimes(1);
    expect(given).toEqual([]);
    expect(await waitingLeads(env, now, given)).toEqual({ broken: 0, offWaiting: 0 });
  });

  it("a lead whose draft failed is still waiting, and the others are not", async () => {
    const env = makeEnv();
    await db.recordInbound(env.DB, inbound("bad"), T0);
    await db.recordInbound(env.DB, inbound("good"), T0 + 1000);
    vi.mocked(decide).mockRejectedValueOnce(new Error("model down")); // the first lead's draft fails
    let given: db.Lead[] | undefined;
    await tick(env, T0 + 40 * MIN, undefined, (l) => (given = l));
    expect(given!.map((l) => l.subscriber_id)).toEqual(["bad"]);
    expect(await waitingLeads(env, T0 + 40 * MIN, given)).toEqual({ broken: 1, offWaiting: 0 });
  });

  it("with no API key the AI drafts nothing, so the lead stays counted as waiting (the alert that says the AI is broken)", async () => {
    const env = makeEnv({ ANTHROPIC_API_KEY: "" });
    await db.recordInbound(env.DB, inbound("stuck"), T0);
    let given: db.Lead[] | undefined;
    await tick(env, T0 + 40 * MIN, undefined, (l) => (given = l));
    expect(decide).not.toHaveBeenCalled();
    expect(given!.map((l) => l.subscriber_id)).toEqual(["stuck"]);
  });

  it("with the AI off, threads nobody switched on are still waiting after the loop", async () => {
    const env = makeEnv({ AUTOPILOT: "false" });
    await db.recordInbound(env.DB, inbound("owner"), T0);
    let given: db.Lead[] | undefined;
    await tick(env, T0 + 40 * MIN, undefined, (l) => (given = l));
    expect(decide).not.toHaveBeenCalled();
    expect(await waitingLeads(env, T0 + 40 * MIN, given)).toEqual({ broken: 0, offWaiting: 1 });
  });
});
