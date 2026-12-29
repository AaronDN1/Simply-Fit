/**
 * Database permission and integrity tests against the local Supabase stack.
 * Run with `npm run test:db`. Skipped by `npm test` because the local URL is unset.
 *
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const URL = process.env.LOCAL_SUPABASE_URL ?? "";
const ANON = process.env.LOCAL_SUPABASE_ANON_KEY ?? "";
const SERVICE = process.env.LOCAL_SUPABASE_SERVICE_KEY ?? "";
const enabled = Boolean(ANON && SERVICE) && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(URL);

const options = { auth: { persistSession: false, autoRefreshToken: false } };
const PASSWORD = "local-test-password-1";
const today = new Date().toISOString().slice(0, 10);

type Account = { id: string; email: string; client: SupabaseClient };

let service: SupabaseClient;
let a: Account;
let b: Account;

async function makeAccount(label: string): Promise<Account> {
  const email = `audit-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
  const created = await service.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message ?? "createUser failed");
  const client = createClient(URL, ANON, options);
  const signed = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (signed.error) throw new Error(signed.error.message);
  const id = created.data.user.id;
  const onboarded = await client.from("profiles").update({ intake: { age: 30 }, onboarded_at: new Date().toISOString() }).eq("id", id);
  if (onboarded.error) throw new Error(onboarded.error.message);
  return { id, email, client };
}

function food(userId: string, patch: Record<string, unknown> = {}) {
  return { id: crypto.randomUUID(), user_id: userId, date: today, meal: "lunch", name: "Test food", quantity: "1", calories: 100, protein_g: 10, carbs_g: 10, fat_g: 2, source: "manual", ...patch };
}

describe.skipIf(!enabled)("local database: cross-account isolation", () => {
  beforeAll(async () => {
    service = createClient(URL, SERVICE, options);
    a = await makeAccount("a");
    b = await makeAccount("b");
  });

  afterAll(async () => {
    for (const account of [a, b]) if (account) await service.auth.admin.deleteUser(account.id);
  });

  it("synchronizes Auth email changes and rejects log transfers by privileged writers", async () => {
    const target = await makeAccount("identity");
    try {
      const email = "changed-" + target.email;
      expect((await service.auth.admin.updateUserById(target.id, { email, email_confirm: true })).error).toBeNull();
      const profile = await service.from("profiles").select("email").eq("id", target.id).single();
      expect(profile.data?.email).toBe(email);
      const row = food(target.id);
      expect((await service.from("food_entries").insert(row)).error).toBeNull();
      expect((await service.from("food_entries").upsert({ ...row, user_id: b.id })).error).not.toBeNull();
    } finally {
      await service.auth.admin.deleteUser(target.id);
    }
  });

  it("blocks previously signed-in clients when disabled", async () => {
    const target = await makeAccount("suspended");
    try {
      expect((await service.from("billing_accounts").update({ disabled_at: new Date().toISOString() }).eq("user_id", target.id)).error).toBeNull();
      expect((await target.client.from("profiles").select("id")).data).toEqual([]);
      expect((await target.client.from("food_entries").insert(food(target.id))).error).not.toBeNull();
    } finally {
      await service.auth.admin.deleteUser(target.id);
    }
  });

  it("anonymous callers read no profiles", async () => {
    const anon = createClient(URL, ANON, options);
    const res = await anon.from("profiles").select("id");
    expect(res.data ?? []).toHaveLength(0);
  });

  it("a user cannot read another user's profile, billing, or consent", async () => {
    const [profile, billing, consent] = await Promise.all([
      a.client.from("profiles").select("id").eq("id", b.id),
      a.client.from("billing_accounts").select("user_id").eq("user_id", b.id),
      a.client.from("account_consents").select("user_id").eq("user_id", b.id),
    ]);
    expect(profile.data ?? []).toHaveLength(0);
    expect(billing.data ?? []).toHaveLength(0);
    expect(consent.data ?? []).toHaveLength(0);
  });

  it("a user cannot change another user's profile", async () => {
    const res = await a.client.from("profiles").update({ display_name: "hijacked" }).eq("id", b.id).select("id");
    expect(res.data ?? []).toHaveLength(0);
    const check = await service.from("profiles").select("display_name").eq("id", b.id).single();
    expect(check.data?.display_name).not.toBe("hijacked");
  });

  it("a user cannot write food into another user's log, directly or through save_food_meal", async () => {
    const direct = await a.client.from("food_entries").insert(food(b.id));
    expect(direct.error).not.toBeNull();
    const rpc = await a.client.rpc("save_food_meal", { p_user: b.id, p_rows: [food(b.id)] });
    expect(rpc.error).not.toBeNull();
  });

  it("a user cannot read or write another user's daily log or workout log", async () => {
    const day = today;
    await b.client.from("daily_logs").upsert({ user_id: b.id, date: day, steps: 1000 });
    await b.client.from("workout_logs").upsert({ id: crypto.randomUUID(), user_id: b.id, date: day, day_id: "d1", day_name: "Day", sets: [], notes: "", started_at: new Date().toISOString() });
    const dailyRead = await a.client.from("daily_logs").select("steps").eq("user_id", b.id);
    const workoutRead = await a.client.from("workout_logs").select("id").eq("user_id", b.id);
    expect(dailyRead.data ?? []).toHaveLength(0);
    expect(workoutRead.data ?? []).toHaveLength(0);
    expect((await a.client.from("daily_logs").upsert({ user_id: b.id, date: day, steps: 1 })).error).not.toBeNull();
  });

  it("a user cannot read ai usage counters or stripe event logs", async () => {
    await service.from("ai_usage").upsert({ user_id: b.id, bucket: "nutrition_text", period_key: today, hits: 1 });
    await service.from("stripe_events").insert({ id: `evt_${crypto.randomUUID().slice(0, 8)}`, type: "test.event", status: "completed" });
    const usage = await a.client.from("ai_usage").select("hits").eq("user_id", b.id);
    const events = await a.client.from("stripe_events").select("id").limit(1);
    expect(usage.data ?? []).toHaveLength(0);
    expect(events.data ?? []).toHaveLength(0);
  });

  it("a user cannot take over another user's food entry id", async () => {
    const mine = food(b.id);
    await b.client.from("food_entries").insert(mine);
    const res = await a.client.from("food_entries").upsert({ ...mine, user_id: a.id, name: "stolen" });
    expect(res.error).not.toBeNull();
    const check = await service.from("food_entries").select("user_id, name").eq("id", mine.id).single();
    expect(check.data).toEqual({ user_id: b.id, name: "Test food" });
  });
});

describe.skipIf(!enabled)("local database: billing and authority tables", () => {
  beforeAll(async () => {
    service = createClient(URL, SERVICE, options);
    a = await makeAccount("authority");
  });

  afterAll(async () => {
    if (a) await service.auth.admin.deleteUser(a.id);
  });

  it("a user can read their own billing row but cannot change it", async () => {
    const own = await a.client.from("billing_accounts").select("plan").eq("user_id", a.id);
    expect(own.data).toEqual([{ plan: "none" }]);
    const upd = await a.client.from("billing_accounts").update({ plan: "unlimited" }).eq("user_id", a.id);
    expect(upd.error).not.toBeNull();
    const ins = await a.client.from("billing_accounts").upsert({ user_id: a.id, plan: "unlimited" });
    expect(ins.error).not.toBeNull();
  });

  it("a user cannot record their own legal acceptance", async () => {
    const res = await a.client.from("account_consents").insert({ user_id: a.id, accepted_at: new Date().toISOString(), version: "forged" });
    expect(res.error).not.toBeNull();
  });

  it("consent history: a user reads their own rows and cannot write, change, or delete them", async () => {
    const seeded = await service.from("consent_history").insert({ user_id: a.id, document: "terms", version: "v-test", source: "gate" }).select("id").single();
    expect(seeded.error).toBeNull();
    const id = seeded.data?.id as number;

    const own = await a.client.from("consent_history").select("document, version").eq("user_id", a.id);
    expect(own.data).toEqual([{ document: "terms", version: "v-test" }]);

    const forged = await a.client.from("consent_history").insert({ user_id: a.id, document: "privacy", version: "forged", source: "gate" });
    expect(forged.error).not.toBeNull();
    const edited = await a.client.from("consent_history").update({ version: "forged" }).eq("id", id);
    const removed = await a.client.from("consent_history").delete().eq("id", id);
    expect(edited.error ?? removed.error).not.toBeNull();

    const check = await service.from("consent_history").select("version").eq("id", id).single();
    expect(check.data?.version).toBe("v-test");
  });

  it("consent history is append-only even for the service role", async () => {
    const row = await service.from("consent_history").insert({ user_id: a.id, document: "privacy", version: "v-append", source: "gate" }).select("id").single();
    expect(row.error).toBeNull();
    const id = row.data?.id as number;
    const edited = await service.from("consent_history").update({ version: "changed" }).eq("id", id);
    expect(edited.error).not.toBeNull();
    const removed = await service.from("consent_history").delete().eq("id", id);
    expect(removed.error).not.toBeNull();
  });

  it("deleting an account still erases its consent history", async () => {
    const gone = await makeAccount("erase");
    await service.from("consent_history").insert({ user_id: gone.id, document: "terms", version: "v1", source: "gate" });
    const del = await service.auth.admin.deleteUser(gone.id);
    expect(del.error).toBeNull();
    const left = await service.from("consent_history").select("id").eq("user_id", gone.id);
    expect(left.data ?? []).toHaveLength(0);
  });

  it("consent history rejects unknown documents and sources", async () => {
    const doc = await service.from("consent_history").insert({ user_id: a.id, document: "other", version: "v1", source: "gate" });
    const source = await service.from("consent_history").insert({ user_id: a.id, document: "terms", version: "v1", source: "other" });
    expect(doc.error).not.toBeNull();
    expect(source.error).not.toBeNull();
  });

  it("plan, billing, and legal keys written into profile settings are stripped", async () => {
    await a.client.from("profiles").update({ settings: { access: { plan: "unlimited" }, billing: { status: "active" }, legal: { version: "x" }, units: { weight: "kg", height: "metric" } } }).eq("id", a.id);
    const row = await service.from("profiles").select("settings").eq("id", a.id).single();
    const settings = row.data?.settings as Record<string, unknown>;
    expect(settings.access).toBeUndefined();
    expect(settings.billing).toBeUndefined();
    expect(settings.legal).toBeUndefined();
    expect(settings.units).toEqual({ weight: "kg", height: "metric" });
  });

  it("a user cannot repoint their profile email", async () => {
    await a.client.from("profiles").update({ email: "someone-else@example.test" }).eq("id", a.id);
    const row = await service.from("profiles").select("email").eq("id", a.id).single();
    expect(row.data?.email).toBe(a.email);
  });

  it("a user cannot call the server-only usage or checkout functions", async () => {
    const usage = await a.client.rpc("consume_plan_usage", { p_user: a.id, p_items: [] });
    const claim = await a.client.rpc("claim_billing_checkout", { p_user: a.id, p_token: crypto.randomUUID() });
    const release = await a.client.rpc("release_billing_checkout", { p_user: a.id, p_token: crypto.randomUUID() });
    expect(usage.error).not.toBeNull();
    expect(claim.error).not.toBeNull();
    expect(release.error).not.toBeNull();
  });

  it("the retired consume_ai_quota function cannot be called", async () => {
    const anon = createClient(URL, ANON, options);
    const byAnon = await anon.rpc("consume_ai_quota", { p_user: a.id, p_bucket: "probe", p_limit: 1000 });
    const byUser = await a.client.rpc("consume_ai_quota", { p_user: a.id, p_bucket: "probe", p_limit: 1000 });
    expect(byAnon.error).not.toBeNull();
    expect(byUser.error).not.toBeNull();
  });

  it("permits only the service role to hold one billing sync lease per customer", async () => {
    const customer = `test-${crypto.randomUUID()}`;
    const left = { p_customer: customer, p_token: crypto.randomUUID() };
    const right = { p_customer: customer, p_token: crypto.randomUUID() };
    expect((await a.client.rpc("claim_billing_sync", left)).error).not.toBeNull();
    try {
      expect((await service.rpc("claim_billing_sync", left)).data).toBe(true);
      expect((await service.rpc("claim_billing_sync", right)).data).toBe(false);
      expect((await service.rpc("release_billing_sync", right)).error).toBeNull();
      expect((await service.rpc("claim_billing_sync", right)).data).toBe(false);
    } finally {
      await service.rpc("release_billing_sync", left);
      await service.rpc("release_billing_sync", right);
    }
    expect((await service.rpc("claim_billing_sync", right)).data).toBe(true);
    await service.rpc("release_billing_sync", right);
  });

  it("checks both AI provider budgets atomically and denies signed-in callers", async () => {
    const before = await service.from("ai_provider_days").select("calls").eq("day", today).maybeSingle();
    expect(before.error).toBeNull();
    const previous = before.data?.calls ?? 0;
    const args = { p_user: a.id, p_period: crypto.randomUUID(), p_units: 4, p_monthly_limit: 8, p_daily_limit: previous + 1 };
    const reserved = () => service.rpc("reserve_ai_provider_for_user", args);
    try {
      expect((await a.client.rpc("reserve_ai_provider_for_user", args)).error).not.toBeNull();
      const first = await reserved();
      expect(first.error).toBeNull();
      expect(first.data).toBe("reserved");
      expect((await reserved()).data).toBe("daily_limit");
      const usage = await service.from("ai_usage").select("hits").eq("user_id", a.id).eq("period_key", args.p_period).single();
      expect(usage.data?.hits).toBe(4);
      expect((await service.rpc("reserve_ai_provider_for_user", { ...args, p_units: 5 })).data).toBe("monthly_limit");
      const meter = await service.from("ai_provider_days").select("calls").eq("day", today).single();
      expect(meter.data?.calls).toBe(previous + 1);
    } finally {
      const meter = service.from("ai_provider_days");
      await (previous > 0 ? meter.update({ calls: previous }) : meter.delete()).eq("day", today).eq("calls", previous + 1);
    }
  });

  it("keeps the account deletion checkpoint server-owned", async () => {
    const refused = await a.client.from("billing_accounts").update({ deletion_state: "billing_closed" }).eq("user_id", a.id);
    expect(refused.error).not.toBeNull();
    expect((await service.from("billing_accounts").upsert({ user_id: a.id, deletion_state: "closing_billing" })).error).toBeNull();
    expect((await service.from("billing_accounts").update({ status: "canceled" }).eq("user_id", a.id)).error).toBeNull();
    const kept = await a.client.from("billing_accounts").select("deletion_state").eq("user_id", a.id).single();
    expect(kept.data?.deletion_state).toBe("closing_billing");
    expect((await service.from("billing_accounts").update({ deletion_state: "invalid" }).eq("user_id", a.id)).error).not.toBeNull();
    await service.from("billing_accounts").update({ deletion_state: null }).eq("user_id", a.id);
  });

  it("caps provider reservations across concurrent callers and hides the meter from users", async () => {
    expect((await a.client.rpc("reserve_ai_provider_call", { p_limit: 10 })).error).not.toBeNull();
    const before = await service.from("ai_provider_days").select("calls").eq("day", today).maybeSingle();
    expect(before.error).toBeNull();
    const previous = before.data?.calls ?? 0;
    try {
      const results = await Promise.all(
        Array.from({ length: 3 }, () => service.rpc("reserve_ai_provider_call", { p_limit: previous + 1 }))
      );
      expect(results.every((result) => !result.error)).toBe(true);
      expect(results.filter((result) => result.data)).toHaveLength(1);
    } finally {
      const meter = service.from("ai_provider_days");
      const cleanup = previous > 0 ? meter.update({ calls: previous }) : meter.delete();
      const result = await cleanup.eq("day", today).eq("calls", previous + 1);
      expect(result.error).toBeNull();
    }
  });

  it("a user reads nothing from the audit log, usage counters, Stripe events, or checkout claims", async () => {
    for (const table of ["admin_audit_log", "ai_usage", "ai_rate_limits", "stripe_events", "billing_checkout_claims"]) {
      const res = await a.client.from(table).select("*").limit(1);
      expect(res.error !== null || (res.data ?? []).length === 0, table).toBe(true);
    }
  });

  it("saved meals are capped at the plan limit in the database", async () => {
    const meals = Array.from({ length: 11 }, (_, i) => ({ id: `m${i}`, name: `Meal ${i}`, meal: "lunch", items: [], createdAt: new Date().toISOString() }));
    const res = await a.client.from("profiles").update({ settings: { savedMeals: meals } }).eq("id", a.id);
    expect(res.error).not.toBeNull();
  });
});

describe.skipIf(!enabled)("local database: age gate and data integrity", () => {
  beforeAll(async () => {
    service = createClient(URL, SERVICE, options);
    a = await makeAccount("integrity");
  });

  afterAll(async () => {
    if (a) await service.auth.admin.deleteUser(a.id);
  });

  it("rejects an intake age under 16", async () => {
    const res = await a.client.from("profiles").update({ intake: { age: 15 } }).eq("id", a.id);
    expect(res.error).not.toBeNull();
  });

  it("rejects negative food calories", async () => {
    const res = await a.client.from("food_entries").insert(food(a.id, { calories: -5 }));
    expect(res.error).not.toBeNull();
  });

  it("rejects NaN macro values", async () => {
    const res = await a.client.from("food_entries").insert(food(a.id, { protein_g: "NaN" }));
    expect(res.error).not.toBeNull();
  });

  it("rejects infinite macro values", async () => {
    const res = await a.client.from("food_entries").insert(food(a.id, { fat_g: "Infinity" }));
    expect(res.error).not.toBeNull();
  });

  it("rejects negative macro values", async () => {
    const res = await a.client.from("food_entries").insert(food(a.id, { carbs_g: -40 }));
    expect(res.error).not.toBeNull();
  });

  it("rejects a negative body weight", async () => {
    const res = await a.client.from("daily_logs").upsert({ user_id: a.id, date: today, weight_kg: -5 });
    expect(res.error).not.toBeNull();
  });

  it("rejects negative steps and more than 24 hours of sleep", async () => {
    const steps = await a.client.from("daily_logs").upsert({ user_id: a.id, date: today, steps: -100 });
    const sleep = await a.client.from("daily_logs").upsert({ user_id: a.id, date: today, sleep_hours: 30 });
    expect(steps.error).not.toBeNull();
    expect(sleep.error).not.toBeNull();
  });

  it("rejects a stored plan with a negative calorie target", async () => {
    const res = await a.client.from("profiles").update({ plan: { calorieTarget: -500, proteinG: -10, carbsG: 0, fatG: 0 } }).eq("id", a.id);
    expect(res.error).not.toBeNull();
  });

  it("users can check their own age eligibility but cannot check another account", async () => {
    const other = await makeAccount("eligible");
    try {
      expect((await a.client.rpc("profile_is_eligible", { uid: a.id })).data).toBe(true);
      expect((await a.client.rpc("profile_is_eligible", { uid: other.id })).data).toBe(false);
    } finally {
      await service.auth.admin.deleteUser(other.id);
    }
  });
});

describe.skipIf(!enabled)("local database: daily writes", () => {
  beforeAll(async () => {
    service = createClient(URL, SERVICE, options);
    a = await makeAccount("daily");
  });

  afterAll(async () => {
    if (a) await service.auth.admin.deleteUser(a.id);
  });

  it("preserves unrelated fields during concurrent updates and allows a field to be cleared", async () => {
    const request = { p_date: today };
    const results = await Promise.all([
      a.client.rpc("save_daily_patch", { ...request, p_patch: { weight_kg: 80, weight_source: "manual" } }),
      a.client.rpc("save_daily_patch", { ...request, p_patch: { sleep_hours: 8 } }),
      a.client.rpc("save_daily_patch", { ...request, p_patch: { steps: 8000, steps_source: "manual" } }),
    ]);
    expect(results.map((result) => result.error)).toEqual([null, null, null]);
    const row = await a.client.from("daily_logs").select("*").eq("date", today).single();
    expect(row.data).toMatchObject({ steps: 8000, sleep_hours: 8, weight_kg: 80, weight_source: "manual" });
    expect((await a.client.rpc("save_daily_patch", { ...request, p_patch: { sleep_hours: null } })).error).toBeNull();
    const after = await a.client.from("daily_logs").select("*").eq("date", today).single();
    expect(after.data).toMatchObject({ steps: 8000, sleep_hours: null, weight_kg: 80, weight_source: "manual" });
  });

  it("allows a caller to clear their own logs but protects other accounts", async () => {
    const other = await makeAccount("clear");
    try {
      expect((await a.client.from("food_entries").insert(food(a.id))).error).toBeNull();
      expect((await other.client.from("food_entries").insert(food(other.id))).error).toBeNull();
      expect((await a.client.rpc("clear_tracking_logs", { p_user: other.id })).error).not.toBeNull();
      expect((await a.client.rpc("clear_tracking_logs", { p_user: a.id })).error).toBeNull();
      expect((await a.client.from("food_entries").select("id")).data).toHaveLength(0);
      expect((await other.client.from("food_entries").select("id")).data).toHaveLength(1);
    } finally {
      await service.auth.admin.deleteUser(other.id);
    }
  });
});

describe.skipIf(!enabled)("local database: AI usage refunds", () => {
  let u: Account;

  beforeAll(async () => {
    service = createClient(URL, SERVICE, options);
    u = await makeAccount("refund");
  });

  afterAll(async () => {
    if (u) await service.auth.admin.deleteUser(u.id);
  });

  async function hits() {
    const row = await service.from("ai_usage").select("hits").eq("user_id", u.id).eq("bucket", "nutrition_text").eq("period_key", today).maybeSingle();
    return row.data?.hits ?? 0;
  }

  it("gives back what a failed request spent, and never takes a counter below zero", async () => {
    const items = [{ bucket: "nutrition_text", period: today, amount: 2, limit: 25 }];
    expect((await service.rpc("consume_plan_usage", { p_user: u.id, p_items: items })).data).toBe(true);
    expect(await hits()).toBe(2);

    expect((await service.rpc("refund_plan_usage", { p_user: u.id, p_items: items })).error).toBeNull();
    expect(await hits()).toBe(0);

    await service.rpc("refund_plan_usage", { p_user: u.id, p_items: items });
    expect(await hits()).toBe(0);
  });

  it("refuses a request that would pass the cap, and leaves the counter unchanged", async () => {
    const cap = [{ bucket: "photo", period: today, amount: 2, limit: 3 }];
    expect((await service.rpc("consume_plan_usage", { p_user: u.id, p_items: cap })).data).toBe(true);
    expect((await service.rpc("consume_plan_usage", { p_user: u.id, p_items: cap })).data).toBe(false);
    const row = await service.from("ai_usage").select("hits").eq("user_id", u.id).eq("bucket", "photo").eq("period_key", today).maybeSingle();
    expect(row.data?.hits).toBe(2);
  });

  it("ignores a refund for a bucket that was never spent", async () => {
    const res = await service.rpc("refund_plan_usage", { p_user: u.id, p_items: [{ bucket: "voice", period: today, amount: 3, limit: 8 }] });
    expect(res.error).toBeNull();
    const row = await service.from("ai_usage").select("hits").eq("user_id", u.id).eq("bucket", "voice").maybeSingle();
    expect(row.data).toBeNull();
  });

  it("is not callable by a signed-in user, so no one can refund themselves", async () => {
    const res = await u.client.rpc("refund_plan_usage", { p_user: u.id, p_items: [{ bucket: "nutrition_text", period: today, amount: 5, limit: 25 }] });
    expect(res.error).not.toBeNull();
  });
});

describe.skipIf(!enabled)("local database: admin audit status", () => {
  beforeAll(() => {
    service = createClient(URL, SERVICE, options);
  });

  const row = (status: string) => ({ actor_id: crypto.randomUUID(), actor_email: "admin@example.com", action: "act:load", target_user_id: null, detail: {}, status });

  it("accepts a pending row and lets it be marked completed or failed", async () => {
    const inserted = await service.from("admin_audit_log").insert(row("pending")).select("id").single();
    expect(inserted.error).toBeNull();
    const id = inserted.data!.id as string;
    expect((await service.from("admin_audit_log").update({ status: "completed", finished_at: new Date().toISOString() }).eq("id", id)).error).toBeNull();
    expect((await service.from("admin_audit_log").update({ status: "failed", outcome_error: "x" }).eq("id", id)).error).toBeNull();
  });

  it("refuses any other status", async () => {
    const res = await service.from("admin_audit_log").insert(row("maybe"));
    expect(res.error).not.toBeNull();
  });
});

describe.skipIf(!enabled)("local database: weight source", () => {
  let u: Account;

  beforeAll(async () => {
    service = createClient(URL, SERVICE, options);
    u = await makeAccount("weight");
  });

  it("refuses an unknown weight source", async () => {
    const res = await service.from("daily_logs").upsert({ user_id: u.id, date: today, weight_kg: 80, weight_source: "bogus" });
    expect(res.error).not.toBeNull();
  });

  it("a later save that leaves weight_source out keeps the recorded source", async () => {
    const first = await service.from("daily_logs").upsert({ user_id: u.id, date: today, weight_kg: 80, weight_source: "apple_health" }, { onConflict: "user_id,date" });
    expect(first.error).toBeNull();
    const later = await u.client.from("daily_logs").upsert({ user_id: u.id, date: today, steps: 5000 }, { onConflict: "user_id,date" });
    expect(later.error).toBeNull();
    const row = await service.from("daily_logs").select("weight_kg, weight_source").eq("user_id", u.id).eq("date", today).single();
    expect(row.data).toEqual({ weight_kg: 80, weight_source: "apple_health" });
  });
});
