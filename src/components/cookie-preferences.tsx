"use client";

import Link from "next/link";
import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import { browserAnalyticsChoice, saveAnalyticsChoice, subscribeToAnalyticsChoice } from "@/lib/analytics-browser";
import type { AnalyticsChoice } from "@/lib/analytics-consent";
import { Button } from "./ui/button";

const OpenCookiePreferences = createContext<() => void>(() => {});

export function CookiePreferencesButton() {
  const open = useContext(OpenCookiePreferences);
  return <Button variant="secondary" size="sm" type="button" onClick={open}>Cookie preferences</Button>;
}

function useAnalyticsChoice() {
  return useSyncExternalStore(subscribeToAnalyticsChoice, browserAnalyticsChoice, () => undefined);
}

export function CookiePreferences({ children }: { children: ReactNode }) {
  const choice = useAnalyticsChoice();
  const [open, setOpen] = useState(false);

  function choose(value: AnalyticsChoice) {
    saveAnalyticsChoice(value);
    setOpen(false);
  }

  return (
    <OpenCookiePreferences.Provider value={() => setOpen(true)}>
      {children}
      {(open || choice === null) && (
        <section
          aria-labelledby="cookie-preferences-title"
          className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-[70] rounded-[24px] border border-line bg-surface p-4 shadow-[var(--shadow-lift)] sm:inset-x-auto sm:bottom-5 sm:left-5 sm:w-[400px] sm:p-5"
        >
          <h2 id="cookie-preferences-title" className="text-[17px] font-semibold tracking-tight text-ink">This website uses cookies</h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
            Essential cookies keep the site working. Optional analytics count a few actions for signed-in adults aged 18 or older.{" "}
            <Link href="/cookies" className="underline underline-offset-4">Cookie notice</Link>
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Button type="button" className="px-2" onClick={() => choose("all")}>Accept all</Button>
            <Button type="button" variant="secondary" className="px-2" onClick={() => choose("essentials")}>Only essentials</Button>
          </div>
        </section>
      )}
    </OpenCookiePreferences.Provider>
  );
}
