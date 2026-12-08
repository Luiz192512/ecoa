import { describe, expect, it } from "vitest";
import { LIMITS, validate } from "../src/hub/validate";
import type { MediaInfo, PostVariant } from "../src/hub/types";

const MB = 1024 * 1024;
const v = (caption = "", options: Record<string, unknown> = {}): PostVariant => ({ id: "v", postId: "p", accountId: "a", caption, mediaKeys: [], options });
const jpg = (o: Partial<MediaInfo> = {}): MediaInfo => ({ key: "k", mime: "image/jpeg", bytes: MB, width: 1080, height: 1080, ...o });
const mp4 = (o: Partial<MediaInfo> = {}): MediaInfo => ({ key: "k", mime: "video/mp4", bytes: 10 * MB, durationMs: 30_000, ...o });
const n = (k: number) => Array.from({ length: k }, () => jpg());

describe("instagram", () => {
  const ig = (caption: string, media: MediaInfo[], options = {}) => validate("instagram", v(caption, options), media);

  it("accepts a plain JPEG post", () => expect(ig("oi", [jpg()])).toEqual([]));

  it("caption at 2200 passes, 2201 fails with pt-BR numbers", () => {
    expect(ig("a".repeat(2200), [jpg()])).toEqual([]);
    expect(ig("a".repeat(2350), [jpg()])).toEqual(["Instagram: a legenda passa de 2.200 caracteres (tem 2.350)."]);
  });

  it("hashtags and mentions", () => {
    const tags = (k: number) => Array.from({ length: k }, (_, i) => `#t${i}`).join(" ");
    const ats = (k: number) => Array.from({ length: k }, (_, i) => `@u${i}`).join(" ");
    expect(ig(tags(30), [jpg()])).toEqual([]);
    expect(ig(tags(31), [jpg()])[0]).toMatch(/30 hashtags \(tem 31\)/);
    expect(ig(ats(20) + " mail@x.com", [jpg()])).toEqual([]);
    expect(ig(ats(21), [jpg()])[0]).toMatch(/20 menções \(tem 21\)/);
  });

  it("needs media", () => expect(ig("só texto", [])[0]).toMatch(/não aceita post só de texto/));

  it("JPEG only", () => expect(ig("", [jpg({ mime: "image/png" })])[0]).toMatch(/só aceita imagem JPEG/));

  it("image size at 8 MB passes, above fails", () => {
    expect(ig("", [jpg({ bytes: 8 * MB })])).toEqual([]);
    expect(ig("", [jpg({ bytes: 8 * MB + 1 })])[0]).toMatch(/passa de 8 MB/);
  });

  it("aspect ratio 4:5 to 1.91:1, exact limits pass", () => {
    expect(ig("", [jpg({ width: 1080, height: 1350 })])).toEqual([]);
    expect(ig("", [jpg({ width: 1910, height: 1000 })])).toEqual([]);
    expect(ig("", [jpg({ width: 1080, height: 1351 })])[0]).toMatch(/mais alta que 4:5/);
    expect(ig("", [jpg({ width: 1911, height: 1000 })])[0]).toMatch(/mais larga que 1,91:1/);
  });

  it("missing width/height/duration skips those checks", () => {
    expect(ig("", [jpg({ width: undefined, height: undefined })])).toEqual([]);
    expect(ig("", [mp4({ durationMs: undefined })], { kind: "reel" })).toEqual([]);
  });

  it("carousel 2 to 10", () => {
    expect(ig("", n(2), { kind: "carousel" })).toEqual([]);
    expect(ig("", n(10), { kind: "carousel" })).toEqual([]);
    expect(ig("", n(1), { kind: "carousel" })[0]).toMatch(/2 a 10 itens \(tem 1\)/);
    expect(ig("", n(11), { kind: "carousel" })[0]).toMatch(/tem 11/);
    expect(ig("", [jpg(), jpg({ mime: "image/png" })], { kind: "carousel" })[0]).toMatch(/item 2: o Instagram só aceita imagem JPEG/);
  });

  it("carousel with a video is refused", () => {
    expect(ig("", [jpg(), mp4()], { kind: "carousel" })).toEqual([
      "Instagram: carrossel com vídeo ainda não é suportado pelo Ecoa; use só imagens ou publique o vídeo como reel.",
    ]);
  });

  it("reels: format, 3 s to 15 min, 300 MB", () => {
    const r = (m: MediaInfo) => ig("", [m], { kind: "reel" });
    expect(r(mp4({ mime: "video/quicktime", durationMs: 3_000, bytes: 300 * MB }))).toEqual([]);
    expect(r(mp4({ durationMs: 15 * 60_000 }))).toEqual([]);
    expect(r(mp4({ durationMs: 2_900 }))[0]).toMatch(/menos de 3 s \(tem 2,9 s\)/);
    expect(r(mp4({ durationMs: 15 * 60_000 + 1 }))[0]).toMatch(/passa de 15 min/);
    expect(r(mp4({ bytes: 301 * MB }))[0]).toMatch(/passa de 300 MB \(tem 301 MB\)/);
    expect(r(mp4({ mime: "video/webm" }))[0]).toMatch(/formato video\/webm não aceito \(use MP4, MOV\)/);
    expect(r(jpg())[0]).toMatch(/reel precisa de um vídeo/);
  });

  it("stories: one image or video up to 60 s, caption ignored", () => {
    const s = (m: MediaInfo, caption = "") => ig(caption, [m], { kind: "story" });
    expect(s(jpg({ width: 1080, height: 1920 }), "x".repeat(5000))).toEqual([]);
    expect(s(mp4({ durationMs: 60_000 }))).toEqual([]);
    expect(s(mp4({ durationMs: 60_001 }))[0]).toMatch(/passa de 1 min/);
    expect(ig("", n(2), { kind: "story" })[0]).toMatch(/um arquivo só/);
  });

  it("unknown kind", () => expect(ig("", [jpg()], { kind: "live" })).toEqual(["Instagram: tipo de post desconhecido (live). Use feed, reel, story ou carrossel."]));

  it("returns several errors together", () => {
    const errs = ig("a".repeat(2201), [jpg({ bytes: 9 * MB, width: 1000, height: 2000 })]);
    expect(errs).toHaveLength(3);
  });
});

