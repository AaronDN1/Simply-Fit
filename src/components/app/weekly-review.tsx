"use client";

import { useState } from "react";
import { ArrowRight, CalendarCheck } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useStore } from "@/lib/store";
import { displayWeight } from "@/lib/units";
import { formatDay, todayISO, weekdayIndex, weekStart, WEEKDAYS } from "@/lib/utils";
import { buildWeeklyReview, undoWeeklyReviewMove, weeklyReviewChoice } from "@/lib/weekly-review";

const rangeDate = { month: "short", day: "numeric" } as const;

export function WeeklyReviewPrompt({ date }: { date: string }) {
  const { data } = useStore();
  const review = buildWeeklyReview(data, date);
  if (data.profile.settings.notifications?.weeklyReview === false || !review.fullWeek || !review.hasActivity || review.decision) return null;

  return (
    <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
      <div className="flex items-center gap-3">
        <CalendarCheck aria-hidden className="size-5 shrink-0 text-accent" />
        <div>
          <p className="text-sm font-semibold">Your weekly review is ready</p>
          <p className="mt-0.5 text-xs text-muted">{review.recommendation ? "See a suggested change to your workout schedule." : "See what you logged last week."}</p>
        </div>
      </div>
      <ButtonLink href="/progress#weekly-review" size="sm" variant="secondary">
        Review last week <ArrowRight aria-hidden className="size-3.5" />
      </ButtonLink>
    </Card>
  );
}

export function WeeklyReviewCard() {
  const { data, updateProfile } = useStore();
  const review = buildWeeklyReview(data, todayISO());
  const next = review.recommendation;
  const [busy, setBusy] = useState<"apply" | "keep" | "undo" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(choice: "apply" | "keep" | "undo") {
    setBusy(choice);
    setError(null);
    try {
      await updateProfile((profile) => choice === "undo"
        ? undoWeeklyReviewMove({ ...data, profile }, todayISO())
        : weeklyReviewChoice({ ...data, profile }, todayISO(), review, choice));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn't save your weekly review. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const saved = review.decision?.change;
  const units = data.profile.settings.units;
  const weightChange = review.weightTrendKg === null ? null : displayWeight(review.weightTrendKg, units, 2);
  return (
    <Card id="weekly-review" className="scroll-mt-24 space-y-4 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight">Weekly review</h2>
          <p className="mt-0.5 text-[13px] text-muted">{formatDay(review.start, rangeDate)} – {formatDay(review.end, rangeDate)}</p>
        </div>
        <CalendarCheck aria-hidden className="size-4 shrink-0 text-accent" />
      </div>

      {review.fullWeek ? (
        <>
          <p className="text-sm text-ink-soft">
            <span className="font-medium text-ink">{review.sessions}</span> workout{review.sessions === 1 ? "" : "s"} logged as complete
            {" · "}<span className="font-medium text-ink">{review.mealDays} of 7</span> days with meals logged
          </p>
          <div className="space-y-1 text-[13px] leading-relaxed text-muted">
            {review.mealDays < 4 && <p>There aren’t enough meal logs to assess a nutrition trend this week.</p>}
            <p>{weightChange === null
              ? "A weight trend needs at least four weigh-ins spanning two weeks."
              : `Your recent weight trend was ${weightChange > 0 ? "+" : ""}${weightChange} ${units.weight} per week.`}</p>
          </div>

          {review.decision ? (
            <div className="rounded-2xl bg-accent-soft px-4 py-3 text-sm text-accent-strong">
              <p role="status">{saved?.kind === "repeat"
                ? `You chose to schedule ${saved.workoutName} on ${WEEKDAYS[weekdayIndex(saved.to)]}s starting the week of ${formatDay(weekStart(saved.to), rangeDate)}.`
                : saved
                  ? `${saved.workoutName} moved to ${formatDay(saved.to)} for one week only.`
                  : "Your current plan is set for the week."}</p>
              {review.canUndo && <Button className="mt-2" size="sm" variant="secondary" onClick={() => void choose("undo")} loading={busy === "undo"} disabled={busy !== null}>Undo change</Button>}
            </div>
          ) : next ? (
            <div className="space-y-3 rounded-2xl border border-line bg-canvas p-4">
              <div>
                <p className="font-medium">{next.kind === "repeat" ? "Make the new day recurring?" : "Try a different workout day?"}</p>
                <p className="mt-1 text-[13px] leading-relaxed text-ink-soft">{next.evidence}</p>
              </div>
              <p className="text-sm font-medium">
                {formatDay(next.move.from)} <span aria-hidden className="text-muted">→</span><span className="sr-only">to</span> {formatDay(next.move.to)}
              </p>
              <p className="text-[13px] text-muted">
                That workout swaps places with a rest day. {next.kind === "move" ? "This applies for one week only." : "The swap repeats each week starting with these dates."}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void choose("apply")} loading={busy === "apply"} disabled={busy !== null}>
                  {next.kind === "repeat" ? "Make it recurring" : "Try it for one week"}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void choose("keep")} loading={busy === "keep"} disabled={busy !== null}>Keep my plan</Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-muted">{review.mealDays < 4
                ? "Try logging a meal on a few different days so next week’s review has more to work with."
                : "Keep following your current plan this week."}</p>
              <div className="flex flex-wrap gap-2">
                {review.mealDays < 4 && <ButtonLink href="/nutrition" size="sm" variant="secondary">Log a meal</ButtonLink>}
                <Button size="sm" variant={review.mealDays < 4 ? "ghost" : "secondary"} onClick={() => void choose("keep")} loading={busy === "keep"} disabled={busy !== null}>Keep my plan</Button>
              </div>
            </div>
          )}
        </>
      ) : (
        <p className="text-sm leading-relaxed text-muted">Your first review will be ready after your first full Monday-to-Sunday week.</p>
      )}
      {error && <p role="alert" className="rounded-xl bg-clay-soft px-3 py-2 text-sm text-clay">{error}</p>}
    </Card>
  );
}
