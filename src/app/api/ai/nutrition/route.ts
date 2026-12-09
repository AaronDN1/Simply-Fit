import { NextResponse } from "next/server";
import { isCrossSiteWrite } from "@/lib/origin";
import { z } from "zod";
import { SAFETY_PRINCIPLES, aiFailureMessage, aiTrace, cloudError, completionText, getOpenAI, modelOptions, prepareAiAttachments, refundCloudAi, resolveCloudAi } from "@/lib/ai/server";
import { signingReady, signState, signTurn, verifyState, verifyTurn, type SignedState } from "@/lib/ai/signing";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { AI_ATTACHMENT_COUNT_MAX, AI_ATTACHMENT_DATA_URL_MAX } from "@/lib/ai-attachments";
import { checkAttachment } from "@/lib/ai-attachment-check";
import { ProviderBudgetUnavailable } from "@/lib/ai/provider-budget";
import { applyOps, MEAL_LIMITS, validateMeal, type MealItem, type MealOp, type MealSlot } from "@/lib/meal-state";
import { safeError } from "@/lib/safe-log";

const SLOTS = ["breakfast", "lunch", "dinner", "snack"] as const;
const STATUSES = ["needs_info", "ready", "unknown", "not_food"] as const;

/** Output budget per request. A meal reply is a few hundred tokens; 8,000 only let a bad reply cost more. */
export const maxDuration = 60;
const MAX_OUTPUT_TOKENS = 3000;

const MealItemSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().max(MEAL_LIMITS.maxNameLength),
  quantity: z.string().max(MEAL_LIMITS.maxQuantityLength),
  grams: z.number().finite().nullable(),
  calories: z.number().finite(),
  proteinG: z.number().finite(),
  carbsG: z.number().finite(),
  fatG: z.number().finite(),
});

const Body = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().min(1).max(1200),
        /** Assistant turns carry the server's signature. Turns without a valid one are dropped from the context. */
        sig: z.string().max(200).optional(),
      })
    )
    .min(1)
    .max(16),
  /** The meal as the server last returned it, with its signature. Null when there is no meal in progress. */
  mealState: z
    .object({
      items: z.array(MealItemSchema).max(MEAL_LIMITS.maxItems),
      meal: z.enum(SLOTS).nullable(),
      mealName: z.string().max(MEAL_LIMITS.maxNameLength),
      sig: z.string().max(200),
    })
    .nullable()
    .optional(),
  context: z
    .object({
      remainingCalories: z.number().optional(),
      dietaryPreferences: z.array(z.string()).optional(),
      localTime: z.string().optional(),
    })
    .optional(),
  useCloud: z.boolean().optional(),
  attachments: z
    .array(z.object({ type: z.enum(["image", "audio"]), dataUrl: z.string().max(AI_ATTACHMENT_DATA_URL_MAX), name: z.string().max(120) }))
    .max(AI_ATTACHMENT_COUNT_MAX)
    .optional(),
});

