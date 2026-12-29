import type { Metadata } from "next";
import { CookiePreferencesButton } from "@/components/cookie-preferences";
import { LegalDocument, LegalSection, SupportEmail } from "@/components/legal/document";

export const metadata: Metadata = { title: "Cookie notice" };

export default function CookiesPage() {
  return (
    <LegalDocument
      title="Cookie notice"
      lede="Simply Fit uses essential cookies to keep the site working. You can choose whether to enable analytics."
    >
      <LegalSection title="Sign-in cookies">
        <p>
          When the hosted app is running, Supabase Auth sets cookies in your browser so the server knows which account is signed in. They are required for the account to work. “Remember me” keeps that sign-in on the device. If you leave it unchecked, the sign-in is meant to end when the browser session ends.
        </p>
        <p>These cookies are not used to follow you across other websites.</p>
        <p>We also use a cookie to remember your cookie preference for up to six months.</p>
      </LegalSection>
      <LegalSection title="Optional analytics">
        <p>Accept all allows optional analytics for signed-in users aged 18 or older whose saved profile confirms their age. Analytics stays off for people under 18, people whose age we cannot establish from their profile, signed-out visitors, and the local demo.</p>
        <p>When analytics is allowed, the PostHog browser library records page visits without query strings, plus limited counts of setup completions and checkout starts. We also measure AI usage and response times without sending prompts, replies or attachments. It stores random browser and session identifiers in local storage so visits can be counted, but we do not connect those identifiers to your account. Automatic click and form capture, session replay, and analytics profiles are disabled. Choose Only essentials to keep optional analytics off and clear PostHog browser storage. You can change your choice for this browser at any time.</p>
        <div><CookiePreferencesButton /></div>
      </LegalSection>
      <LegalSection title="Local demo mode">
        <p>
          If Supabase is not configured, the app does not set auth cookies. Demo accounts and logs stay in this browser's local storage. Clearing site data for this site removes them.
        </p>
      </LegalSection>
      <LegalSection title="Questions">
        <p>
          Questions about these cookies go to <SupportEmail />.
        </p>
      </LegalSection>
    </LegalDocument>
  );
}
