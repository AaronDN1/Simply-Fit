import { describe, expect, it, vi } from "vitest";
import { WriteQueue } from "@/lib/write-queue";
import { monthlyAiUnits, providerUnits } from "@/lib/plan-limits";
import { actionLimit } from "@/lib/action-limit";
import { profileFromRow } from "@/lib/data/rows";

describe("ordered saves", () => {
  it("keeps the last edit when an older request fails and waits for the older write", async () => {
    let fail!: () => void;
    const slow = new Promise<void>((_, reject) => { fail = () => reject(new Error("offline")); });
    let value = { steps: 1, sleep: 6 };
    const queue = new WriteQueue(value, (next) => { value = next; });
    const first = queue.submit((v) => ({ ...v, steps: 42 }), () => slow);
    const write = vi.fn(async () => {});
    const second = queue.submit((v) => ({ ...v, sleep: 8 }), write);
    await Promise.resolve();
    expect(write).not.toHaveBeenCalled();
    expect(value).toEqual({ steps: 42, sleep: 8 });
    fail();
    await expect(first).rejects.toThrow("offline");
    await second;
    expect(value).toEqual({ steps: 1, sleep: 8 });
  });

  it("persists consecutive workout edits in order", async () => {
    const saved: number[] = [];
    const queue = new WriteQueue(0, () => {});
    await Promise.all([1, 2, 3].map(n => queue.submit(() => n, async () => {
      if (n === 1) await new Promise(resolve => setTimeout(resolve, 10));
      saved.push(n);
    })));
    expect(saved).toEqual([1, 2, 3]);
  });
});

it("prefers the signed-in email over a stale profile", () => {
  expect(profileFromRow({ email: "old" }, { id: "a", email: "verified" }, null, null).email).toBe("verified");
});

it("uses the published unit prices", () => {
  expect(monthlyAiUnits("paid") / providerUnits("completion", "nutrition", 0)).toBe(450);
  expect(monthlyAiUnits("unlimited") / providerUnits("completion", "nutrition", 0)).toBe(900);
  expect(providerUnits("transcription", "coach", 1)).toBe(3);
  expect(providerUnits("completion", "coach", 1)).toBe(11);
});

it("enforces account-specific action limits", async () => {
  const rpc = vi.fn().mockResolvedValue({ data: false, error: null });
  const response = await actionLimit({ rpc } as never, "account", "claim");
  expect(response?.status).toBe(429);
  expect(response?.headers.get("retry-after")).toBe("300");
  expect(rpc).toHaveBeenCalledWith("consume_plan_usage", expect.objectContaining({ p_user: "account" }));
});
