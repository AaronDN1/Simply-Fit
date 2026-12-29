"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion } from "motion/react";
import { useStore } from "@/lib/store";
import { Logo, LogoMark } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { LegalAcceptFields, SupportEmail } from "@/components/legal/document";
import { ImpersonationBar } from "@/components/app/impersonation-bar";
import { legalFromSettings, legalStatus, REQUIRED_LEGAL, type RequiredLegal } from "@/lib/legal";
import { fetchRequiredLegal } from "@/lib/legal-client";
import { readAccess } from "@/lib/admin";
import { consumeAdminReturn } from "@/lib/impersonation";
import { accessToken, authMode, deleteAccount, signOut } from "@/lib/auth";
import { openBillingPortal } from "@/components/billing/plan-cards";
import { downloadAccountExport } from "@/lib/account-export-client";

/** Keeps signed-out users out, records legal acceptance, and sends new accounts through onboarding. */
export function AppGate({ children }: { children: React.ReactNode }) {
  const { status, data, error, reload, updateProfile, actor, impersonating } = useStore();
  const router = useRouter();
  const path = usePathname();
  const onboarded = Boolean(data.profile.onboardedAt && data.profile.plan);
  const onOnboarding = path.startsWith("/onboarding");
  const adminRoute = path.startsWith("/admin");
  const actorIsAdmin = Boolean(actor?.isAdmin);
  const disabled = Boolean(readAccess(data.profile.settings).disabledAt);
  // The server says what is required. Until it answers we show the splash, never the agreement screen.
  const [required, setRequired] = useState<RequiredLegal | null>(null);
  const legal = legalStatus(required, legalFromSettings(data.profile.settings.legal));
  const accepted = legal.state === "accepted";
  const [saving, setSaving] = useState(false);
  const [legalError, setLegalError] = useState<string | null>(null);
  // A signup acceptance may be waiting on the server (email metadata). Check once before prompting.
  const [pendingChecked, setPendingChecked] = useState(false);
  const checking = useRef(false);

  useEffect(() => {
    let live = true;
    fetchRequiredLegal().then((r) => {
      if (live) setRequired(r ?? REQUIRED_LEGAL);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (status === "signed_out") {
      const login = `/login?next=${encodeURIComponent(path)}`;
      if (window.location.pathname !== "/login") window.location.assign(login);
      return;
    }
    else if (status === "ready" && accepted && !onboarded && !onOnboarding && !(adminRoute && actorIsAdmin) && !disabled) {
      if (actorIsAdmin && consumeAdminReturn()) router.replace("/admin");
      else router.replace("/onboarding");
    }
  }, [status, accepted, onboarded, onOnboarding, adminRoute, actorIsAdmin, disabled, path, router]);

  /** Tells the server, then mirrors the result in the open session. Returns whether it was recorded. */
  async function persistConsent(source: "gate" | "pending") {
    if (!required) return false;
    if (authMode === "supabase") {
      const token = await accessToken();
      const res = await fetch("/api/account/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ source, versions: required }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string; accepted?: boolean; required?: RequiredLegal } | null;
      if (res.status === 409 && body?.required) setRequired(body.required);
      if (!res.ok) throw new Error(body?.error ?? "We couldn't save your agreement.");
      if (!body?.accepted) return false;
    }
    const documents = Object.fromEntries(Object.entries(required).filter(([, v]) => v)) as Record<string, string>;
    await updateProfile((p) => ({
      settings: { ...p.settings, legal: { acceptedAt: new Date().toISOString(), version: required.terms ?? "", documents } },
    }));
    return true;
  }

  const needsPendingCheck = status === "ready" && legal.state === "needed" && authMode === "supabase" && !impersonating && !disabled && !pendingChecked;
  useEffect(() => {
    if (!needsPendingCheck || checking.current) return;
    checking.current = true;
    persistConsent("pending")
      .catch(() => undefined)
      .finally(() => setPendingChecked(true));
    // persistConsent closes over the latest updateProfile and required versions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsPendingCheck]);

  async function accept() {
    setLegalError(null);
    setSaving(true);
    try {
      await persistConsent("gate");
    } catch (e) {
      setLegalError(e instanceof Error ? e.message : "We couldn't save your agreement.");
    } finally {
      setSaving(false);
    }
  }

  if (status === "error") {
    return (
      <div className="grid min-h-[100svh] place-items-center px-6 text-center">
        <div>
          <p className="font-medium">We couldn't load your data.</p>
          <p className="mt-1 text-sm text-muted">{error}</p>
          <Button className="mt-4" variant="secondary" onClick={reload}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  const showLegal = status === "ready" && !impersonating && legal.state === "needed" && (authMode !== "supabase" || pendingChecked);
  const ready = status === "ready" && (impersonating || accepted) && (onboarded || onOnboarding || (adminRoute && actorIsAdmin));
  if (status === "ready" && disabled && !impersonating) {
    return (
      <div className="grid min-h-[100svh] place-items-center px-6 text-center">
        <div className="max-w-sm">
          <h1 className="font-display text-[36px] leading-tight">This account is disabled</h1>
          <p className="mt-2 text-[15px] text-muted">Simply Fit access for this account has been turned off.</p>
          <Button
            className="mt-6"
            variant="secondary"
            onClick={async () => {
              try { await signOut(); router.replace("/"); }
              catch { setLegalError("Could not sign out. Please retry."); }
            }}
          >
            Sign out
          </Button>
          {legalError && <p role="alert">{legalError}</p>}
        </div>
      </div>
    );
  }
  if (showLegal) return <LegalGate key={JSON.stringify(required)} onAccept={accept} saving={saving} error={legalError} hasBilling={Boolean(data.profile.settings.billing?.customerId)} />;
  if (!ready) {
    return (
      <div className="grid min-h-[100svh] place-items-center">
        <motion.div animate={{ scale: [1, 1.06, 1], opacity: [0.7, 1, 0.7] }} transition={{ duration: 1.4, repeat: Infinity }}>
          <LogoMark className="size-9" />
        </motion.div>
      </div>
    );
  }
  return (
    <>
      {impersonating && <ImpersonationBar />}
      <div key={data.profile.id} className={impersonating ? "pt-12" : undefined}>{children}</div>
    </>
  );
}

function LegalGate({ onAccept, saving, error, hasBilling }: { onAccept: () => void; saving: boolean; error: string | null; hasBilling: boolean }) {
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const both = terms && privacy;
  async function accountAction(action: () => Promise<void>) {
    setBusy(true);
    setAccountError(null);
    try {
      await action();
    } catch (reason) {
      setAccountError(reason instanceof Error ? reason.message : "This account action could not be completed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid min-h-[100svh] place-items-center px-5 py-10">
      <div className="w-full max-w-md">
        <Logo href="/" />
        <h1 className="mt-8 font-display text-[36px] leading-[1.05] tracking-tight">Before you continue</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-muted">
          The Terms of Service and the Privacy Policy are a contract. Both boxes are required. Simply Fit may suspend or ban an account at any time. The app stores your plan and logs, and the AI features send meal text, photos, and voice notes to OpenAI to produce estimates.
        </p>
        <LegalAcceptFields className="mt-5" terms={terms} privacy={privacy} onTerms={setTerms} onPrivacy={setPrivacy} />
        <p className="mt-4 text-[13px] text-muted">
          Questions: <SupportEmail />
        </p>
        <p className="mt-4 text-[13px] leading-relaxed text-muted">
          The <Link href="/medical" className="underline-offset-4 hover:underline">medical disclaimer</Link> is part of the terms. It explains that this is general guidance, not medical care.
        </p>
        {error && <p role="alert" className="mt-4 text-[13px] text-clay">{error}</p>}
        <Button className="mt-6 w-full" size="lg" onClick={onAccept} loading={saving} disabled={!both}>
          I agree
        </Button>
        <details className="mt-5 text-sm">
          <summary className="cursor-pointer font-medium">Manage my account without accepting</summary>
          <div className="mt-3 flex flex-wrap gap-2">
            {authMode === "supabase" && (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => void accountAction(async () => downloadAccountExport(await accessToken()))}
              >
                Download my data
              </Button>
            )}
            {hasBilling && <Button variant="secondary" disabled={busy} onClick={() => void accountAction(openBillingPortal)}>Manage billing</Button>}
            <Button variant="secondary" disabled={busy} onClick={() => void accountAction(async () => { await signOut(); window.location.assign("/"); })}>Sign out</Button>
            <Button variant="secondary" disabled={busy} onClick={() => setConfirmDelete((value) => !value)}>Delete account</Button>
          </div>
          {confirmDelete && (
            <div className="mt-3">
              <p>This deletes your account and logs and cancels any active subscription.</p>
              <Button className="mt-2" variant="secondary" disabled={busy} onClick={() => void accountAction(async () => { await deleteAccount(); window.location.assign("/"); })}>Confirm permanent deletion</Button>
            </div>
          )}
          {accountError && <p className="mt-3 text-clay" role="alert">{accountError}</p>}
        </details>
      </div>
    </div>
  );
}
