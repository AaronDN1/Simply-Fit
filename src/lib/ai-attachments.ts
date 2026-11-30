/** Keeps one AI request's JSON body under the platform request limit after base64 expansion. */
export const AI_ATTACHMENT_COUNT_MAX = 3;
export const AI_ATTACHMENT_DATA_URL_MAX = 900_000;
export const AI_IMAGE_MAX_EDGE = 1600;
export const AI_VOICE_MAX_MS = 90_000;
export const AI_VOICE_BITRATE = 32_000;

export function fittedSize(width: number, height: number, maxEdge = AI_IMAGE_MAX_EDGE) {
  const safeWidth = Math.max(1, Math.round(width));
  const safeHeight = Math.max(1, Math.round(height));
  const edge = Math.max(safeWidth, safeHeight);
  if (edge <= maxEdge) return { width: safeWidth, height: safeHeight };
  const scale = maxEdge / edge;
  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale)),
  };
}
