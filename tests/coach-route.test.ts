/**
 * Mocked-AI tests for /api/ai/coach. The model, quota, and auth are replaced. The route's own logic (stored-profile
 * authority, the offline planner, tidying, and the deterministic checks) runs for real.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  completionText: vi.fn(),
  resolveCloudAi: vi.fn(),
  prepareAiAttachments: vi.fn(),
  getRequestUser: vi.fn(),
  loadOwnAiProfile: vi.fn(),
  modelOptions: vi.fn(),
  refundCloudAi: vi.fn(),
}));

vi.mock("@/lib/ai/server", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/ai/server")>(),
  SAFETY_PRINCIPLES: "Be safe.",
  aiFailureMessage: () => "The AI service could not complete this plan. Please try again.",
  cloudError: (decision: { error: string; status: number }) => Response.json({ error: decision.error }, { status: decision.status }),
  completionText: mocks.completionText,
  getOpenAI: () => ({}),
  modelOptions: mocks.modelOptions,
  prepareAiAttachments: mocks.prepareAiAttachments,
  resolveCloudAi: mocks.resolveCloudAi,
  refundCloudAi: mocks.refundCloudAi,
}));

vi.mock("@/lib/supabase/server", () => ({
  getRequestUser: mocks.getRequestUser,
  loadOwnAiProfile: mocks.loadOwnAiProfile,
  getSupabaseAdmin: () => ({}),
}));

import { POST } from "@/app/api/ai/coach/route";
import { TOOLS_FOR, EXERCISE_BY_ID } from "@/lib/workouts";

const USER = "user-1";

/** What the server has on file. The browser sends something different in the tests that check authority. */
const STORED = {
  dietaryPreferences: [],
  allergies: "",
  age: 34,
  onboardedAt: "2026-01-01T00:00:00Z",
  experience: "intermediate",
  equipment: "bodyweight",
  liftingSessionMinutes: 45,
  liftingDaysPerWeek: 3,
};

const SENT = { goal: "build_muscle", experience: "intermediate", equipment: "full_gym", trainingStyle: "hypertrophy", liftingDays: 3, sessionMinutes: 45 };

const cloudDecision = { mode: "cloud", allergies: "", dietaryPreferences: [], charged: [] };

function request(body: unknown, cookie = "sf_analytics_choice=all") {
  return new Request("http://test.local/api/ai/coach", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://test.local", cookie },
    body: JSON.stringify(body),
  });
}

function ex(name: string, over: Partial<{ sets: number; repsMin: number; repsMax: number; rpe: number; restSec: number; notes: string }> = {}) {
  return { name, sets: 3, repsMin: 8, repsMax: 10, rpe: 8, restSec: 90, notes: "", ...over };
}

function day(name: string, exercises: ReturnType<typeof ex>[]) {
  return { name, focus: "Focus", isRest: false, exercises };
}

const REST = { name: "Rest", focus: "Recover", isRest: true, exercises: [] };

/** A clean Monday-to-Sunday week that every check should accept, for full gym. */
function fullGymWeek() {
  return {
    reply: "Here is a three-day full-body week.",
    name: "Full body",
    rotation: false,
    days: [
      day("Full body A", [ex("Back squat", { rpe: 8 }), ex("Bench press"), ex("Barbell row")]),
      REST,
      day("Full body B", [ex("Deadlift", { restSec: 150 }), ex("Overhead press"), ex("Pull-up")]),
      REST,
      day("Full body C", [ex("Bulgarian split squat"), ex("Incline dumbbell press"), ex("Seated cable row")]),
      REST,
      REST,
    ],
  };
}

function modelReturns(value: unknown) {
  mocks.completionText.mockResolvedValue(JSON.stringify(value));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getRequestUser.mockResolvedValue({ configured: true, user: { id: USER }, token: "t" });
  mocks.loadOwnAiProfile.mockResolvedValue(STORED);
  mocks.resolveCloudAi.mockResolvedValue(cloudDecision);
  mocks.prepareAiAttachments.mockResolvedValue({ images: [], transcripts: [] });
  mocks.modelOptions.mockReturnValue({});
});