describe("facebook", () => {
  const fb = (caption: string, media: MediaInfo[], options = {}) => validate("facebook", v(caption, options), media);
  const L = LIMITS.facebook;

  it("text-only is fine, empty is not", () => {
    expect(fb("oi", [])).toEqual([]);
    expect(fb("  ", [])[0]).toMatch(/escreva um texto/);
  });

  it("message length", () => {
    expect(fb("a".repeat(L.caption), [])).toEqual([]);
    expect(fb("a".repeat(L.caption + 1), [])[0]).toMatch(/63\.206 caracteres/);
  });

  it("images: PNG ok, 4 MB, up to 10", () => {
    expect(fb("", [jpg({ mime: "image/png", bytes: 4 * MB })])).toEqual([]);
    expect(fb("", [jpg({ bytes: 4 * MB + 1 })])[0]).toMatch(/passa de 4 MB/);
    expect(fb("", n(10))).toEqual([]);
    expect(fb("", n(11))[0]).toMatch(/no máximo 10 imagens/);
  });

  it("video: one only, 1 GB, 20 min", () => {
    expect(fb("", [mp4({ bytes: 1024 * MB, durationMs: 20 * 60_000 })])).toEqual([]);
    expect(fb("", [mp4({ durationMs: 20 * 60_000 + 1 })])[0]).toMatch(/passa de 20 min/);
    expect(fb("", [mp4(), jpg()])[0]).toMatch(/não misture/);
  });

  it("reel: one MP4, 3 to 90 s", () => {
    expect(fb("", [mp4({ durationMs: 90_000 })], { kind: "reel" })).toEqual([]);
    expect(fb("", [mp4({ durationMs: 90_001 })], { kind: "reel" })[0]).toMatch(/passa de 1,5 min|passa de 90 s/);
    expect(fb("", [jpg()], { kind: "reel" })[0]).toMatch(/exatamente um vídeo/);
  });

  it("unknown kind", () => expect(fb("oi", [], { kind: "story" })[0]).toMatch(/tipo de post desconhecido \(story\)/));
});

describe("linkedin", () => {
  const li = (caption: string, media: MediaInfo[]) => validate("linkedin", v(caption, { kind: "whatever" }), media);

  it("commentary 3000, text-only ok", () => {
    expect(li("a".repeat(3000), [])).toEqual([]);
    expect(li("a".repeat(3001), [])).toEqual(["LinkedIn: a legenda passa de 3.000 caracteres (tem 3.001)."]);
  });

  it("images: JPG/PNG/GIF, up to 20, pixel cap", () => {
    expect(li("", [jpg({ mime: "image/gif" }), jpg({ mime: "image/png" })])).toEqual([]);
    expect(li("", n(20))).toEqual([]);
    expect(li("", n(21))[0]).toMatch(/no máximo 20 imagens/);
    expect(li("", [jpg({ mime: "image/webp" })])[0]).toMatch(/não aceito/);
    expect(li("", [jpg({ width: 7000, height: 6000 })])[0]).toMatch(/36\.152\.320 pixels/);
  });

  it("video: MP4, 75 KB to 500 MB, 3 s to 30 min, no mixing", () => {
    expect(li("", [mp4({ bytes: 75 * 1024, durationMs: 3_000 })])).toEqual([]);
    expect(li("", [mp4({ bytes: 500 * MB, durationMs: 30 * 60_000 })])).toEqual([]);
    expect(li("", [mp4({ bytes: 75 * 1024 - 1 })])[0]).toMatch(/menos de 75 KB/);
    expect(li("", [mp4({ bytes: 500 * MB + 1 })])[0]).toMatch(/passa de 500 MB/);
    expect(li("", [mp4({ durationMs: 30 * 60_000 + 1 })])[0]).toMatch(/passa de 30 min/);
    expect(li("", [mp4({ mime: "video/quicktime" })])[0]).toMatch(/use MP4/);
    expect(li("", [mp4(), jpg()])[0]).toMatch(/não misture/);
  });
});

it("no dash characters in messages", () => {
  const all = [validate("instagram", v("", { kind: "x" }), []), validate("linkedin", v(), [mp4(), jpg()])].flat().join(" ");
  for (const code of [0x2013, 0x2014]) expect(all).not.toContain(String.fromCharCode(code));
});
