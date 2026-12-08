"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";

type Setup = {
  factorId: string;
  secret: string | null;
  qr: string | null;
};

let setupTask: Promise<Setup> | null = null;

function tokenLevel(token: string | undefined) {
  if (!token) return null;
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as { aal?: unknown };
    return json.aal === "aal2" ? "aal2" : null;
  } catch {
    return null;
  }
}

function readable(error: unknown) {
  const message = error instanceof Error ? error.message : "Couldn't start authenticator setup.";
  if (/disabled|not enabled|mfa/i.test(message) && /disabled|not enabled/i.test(message)) {
    return "Authenticator sign-in is turned off for this project. In Supabase, open Authentication, then Multi-Factor, and enable TOTP.";
  }
  return message;
}

async function prepare(sb: SupabaseClient, replace: boolean): Promise<Setup> {
  const listed = await sb.auth.mfa.listFactors();
  if (listed.error) throw listed.error;
  const all = listed.data?.all ?? [];
  const verified = (listed.data?.totp ?? []).filter((factor) => factor.status === "verified");
  for (const factor of all) {
    if (factor.status !== "verified") await sb.auth.mfa.unenroll({ factorId: factor.id });
  }
  if (!replace && verified[0]) return { factorId: verified[0].id, secret: null, qr: null };
  for (const factor of verified) {
    const removed = await sb.auth.mfa.unenroll({ factorId: factor.id });
    if (removed.error) throw removed.error;
  }
  const enrolled = await sb.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: "Simply Fit admin",
    issuer: "Simply Fit",
  });
  if (enrolled.error) throw enrolled.error;
  return {
    factorId: enrolled.data.id,
    secret: enrolled.data.totp.secret,
    qr: enrolled.data.totp.qr_code,
  };
}

function loadSetup(sb: SupabaseClient, replace = false) {
  if (replace) setupTask = null;
  if (!setupTask) {
    setupTask = prepare(sb, replace).catch((error: unknown) => {
      setupTask = null;
      throw error;
    });
  }
  return setupTask;
}

function QrCode({ value }: { value: string }) {
  // The Auth SDK prefixes its raw SVG with this data URL header. Image rendering keeps SVG out of the page DOM.
  const svg = value.replace(/^data:image\/svg\+xml;utf-8,/i, "").trim();
  if (!/^<svg[\s>]/.test(svg)) return null;
  return <img src={`data:image/svg+xml,${encodeURIComponent(svg)}`} alt="Scan this QR code with an authenticator app" className="h-40 w-40" />;
}

/** Enrolls or confirms a TOTP factor so the admin session reaches authenticator level aal2. */
export function AdminMfaSetup({ onVerified }: { onVerified: () => void }) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const sb = getSupabaseBrowser();
    if (!sb) {
      setError("Authenticator setup needs the hosted sign-in.");
      setPreparing(false);
      return;
    }
    let cancel = false;
    loadSetup(sb)
      .then((next) => {
        if (!cancel) setSetup(next);
      })
      .catch((reason: unknown) => {
        if (!cancel) setError(readable(reason));
      })
      .finally(() => {
        if (!cancel) setPreparing(false);
      });
    return () => {
      cancel = true;
    };
  }, []);

  async function replaceAuthenticator() {
    const sb = getSupabaseBrowser();
    if (!sb) return;
    setBusy(true);
    setError(null);
    try {
      const next = await loadSetup(sb, true);
      setSetup(next);
      setCode("");
    } catch (reason) {
      setError(readable(reason));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    const sb = getSupabaseBrowser();
    const cleaned = code.replace(/\s/g, "");
    if (!sb || !setup) return;
    if (!/^\d{6}$/.test(cleaned)) {
      setError("Enter the 6-digit code shown in the authenticator app right now.");
      return;
    }
    setBusy(true);
    setError(null);
    const verified = await sb.auth.mfa.challengeAndVerify({ factorId: setup.factorId, code: cleaned });
    if (verified.error) {
      setBusy(false);
      setError(verified.error.message || "That code was not accepted. Wait for the next code and try again.");
      return;
    }
    const session = await sb.auth.getSession();
    const level = tokenLevel(verified.data?.access_token) ?? tokenLevel(session.data.session?.access_token);
    setBusy(false);
    if (level !== "aal2") {
      setError("The code was accepted, but this sign-in did not upgrade. Sign out, sign in again, and enter the code once more.");
      return;
    }
    onVerified();
  }

  return (
    <div className="max-w-md rounded-[24px] border border-line bg-surface p-5 sm:p-6">
      <h2 className="text-[18px] font-semibold tracking-tight">Confirm it's you</h2>
      <p className="mt-2 text-[14px] leading-relaxed text-muted">
        Admin can open other people's accounts. Use an authenticator app such as Google Authenticator, 1Password, or Authy. Simply Fit does not email this code.
      </p>
      {preparing && <p className="mt-4 text-[14px] text-muted">Preparing your authenticator…</p>}
      {setup?.qr && (
        <div className="mt-4 w-fit rounded-2xl bg-white p-3">
          <QrCode value={setup.qr} />
        </div>
      )}
      {setup?.secret && (
        <p className="mt-4 text-[13px] leading-relaxed text-muted">
          Scan the QR code. If that fails, add an account in the app and paste this secret:{" "}
          <span className="break-all font-medium text-ink">{setup.secret}</span>
        </p>
      )}
      {setup && !setup.qr && (
        <p className="mt-4 text-[13px] leading-relaxed text-muted">
          This sign-in already has an authenticator. Enter the current 6-digit code from that app.
        </p>
      )}
      {!preparing && setup && (
        <form
          className="mt-4"
          onSubmit={(event) => {
            event.preventDefault();
            void confirm();
          }}
        >
          <Field label="6-digit code" error={error}>
            <Input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="123456"
              aria-label="6-digit authenticator code"
            />
          </Field>
          <Button className="mt-4" type="submit" loading={busy} disabled={busy}>
            Continue
          </Button>
        </form>
      )}
      {!preparing && error && !setup && <p className="mt-4 text-[13px] text-clay">{error}</p>}
      {!preparing && (
        <button type="button" className="mt-4 text-[13px] text-muted underline-offset-4 hover:text-ink hover:underline" onClick={() => void replaceAuthenticator()} disabled={busy}>
          Set up a new authenticator
        </button>
      )}
    </div>
  );
}