describe("coach route: stored profile is the authority", () => {
  it("sends the stored equipment to the model, not the browser's", async () => {
    modelReturns(fullGymWeek());
    await POST(request({ request: "Make it a full-body week.", profile: SENT, useCloud: true }));
    const userText = mocks.completionText.mock.calls[0][1].messages[1].content[0].text as string;
    expect(userText).toContain("equipment bodyweight");
    expect(userText).not.toContain("equipment full_gym");
  });

  it("includes the stored age in the model's profile", async () => {
    modelReturns(fullGymWeek());
    await POST(request({ request: "Full body week.", profile: SENT, useCloud: true }));
    const userText = mocks.completionText.mock.calls[0][1].messages[1].content[0].text as string;
    expect(userText).toContain("age 34");
  });

  it("the offline planner builds only from the stored equipment, even when the browser asks for a barbell gym", async () => {
    mocks.resolveCloudAi.mockResolvedValue({ mode: "offline" });
    const res = await POST(request({ request: "Full body week.", profile: { ...SENT, equipment: "full_gym" }, useCloud: false }));
    const json = await res.json();
    expect(json.engine).toBe("offline");
    for (const d of json.split.days)
      for (const e of d.exercises) {
        const lib = EXERCISE_BY_ID[e.exerciseId];
        expect(lib.tools.every((t: string) => (TOOLS_FOR.bodyweight as string[]).includes(t)), lib.name).toBe(true);
      }
  });

  it("refuses with a 503 when a signed-in user's stored profile cannot be read", async () => {
    mocks.loadOwnAiProfile.mockResolvedValue(null);
    const res = await POST(request({ request: "Anything.", profile: SENT, useCloud: true }));
    expect(res.status).toBe(503);
    expect(mocks.completionText).not.toHaveBeenCalled();
  });

  it("returns 401 when auth is configured and nobody is signed in", async () => {
    mocks.getRequestUser.mockResolvedValue({ configured: true, user: null, token: null });
    const res = await POST(request({ request: "Anything.", profile: SENT, useCloud: true }));
    expect(res.status).toBe(401);
  });
});

describe("coach route: warnings, not rejections", () => {
  it("returns a clean plan with no warnings", async () => {
    mocks.loadOwnAiProfile.mockResolvedValue({ ...STORED, equipment: "full_gym" });
    modelReturns(fullGymWeek());
    const res = await POST(request({ request: "Full body week.", profile: SENT, useCloud: true }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.warnings).toEqual([]);
    expect(json.engine).toBe("openai");
    expect(mocks.completionText.mock.calls[0]).toHaveLength(4);
  });

  it("returns the cloud plan on Only essentials with the same provider arguments", async () => {
    modelReturns(fullGymWeek());
    const res = await POST(request({ request: "Full body week.", profile: SENT, useCloud: true }, "sf_analytics_choice=essentials"));
    expect(res.status).toBe(200);
    expect((await res.json()).engine).toBe("openai");
    expect(mocks.completionText.mock.calls[0]).toHaveLength(4);
  });

  it("keeps a draft that needs unavailable equipment, and warns about it", async () => {
    modelReturns(fullGymWeek()); // Back squat needs a barbell; stored equipment is bodyweight.
    const res = await POST(request({ request: "Full body week.", profile: SENT, useCloud: true }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.warnings).toContain("Full body A: Back squat needs a barbell, which is not in your setup.");
    expect(json.split.days[0].exercises[0].name).toBe("Back squat");
  });

  it("warns when a day runs well over the requested session length", async () => {
    const long = fullGymWeek();
    long.days[0] = day("Marathon", Array.from({ length: 8 }, (_, i) => ex(`Lateral raise ${i}`, { sets: 4, restSec: 180 })));
    modelReturns(long);
    const res = await POST(request({ request: "Long day.", profile: SENT, useCloud: true }));
    const json = await res.json();
    expect(json.warnings.some((w: string) => w.startsWith("Marathon runs about") && w.includes("You asked for about 45 min"))).toBe(true);
  });

  it("warns when there is no rest day at all", async () => {
    const noRest = { ...fullGymWeek(), days: Array.from({ length: 7 }, (_, i) => day(`Day ${i + 1}`, [ex("Back squat")])) };
    modelReturns(noRest);
    const json = await (await POST(request({ request: "Every day.", profile: SENT, useCloud: true }))).json();
    expect(json.warnings).toContain("This plan has no rest day. Most people need at least one full rest day a week.");
  });

  it("tidies an off-grid RPE and out-of-order reps instead of rejecting the draft", async () => {
    const messy = fullGymWeek();
    messy.days[0].exercises[0] = ex("Back squat", { rpe: 8.3, repsMin: 12, repsMax: 6 });
    modelReturns(messy);
    const res = await POST(request({ request: "Messy numbers.", profile: SENT, useCloud: true }));
    expect(res.status).toBe(200);
    const squat = (await res.json()).split.days[0].exercises[0];
    expect(squat).toMatchObject({ rpe: 8.5, repsMin: 6, repsMax: 12 });
  });

  it("keeps a rotation's copy in step with the tidied days", async () => {
    modelReturns({ ...fullGymWeek(), rotation: true, days: [day("Rotation A", [ex("Back squat", { rpe: 8.3 })]), REST] });
    const json = await (await POST(request({ request: "Rotation.", profile: SENT, useCloud: true }))).json();
    expect(json.split.rotation.days[0].exercises[0].rpe).toBe(8.5);
  });

  it("rejects an invalid model response with a 502, as before", async () => {
    mocks.completionText.mockResolvedValue("not json at all");
    const res = await POST(request({ request: "Anything.", profile: SENT, useCloud: true }));
    expect(res.status).toBe(502);
  });
});
