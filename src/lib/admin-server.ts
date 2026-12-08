import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { type AdminDirectory, type AdminUserDetail, type AdminUserSummary } from "./admin";
import { isAllowlistedAdminEmail, isServerAdmin } from "./admin-allowlist";
import { getRequestUser, getSupabaseAdmin } from "./supabase/server";
import { aalFromAccessToken } from "./aal";
import { auditedAdminAction } from "./admin-audit";
import { isCrossSiteWrite } from "./origin";
import { mapBillingAccount, mapConsent, overlayAuthority, type BillingAccountRecord } from "./authority";
import { saveBillingAccount } from "./billing-store";
import { disableEmailFailedMessage, RECONCILE_LABEL, reconcileIssues, type ReconcileIssue } from "./billing-safety";
import { sendDisabledAccountEmail } from "./mail";
import { cancelSubscriptionsForDisable, currentStripeLivemode, describeCustomerBilling } from "./stripe-server";
import { addDays, todayISO } from "./utils";
import { loadNewestFirst } from "./account-export";
import { foodMealRows } from "./meal-log";
import { isProfileField, saveVersionedProfile } from "./profile-save";
import { profileFromRow } from "./data/rows";
import { defaultSettings, type AccountAccess, type CardioEntry, type DailyLog, type FoodEntry, type Profile, type Settings, type Snapshot, type WorkoutLog } from "./types";

type AdminClient = NonNullable<ReturnType<typeof getSupabaseAdmin>>;
type Row = Record<string, unknown>;

export async function requireAdmin(req: Request): Promise<{ admin: AdminClient; user: User } | { error: NextResponse }> {
  if (isCrossSiteWrite(req)) return { error: NextResponse.json({ error: "Request blocked." }, { status: 403 }) };
  const auth = await getRequestUser(req);
  if (!auth.configured) return { error: NextResponse.json({ error: "Hosted admin needs Supabase." }, { status: 400 }) };
  if (!auth.user || !isServerAdmin(auth.user)) return { error: NextResponse.json({ error: "Not allowed." }, { status: 403 }) };
  if (aalFromAccessToken(auth.token) !== "aal2") {
    return { error: NextResponse.json({ error: "Enter the code from your authenticator to use admin.", mfa: true }, { status: 403 }) };
  }
  const admin = getSupabaseAdmin();
  if (!admin) return { error: NextResponse.json({ error: "The server admin key isn't configured." }, { status: 501 }) };
  return { admin, user: auth.user };
}

function asRecord(value: unknown): Row {
  return value && typeof value === "object" ? (value as Row) : {};
}

function text(value: unknown) {
  return typeof value === "string" ? value : null;
}

function summary(row: Row, account: BillingAccountRecord | null): AdminUserSummary {
  const intake = asRecord(row.intake);
  const plan = asRecord(row.plan);
  return {
    id: String(row.id),
    email: text(row.email) ?? "",
    protectedAccount: isAllowlistedAdminEmail(text(row.email)),
    name: text(row.display_name) ?? "",
    createdAt: text(row.created_at),
    onboardedAt: text(row.onboarded_at),
    disabledAt: account?.disabledAt ?? null,
    planAccess: account?.plan ?? "none",
    goal: text(intake.goal),
    calorieTarget: typeof plan.calorieTarget === "number" ? plan.calorieTarget : null,
  };
}

function detail(row: Row, account: BillingAccountRecord | null): AdminUserDetail {
  const base = summary(row, account);
  const intake = asRecord(row.intake);
  const plan = asRecord(row.plan);
  const levers = asRecord(plan.levers);
  const settings = { ...defaultSettings, ...(asRecord(row.settings) as Partial<Settings>) };
  return {
    ...base,
    age: typeof intake.age === "number" ? intake.age : null,
    units: settings.units.weight,
    proteinG: typeof plan.proteinG === "number" ? plan.proteinG : null,
    liftingDays: typeof levers.liftingDays === "number" ? levers.liftingDays : typeof intake.liftingDaysPerWeek === "number" ? intake.liftingDaysPerWeek : null,
  };
}

