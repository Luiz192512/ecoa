// Adapter registry: one module per network (src/hub/net/<network>.ts).
import type { Network, NetworkAdapter } from "../types";
import { facebook } from "./facebook";
import { instagram } from "./instagram";
import { linkedin } from "./linkedin";

export const adapters: Partial<Record<Network, NetworkAdapter>> = { facebook, instagram, linkedin };
