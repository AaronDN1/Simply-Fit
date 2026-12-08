import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { MealItem, MealSlot } from "@/lib/meal-state";

/**
 * Signatures over the meal state and over each assistant reply. The browser stores what the server returned and
 * sends it back; the server accepts it only if the signature still matches. A changed item, a reply moved to a
 * different account, or a made-up turn fails the check, and that part of the history is dropped.
 *
 * Each signature covers a domain label and the user id, so a state cannot be replayed as a reply, and neither can
 * be used by another account. A dedicated AI_STATE_SECRET can be rotated independently of database
 * administration. Existing installations can derive a signing key from their server-only credential.
 */

export interface SignedState {
  items: MealItem[];
  meal: MealSlot | null;
  mealName: string;
}

function secret() {
  const dedicated = process.env.AI_STATE_SECRET?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (dedicated && dedicated.length >= 32 && dedicated !== serviceKey) return dedicated;
  if (!serviceKey) return null;
  return createHmac("sha256", serviceKey).update("simply-fit:ai-signing-key:v1").digest();
}

export function signingReady() {
  return Boolean(secret());
}

function mac(domain: string, userId: string, body: string): string | null {
  const key = secret();
  if (!key) return null;
  return createHmac("sha256", key).update(`${domain}\n${userId}\n${body}`).digest("base64url");
}

function same(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Field order is fixed here, so the signature never depends on how the browser ordered its keys. */
function canonicalState(state: SignedState) {
  return JSON.stringify({
    m: state.meal,
    n: state.mealName,
    i: state.items.map((item) => [item.id, item.name, item.quantity, item.grams, item.calories, item.proteinG, item.carbsG, item.fatG]),
  });
}

export function signState(userId: string, state: SignedState): string | null {
  return mac("ai-state.v1", userId, canonicalState(state));
}

export function verifyState(userId: string, state: SignedState, sig: string | undefined | null): boolean {
  if (!sig) return false;
  const expected = signState(userId, state);
  return expected !== null && same(expected, sig);
}

export function signTurn(userId: string, content: string): string | null {
  return mac("ai-turn.v1", userId, content);
}

export function verifyTurn(userId: string, content: string, sig: string | undefined | null): boolean {
  if (!sig) return false;
  const expected = signTurn(userId, content);
  return expected !== null && same(expected, sig);
}