const SYSTEM = `${SAFETY_PRINCIPLES}

Your job: turn what the user says they ate into a calorie and macro estimate they can review before logging.

The meal is kept as a list of items, each with an id (listed under "Current meal" below). You do not resend the whole meal. Return "ops" that change it:
- "add": a food that is new to the meal. Give its name, quantity, grams when you know them (otherwise null), and its calories and macros for that quantity.
- "update": an existing item, named by its id, whose quantity, preparation, or values changed. Give the complete corrected item. Use this for corrections such as "actually it was three eggs". Never add a food that is already in the meal.
- "remove": an existing item, named by its id, that the user did not eat.
- Use no ops when the user only answers a question or adds context. For a "remove" op, fill the other fields with empty strings and zeros.
- Never name an id that is not in "Current meal".
- Calories should be about 4 × protein + 4 × carbs + 9 × fat grams. Fiber and alcohol can differ a little.

Asking follow-up questions:
- Ask only about details that materially change the numbers: cooking oil, butter, sauces, dressings, oily marinades, substantial seasoning blends, and whether a weighed grain or meat was raw or cooked.
- Do not ask about dry herbs, a pinch of salt, or other negligible amounts.
- Put all your questions in one short message. Do not ask again about anything the user has already answered.
- If the user says they don't know, or does not answer, use a typical amount and say what you assumed. Do not keep asking.
- A familiar food with a count or a common serving (eggs, toast, fruit, yogurt, a scoop of protein, a slice of pizza) is enough for status "ready" on the first reply. Say the assumption in one short sentence.
- Use status "needs_info" only when you cannot estimate anything yet: no amount for any food, or a weighed grain or meat with no cooked or raw state.

Other rules:
- These numbers are estimates, not a verified label, menu, or database lookup. Say that they are estimates.
- For restaurant or packaged items, use a typical estimate and say it is not that product's verified label.
- Round calories to whole numbers and macros to 1 decimal.
- When status is "ready", give the meal a simple, recognizable 2–5 word name based on its main ingredients, such as "Chicken Rice Bowl", "Berry Protein Oats", or "Eggs and Toast". Avoid generic names like "Meal" or "Lunch". Use an empty string when a useful name is not possible.
- Put the amount and cooked/raw state in "quantity", e.g. "150 g cooked".
- "meal" is breakfast, lunch, dinner, or snack if the user said so; otherwise null.
- If the message isn't about food the user ate, use status "not_food", no ops, and briefly say you can help log meals.
- If the user shares a photo, identify the foods and estimate portions from visual cues (plate size, utensils, hands). Treat what they say as more reliable than the photo. Ask about hidden calories (oil, butter, dressing) the photo can't show.
- Keep "reply" to 1–2 short sentences. When ready, briefly mention any assumptions. No lectures, no judgment.`;

const OP_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["op", "id", "name", "quantity", "grams", "calories", "proteinG", "carbsG", "fatG"],
  properties: {
    op: { type: "string", enum: ["add", "update", "remove"] },
    id: { type: ["string", "null"] },
    name: { type: "string" },
    quantity: { type: "string" },
    grams: { type: ["number", "null"] },
    calories: { type: "number" },
    proteinG: { type: "number" },
    carbsG: { type: "number" },
    fatG: { type: "number" },
  },
} as const;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["status", "reply", "meal", "mealName", "ops"],
  properties: {
    status: { type: "string", enum: [...STATUSES] },
    reply: { type: "string" },
    meal: { type: ["string", "null"], enum: [...SLOTS, null] },
    mealName: { type: "string" },
    ops: { type: "array", items: OP_SCHEMA },
  },
} as const;

const OpSchema = z.object({
  op: z.enum(["add", "update", "remove"]),
  id: z.string().max(64).nullable(),
  name: z.string().max(MEAL_LIMITS.maxNameLength),
  quantity: z.string().max(MEAL_LIMITS.maxQuantityLength),
  grams: z.number().finite().min(0).max(MEAL_LIMITS.maxItemGrams).nullable(),
  calories: z.number().finite(),
  proteinG: z.number().finite(),
  carbsG: z.number().finite(),
  fatG: z.number().finite(),
});

const AiResult = z.object({
  status: z.enum(STATUSES),
  reply: z.string().max(1000),
  meal: z.enum(SLOTS).nullable(),
  mealName: z.string().max(MEAL_LIMITS.maxNameLength),
  ops: z.array(OpSchema).max(MEAL_LIMITS.maxOps),
});

const FAILED_REPLY = "I couldn't produce a reliable estimate for that. Try describing the foods and amounts again, or log it by hand from the food list.";

type Status = "needs_info" | "ready" | "unknown";

interface Turn {
  role: "user" | "assistant";
  content: string;
}

