// Task 2.1 fills this file: the facebook adapter (OAuth, refresh, disconnect now; publish/status in Phase 3; insights in Phase 4).
import type { NetworkAdapter } from "../types";

const later = (what: string) => () => {
  throw new Error(`facebook: ${what} not implemented yet`);
};

export const facebook: NetworkAdapter = {
  network: "facebook",
  authUrl: later("authUrl"),
  exchange: later("exchange"),
  refresh: later("refresh"),
  disconnect: later("disconnect"),
  publish: later("publish"),
  status: later("status"),
  insights: later("insights"),
};
