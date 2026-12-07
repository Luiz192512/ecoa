// Adapter registry. Phase 2 adds one module per network (src/hub/net/<network>.ts) and registers it here.
import type { Network, NetworkAdapter } from "../types";

export const adapters: Partial<Record<Network, NetworkAdapter>> = {};
