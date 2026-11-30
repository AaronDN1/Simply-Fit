"use client";

import { useEffect, useRef, useState } from "react";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";

function qrMarkup(svg: string | null) {
  if (!svg) return null;
  const trimmed = svg.trim();
  if (!trimmed.startsWith("<svg") || /<script/i.test(trimmed)) return null;
  return trimmed;
}

/** Enrolls or confirms a TOTP factor so the admin session reaches authenticator level aal2. */
export function AdminMfaSetup({ onVerified }: { onVerified: () => void }) {
  const started = useRef(false);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const sb = getSupabaseBrowser();
    if (!sb) {
      setError("Authenticator setup needs the hosted sign-in.");
      setPreparing(false);
      return;
    }
    let cancel = false;
    void (async () => {
      const listed = await sb.auth.mfa.listFactors();
      if (listed.error) throw listed.error;
      if (cancel) return;
      const factors = listed.data?.totp ?? [];
      const verified = factors.find((factor) => factor.status === "verified");
      if (verified) {
        setFactorId(verified.id);
        return;
      }
      for (const factor of factors) {
        await sb.auth.mfa.unenroll({ factorId: factor.id });
      }
      const enrolled = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: "Simply Fit admin" });
      if (enrolled.error) throw enrolled.error;
      if (cancel) return;
      setFactorId(enrolled.data.id);
      setSecret(enrolled.data.totp.secret);
      setQr(enrolled.data.totp.qr_code);
    })()
      .catch((e: unknown) => {
        if (!cancel) setError(e instanceof Error ? e.message : "Couldn't start authenticator setup.");
      })
      .finally(() => {
        if (!cancel) setPreparing(false);
      });
    return () => {
      cancel = true;
    };
  }, []);

  async function confirm() {
    const sb = getSupabaseBrowser();
    const cleaned = code.replace(/\s/g, "");
    if (!sb || !factorId) return;
    if (!/^\d{6}$/.test(cleaned)) {
      setError("Enter the 6-digit code from your authenticator.");
      return;
    }
    setBusy(true);
    setError(null);
    const verified = await sb.auth.mfa.challengeAndVerify({ factorId, code: cleaned });
    setBusy(false);
    if (verified.error) {
      setError(verified.error.message);
      return;
    }
    onVerified();
  }

  const markup = qrMarkup(qr);

  return (
    <div className="max-w-md rounded-[24px] border border-line bg-surface p-5 sm:p-6">
      <h2 className="text-[18px] font-semibold tracking-tight">Confirm it's you</h2>
      <p className="mt-2 text-[14px] leading-relaxed text-muted">
        Admin can open other people's accounts. This allowlisted sign-in needs an authenticator code before that list loads.
      </p>
      {preparing && <p className="mt-4 text-[14px] text-muted">Preparing your authenticator…</p>}
      {markup && (
        <div
          className="mt-4 w-fit rounded-2xl bg-white p-3 [&_svg]:h-40 [&_svg]:w-40"
          dangerouslySetInnerHTML={{ __html: markup }}
        />
      )}
      {secret && (
        <p className="mt-4 text-[13px] leading-relaxed text-muted">
          If the code doesn't scan, add this secret in your authenticator app: <span className="font-medium text-ink">{secret}</span>
        </p>
      )}
      {!preparing && factorId && (
        <form
          className="mt-4"
          onSubmit={(event) => {
            event.preventDefault();
            void confirm();
          }}
        >
          <Field label="Authenticator code" error={error}>
            <Input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              aria-label="Authenticator code"
            />
          </Field>
          <Button className="mt-4" type="submit" loading={busy} disabled={busy}>
            Continue
          </Button>
        </form>
      )}
      {!preparing && !factorId && error && <p className="mt-4 text-[13px] text-clay">{error}</p>}
    </div>
  );
}
