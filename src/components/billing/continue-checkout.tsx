"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { authMode, getSessionUser } from "@/lib/auth";
import { startPlan } from "@/components/billing/plan-cards";
import type { PaidPlan } from "@/lib/billing";

export function ContinueCheckout() {
  const params = useSearchParams();
  const requested = params.get("plan");
  const plan: PaidPlan | null = requested === "paid" || requested === "unlimited" ? requested : null;
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    void (async () => {
      if (!plan || authMode === "demo") {
        window.location.assign("/onboarding");
        return;
      }
      try {
        const session = await getSessionUser();
        if (!alive) return;
        if (!session) {
          window.location.assign(`/signup?plan=${plan}`);
          return;
        }
        await startPlan(plan, "/settings");
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "Couldn't open checkout.");
      }
    })();
    return () => {
      alive = false;
    };
  }, [plan, attempt]);

  return (
    <div className="grid min-h-[100svh] place-items-center px-6">
      <div className="w-full max-w-md text-center">
        <Logo />
        <h1 className="mt-8 font-display text-[36px] leading-tight">{error ? "Checkout unavailable" : "Opening secure checkout"}</h1>
        <p className="mt-2 text-[15px] text-muted" role={error ? "alert" : "status"}>
          {error ?? "Your account is ready. Stripe is next, and the card stays there."}
        </p>
        {error && (
          <div className="mt-5 flex justify-center gap-4">
            <button type="button" className="underline" onClick={() => { setError(null); setAttempt((value) => value + 1); }}>Try again</button>
            <Link className="underline" href="/today">Back to Simply Fit</Link>
          </div>
        )}
      </div>
    </div>
  );
}
