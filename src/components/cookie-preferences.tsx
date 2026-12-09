"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { browserAnalyticsChoice, saveAnalyticsChoice, subscribeToAnalyticsChoice } from "@/lib/analytics-browser";
import type { AnalyticsChoice } from "@/lib/analytics-consent";
import { Button } from "./ui/button";

const OpenCookiePreferences = createContext<(trigger: HTMLButtonElement) => void>(() => {});

export function CookiePreferencesButton() {
  const open = useContext(OpenCookiePreferences);
  return <Button variant="secondary" size="sm" type="button" onClick={(event) => open(event.currentTarget)}>Cookie preferences</Button>;
}

function useAnalyticsChoice() {
  return useSyncExternalStore(subscribeToAnalyticsChoice, browserAnalyticsChoice, () => undefined);
}

export function CookiePreferences({ children }: { children: ReactNode }) {
  const choice = useAnalyticsChoice();
  const [openedBy, setOpenedBy] = useState<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    if (openedBy) panel.current?.focus();
  }, [openedBy]);

  function choose(value: AnalyticsChoice) {
    saveAnalyticsChoice(value);
    setOpenedBy(null);
    openedBy?.focus();
  }

  return (
    <OpenCookiePreferences.Provider value={setOpenedBy}>
      {(openedBy || choice === null) && (
        <section
          ref={panel}
          tabIndex={-1}
          aria-labelledby="cookie-preferences-title"
          className="mx-3 mt-3 rounded-[24px] border border-line bg-surface p-4 shadow-[var(--shadow-lift)] sm:mx-auto sm:max-w-xl sm:p-5 lg:fixed lg:bottom-[max(1.25rem,env(safe-area-inset-bottom))] lg:left-5 lg:z-[70] lg:m-0 lg:w-[400px]"
        >
          <h2 id="cookie-preferences-title" className="text-[17px] font-semibold tracking-tight text-ink">This website uses cookies</h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
            Essential cookies keep the site working. Optional analytics count page visits and a few actions for signed-in adults aged 18 or older.{" "}
            <Link href="/cookies" className="underline underline-offset-4">Cookie notice</Link>
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Button type="button" className="px-2" onClick={() => choose("all")}>Accept all</Button>
            <Button type="button" variant="secondary" className="px-2" onClick={() => choose("essentials")}>Only essentials</Button>
          </div>
        </section>
      )}
      {children}
    </OpenCookiePreferences.Provider>
  );
}