function safeQuery(raw: string) {
  return raw.replace(/[%_,.()"'\\]/g, " ").trim().slice(0, 80);
}

async function countOf(query: PromiseLike<{ count: number | null; error: { message: string } | null }>) {
  const res = await query;
  if (res.error) return null;
  return res.count ?? 0;
}

export async function listHostedUsers(admin: SupabaseClient, query: string, offset: number): Promise<AdminDirectory> {
  const limit = 40;
  const q = safeQuery(query);
  let list = admin.from("profiles").select("id, email, display_name, intake, plan, settings, onboarded_at, created_at");
  if (q) list = list.or(`email.ilike.%${q}%,display_name.ilike.%${q}%`);
  const [total, onboarded, disabled, planGranted, page] = await Promise.all([
    countOf(admin.from("profiles").select("id", { count: "exact", head: true })),
    countOf(admin.from("profiles").select("id", { count: "exact", head: true }).not("onboarded_at", "is", null)),
    countOf(admin.from("billing_accounts").select("user_id", { count: "exact", head: true }).not("disabled_at", "is", null)),
    countOf(admin.from("billing_accounts").select("user_id", { count: "exact", head: true }).eq("plan", "granted")),
    list.order("created_at", { ascending: false }).range(offset, offset + limit - 1),
  ]);
  if (page.error) throw new Error(page.error.message);
  const rows = (page.data ?? []) as Row[];
  const ids = rows.map((row) => String(row.id));
  const accounts = ids.length
    ? await admin.from("billing_accounts").select("user_id, plan, disabled_at").in("user_id", ids)
    : { data: [], error: null };
  if (accounts.error) throw new Error(accounts.error.message);
  const byUser = new Map<string, BillingAccountRecord>();
  for (const row of (accounts.data ?? []) as Record<string, unknown>[]) {
    const account = mapBillingAccount(row);
    if (account) byUser.set(account.userId, account);
  }
  const users = rows.map((row) => summary(row, byUser.get(String(row.id)) ?? null));
  return {
    users,
    total: total ?? users.length,
    onboarded: onboarded ?? users.filter((user) => user.onboardedAt).length,
    disabled: disabled ?? users.filter((user) => user.disabledAt).length,
    planGranted: planGranted ?? users.filter((user) => user.planAccess === "granted").length,
    hasMore: (page.data?.length ?? 0) === limit,
  };
}

async function billingFor(admin: SupabaseClient, id: string) {
  const { data, error } = await admin.from("billing_accounts").select("*").eq("user_id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return mapBillingAccount((data ?? null) as Record<string, unknown> | null);
}

export async function hostedUserDetail(admin: SupabaseClient, id: string) {
  const { data, error } = await admin.from("profiles").select("id, email, display_name, intake, plan, settings, onboarded_at, created_at").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return detail(data as Row, await billingFor(admin, id));
}

export async function setHostedAccess(admin: AdminClient, actor: { id: string; email?: string | null }, id: string, patch: Partial<AccountAccess>) {
  if (actor.id === id && patch.disabledAt) throw new Error("You can't disable the account you're signed in with.");
  const { data, error } = await admin.from("profiles").select("email").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("No account with that id.");
  const row = data as Row;
  if (patch.disabledAt && isAllowlistedAdminEmail(text(row.email))) throw new Error("Allowlisted administrators stay active.");
  const current = await billingFor(admin, id);
  // The pending audit row is written before any side effect (Stripe cancellation, email, ban).
  await auditedAdminAction(
    admin,
    actor,
    "set_access",
    id,
    { plan: patch.plan ?? null, disabled: patch.disabledAt !== undefined ? Boolean(patch.disabledAt) : null },
    async () => {
      if (patch.disabledAt) {
        const email = text(row.email);
        if (!email) throw new Error("This account has no email, so it was not disabled.");
        const outcome = await cancelSubscriptionsForDisable(current);
        try {
          await sendDisabledAccountEmail(email);
        } catch (error) {
          const unconfigured = error instanceof Error && error.message.startsWith("Email isn't configured");
          if (unconfigured && outcome === "canceled") {
            throw new Error("Email isn't configured. The subscription was canceled, but the account was not disabled. Set RESEND_API_KEY and EMAIL_FROM, then try again.");
          }
          if (unconfigured) throw error;
          throw new Error(disableEmailFailedMessage(outcome === "canceled"));
        }
      }
      await saveBillingAccount(admin, id, {
        plan: patch.plan ?? current?.plan ?? "none",
        disabledAt: patch.disabledAt !== undefined ? patch.disabledAt : (current?.disabledAt ?? null),
      });
      if (patch.disabledAt !== undefined) {
        const banned = await admin.auth.admin.updateUserById(id, { ban_duration: patch.disabledAt ? "876000h" : "none" });
        if (banned.error) throw new Error(banned.error.message);
      }
    }
  );
}

export interface StripeWebhookIssue {
  id: string;
  type: string;
  status: string;
  error: string | null;
  receivedAt: string;
}

/** Recent webhook events that are still pending or recorded an error (for admin review). */
export async function listStripeWebhookIssues(admin: SupabaseClient, limit = 30): Promise<StripeWebhookIssue[]> {
  const capped = Math.min(Math.max(limit, 1), 100);
  const { data, error } = await admin
    .from("stripe_events")
    .select("id, type, status, error, received_at")
    .or("status.eq.pending,error.not.is.null")
    .order("received_at", { ascending: false })
    .limit(capped);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    id: String(row.id),
    type: String(row.type),
    status: String(row.status ?? "completed"),
    error: row.error == null ? null : String(row.error),
    receivedAt: String(row.received_at),
  }));
}

