import type { Instrumentation } from "next";

// Next.js calls this when a Server Component, Route Handler, Server Action or proxy throws.
export const onRequestError: Instrumentation.onRequestError = async (error, request) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { getPostHogClient } = await import("@/lib/posthog-server");
    const posthog = getPostHogClient();
    if (!posthog) return;
    posthog.captureException(error, {
      properties: {
        source: "next_on_request_error",
        request_path: request.path,
        request_method: request.method,
      },
    });
    await posthog.flush().catch(() => {});
  } catch {
    // Error reporting must never break the request.
  }
};
