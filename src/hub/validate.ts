// Per-network limits (task 3.4): the only place a post is checked before it is scheduled. Adapters never validate.
import type { MediaInfo, Network, PostVariant } from "./types";

// pt-BR messages the owner reads in the composer; empty = ok.
export function validate(network: Network, v: PostVariant, media: MediaInfo[]): string[] {
  throw new Error("validate not implemented yet");
}
