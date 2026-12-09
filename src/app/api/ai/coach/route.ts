import { after, NextResponse } from "next/server";
import { isCrossSiteWrite } from "@/lib/origin";
import { z } from "zod";
import { SAFETY_PRINCIPLES, aiFailureMessage, aiTrace, cloudError, completionText, getOpenAI, modelOptions, prepareAiAttachments, refundCloudAi, resolveCloudAi } from "@/lib/ai/server";
import { getRequestUser, getSupabaseAdmin, loadOwnAiProfile } from "@/lib/supabase/server";
import { checkSplit, tidyPrescription } from "@/lib/training-policy";
import { AI_ATTACHMENT_COUNT_MAX, AI_ATTACHMENT_DATA_URL_MAX } from "@/lib/ai-attachments";
import { checkAttachment } from "@/lib/ai-attachment-check";
import { ProviderBudgetUnavailable } from "@/lib/ai/provider-budget";
import { safeError } from "@/lib/safe-log";
import { flushPostHogLogs, postHogLog } from "@/lib/posthog-logs";
import { EXERCISES, recommendedSplit, restDay } from "@/lib/workouts";
import type { EquipmentAccess, Split, TrainingStyle } from "@/lib/types";

export const maxDuration = 60;

const Body = z.object({
  request: z.string().max(800).default(""),
  profile: z.object({
    goal: z.string().max(100),
    experience: z.enum(["new", "intermediate", "advanced"]),
    equipment: z.enum(["full_gym", "home_gym", "home_dumbbells", "bodyweight"]),
    trainingStyle: z.enum(["strength", "hypertrophy", "general", "athletic"]),
    liftingDays: z.number().min(0).max(7),
    sessionMinutes: z.number().min(15).max(180),
  }),
  currentSplit: z.string().max(4000).optional(),
  useCloud: z.boolean().optional(),
  attachments: z
    .array(z.object({ type: z.enum(["image", "audio"]), dataUrl: z.string().max(AI_ATTACHMENT_DATA_URL_MAX), name: z.string().max(120) }))
    .max(AI_ATTACHMENT_COUNT_MAX)
    .optional(),
});

const DaySchema = {
  type: "object",
  additionalProperties: false,
  required: ["name", "focus", "isRest", "exercises"],
  properties: {
    name: { type: "string" },
    focus: { type: "string" },
    isRest: { type: "boolean" },
    exercises: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "sets", "repsMin", "repsMax", "rpe", "restSec", "notes"],
        properties: {
          name: { type: "string" },
          sets: { type: "integer" },
          repsMin: { type: "integer" },
          repsMax: { type: "integer" },
          rpe: { type: "number" },
          restSec: { type: "integer" },
          notes: { type: "string" },
        },
      },
    },
  },
};

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["reply", "name", "rotation", "days"],
  properties: {
    reply: { type: "string" },
    name: { type: "string" },
    rotation: { type: "boolean" },
    days: { type: "array", items: DaySchema, minItems: 1, maxItems: 7 },
  },
};

const AiSplit = z.object({
  reply: z.string(),
  name: z.string(),
  rotation: z.boolean(),
  days: z
    .array(
      z.object({
        name: z.string(),
        focus: z.string(),
        isRest: z.boolean(),
        exercises: z.array(
          z.object({
            name: z.string(),
            sets: z.number().int().min(1).max(10),
            repsMin: z.number().int().min(1).max(50),
            repsMax: z.number().int().min(1).max(60),
            rpe: z.number().min(5).max(10),
            restSec: z.number().int().min(15).max(600),
            notes: z.string(),
          })
        ),
      })
    )
    .min(1)
    .max(7),
});

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

function matchExercise(name: string) {
  const n = name.toLowerCase();
  return EXERCISES.find((e) => e.name.toLowerCase() === n) ?? EXERCISES.find((e) => n.includes(e.name.toLowerCase()) || e.name.toLowerCase().includes(n));
}

function friendlyDayName(day: { name: string; focus: string; exercises: { name: string }[] }, index: number) {
  if (!/^(monday|tuesday|wednesday|thursday|friday|saturday|sunday|day\s*\d+)$/i.test(day.name.trim())) return day.name;
  const text = `${day.focus} ${day.exercises.map((e) => e.name).join(" ")}`.toLowerCase();
  const has = (...words: string[]) => words.some((word) => text.includes(word));
  if (has("biceps", "curl") && has("triceps", "pushdown", "extension")) return "Arms";
  if (has("chest", "bench", "press", "push-up") && has("triceps")) return "Push";
  if (has("back", "row", "pulldown", "pull-up") && has("biceps")) return "Pull";
  if (has("quad", "squat", "leg press") && has("hamstring", "deadlift", "leg curl")) return "Legs";
  if (has("chest", "bench", "press")) return "Chest";
  if (has("back", "row", "pulldown", "pull-up")) return "Back";
  if (has("shoulder", "delt", "overhead")) return "Shoulders";
  return `Workout ${index + 1}`;
}