export async function reconcileHostedBilling(admin: SupabaseClient, offset: number) {
  const mode = currentStripeLivemode();
  if (mode == null) throw new Error("Stripe isn't configured.");
  const limit = 25;
  const page = await admin
    .from("billing_accounts")
    .select("*")
    .not("stripe_customer_id", "is", null)
    .order("updated_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (page.error) throw new Error(page.error.message);
  const accounts = ((page.data ?? []) as Record<string, unknown>[]).map((row) => mapBillingAccount(row)).filter((row): row is BillingAccountRecord => Boolean(row));
  const ids = accounts.map((account) => account.userId);
  const profiles = ids.length ? await admin.from("profiles").select("id, email").in("id", ids) : { data: [], error: null };
  if (profiles.error) throw new Error(profiles.error.message);
  const emails = new Map<string, string | null>();
  for (const row of (profiles.data ?? []) as { id?: string; email?: string | null }[]) {
    if (row.id) emails.set(row.id, row.email ?? null);
  }
  const rows: { userId: string; email: string | null; issues: ReconcileIssue[] }[] = [];
  for (const account of accounts) {
    if (!account.customerId) continue;
    const mismatched = account.stripeLivemode != null && account.stripeLivemode !== mode;
    const described = mismatched ? null : await describeCustomerBilling(account.customerId, account.userId);
    const issues = reconcileIssues({
      plan: account.plan,
      customerId: account.customerId,
      storedLivemode: account.stripeLivemode,
      currentLivemode: mode,
      ownership: described?.ownership ?? "unchecked",
      liveSubscriptionCount: described?.liveCount ?? 0,
      stripeTier: described?.tier ?? null,
    });
    if (issues.length) rows.push({ userId: account.userId, email: emails.get(account.userId) ?? null, issues });
  }
  return {
    livemode: mode,
    checked: accounts.length,
    hasMore: accounts.length === limit,
    rows: rows.map((row) => ({ ...row, issues: row.issues.map((issue) => RECONCILE_LABEL[issue]) })),
  };
}

const toFood = (r: Row): FoodEntry => ({
  id: String(r.id),
  date: String(r.date),
  meal: r.meal as FoodEntry["meal"],
  name: String(r.name),
  quantity: String(r.quantity ?? ""),
  calories: Number(r.calories),
  proteinG: Number(r.protein_g),
  carbsG: Number(r.carbs_g),
  fatG: Number(r.fat_g),
  source: r.source as FoodEntry["source"],
  createdAt: String(r.created_at),
});

const toCardio = (r: Row): CardioEntry => ({
  id: String(r.id),
  date: String(r.date),
  activity: String(r.activity),
  minutes: Number(r.minutes),
  intensity: r.intensity as CardioEntry["intensity"],
  source: r.source as CardioEntry["source"],
  createdAt: String(r.created_at),
});

const toDaily = (r: Row): DailyLog => ({
  date: String(r.date),
  steps: r.steps == null ? null : Number(r.steps),
  stepsSource: (r.steps_source as DailyLog["stepsSource"]) ?? null,
  sleepHours: r.sleep_hours == null ? null : Number(r.sleep_hours),
  sleepQuality: (r.sleep_quality as DailyLog["sleepQuality"]) ?? null,
  weightKg: r.weight_kg == null ? null : Number(r.weight_kg),
  readiness: (r.readiness as DailyLog["readiness"]) ?? null,
});

const toWorkout = (r: Row): WorkoutLog => ({
  id: String(r.id),
  date: String(r.date),
  dayId: String(r.day_id),
  dayName: String(r.day_name),
  sets: (r.sets as WorkoutLog["sets"]) ?? [],
  notes: String(r.notes ?? ""),
  startedAt: String(r.started_at),
  completedAt: text(r.completed_at),
});

function check<T extends { error: { message: string } | null }>(res: T) {
  if (res.error) throw new Error(res.error.message);
  return res;
}

export async function actAsUser(admin: SupabaseClient, userId: string, op: string, payload: unknown): Promise<Snapshot | { ok: true; updatedAt?: string | null }> {
  const exists = await admin.from("profiles").select("id").eq("id", userId).maybeSingle();
  if (exists.error) throw new Error(exists.error.message);
  if (!exists.data) throw new Error("No account with that id.");
  const body = asRecord(payload);

  if (op === "load") {
    const since = addDays(todayISO(), -365);
    const year = (table: "food_entries" | "cardio_entries" | "workout_logs", order: "created_at" | "date") =>
      loadNewestFirst(async (from, to) => {
        const res = await admin.from(table).select("*").eq("user_id", userId).gte("date", since).order(order, { ascending: false }).order("id", { ascending: false }).range(from, to);
        check(res);
        return (res.data ?? []) as Row[];
      });
    const [p, f, c, d, w] = await Promise.all([
      admin.from("profiles").select("*").eq("id", userId).maybeSingle(),
      year("food_entries", "created_at"),
      year("cardio_entries", "created_at"),
      admin.from("daily_logs").select("*").eq("user_id", userId).gte("date", since).order("date"),
      year("workout_logs", "date"),
    ]);
    [p, d].forEach(check);
    const [billing, consent, history] = await Promise.all([
      admin.from("billing_accounts").select("*").eq("user_id", userId).maybeSingle(),
      admin.from("account_consents").select("accepted_at, version").eq("user_id", userId).maybeSingle(),
      admin.from("consent_history").select("document, version, accepted_at, source").eq("user_id", userId).order("accepted_at", { ascending: false }).limit(200),
    ]);
    if (billing.error) throw new Error(billing.error.message);
    if (consent.error) throw new Error(consent.error.message);
    if (history.error) throw new Error(history.error.message);
    const row = p.data as Row;
    const profile: Profile = {
      id: userId,
      email: text(row.email) ?? "",
      displayName: text(row.display_name) ?? "",
      intake: (row.intake as Profile["intake"]) ?? null,
      plan: (row.plan as Profile["plan"]) ?? null,
      split: (row.split as Profile["split"]) ?? null,
      settings: overlayAuthority(
        { ...defaultSettings, ...(asRecord(row.settings) as Partial<Settings>) },
        mapBillingAccount((billing.data ?? null) as Record<string, unknown> | null),
        mapConsent(consent.data as { accepted_at?: unknown; version?: unknown } | null, (history.data ?? []) as Record<string, unknown>[])
      ),
      onboardedAt: text(row.onboarded_at),
      createdAt: text(row.created_at) ?? "",
      updatedAt: text(row.updated_at),
    };
    return {
      profile,
      foods: f.map(toFood),
      cardio: c.map(toCardio),
      daily: ((d.data ?? []) as Row[]).map(toDaily),
      workouts: w.map(toWorkout),
    };
  }

  if (op === "saveProfile") {
    const body = asRecord(payload);
    const previous = body.previous as Profile | undefined;
    const next = body.next as Profile | undefined;
    const fields = (Array.isArray(body.fields) ? body.fields : []).filter(isProfileField);
    if (!previous || !next) throw new Error("Missing profile.");
    const updatedAt = await saveVersionedProfile(previous, next, fields, {
      async write(expected, row) {
        let query = admin.from("profiles").update(row).eq("id", userId);
        if (expected) query = query.eq("updated_at", expected);
        const res = await query.select("updated_at").maybeSingle();
        if (res.error) throw new Error(res.error.message);
        const stamp = (res.data as Row | null)?.updated_at;
        return typeof stamp === "string" ? stamp : null;
      },
      async read() {
        const res = await admin.from("profiles").select("*").eq("id", userId).maybeSingle();
        if (res.error) throw new Error(res.error.message);
        if (!res.data) return null;
        return profileFromRow(res.data as Row, { id: userId, email: previous.email }, null, null);
      },
    });
    return { ok: true, updatedAt };
  }

  if (op === "saveFoods") {
    const entries = Array.isArray(payload) ? (payload as FoodEntry[]) : [];
    if (!entries.length) return { ok: true };
    const saved = await admin.rpc("save_food_meal", { p_user: userId, p_rows: foodMealRows(entries) });
    if (saved.error) throw new Error(saved.error.message);
    return { ok: true };
  }
  if (op === "upsertFood") {
    const e = payload as FoodEntry;
    check(
      await admin.from("food_entries").upsert({
        id: e.id,
        user_id: userId,
        date: e.date,
        meal: e.meal,
        name: e.name,
        quantity: e.quantity,
        calories: Math.round(e.calories),
        protein_g: e.proteinG,
        carbs_g: e.carbsG,
        fat_g: e.fatG,
        source: e.source,
        created_at: e.createdAt,
      })
    );
    return { ok: true };
  }
  if (op === "deleteFood") {
    check(await admin.from("food_entries").delete().eq("id", String(body.id)).eq("user_id", userId));
    return { ok: true };
  }
  if (op === "upsertCardio") {
    const e = payload as CardioEntry;
    check(
      await admin.from("cardio_entries").upsert({
        id: e.id,
        user_id: userId,
        date: e.date,
        activity: e.activity,
        minutes: e.minutes,
        intensity: e.intensity,
        source: e.source,
        created_at: e.createdAt,
      })
    );
    return { ok: true };
  }
  if (op === "deleteCardio") {
    check(await admin.from("cardio_entries").delete().eq("id", String(body.id)).eq("user_id", userId));
    return { ok: true };
  }
  if (op === "upsertDaily") {
    const l = payload as DailyLog;
    check(
      await admin.from("daily_logs").upsert({
        user_id: userId,
        date: l.date,
        steps: l.steps,
        steps_source: l.stepsSource,
        sleep_hours: l.sleepHours,
        sleep_quality: l.sleepQuality,
        weight_kg: l.weightKg,
        // An admin's edit is treated as manual, so a later health import cannot replace it.
        weight_source: l.weightKg == null ? null : "manual",
        readiness: l.readiness,
        updated_at: new Date().toISOString(),
      })
    );
    return { ok: true };
  }
  if (op === "upsertWorkout") {
    const l = payload as WorkoutLog;
    check(
      await admin.from("workout_logs").upsert({
        id: l.id,
        user_id: userId,
        date: l.date,
        day_id: l.dayId,
        day_name: l.dayName,
        sets: l.sets,
        notes: l.notes,
        started_at: l.startedAt,
        completed_at: l.completedAt,
      })
    );
    return { ok: true };
  }
  if (op === "deleteWorkout") {
    check(await admin.from("workout_logs").delete().eq("id", String(body.id)).eq("user_id", userId));
    return { ok: true };
  }
  if (op === "clearAll") {
    await Promise.all(
      ["food_entries", "cardio_entries", "daily_logs", "workout_logs"].map(async (table) => check(await admin.from(table).delete().eq("user_id", userId)))
    );
    return { ok: true };
  }
  throw new Error("Unknown admin action.");
}
