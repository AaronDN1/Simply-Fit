"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ButtonLink } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth";

/** Null until the session check finishes, so the marketing page doesn't flash the wrong button. */
export function useLandingSession() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    getCurrentUser().then((user) => {
      if (active) setSignedIn(Boolean(user));
    });
    return () => {
      active = false;
    };
  }, []);

  return signedIn;
}

/** Demo mode has no server session, so the home page checks here and sends an open account to Today. */
export function SignedInHomeRedirect() {
  const signedIn = useLandingSession();
  const router = useRouter();

  useEffect(() => {
    if (!signedIn) return;
    if (new URLSearchParams(window.location.search).get("site") === "1") return;
    router.replace("/today");
  }, [signedIn, router]);

  return null;
}

export function LandingAuthAction() {
  const signedIn = useLandingSession();
  return (
    <ButtonLink href={signedIn ? "/today" : "/login"} variant="ghost" size="sm">
      {signedIn ? "Today" : "Sign in"}
    </ButtonLink>
  );
}

export function LandingFooterAccount() {
  const signedIn = useLandingSession();
  if (signedIn) {
    return (
      <Link href="/today" className="hover:text-ink">
        Go to Today
      </Link>
    );
  }
  return (
    <>
      <Link href="/login" className="hover:text-ink">
        Sign in
      </Link>
      <Link href="/signup" className="hover:text-ink">
        Create account
      </Link>
    </>
  );
}

export function LandingPrimaryCta({ size = "sm", className }: { size?: "sm" | "lg"; className?: string }) {
  const signedIn = useLandingSession();
  if (signedIn) {
    return (
      <ButtonLink href="/today" size={size} className={className}>
        Go to Today
      </ButtonLink>
    );
  }
  return (
    <ButtonLink href="/signup" size={size} className={className}>
      Build My Plan
    </ButtonLink>
  );
}
