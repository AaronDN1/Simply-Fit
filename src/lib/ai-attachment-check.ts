import { AI_VOICE_BITRATE, AI_VOICE_MAX_MS } from "./ai-attachments";

/**
 * Checks what an attachment actually is, from its bytes. The browser's claimed type and file name are ignored.
 * Pure: no network and no decoding of pixels or audio frames.
 *
 * Audio length cannot be read from headers without a full decoder, so it is bounded by size: the recorder encodes
 * at AI_VOICE_BITRATE, and the limit allows a 25% margin over AI_VOICE_MAX_MS. That is a proxy. It rejects a
 * recording far over the limit, but a short recording of unusual content could still exceed the duration.
 */

export const IMAGE_MIN_EDGE = 32;
export const IMAGE_MAX_EDGE = 8000;
export const IMAGE_MAX_PIXELS = 25_000_000;
export const AUDIO_MAX_BYTES = Math.ceil((AI_VOICE_BITRATE / 8) * (AI_VOICE_MAX_MS / 1000) * 1.25);

export type ImageKind = "jpeg" | "png" | "webp";
export type AudioKind = "webm" | "ogg" | "mp4" | "wav" | "mp3";

export function sniffImage(bytes: Buffer): { kind: ImageKind; width: number; height: number } | null {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { kind: "png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const size = jpegSize(bytes);
    return size ? { kind: "jpeg", ...size } : null;
  }
  if (bytes.length >= 30 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    const size = webpSize(bytes);
    return size ? { kind: "webp", ...size } : null;
  }
  return null;
}

function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  // Walk the marker segments until a start-of-frame marker, which holds the dimensions.
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return null;
    let marker = bytes[i + 1];
    while (marker === 0xff && i + 2 < bytes.length) {
      i += 1;
      marker = bytes[i + 1];
    }
    const isFrame = (marker >= 0xc0 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (i + 9 > bytes.length) return null;
      return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
    }
    const length = bytes.readUInt16BE(i + 2);
    if (length < 2) return null;
    i += 2 + length;
  }
  return null;
}

function webpSize(bytes: Buffer): { width: number; height: number } | null {
  const chunk = bytes.toString("ascii", 12, 16);
  if (chunk === "VP8X") {
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  }
  if (chunk === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8 " && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  return null;
}

export function sniffAudio(bytes: Buffer): AudioKind | null {
  if (bytes.length < 12) return null;
  if (bytes.readUInt32BE(0) === 0x1a45dfa3) return "webm";
  if (bytes.toString("ascii", 0, 4) === "OggS") return "ogg";
  if (bytes.toString("ascii", 4, 8) === "ftyp") return "mp4";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WAVE") return "wav";
  if (bytes.toString("ascii", 0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return "mp3";
  return null;
}

export type AttachmentVerdict = { ok: true; kind: ImageKind | AudioKind; width?: number; height?: number } | { ok: false; reason: string };

export function decodeAttachment(dataUrl: string): Buffer | null {
  const match = dataUrl.match(/^data:[^,]*;base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  return Buffer.from(match[1].replace(/\s+/g, ""), "base64");
}

export function checkAttachment(attachment: { type: "image" | "audio"; dataUrl: string }): AttachmentVerdict {
  const bytes = decodeAttachment(attachment.dataUrl);
  if (!bytes || !bytes.length) return { ok: false, reason: "That attachment could not be read. Try again." };

  if (attachment.type === "image") {
    const image = sniffImage(bytes);
    if (!image) return { ok: false, reason: "Photos must be JPEG, PNG, or WebP." };
    if (image.width < IMAGE_MIN_EDGE || image.height < IMAGE_MIN_EDGE) {
      return { ok: false, reason: "That photo is too small to see the food in it." };
    }
    if (Math.max(image.width, image.height) > IMAGE_MAX_EDGE || image.width * image.height > IMAGE_MAX_PIXELS) {
      return { ok: false, reason: "That photo is too large. Try a smaller one." };
    }
    return { ok: true, kind: image.kind, width: image.width, height: image.height };
  }

  const audio = sniffAudio(bytes);
  if (!audio) return { ok: false, reason: "Voice notes must be WebM, Ogg, MP4, WAV, or MP3." };
  if (bytes.length > AUDIO_MAX_BYTES) {
    return { ok: false, reason: `That recording is longer than ${Math.round(AI_VOICE_MAX_MS / 1000)} seconds. Record a shorter note.` };
  }
  return { ok: true, kind: audio };
}