/** Rule-based fallback: reads day count, equipment, and style hints from the request. */
function offlineSplit(request: string, p: z.infer<typeof Body>["profile"]): { reply: string; split: Split } {
  const t = request.toLowerCase();
  const words: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6 };
  const m = t.match(/(\d|two|three|four|five|six)[\s-]*(?:day|days|x)/);
  const days = m ? (Number(m[1]) || words[m[1]]) : p.liftingDays || 3;
  let equipment: EquipmentAccess = p.equipment;
  if (/no (gym|equipment)|bodyweight|travel|hotel/.test(t)) equipment = "bodyweight";
  else if (/dumbbell|home/.test(t)) equipment = "home_dumbbells";
  else if (/full gym|commercial gym|machines/.test(t)) equipment = "full_gym";
  let style: TrainingStyle = p.trainingStyle;
  if (/strength|stronger|powerlift/.test(t)) style = "strength";
  else if (/muscle|hypertrophy|size|bodybuild/.test(t)) style = "hypertrophy";
  else if (/athletic|sport|power/.test(t)) style = "athletic";
  const split = recommendedSplit({ equipment, trainingStyle: style, liftingSessionMinutes: p.sessionMinutes }, Math.min(6, Math.max(1, days)));
  const isRotation = /repeat|rotation|rest days? as needed|no schedul|indefinitely/.test(t);
  const rotationDays = split.days.filter((d) => !d.isRest);
  const listed = isRotation && /rest/.test(t) ? [...rotationDays, restDay()] : rotationDays;
  return {
    reply: `Here's a ${split.name.toLowerCase()} plan with ${rotationDays.length} training days built for your equipment. Review it and save if it looks right.`,
    split: {
      ...split,
      source: "ai",
      ...(isRotation ? { days: listed, rotation: { startDate: new Date().toISOString().slice(0, 10), days: listed } } : {}),
    },
  };
}

