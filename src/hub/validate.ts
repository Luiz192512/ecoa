// Per-network limits (task 3.4): the only place a post is checked before it is scheduled. Adapters never validate.
// Where the docs disagree the stricter value wins (docs/hub/plan.md). Width, height and duration come from the browser:
// when one is missing, the checks that need it are skipped.
import type { MediaInfo, Network, PostVariant } from "./types";

const MB = 1024 * 1024;
const KB = 1024;

export const LIMITS = {
  // https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media
  // https://developers.facebook.com/docs/instagram-platform/content-publishing
  instagram: {
    caption: 2200,
    hashtags: 30,
    mentions: 20,
    image: { mimes: ["image/jpeg"], bytes: 8 * MB, minRatio: 4 / 5, maxRatio: 1.91 }, // JPEG only
    carousel: { min: 2, max: 10 },
    // Reels: docs list 300 MB and 1 GB; 300 MB is the stricter.
    reel: { mimes: ["video/mp4", "video/quicktime"], bytes: 300 * MB, minMs: 3_000, maxMs: 15 * 60_000 },
    storyVideo: { mimes: ["video/mp4", "video/quicktime"], bytes: 100 * MB, minMs: 3_000, maxMs: 60_000 },
  },
  // https://developers.facebook.com/docs/graph-api/reference/page/feed (message length: 63,206)
  // https://developers.facebook.com/docs/graph-api/reference/page/photos ("less than 4MB")
  // https://developers.facebook.com/docs/video-api/guides/publishing (1 GB / 20 min without resumable upload, 10 GB / 4 h with it)
  // https://developers.facebook.com/docs/video-api/guides/reels-publishing (Reels: 3 s to 90 s)
  facebook: {
    caption: 63_206,
    images: 10, // no published cap for attached_media: 10 keeps a post in line with the other networks
    image: { mimes: ["image/jpeg", "image/png", "image/gif", "image/bmp", "image/tiff", "image/webp", "image/heif"], bytes: 4 * MB },
    video: { mimes: ["video/mp4", "video/quicktime"], bytes: 1024 * MB, minMs: 1_000, maxMs: 20 * 60_000 },
    reel: { mimes: ["video/mp4"], bytes: 1024 * MB, minMs: 3_000, maxMs: 90_000 },
  },
  // https://learn.microsoft.com/linkedin/marketing/community-management/shares/posts-api (commentary 3000)
  // https://learn.microsoft.com/linkedin/marketing/community-management/shares/multiimage-post-api (2 to 20 images)
  // https://learn.microsoft.com/linkedin/marketing/community-management/shares/images-api (JPG/PNG/GIF, 36,152,320 px)
  // https://learn.microsoft.com/linkedin/marketing/community-management/shares/videos-api (MP4, 75 KB to 500 MB, 3 s to 30 min)
  linkedin: {
    caption: 3000,
    images: { min: 2, max: 20 },
    image: { mimes: ["image/jpeg", "image/png", "image/gif"], pixels: 36_152_320 },
    video: { mimes: ["video/mp4"], minBytes: 75 * KB, bytes: 500 * MB, minMs: 3_000, maxMs: 30 * 60_000 },
  },
} as const;


const num = (n: number, digits = 0) => new Intl.NumberFormat("pt-BR", { maximumFractionDigits: digits }).format(n);
const size = (b: number) => (b >= MB ? `${num(b / MB, 1)} MB` : `${num(b / KB, 1)} KB`);
const secs = (ms: number) => (ms >= 60_000 && ms % 60_000 === 0 ? `${num(ms / 60_000)} min` : `${num(ms / 1000, 1)} s`);
const isVideo = (m: MediaInfo) => m.mime.startsWith("video/");
const fmt = (mimes: readonly string[]) => mimes.map((t) => t.split("/")[1].toUpperCase().replace("QUICKTIME", "MOV")).join(", ");

