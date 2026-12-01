import { NextResponse } from "next/server";
import { z } from "zod";
import { SAFETY_PRINCIPLES, aiFailureMessage, cloudError, completionText, getOpenAI, modelOptions, prepareAiAttachments, resolveCloudAi } from "@/lib/ai/server";
import { getRequestUser } from "@/lib/supabase/server";
import { AI_ATTACHMENT_COUNT_MAX, AI_ATTACHMENT_DATA_URL_MAX } from "@/lib/ai-attachments";
import { estimateFromConversation, type EstimateResult } from "@/lib/foods";
import { safeError } from "@/lib/safe-log";

const Body = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(1200) }))
    .min(1)
    .max(16),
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

Rules:
- A familiar food with a count or a common serving is enough. Eggs, toast, fruit, yogurt, a scoop of protein, a slice of pizza, and similar meals must come back as status "ready" on the first reply. Say the assumption in one short sentence. Do not ask about oil, butter, or cooked weight for those.
- Ask one follow-up only when you cannot estimate at all: no amount of any kind, or a weighed grain or meat with no cooked-or-raw state. One short question, then stop.
- If the user has already answered once, return status "ready". Use a typical portion for anything still vague and name that assumption. Never ask a second question.
- These numbers are estimates, not a verified label, menu, or database lookup. Say that they are estimates.
- For restaurant or packaged items, use a typical estimate and say it is not that product's verified label.
- Round calories to whole numbers and macros to 1 decimal.
- When status is "ready", give the meal a simple, recognizable 2–5 word name based on its main ingredients, such as "Chicken Rice Bowl", "Berry Protein Oats", or "Eggs and Toast". Avoid generic names like "Meal" or "Lunch". Use an empty string when a useful name is not possible.
- Split the meal into separate items (e.g. rice, chicken, olive oil). Put the amount and cooked/raw state in "quantity", e.g. "150 g cooked".
- "meal" is breakfast, lunch, dinner, or snack if the user said so; otherwise null.
- If the message isn't about food the user ate, use status "not_food" and briefly say you can help log meals.
- If the user shares a photo, identify the foods and estimate portions from visual cues (plate size, utensils, hands). Treat what they say as more reliable than the photo. Ask about hidden calories (oil, butter, dressing) the photo can't show.
- Keep "reply" to 1–2 short sentences. When ready, briefly mention any assumptions. No lectures, no judgment.`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["status", "reply", "meal", "mealName", "items"],
  properties: {
    status: { type: "string", enum: ["needs_info", "ready", "unknown", "not_food"] },
    reply: { type: "string" },
    meal: { type: ["string", "null"], enum: ["breakfast", "lunch", "dinner", "snack", null] },
    mealName: { type: "string" },
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "quantity", "calories", "proteinG", "carbsG", "fatG"],
        properties: {
          name: { type: "string" },
          quantity: { type: "string" },
          calories: { type: "number" },
          proteinG: { type: "number" },
          carbsG: { type: "number" },
          fatG: { type: "number" },
        },
      },
    },
  },
} as const;

const AiResult = z.object({
  status: z.enum(["needs_info", "ready", "unknown", "not_food"]),
  reply: z.string(),
  meal: z.enum(["breakfast", "lunch", "dinner", "snack"]).nullable(),
  mealName: z.string().max(80),
  items: z.array(
    z.object({
      name: z.string(),
      quantity: z.string(),
      calories: z.number().min(0).max(5000),
      proteinG: z.number().min(0).max(500),
      carbsG: z.number().min(0).max(1000),
      fatG: z.number().min(0).max(500),
    })
  ),
});

export async function POST(req: Request) {
  const auth = await getRequestUser(req);
  if (auth.configured && !auth.user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const { messages, context, attachments, useCloud } = parsed.data;

  const decision = await resolveCloudAi({
    req,
    userId: auth.user?.id ?? null,
    requested: useCloud !== false,
    bucket: "nutrition",
    hasAttachments: Boolean(attachments?.length),
    images: attachments?.filter((item) => item.type === "image").length ?? 0,
    voiceNotes: attachments?.filter((item) => item.type === "audio").length ?? 0,
  });
  if (decision.mode !== "cloud") {
    if (decision.mode === "error") return cloudError(decision);
    const fallback = estimateFromConversation(messages);
    return NextResponse.json({
      ...fallback,
      reply: [fallback.reply, decision.note].filter(Boolean).join(" "),
      engine: "offline",
    });
  }

  const openai = getOpenAI();
  if (!openai) return NextResponse.json({ error: "AI is unavailable." }, { status: 503 });

  try {
    const prepared = await prepareAiAttachments(openai, attachments, "low");
    const avoid = decision.allergies.trim();
    const ctx = [
      "Context:",
      context?.remainingCalories != null ? `${Math.round(context.remainingCalories)} kcal remaining today.` : "",
      decision.dietaryPreferences.length ? `Diet preferences: ${decision.dietaryPreferences.join(", ")}.` : "",
      avoid
        ? `Allergies and foods to avoid: ${avoid}. Do not suggest these foods. If the user says they ate one, still estimate it and say that it conflicts with a food they avoid.`
        : "No allergies listed.",
      context?.localTime ? `Local time ${context.localTime}.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const userMessages = messages.map((message, index) => {
      if (index !== messages.length - 1 || (!prepared.images.length && !prepared.transcripts.length)) return message;
      return {
        role: message.role,
        content: [
          { type: "text", text: `${message.content}${prepared.transcripts.length ? `\nVoice note transcript: ${prepared.transcripts.join(" ")}` : ""}` },
          ...prepared.images,
        ],
      };
    });
    const raw = await completionText(openai, {
      ...modelOptions({ maxTokens: 8000, temperature: 0.2 }),
      messages: [{ role: "system", content: `${SYSTEM}\n${ctx}` }, ...userMessages],
      response_format: { type: "json_schema", json_schema: { name: "meal_estimate", strict: true, schema: SCHEMA as unknown as Record<string, unknown> } },
    });
    const result = AiResult.parse(JSON.parse(raw));
    const out: EstimateResult & { engine: string } = {
      status: result.status === "not_food" ? "unknown" : result.status,
      reply: result.reply,
      meal: result.meal,
      mealName: result.mealName,
      items: result.status === "ready" ? result.items.map((i) => ({ ...i, calories: Math.round(i.calories) })) : [],
      engine: "openai",
    };
    return NextResponse.json(out);
  } catch (e) {
    safeError("nutrition", e);
    return NextResponse.json({ error: aiFailureMessage(e, "estimate") }, { status: 502 });
  }
}
