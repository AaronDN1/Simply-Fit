import "server-only";
import { after, NextResponse } from "next/server";
import OpenAI from "openai";
import { OpenAI as PostHogOpenAI } from "@posthog/ai/openai";
import { PostHog } from "posthog-node";
import { readAnalyticsChoice } from "@/lib/analytics-consent";
import { getSupabaseAdmin, loadOwnAiProfile } from "@/lib/supabase/server";
import { consumePlanUsage, readBillingAccount, refundPlanUsage, serverEntitlements, type UsageItem } from "@/lib/billing-store";
import { decodeAttachment } from "@/lib/ai-attachment-check";
import { createProviderReservation, type ReserveProviderCall } from "@/lib/ai/provider-budget";
import { hostedAiEnabled } from "@/lib/launch";
import { limitsFor, usagePeriod } from "@/lib/plan-limits";
import { safeError } from "@/lib/safe-log";

let client: OpenAI | null = null;

let posthog: PostHog | null = null;
/** No conversation id exists, so one server process is one AI Observability session. */
const AI_SESSION_ID = crypto.randomUUID();
const traces = new WeakMap<object, { posthogTraceId: string; posthogProperties: Record<string, string> }>();

/**
 * AI Observability generations are sent only when the visitor chose Accept all. Privacy mode keeps prompts, replies,
 * and attachments out of PostHog, and no user id is attached, so events stay anonymous.
 */
function observedOpenAI(req: Request) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey || readAnalyticsChoice(req.headers.get("cookie") ?? "") !== "all") return null;
  const token = (process.env.POSTHOG_PROJECT_TOKEN ?? process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN)?.trim();
  const host = (process.env.POSTHOG_HOST ?? process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com").trim().replace(/\/$/, "");
  if (!token) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once POSTHOG_PROJECT_TOKEN is configured");
    }
    return null;
  }
  if (host !== "https://us.i.posthog.com" && host !== "https://eu.i.posthog.com") return null;
  const ph = posthog ??= new PostHog(token, { host, privacyMode: true, flushAt: 1, flushInterval: 0, requestTimeout: 2000, fetchRetryCount: 0 });
  try {
    after(() => ph.flush().catch(() => {}));
  } catch {
    // Outside a request there is nothing to flush after.
  }
  const observed = new PostHogOpenAI({ apiKey, timeout: 25_000, maxRetries: 0, posthog: ph });
  traces.set(observed, { posthogTraceId: crypto.randomUUID(), posthogProperties: { $ai_session_id: AI_SESSION_ID } });
  return observed;
}

/** Pass the request so consenting visitors' calls are observed. One call to this function is one turn, so one trace. */
export function getOpenAI(req?: Request) {
  if (!process.env.OPENAI_API_KEY) return null;
  return (req && observedOpenAI(req)) || (client ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 25_000, maxRetries: 0 }));
}

type ReasoningEffort = "none" | "minimal" | "low" | "medium" | "high";

function aiModel() {
  return process.env.OPENAI_MODEL?.trim() || "gpt-5.4-mini";
}

function reasoningEffort(): ReasoningEffort {
  const value = process.env.OPENAI_REASONING_EFFORT;
  if (value === "none" || value === "minimal" || value === "low" || value === "medium" || value === "high") return value;
  return "low";
}

/** Reasoning models (gpt-5*, o*) reject `temperature`; older chat models reject `reasoning_effort`. */
export function modelOptions({ maxTokens, temperature }: { maxTokens: number; temperature: number }) {
  const model = aiModel();
  const isReasoningModel = /^(gpt-[5-9]\d*|o\d)/.test(model);
  return isReasoningModel
    ? { model, reasoning_effort: reasoningEffort(), max_completion_tokens: maxTokens }
    : { model, temperature, max_completion_tokens: maxTokens };
}