interface FileRule { mimes: readonly string[]; bytes: number; minBytes?: number; minMs?: number; maxMs?: number }

// One file against a rule: format, size, duration.
function file(out: string[], label: string, m: MediaInfo, r: FileRule): void {
  if (!r.mimes.includes(m.mime)) {
    out.push(`${label}: formato ${m.mime || "desconhecido"} não aceito (use ${fmt(r.mimes)}).`);
    return;
  }
  if (m.bytes > r.bytes) out.push(`${label}: o arquivo passa de ${size(r.bytes)} (tem ${size(m.bytes)}).`);
  if (r.minBytes && m.bytes < r.minBytes) out.push(`${label}: o arquivo tem menos de ${size(r.minBytes)} (tem ${size(m.bytes)}).`);
  if (m.durationMs !== undefined) {
    if (r.minMs && m.durationMs < r.minMs) out.push(`${label}: o vídeo tem menos de ${secs(r.minMs)} (tem ${secs(m.durationMs)}).`);
    if (r.maxMs && m.durationMs > r.maxMs) out.push(`${label}: o vídeo passa de ${secs(r.maxMs)} (tem ${secs(m.durationMs)}).`);
  }
}

function caption(out: string[], net: string, text: string, max: number): void {
  const n = [...text].length;
  if (n > max) out.push(`${net}: a legenda passa de ${num(max)} caracteres (tem ${num(n)}).`);
}

function instagram(v: PostVariant, media: MediaInfo[], out: string[]): void {
  const L = LIMITS.instagram;
  const kind = v.options.kind ?? "feed";
  if (kind !== "feed" && kind !== "reel" && kind !== "story" && kind !== "carousel") {
    out.push(`Instagram: tipo de post desconhecido (${String(kind)}). Use feed, reel, story ou carrossel.`);
    return;
  }
  if (kind !== "story") {
    caption(out, "Instagram", v.caption, L.caption);
    const tags = v.caption.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0;
    if (tags > L.hashtags) out.push(`Instagram: a legenda passa de ${L.hashtags} hashtags (tem ${tags}).`);
    const at = v.caption.match(/(?:^|[^\w.])@[A-Za-z0-9_.]+/g)?.length ?? 0;
    if (at > L.mentions) out.push(`Instagram: a legenda passa de ${L.mentions} menções (tem ${at}).`);
  }
  if (!media.length) {
    out.push("Instagram: adicione ao menos uma imagem ou vídeo (não aceita post só de texto).");
    return;
  }
  const image = (m: MediaInfo, label: string, ratio: boolean) => {
    if (!m.mime.startsWith("image/")) return false;
    if (m.mime !== "image/jpeg") {
      out.push(`${label}: o Instagram só aceita imagem JPEG (recebeu ${m.mime}). Converta para JPG.`);
      return true;
    }
    file(out, label, m, L.image);
    if (ratio && m.width && m.height) {
      // 4:5 to 1.91:1, in integers so an exact 1080x1350 passes
      if (m.width * 5 < m.height * 4) out.push(`${label}: a imagem é mais alta que 4:5 (${m.width}x${m.height}). Recorte para 4:5 ou mais larga.`);
      else if (m.width * 100 > m.height * 191) out.push(`${label}: a imagem é mais larga que 1,91:1 (${m.width}x${m.height}). Recorte para no máximo 1,91:1.`);
    }
    return true;
  };
  if (kind === "carousel") {
    if (media.length < L.carousel.min || media.length > L.carousel.max)
      out.push(`Instagram: o carrossel precisa de ${L.carousel.min} a ${L.carousel.max} itens (tem ${media.length}).`);
    // instagram.ts creates the parent without waiting for video children, which Meta refuses while they process.
    if (media.some((m) => !m.mime.startsWith("image/"))) {
      out.push("Instagram: carrossel com vídeo ainda não é suportado pelo Ecoa; use só imagens ou publique o vídeo como reel.");
      return;
    }
    media.forEach((m, i) => image(m, `Instagram, item ${i + 1}`, true));
    return;
  }
  if (media.length > 1) {
    out.push(`Instagram: ${kind === "story" ? "o story" : kind === "reel" ? "o reel" : "o post"} aceita um arquivo só (tem ${media.length}). Para várias imagens, use carrossel.`);
    return;
  }
  const m = media[0];
  if (kind === "reel") {
    if (!isVideo(m)) out.push("Instagram: o reel precisa de um vídeo.");
    else file(out, "Instagram", m, L.reel);
  } else if (kind === "story") {
    if (!image(m, "Instagram", false)) file(out, "Instagram", m, L.storyVideo);
  } else if (!image(m, "Instagram", true)) {
    file(out, "Instagram", m, L.reel); // a feed video is published as a reel
  }
}

