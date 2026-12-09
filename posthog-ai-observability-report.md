# PostHog AI Observability report

Status: **product analytics ingestion verified; AI traces still unverified.** Typecheck, lint, the full unit suite, and the production build pass. A synthetic `simply_fit_integration_verified` event received HTTP 200 from the configured PostHog project. No billable model call was made, so AI Observability still needs the manual trace check below.

## What was instrumented

- Variant: `ai-observability-openai-node`. The only LLM SDK is `openai`, with no framework or gateway base URL.
- `src/lib/ai/server.ts`: `getOpenAI(req?)` now returns PostHog's wrapped OpenAI client (`@posthog/ai/openai`) for requests whose analytics cookie is `sf_analytics_choice=all`. Every other request gets the original plain client, so nothing is sent to PostHog without consent.
- `completionText` adds `posthogTraceId` and `$ai_session_id` to each `chat.completions.create` call. The nutrition repair retry shares the turn's trace id.
- `src/app/api/ai/coach/route.ts` and `src/app/api/ai/nutrition/route.ts` now call `getOpenAI(req)`.
- Packages added: `@posthog/ai@^8.24.2`, `posthog-node@^6.8.3`, and `posthog-js@^1.458.0`. Existing dependencies are unchanged, including `openai@^7.55.0`.
- Product analytics now initializes the browser SDK only after the server confirms consent, an active signed-in account, and an adult profile. It captures query-free pageviews; automatic click/form capture, replays, errors, profiles, and GeoIP are disabled.
- Env vars: `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST` were written to `.env.local`. They reuse the names the analytics route already reads, and `.env.example` already lists them.
- Run record: `.posthog-wizard-cache/.posthog-ai.json`.

## Session, trace, user

- **Session:** the app has no conversation id, so one server process is one session (`$ai_session_id`). In serverless deployments each instance gets its own session id.
- **Trace:** one trace per AI request. Each call to `getOpenAI(req)` mints one trace id, and the model calls in that request share it.
- **User:** anonymous. `posthogDistinctId` is deliberately left out. The privacy policy says account IDs are never sent to PostHog.
- **Tools:** the app registers no tools, so there are no `$ai_span` events. Audio transcription calls are not captured by the wrapper.

## Privacy mode

- **Setting:** `privacyMode: true`, in the `PostHog` constructor in `src/lib/ai/server.ts` (`observedOpenAI`).
- **Why it is on:** `/privacy` tells users that nothing from AI requests or replies, including attachments, goes to PostHog. Privacy mode keeps `$ai_input` and `$ai_output_choices` out of events. Model, token counts, cost, latency and HTTP status are still sent.
- **To change it:** if you ever want prompts and completions captured, update the privacy policy first and then set `privacyMode: false`. A per-request `posthogPrivacyMode: true` can only turn it on, not off. The docs are at https://posthog.com/docs/ai-observability/privacy-mode.
- Exception autocapture is not enabled, so error text stays off PostHog as well.

## Verify

1. Set `OPENAI_API_KEY`, `ENABLE_HOSTED_AI` and Supabase, and sign in as an adult user who has completed onboarding.
2. Choose **Accept all** in the cookie banner, so the `sf_analytics_choice=all` cookie exists.
3. Run `npm run dev`. Send a message to the nutrition assistant (`POST /api/ai/nutrition`) or ask the coach for a split (`POST /api/ai/coach`).
4. Open **AI Observability > Traces** in PostHog and look at the newest trace. Check that the generation has an anonymous person, an `$ai_session_id`, and no input or output content.
5. Send a second request and confirm it lands in the same session with a different trace.
6. Choose **Only essentials** and repeat. No new events should arrive.

## Notes

- The route tests mock `getOpenAI` and `completionText`. `npm test` passed with 290 tests passing and 42 skipped on December 9, 2026.
- Missing `POSTHOG_PROJECT_TOKEN` never breaks the app. Outside production it logs a warning once a visitor has consented. Production stays a silent no-op.