/** A single provider attempt. Only nutrition's explicit validation step can request a repair. */
export async function completionText(openai: OpenAI, body: Record<string, unknown>, signal: AbortSignal, reserve: ReserveProviderCall) {
  await reserve("completion", signal);
  const completion = await openai.chat.completions.create({ ...body, ...traces.get(openai), store: false } as never, { signal });
  const content = completion.choices[0]?.message?.content?.trim();
  if (content) return content;
  const refusal = completion.choices[0]?.message?.refusal;
  const finish = completion.choices[0]?.finish_reason ?? "empty";
  throw new Error(refusal || `The model returned no text (${finish}).`);
}

export function aiFailureMessage(error: unknown, what: "estimate" | "plan") {
  const message = error instanceof Error ? error.message : "";
  if (/model/i.test(message) && /(not found|does not exist|invalid|unsupported|unknown)/i.test(message)) {
    return "AI is configured with a model name OpenAI does not recognize.";
  }
  return what === "estimate"
    ? "The AI service could not complete this estimate. Please try again."
    : "The AI service could not complete this plan. Please try again.";
}

export const SAFETY_PRINCIPLES = `You are Simply Fit's assistant. Be practical, concise, supportive, and nonjudgmental.
Never shame users about food choices, missed workouts, weight fluctuations, or imperfect adherence.
Priorities, in order: 1) safety 2) accuracy 3) ask only necessary follow-up questions 4) clear, actionable next steps 5) simplicity.
You give general fitness and nutrition information, not medical advice. If a user mentions symptoms, medical conditions, pregnancy, medications, or signs of disordered eating, gently suggest speaking with a qualified professional and do not give clinical guidance.`;

export type CloudDecision =
  | { mode: "offline"; note?: string }
  | { mode: "cloud"; allergies: string; dietaryPreferences: string[]; charged: UsageItem[]; reserve: ReserveProviderCall }
  | { mode: "error"; status: number; error: string };

/**
 * Cloud AI requires a signed-in user, current legal acceptance, and a durable daily cap.
 * The built-in estimator is the browser demo only. A request that asked for cloud AI never silently becomes it.
 */
export async function resolveCloudAi(opts: {
  req: Request;
  userId: string | null;
  requested: boolean;
  bucket: "nutrition" | "coach";
  hasAttachments: boolean;
  images?: number;
  voiceNotes?: number;
}): Promise<CloudDecision> {
  const offlineNote = opts.hasAttachments ? "Photos and voice need cloud AI. This reply uses the built-in tools and those attachments were not sent." : undefined;
  if (!opts.requested) return { mode: "offline", note: offlineNote };
  if (!opts.userId) return { mode: "error", status: 401, error: "Please sign in again to use AI." };
  if (!hostedAiEnabled()) return { mode: "error", status: 503, error: "Cloud AI is unavailable right now. You can keep logging manually." };

  const profile = await loadOwnAiProfile(opts.req, opts.userId);
  if (!profile) return { mode: "error", status: 503, error: "AI is unavailable until your profile can be read. Please try again." };
  if (!profile.onboardedAt || !profile.confirmedAdult) {
    return { mode: "error", status: 403, error: "Confirm your age and body details in Settings before using cloud AI. AI is available for adults." };
  }
  const admin = getSupabaseAdmin();
  if (!admin) return { mode: "error", status: 503, error: "AI is unavailable until server rate limiting is configured." };
  try {
    const entitlements = await serverEntitlements(admin, opts.userId);
    if (entitlements.disabled) return { mode: "error", status: 403, error: "This account is disabled." };
    if (entitlements.legal.state !== "accepted") {
      return { mode: "error", status: 403, error: "Accept the current terms before using cloud AI." };
    }
  } catch (error) {
    safeError("ai eligibility", error);
    return { mode: "error", status: 503, error: "AI is unavailable until your account can be checked." };
  }

  const images = Math.max(0, opts.images ?? 0);
  const voiceNotes = Math.max(0, opts.voiceNotes ?? 0);
  let account;
  try {
    account = await readBillingAccount(admin, opts.userId);
  } catch (error) {
    safeError("ai plan", error);
    return { mode: "error", status: 503, error: "AI is unavailable until your plan can be checked." };
  }
  const limits = limitsFor(account.plan);
  if (account.deletionState) return { mode: "error", status: 409, error: "Account deletion is pending. Open Settings to finish it." };
  if (images > limits.photosPerDay) {
    return { mode: "error", status: 403, error: limits.photosPerDay === 0 ? "Photos are included with Paid and Unlimited." : "That photo is over this plan's daily photo limit." };
  }
  if (voiceNotes > limits.voicePerDay) {
    return { mode: "error", status: 403, error: limits.voicePerDay === 0 ? "Voice notes are included with Paid and Unlimited." : "That recording is over this plan's daily voice limit." };
  }

  const now = new Date();
  const day = usagePeriod("day", now);
  const items = [
    { bucket: `burst_${opts.bucket}`, period: usagePeriod("minute", now), amount: 1, limit: opts.bucket === "nutrition" ? 15 : 6 },
    opts.bucket === "nutrition"
      ? { bucket: "nutrition_text", period: day, amount: 1, limit: limits.textPerDay }
      : { bucket: "coach_draft", period: usagePeriod("month", now), amount: 1, limit: limits.draftsPerMonth },
    { bucket: "photo", period: day, amount: images, limit: limits.photosPerDay },
    { bucket: "voice", period: day, amount: voiceNotes, limit: limits.voicePerDay },
  ];
  const usage = await consumePlanUsage(admin, opts.userId, items);
  if (usage === "limited") {
    return {
      mode: "error",
      status: 429,
      error: opts.bucket === "coach"
        ? "You've used the training drafts included with this plan. The built-in workout tools still work."
        : "You've used the AI included with this plan for today. The built-in food list still works, and the daily counters reset tomorrow.",
    };
  }
  if (usage === "unconfigured") {
    return { mode: "error", status: 503, error: "AI is unavailable until server rate limiting is configured." };
  }
  return { mode: "cloud", allergies: profile.allergies, dietaryPreferences: profile.dietaryPreferences, charged: items, reserve: createProviderReservation(opts.userId, account.plan, opts.bucket, images) };
}

