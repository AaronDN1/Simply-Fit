import { describe, expect, it } from "vitest";
import { AUDIO_MAX_BYTES, checkAttachment, decodeAttachment, sniffAudio, sniffImage } from "@/lib/ai-attachment-check";

function png(width: number, height: number) {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

/** A JPEG with an APP0 segment followed by a baseline start-of-frame segment. */
function jpeg(width: number, height: number) {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  const sof = Buffer.alloc(19);
  sof[0] = 0xff;
  sof[1] = 0xc0;
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof]);
}

function webpVp8x(width: number, height: number) {
  const buf = Buffer.alloc(30);
  buf.write("RIFF", 0, "ascii");
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8X", 12, "ascii");
  buf.writeUIntLE(width - 1, 24, 3);
  buf.writeUIntLE(height - 1, 27, 3);
  return buf;
}

function webm(size: number) {
  const buf = Buffer.alloc(size);
  Buffer.from([0x1a, 0x45, 0xdf, 0xa3]).copy(buf, 0);
  return buf;
}

const dataUrl = (mime: string, bytes: Buffer) => `data:${mime};base64,${bytes.toString("base64")}`;

describe("sniffImage reads the real format and size from bytes", () => {
  it("reads PNG, JPEG, and WebP dimensions", () => {
    expect(sniffImage(png(640, 480))).toEqual({ kind: "png", width: 640, height: 480 });
    expect(sniffImage(jpeg(1200, 900))).toEqual({ kind: "jpeg", width: 1200, height: 900 });
    expect(sniffImage(webpVp8x(800, 600))).toEqual({ kind: "webp", width: 800, height: 600 });
  });

  it("rejects text, an audio file, and a truncated header", () => {
    expect(sniffImage(Buffer.from("hello world, this is not an image at all"))).toBeNull();
    expect(sniffImage(webm(64))).toBeNull();
    expect(sniffImage(Buffer.from([0x89, 0x50, 0x4e]))).toBeNull();
  });
});

describe("sniffAudio", () => {
  it("recognises the common recorder containers", () => {
    expect(sniffAudio(webm(64))).toBe("webm");
    expect(sniffAudio(Buffer.concat([Buffer.from("OggS"), Buffer.alloc(20)]))).toBe("ogg");
    expect(sniffAudio(Buffer.concat([Buffer.alloc(4), Buffer.from("ftypM4A "), Buffer.alloc(8)]))).toBe("mp4");
    expect(sniffAudio(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE"), Buffer.alloc(8)]))).toBe("wav");
  });

  it("rejects an image or text", () => {
    expect(sniffAudio(png(64, 64))).toBeNull();
    expect(sniffAudio(Buffer.from("just some words in a file"))).toBeNull();
  });
});

describe("checkAttachment", () => {
  it("accepts a real photo", () => {
    expect(checkAttachment({ type: "image", dataUrl: dataUrl("image/jpeg", jpeg(1024, 768)) })).toMatchObject({ ok: true, kind: "jpeg" });
  });

  it("rejects a file renamed to look like a photo", () => {
    const verdict = checkAttachment({ type: "image", dataUrl: dataUrl("image/png", Buffer.from("<script>alert(1)</script>")) });
    expect(verdict.ok).toBe(false);
  });

  it("rejects a photo that is too small or too large", () => {
    expect(checkAttachment({ type: "image", dataUrl: dataUrl("image/png", png(10, 10)) }).ok).toBe(false);
    expect(checkAttachment({ type: "image", dataUrl: dataUrl("image/png", png(9000, 9000)) }).ok).toBe(false);
    expect(checkAttachment({ type: "image", dataUrl: dataUrl("image/png", png(6000, 6000)) }).ok).toBe(false);
  });

  it("rejects audio bytes sent as a photo, and image bytes sent as audio", () => {
    expect(checkAttachment({ type: "image", dataUrl: dataUrl("audio/webm", webm(200)) }).ok).toBe(false);
    expect(checkAttachment({ type: "audio", dataUrl: dataUrl("image/png", png(64, 64)) }).ok).toBe(false);
  });

  it("bounds voice notes by size, which tracks the recorder bitrate", () => {
    expect(checkAttachment({ type: "audio", dataUrl: dataUrl("audio/webm", webm(20_000)) }).ok).toBe(true);
    expect(checkAttachment({ type: "audio", dataUrl: dataUrl("audio/webm", webm(AUDIO_MAX_BYTES + 1)) }).ok).toBe(false);
  });

  it("accepts a browser data URL that carries codec parameters, which the recorder produces", () => {
    const withCodecs = `data:audio/webm;codecs=opus;base64,${webm(4000).toString("base64")}`;
    expect(checkAttachment({ type: "audio", dataUrl: withCodecs }).ok).toBe(true);
  });

  it("rejects a malformed data URL", () => {
    expect(checkAttachment({ type: "image", dataUrl: "not a data url" }).ok).toBe(false);
    expect(decodeAttachment("data:image/png,raw-not-base64")).toBeNull();
  });
});