function facebook(v: PostVariant, media: MediaInfo[], out: string[]): void {
  const L = LIMITS.facebook;
  const kind = v.options.kind ?? "feed";
  if (kind !== "feed" && kind !== "reel") {
    out.push(`Facebook: tipo de post desconhecido (${String(kind)}). Use feed ou reel.`);
    return;
  }
  caption(out, "Facebook", v.caption, L.caption);
  const videos = media.filter(isVideo);
  if (kind === "reel") {
    if (media.length !== 1 || !videos.length) out.push(`Facebook: o reel precisa de exatamente um vídeo (tem ${media.length} arquivo${media.length === 1 ? "" : "s"}).`);
    else file(out, "Facebook", videos[0], L.reel);
    return;
  }
  if (!media.length && !v.caption.trim()) {
    out.push("Facebook: escreva um texto ou adicione mídia.");
    return;
  }
  if (videos.length && media.length > 1) {
    out.push("Facebook: um post com vídeo leva só esse vídeo (não misture com imagens nem outros vídeos).");
    return;
  }
  if (videos.length) return file(out, "Facebook", videos[0], L.video);
  if (media.length > L.images) out.push(`Facebook: no máximo ${L.images} imagens por post (tem ${media.length}).`);
  media.forEach((m, i) => file(out, media.length > 1 ? `Facebook, imagem ${i + 1}` : "Facebook", m, L.image));
}

function linkedin(v: PostVariant, media: MediaInfo[], out: string[]): void {
  const L = LIMITS.linkedin;
  caption(out, "LinkedIn", v.caption, L.caption);
  if (!media.length) {
    if (!v.caption.trim()) out.push("LinkedIn: escreva um texto ou adicione mídia.");
    return;
  }
  const videos = media.filter(isVideo);
  if (videos.length) {
    if (media.length > 1) out.push("LinkedIn: um post com vídeo leva só um vídeo (não misture com imagens nem outros vídeos).");
    else file(out, "LinkedIn", videos[0], L.video);
    return;
  }
  if (media.length > L.images.max) out.push(`LinkedIn: no máximo ${L.images.max} imagens por post (tem ${media.length}).`);
  media.forEach((m, i) => {
    const label = media.length > 1 ? `LinkedIn, imagem ${i + 1}` : "LinkedIn";
    file(out, label, m, { mimes: L.image.mimes, bytes: Infinity });
    if (m.width && m.height && m.width * m.height > L.image.pixels)
      out.push(`${label}: a imagem passa de ${num(L.image.pixels)} pixels (${m.width}x${m.height}). Reduza o tamanho.`);
  });
}

// pt-BR messages the owner reads in the composer; empty = ok.
export function validate(network: Network, v: PostVariant, media: MediaInfo[]): string[] {
  const out: string[] = [];
  const opts = { ...v, caption: v.caption ?? "", options: v.options ?? {} };
  if (network === "instagram") instagram(opts, media, out);
  else if (network === "facebook") facebook(opts, media, out);
  else if (network === "linkedin") linkedin(opts, media, out);
  else out.push(`Rede desconhecida: ${String(network)}.`);
  return out;
}