export function cloudError(decision: Extract<CloudDecision, { mode: "error" }>) {
  return NextResponse.json({ error: decision.error }, { status: decision.status });
}

export type AiAttachment = { type: "image" | "audio"; dataUrl: string; name: string };

/**
 * Returns the usage a request spent before the provider failed, so the person is not charged for an estimate
 * they never received.
 */
export async function refundCloudAi(admin: Parameters<typeof refundPlanUsage>[0], userId: string, charged: UsageItem[]) {
  try {
    await refundPlanUsage(admin, userId, charged);
  } catch (error) {
    safeError("ai refund", error);
  }
}

/** Browsers add codec parameters (data:audio/webm;codecs=opus;base64,...), so the MIME type stops at the first ";". */
function decodeDataUrl(dataUrl: string) {
  const buffer = decodeAttachment(dataUrl);
  if (!buffer) throw new Error("Invalid attachment.");
  const mime = dataUrl.match(/^data:([^;,]*)/)?.[1] || "application/octet-stream";
  return { mime, buffer };
}

/** Converts browser attachments into OpenAI-compatible text, images, and transcribed audio. */
export async function prepareAiAttachments(
  openai: OpenAI,
  attachments: AiAttachment[] | undefined,
  imageDetail: "low" | "high" | "auto",
  signal: AbortSignal,
  reserve: ReserveProviderCall,
) {
  const images: { type: "image_url"; image_url: { url: string; detail: "low" | "high" | "auto" } }[] = [];
  const transcripts: string[] = [];
  for (const attachment of attachments ?? []) {
    if (attachment.type === "image") {
      images.push({ type: "image_url", image_url: { url: attachment.dataUrl, detail: imageDetail } });
      continue;
    }
    const { mime, buffer } = decodeDataUrl(attachment.dataUrl);
    const file = new File([new Uint8Array(buffer)], attachment.name || "voice-note.webm", { type: mime });
    await reserve("transcription", signal);
    const transcript = await openai.audio.transcriptions.create({ file, model: "gpt-4o-mini-transcribe" }, { signal });
    if (transcript.text.trim()) transcripts.push(transcript.text.trim());
  }
  return { images, transcripts };
}