type Attempt =
  | { ok: true; status: Status; reply: string; meal: MealSlot | null; mealName: string; items: MealItem[] }
  | { ok: false; issues: string[]; raw: string };

function brief(items: MealItem[]) {
  return items.map((item) => ({ id: item.id, name: item.name, quantity: item.quantity, calories: Math.round(item.calories), proteinG: item.proteinG, carbsG: item.carbsG, fatG: item.fatG }));
}

function offlineReply() {
  return NextResponse.json({
    status: "unknown",
    reply: "AI estimates are available in the signed-in app. You can still log foods from the food list.",
    meal: null,
    mealName: "",
    items: [],
    engine: "offline",
  });
}

export async function POST(req: Request) {
  if (isCrossSiteWrite(req)) return NextResponse.json({ error: "Request blocked." }, { status: 403 });
  const auth = await getRequestUser(req);
  if (auth.configured && !auth.user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const { messages, mealState, context, attachments, useCloud } = parsed.data;

  // Checked before any quota is spent. A file that is not what it claims to be never reaches the model.
  for (const attachment of attachments ?? []) {
    const verdict = checkAttachment(attachment);
    if (!verdict.ok) return NextResponse.json({ error: verdict.reason }, { status: 400 });
  }

  const decision = await resolveCloudAi({
    req,
    userId: auth.user?.id ?? null,
    requested: useCloud !== false,
    bucket: "nutrition",
    hasAttachments: Boolean(attachments?.length),
    images: attachments?.filter((item) => item.type === "image").length ?? 0,
    voiceNotes: attachments?.filter((item) => item.type === "audio").length ?? 0,
  });
  if (decision.mode === "error") return cloudError(decision);
  if (decision.mode === "offline") return offlineReply();

  const userId = auth.user?.id;
  const openai = getOpenAI();
  const admin = getSupabaseAdmin();
  if (!userId || !openai || !admin || !signingReady()) {
    return NextResponse.json({ error: "AI is unavailable right now. Please try again in a moment." }, { status: 503 });
  }

  // Only history this server signed counts. A forged assistant turn is dropped, and a forged meal is treated as empty.
  const history: Turn[] = messages.flatMap((message): Turn[] => {
    if (message.role === "user") return [{ role: "user" as const, content: message.content }];
    return verifyTurn(userId, message.content, message.sig) ? [{ role: "assistant" as const, content: message.content }] : [];
  });
  const claimed: SignedState | null = mealState ? { items: mealState.items, meal: mealState.meal, mealName: mealState.mealName } : null;
  const current: SignedState =
    claimed && verifyState(userId, claimed, mealState?.sig) ? claimed : { items: [], meal: null, mealName: "" };

  try {
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(40_000)]);
    const trace = aiTrace(req, userId);
    const prepared = await prepareAiAttachments(openai, attachments, "low", signal, decision.reserve);
    const avoid = decision.allergies.trim();
    const system = [
      SYSTEM,
      "",
      "Context:",
      context?.remainingCalories != null ? `${Math.round(context.remainingCalories)} kcal remaining today.` : "",
      decision.dietaryPreferences.length ? `Diet preferences: ${decision.dietaryPreferences.join(", ")}.` : "",
      avoid
        ? `Allergies and foods to avoid: ${avoid}. Do not suggest these foods. If the user says they ate one, still estimate it and say that it conflicts with a food they avoid.`
        : "No allergies listed.",
      context?.localTime ? `Local time ${context.localTime}.` : "",
      `Current meal: ${current.items.length ? JSON.stringify(brief(current.items)) : "none yet"}.`,
    ]
      .filter(Boolean)
      .join("\n");

    // The newest message carries the voice transcripts and photos. Earlier turns are text only.
    const lastIndex = history.length - 1;
    const note = prepared.transcripts.length ? `\nVoice note transcript: ${prepared.transcripts.join(" ")}` : "";
    const conversation: { role: "user" | "assistant"; content: unknown }[] = history.map((turn, index) => {
      if (index !== lastIndex) return { role: turn.role, content: turn.content };
      if (!prepared.images.length) return { role: turn.role, content: `${turn.content}${note}` };
      return { role: turn.role, content: [{ type: "text", text: `${turn.content}${note}` }, ...prepared.images] };
    });

    const ask = (turns: { role: "user" | "assistant"; content: unknown }[]) =>
      completionText(openai, {
        ...modelOptions({ maxTokens: MAX_OUTPUT_TOKENS, temperature: 0.2 }),
        messages: [{ role: "system", content: system }, ...turns],
        response_format: { type: "json_schema", json_schema: { name: "meal_estimate", strict: true, schema: SCHEMA as unknown as Record<string, unknown> } },
      }, signal, decision.reserve, trace);

    const attempt = (raw: string): Attempt => {
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return { ok: false, issues: ["The reply was not valid JSON."], raw };
      }
      const parsedResult = AiResult.safeParse(json);
      if (!parsedResult.success) return { ok: false, issues: ["The reply did not have the required fields and types."], raw };
      const result = parsedResult.data;

      if (result.status === "unknown" || result.status === "not_food") {
        return {
          ok: true,
          status: "unknown",
          reply: result.reply,
          meal: current.meal,
          mealName: current.mealName,
          items: current.items,
        };
      }

      const applied = applyOps(current.items, result.ops as MealOp[], () => crypto.randomUUID());
      if (!applied.ok) return { ok: false, issues: [applied.error], raw };
      const issues = validateMeal(applied.items);
      if (result.status === "ready" && applied.items.length === 0) {
        issues.push("The meal is empty. Ask what they ate, or use status needs_info.");
      }
      if (issues.length) return { ok: false, issues, raw };

      return {
        ok: true,
        status: result.status,
        reply: result.reply,
        meal: result.meal ?? current.meal,
        mealName: result.mealName.trim() || current.mealName,
        items: applied.items,
      };
    };

    let outcome = attempt(await ask(conversation));
    if (!outcome.ok) {
      // One repair request, with the reasons. The second answer must pass the same checks; nothing is patched silently.
      const repair = [
        "Your last reply could not be used:",
        ...outcome.issues.map((issue) => `- ${issue}`),
        'Reply again with a corrected JSON object. Change only what was wrong. Use update or remove with ids from "Current meal", and do not add a food that is already there.',
      ].join("\n");
      outcome = attempt(await ask([...conversation, { role: "assistant", content: outcome.raw }, { role: "user", content: repair }]));
    }

    const nextState: SignedState = outcome.ok
      ? { items: outcome.items, meal: outcome.meal, mealName: outcome.mealName }
      : current;
    const reply = outcome.ok ? outcome.reply : FAILED_REPLY;
    const status: Status = outcome.ok ? outcome.status : "unknown";
    const stateSig = signState(userId, nextState);
    const replySig = signTurn(userId, reply);
    if (!outcome.ok || !stateSig || !replySig) await refundCloudAi(admin, userId, decision.charged);
    if (!stateSig || !replySig) return NextResponse.json({ error: "AI is unavailable right now." }, { status: 503 });

    return NextResponse.json({
      status,
      reply,
      meal: nextState.meal,
      mealName: nextState.mealName,
      items: status === "ready" ? nextState.items : [],
      state: { items: nextState.items, meal: nextState.meal, mealName: nextState.mealName, sig: stateSig },
      replySig,
      engine: "openai",
    });
  } catch (error) {
    // The provider or the attachment step failed, so the person gets nothing back. Give the usage back.
    await refundCloudAi(admin, userId, decision.charged);
    if (error instanceof ProviderBudgetUnavailable) return NextResponse.json({ error: error.message }, { status: error.status });
    safeError("nutrition", error);
    return NextResponse.json({ error: aiFailureMessage(error, "estimate") }, { status: 502 });
  }
}
