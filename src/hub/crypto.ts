// Seals social-network tokens at rest: AES-GCM 256 with a random 12-byte IV per value.
// Format "v1.<iv b64>.<ciphertext b64>" so a future key or algorithm change can tell old values apart.
// boundTo (the account id) is GCM additional data: a sealed value copied onto another account fails to open.

const b64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// secret: base64 of exactly 32 random bytes (HUB_TOKEN_KEY). Generate with: openssl rand -base64 32
export async function importKey(secret: string | undefined): Promise<CryptoKey> {
  if (!secret) throw new Error("HUB_TOKEN_KEY is not set");
  const raw = unb64(secret.trim());
  if (raw.length !== 32) throw new Error("HUB_TOKEN_KEY must be 32 bytes, base64");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(plain: string, key: CryptoKey, boundTo: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ad = new TextEncoder().encode(boundTo);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: ad }, key, new TextEncoder().encode(plain)));
  return `v1.${b64(iv)}.${b64(ct)}`;
}

// Throws on a wrong key, a tampered value or another boundTo (GCM tag check); never returns garbage.
export async function open(sealed: string, key: CryptoKey, boundTo: string): Promise<string> {
  const [v, iv, ct] = sealed.split(".");
  if (v !== "v1" || !iv || !ct) throw new Error("not a sealed token");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv), additionalData: new TextEncoder().encode(boundTo) }, key, unb64(ct));
  return new TextDecoder().decode(plain);
}