export async function POST(req: Request) {
  if (isCrossSiteWrite(req)) return NextResponse.json({ error: "Request blocked." }, { status: 403 });
  const auth = await getRequestUser(req);
  if (auth.configured && !auth.user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const { request, currentSplit, attachments, useCloud } = parsed.data;
  for (const attachment of attachments ?? []) {
    const result = checkAttachment(attachment);
    if (!result.ok) return NextResponse.json({ error: result.reason }, { status: 400 });
  }

  // Signed-in users: experience, equipment, session length, and training days come from the stored profile.
  // The browser copy is used only in local demo mode, or when a stored value is missing.
  const stored = auth.user ? await loadOwnAiProfile(req, auth.user.id) : null;
  if (auth.user && !stored) return NextResponse.json({ error: "Couldn't read your profile. Please try again." }, { status: 503 });
  const sent = parsed.data.profile;
  const profile = {
    ...sent,
    experience: stored?.experience ?? sent.experience,
    equipment: stored?.equipment ?? sent.equipment,
    sessionMinutes: stored?.liftingSessionMinutes ?? sent.sessionMinutes,
    liftingDays: stored?.liftingDaysPerWeek ?? sent.liftingDays,
  };
  const age = typeof stored?.age === "number" ? stored.age : null;
  const context = { equipment: profile.equipment, sessionMinutes: profile.sessionMinutes, experience: profile.experience };

  const decision = await resolveCloudAi({
    req,
    userId: auth.user?.id ?? null,
    requested: useCloud !== false,
    bucket: "coach",
    hasAttachments: Boolean(attachments?.length),
    images: attachments?.filter((item) => item.type === "image").length ?? 0,
    voiceNotes: attachments?.filter((item) => item.type === "audio").length ?? 0,
  });
  if (decision.mode !== "cloud") {
    if (decision.mode === "error") return cloudError(decision);
    const fallback = offlineSplit(request, profile);
    const split = tidyPrescription(fallback.split);
    return NextResponse.json({
      split,
      reply: [fallback.reply, decision.note].filter(Boolean).join(" "),
      warnings: checkSplit(split, context),
      engine: "offline",
    });
  }

  const openai = getOpenAI();
  const admin = getSupabaseAdmin();
  if (!openai || !admin || !auth.user) return NextResponse.json({ error: "AI is unavailable." }, { status: 503 });

  try {
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(40_000)]);
    const trace = aiTrace(req, auth.user.id);
    const prepared = await prepareAiAttachments(openai, attachments, "high", signal, decision.reserve);
    const library = EXERCISES.map((e) => e.name).join(", ");
    const requestContent = [
      { type: "text", text: `Profile: ${age !== null ? `age ${age}, ` : ""}goal ${profile.goal}, experience ${profile.experience}, equipment ${profile.equipment}, style ${profile.trainingStyle}, currently ${profile.liftingDays} days/week, ~${profile.sessionMinutes} min sessions.
${currentSplit ? `Current split:\n${currentSplit}\n` : ""}Request: ${request}${prepared.transcripts.length ? `\nVoice note transcript: ${prepared.transcripts.join(" ")}` : ""}` },
      ...prepared.images,
    ];
    const raw = await completionText(openai, {
      ...modelOptions({ maxTokens: 8000, temperature: 0.3 }),
      response_format: { type: "json_schema", json_schema: { name: "weekly_split", strict: true, schema: SCHEMA } },
      messages: [
        {
          role: "system",
          content: `${SAFETY_PRINCIPLES}

You design or revise a resistance-training split. Return 1–7 workout days. Use exactly 7 entries only when the user wants a Monday-to-Sunday calendar with scheduled rest days. If the user describes a repeating rotation, return those repeating days and set "rotation" to true. The schedule advances one entry per calendar day, so a rest day happens only when that list includes one. If they want rest, include a rest day in the list. Do not use weekday names as workout names; use simple focus names such as Chest, Back, Arms, Legs, Push, Pull, or Shoulders.
Treat the request as an ongoing coaching conversation. Make the requested split-level changes while preserving anything the user did not ask to change. If a detail would materially change the plan, ask one concise follow-up question in "reply" while still providing a sensible best-effort draft. Invite the user to dig deeper into a specific day or have you detail the exercises and progression for logging.
Keep sessions within the user's time budget (assume ~2 minutes per set including rest). Prefer exercises from this library when they fit: ${library}.
If the user shares a photo or screenshot of a program, read it carefully and keep its exercises, sets, reps, and day order unless they ask for changes; fill in missing details sensibly.
Only use equipment the user has. Use sensible volumes (10–20 hard sets per muscle per week for most people), RPE 6–9, and at least one full rest day unless the user insists.
"reply" is 1–2 sentences explaining the main choices in plain language.`,
        },
        {
          role: "user",
          content: requestContent,
        },
      ],
    }, signal, decision.reserve, trace);
    const result = AiSplit.parse(JSON.parse(raw));
    const split: Split = {
      id: crypto.randomUUID(),
      name: result.name,
      source: "ai",
      days: result.days.map((d) => ({
        id: crypto.randomUUID(),
        name: d.isRest ? "Rest" : friendlyDayName(d, result.days.indexOf(d)),
        focus: d.focus,
        isRest: d.isRest,
        exercises: d.isRest
          ? []
          : d.exercises.map((e) => {
              const lib = matchExercise(e.name);
              return {
                id: crypto.randomUUID(),
                exerciseId: lib?.id ?? `custom:${slug(e.name)}`,
                name: lib?.name ?? e.name,
                sets: e.sets,
                repsMin: Math.min(e.repsMin, e.repsMax),
                repsMax: Math.max(e.repsMin, e.repsMax),
                rpe: e.rpe,
                restSec: e.restSec,
                weightKg: null,
                notes: e.notes,
              };
            }),
      })),
    };
    const tidy = tidyPrescription(split);
    if (result.rotation) tidy.rotation = { startDate: new Date().toISOString().slice(0, 10), days: tidy.days };
    postHogLog("info", "ai coach split generated", { day_count: tidy.days.length, rotation: Boolean(result.rotation) });
    after(flushPostHogLogs);
    return NextResponse.json({ reply: result.reply, split: tidy, warnings: checkSplit(tidy, context), engine: "openai" });
  } catch (e) {
    await refundCloudAi(admin, auth.user.id, decision.charged);
    if (e instanceof ProviderBudgetUnavailable) return NextResponse.json({ error: e.message }, { status: e.status });
    safeError("coach", e);
    postHogLog("error", "ai coach split generation failed", { error_type: e instanceof Error ? e.name : "unknown" });
    after(flushPostHogLogs);
    return NextResponse.json({ error: aiFailureMessage(e, "plan") }, { status: 502 });
  }
}
