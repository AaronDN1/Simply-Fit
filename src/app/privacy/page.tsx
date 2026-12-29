import type { Metadata } from "next";
import { LegalDocument, LegalSection, SupportEmail } from "@/components/legal/document";
import { ADULT_AGE, MAX_AGE, MIN_AGE } from "@/lib/legal";
import { legalOperator } from "@/lib/launch";

export const metadata: Metadata = { title: "Privacy policy" };

export default function PrivacyPage() {
  const operator = legalOperator();
  return (
    <LegalDocument
      title="Privacy policy"
      lede="This policy describes what Simply Fit stores, why, and who else processes it. It matches the app as it works today."
    >
      <LegalSection title="Who this applies to">
        <p>
          Simply Fit is a fitness and nutrition planning app. This policy covers the account, plan, and logs you create in the app. If Supabase is not configured, the app runs as a local demo and keeps that data in your browser instead of on a server.
        </p>
      </LegalSection>
      <LegalSection title="Information we collect">
        <p>Account details: email address, name, and sign-in method. Passwords are handled by Supabase Auth. Simply Fit does not keep a copy of your password. If you use Google, we receive the name and email Google shares for sign-in.</p>
        <p>
          Plan and body details you choose to enter: age, sex if you provide it, height, weight, goal, training habits, equipment, diet preferences, allergies, and the targets calculated from those answers.
        </p>
        <p>Logs you add: meals, workouts, cardio, steps, sleep, weight, and a short recovery check-in.</p>
        <p>
          When you request an AI meal estimate or workout draft in the hosted app, Simply Fit sends your request and attachments to OpenAI. Meal estimates can include the diet preferences and allergies on your profile. Workout drafts can include your age, goals, equipment, experience, and training preferences. You can use manual food and workout logging without submitting an AI request.
        </p>
      </LegalSection>
      <LegalSection title="How we use it">
        <p>We use this information to build and show your plan, keep your log, estimate meals, draft workouts, and remember your settings. We do not sell personal information.</p>
      </LegalSection>
      <LegalSection title="Optional analytics">
        <p>If you choose Accept all and the age you reported in your signed-in profile is 18 or older, the PostHog browser library can count page visits and our server can count how often people finish setup or start checkout. We keep analytics off for users under 18 and when age is unknown. Page addresses exclude query strings and hashes. With that choice we also measure AI usage, including model, token counts and latency. Random browser and session identifiers are not tied to your account.</p>
        <p>We do not send PostHog your name, email, account ID, age, fitness goals, calorie values, other health information, or anything from AI requests or replies, including attachments. We disable automatic click and form capture, session replay, error capture, location enrichment, and analytics profiles.</p>
        <p>You can change your choice in Cookie preferences in Settings or in the <a className="underline underline-offset-4" href="/cookies">cookie notice</a>. Choosing Only essentials stops future optional analytics from that browser.</p>
      </LegalSection>
      <LegalSection title="Who else processes it">
        <p>
          Supabase stores your account and data and provides sign-in. OpenAI processes the AI meal and workout requests you choose to send. Google processes sign-in if you choose Google. Stripe processes subscription payments: card details are entered on Stripe's pages, and Simply Fit keeps the Stripe customer id, subscription id, plan, and payment status. Vercel hosts the app and receives the requests required to run it, including the IP address and the page address. Authorized administrators can view and edit account and tracking records for support. We log these actions. Each company handles that data under its own terms. We use OpenAI through its API to answer your request, not to build Simply Fit's own training set.
        </p>
        <p>OpenAI says API content is not used for model training by default. Its standard abuse-monitoring logs may retain request content for up to 30 days, unless a longer period is legally required. See <a className="underline underline-offset-4" href="https://developers.openai.com/api/docs/guides/your-data">OpenAI’s API data controls</a>. Simply Fit does not save AI attachments in your food or workout logs.</p>
      </LegalSection>
      <LegalSection title="How long we keep it">
        <p>
          Your profile and tracking data stay until you delete them. Settings can export a copy of your data, including older logs outside the initial dashboard view, or clear tracked logs. We count requests to enforce usage limits and receive a generic failure signal if a signed-in page cannot render. Deleting the account removes the sign-in user, and the database is set up to delete that user's rows with it. Local demo data stays in the browser until you clear the site data or delete the demo account. If the account is disabled, sign-in stops, including those Settings controls, any Stripe subscription is canceled, and we email the account address about that cancellation. Turning the account back on does not restart the subscription. Where the law still gives you a copy or deletion, write to the support address in the contact section. The terms of service explain when an account can be ended.
        </p>
        <p>Deleting your account clears the cookie preference in the browser used for deletion. Administrative audit records, including account identifiers, can remain after deletion for security investigations. Current PostHog events are not linked to individual accounts, so they cannot be removed by account and are kept according to our PostHog project’s retention settings. If you used an earlier version and want us to check for older analytics linked to your account, contact <SupportEmail />.</p>
      </LegalSection>
      <LegalSection title="Age">
        <p>Personalized plans are available for people ages {MIN_AGE} through {MAX_AGE}. Paid subscriptions and hosted AI features are available from age {ADULT_AGE}. Do not create an account or enter health information for a child.</p>
      </LegalSection>
      <LegalSection title="Security">
        <p>
          In the hosted app, each person's rows are protected by database rules that separate signed-in accounts. Authorized support access is audited. Traffic is encrypted in transit. No method of storage is perfect. Export or delete your account from Settings if you want your data out.
        </p>
      </LegalSection>
      <LegalSection title="Contact">
        <p>
          Privacy questions, access requests, and anything else about your account go to <SupportEmail />. That is the support address and the main contact for Simply Fit.
        </p>
        {operator && <p>The service is operated by {operator.name}, based in {operator.location}. You can also write to us at {operator.address}.</p>}
      </LegalSection>
      <LegalSection title="Changes">
        <p>If this policy changes in a way that needs a new agreement, the app will ask you to accept it again before you continue. The date at the top is the current version.</p>
      </LegalSection>
    </LegalDocument>
  );
}
