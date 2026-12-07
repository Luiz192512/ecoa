// Task 2.1 fills this file: the linkedin adapter (OAuth, refresh, disconnect now; publish/status in Phase 3; insights in Phase 4).
import type { NetworkAdapter } from "../types";

const later = (what: string) => () => {
  throw new Error(`linkedin: ${what} not implemented yet`);
};

export const linkedin: NetworkAdapter = {
  network: "linkedin",
  authUrl: later("authUrl"),
  exchange: later("exchange"),
  refresh: later("refresh"),
  disconnect: later("disconnect"),
  publish: later("publish"),
  status: later("status"),
  insights: later("insights"),
};
