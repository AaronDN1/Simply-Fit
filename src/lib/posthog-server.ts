import { PostHog } from "posthog-node";

let posthogClient: PostHog | null = null;
let hasWarnedMissingToken = false;

export function getPostHogClient(): PostHog | null {
  // Leave missing tokens unset and return null rather than constructing a client with a placeholder key.
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  if (!token) {
    if (!hasWarnedMissingToken && process.env.NODE_ENV !== "production") {
      hasWarnedMissingToken = true;
      console.warn(
        "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is configured"
      );
    }
    return null;
  }

  if (!posthogClient) {
    posthogClient = new PostHog(token, {
      host: process.env.NEXT_PUBLIC_POSTHOG_HOST || undefined,
      flushAt: 1,
      flushInterval: 0,
      requestTimeout: 2000,
      fetchRetryCount: 0,
      enableExceptionAutocapture: true,
      // AI Observability: false captures prompt and completion content. Set true to omit $ai_input and $ai_output_choices.
      privacyMode: false,
    });
    if (process.env.NODE_ENV === "development") {
      posthogClient.debug(true);
    }
  }

  return posthogClient;
}
