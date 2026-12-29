import { describe, expect, it } from "vitest";
import { redact } from "../src/lib/safe-log";
import { preferredOrigin } from "../src/lib/site-url";
import { accountDeletionPlan, subscriptionIdsToCancel } from "../src/lib/account-delete";
import { collectPages, pageBounds } from "../src/lib/account-export";
import { AI_ATTACHMENT_DATA_URL_MAX, fittedSize } from "../src/lib/ai-attachments";
import { aalFromAccessToken } from "../src/lib/aal";
import { overlayAuthority, settingsForStorage } from "../src/lib/authority";
import { limitsFor, savedMealCapMessage, stripeCustomerAttachable, usagePeriod } from "../src/lib/plan-limits";
import { defaultSettings } from "../src/lib/types";

function token(payload: object) {
  return `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`;
}

describe("authority", () => {
  it("ignores a plan, customer id, and legal acceptance written into settings", () => {
    const forged = overlayAuthority(
      {
        ...defaultSettings,
        access: { plan: "granted", disabledAt: null },
        billing: {
          customerId: "cus_other",
          subscriptionId: "sub_other",
          status: "active",
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          disputed: false,
          refunded: false,
          fraudWarning: false,
        },
        legal: { acceptedAt: "2020-01-01T00:00:00.000Z", version: "old" },
      },
      {
        userId: "user",
        plan: "free",
        disabledAt: null,
        customerId: null,
        subscriptionId: null,
        status: "none",
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        disputed: false,
        refunded: false,
        fraudWarning: false,
        stripeLivemode: null,
        deletionState: null,
      },
      null
    );
    expect(forged.access?.plan).toBe("free");
    expect(forged.billing?.customerId).toBeNull();
    expect(forged.legal.acceptedAt).toBeNull();
    const stored = settingsForStorage(forged);
    expect("access" in stored).toBe(false);
    expect("billing" in stored).toBe(false);
    expect("legal" in stored).toBe(false);
  });

  it("reads only aal1 or aal2 from an access token", () => {
    expect(aalFromAccessToken(token({ aal: "aal2" }))).toBe("aal2");
    expect(aalFromAccessToken(token({ aal: "aal1" }))).toBe("aal1");
    expect(aalFromAccessToken(token({ aal: "admin" }))).toBeNull();
    expect(aalFromAccessToken("not-a-jwt")).toBeNull();
  });
});

describe("plan limits", () => {
  it("matches the published free, paid, and fair-use ceilings", () => {
    expect(limitsFor("none").textPerDay).toBe(3);
    expect(limitsFor("free").photosPerDay).toBe(0);
    expect(limitsFor("paid").textPerDay).toBe(25);
    expect(limitsFor("paid").draftsPerMonth).toBe(15);
    expect(limitsFor("unlimited").textPerDay).toBe(100);
    expect(limitsFor("granted").savedMeals).toBe(2000);
    expect(savedMealCapMessage("free", 9)).toBeNull();
    expect(savedMealCapMessage("free", 10)).toBe("This plan saves up to 10 meals.");
    expect(stripeCustomerAttachable("someone-else", "me")).toBe(false);
    expect(stripeCustomerAttachable(undefined, "me")).toBe(false);
    expect(stripeCustomerAttachable("me", "me")).toBe(true);
    expect(usagePeriod("day", new Date("2026-11-30T17:05:09.000Z"))).toBe("2026-11-30");
    expect(usagePeriod("minute", new Date("2026-11-30T17:05:09.000Z"))).toBe("2026-11-30T17:05");
  });
});

describe("account export", () => {
  it("keeps rows older than the dashboard year and stops after a short page", async () => {
    expect(pageBounds(2, 1000)).toEqual({ from: 2000, to: 2999 });
    const old = { date: "2019-01-01" };
    const result = await collectPages(async (from) => {
      if (from === 0) return [old, ...Array.from({ length: 1 }, () => ({ date: "2026-01-01" }))];
      return [];
    }, 2);
    expect(result.complete).toBe(true);
    expect(result.rows).toContainEqual(old);
  });

  it("marks the export incomplete when every page is full", async () => {
    const result = await collectPages(async () => [{ date: "2024-01-01" }, { date: "2024-01-02" }], 2, 2);
    expect(result.rows).toHaveLength(4);
    expect(result.complete).toBe(false);
  });
});

describe("account deletion", () => {
  it("keeps the account when Stripe cannot be canceled", () => {
    expect(accountDeletionPlan({ customerId: null, stripeReady: false, ownership: "ok" })).toEqual({ action: "delete" });
    expect(accountDeletionPlan({ customerId: "cus", stripeReady: false, ownership: "ok" }).action).toBe("keep");
    expect(accountDeletionPlan({ customerId: "cus", stripeReady: true, ownership: "mismatch" }).action).toBe("keep");
    expect(accountDeletionPlan({ customerId: "cus", stripeReady: true, ownership: "missing" }).action).toBe("keep");
    expect(accountDeletionPlan({ customerId: "cus", stripeReady: true, ownership: "wrong_mode" }).action).toBe("keep");
    expect(accountDeletionPlan({ customerId: "cus", stripeReady: true, ownership: "ok" })).toEqual({ action: "delete" });
    expect(subscriptionIdsToCancel([
      { id: "sub_live", status: "active" },
      { id: "sub_done", status: "canceled" },
      { id: "sub_old", status: "incomplete_expired" },
      { id: "sub_due", status: "past_due" },
    ])).toEqual(["sub_live", "sub_due"]);
  });
});

describe("release safety", () => {
  it("ignores a localhost site URL when the visitor is on a real host", () => {
    expect(preferredOrigin("https://simplyfit.app", "http://localhost:3000")).toBe("https://simplyfit.app");
    expect(preferredOrigin("http://localhost:3000", "https://simplyfit.app")).toBe("https://simplyfit.app");
    expect(preferredOrigin("https://simplyfit.app", undefined)).toBe("https://simplyfit.app");
  });

  it("strips attachments and secrets from error text", () => {
    const photo = "data:image/jpeg;base64," + "A".repeat(40);
    expect(redact(`failed ${photo} sk_test_${"b".repeat(24)}`)).not.toContain("data:image");
    expect(redact(`failed ${photo} sk_live_${"c".repeat(24)}`)).not.toContain("sk_");
    expect(redact('note "eggs and toast with a very long description that should not be stored in an alert"')).toContain("[omitted]");
  });
});

describe("attachment budget", () => {
  it("shrinks a large photo and leaves a small one alone", () => {
    expect(fittedSize(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fittedSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(AI_ATTACHMENT_DATA_URL_MAX).toBeLessThan(1_000_000);
  });
});
