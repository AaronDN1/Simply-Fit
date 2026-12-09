import "server-only";
import { after } from "next/server";
import { SeverityNumber, type AnyValueMap } from "@opentelemetry/api-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";

type Logger = ReturnType<LoggerProvider["getLogger"]>;

const SERVICE_NAME = "simply-fit";

let provider: LoggerProvider | null = null;
let logger: Logger | null = null;
let hasWarnedMissingConfig = false;

/**
 * Dedicated PostHog logger. It is only used by the purpose-written lines below, not wired into
 * console or any existing logger. To export the app's existing logs too, route them through
 * `logToPostHog` (for example inside `safeError` in src/lib/safe-log.ts).
 */
function getLogger(): Logger | null {
  if (logger) return logger;
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim().replace(/\/+$/, "");
  if (!token || !host) {
    if (!hasWarnedMissingConfig && process.env.NODE_ENV !== "production") {
      hasWarnedMissingConfig = true;
      const missing = !token ? "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN" : "NEXT_PUBLIC_POSTHOG_HOST";
      console.warn(`${missing} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missing} is configured`);
    }
    return null;
  }

  provider = new LoggerProvider({
    resource: resourceFromAttributes({ "service.name": SERVICE_NAME }),
    processors: [
      new BatchLogRecordProcessor({
        exporter: new OTLPLogExporter({
          url: `${host}/i/v1/logs`,
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          timeoutMillis: 3000,
        }),
      }),
    ],
  });
  // Taken from the provider we built, not the global logs API, which can stay a no-op on version mismatch.
  logger = provider.getLogger(SERVICE_NAME);
  return logger;
}

/** Sends any buffered lines. Bounded and never throws. */
export async function flushPostHogLogs(): Promise<void> {
  try {
    await provider?.forceFlush();
  } catch {
    // Log delivery must never affect the app.
  }
}

/**
 * Emits one structured line to PostHog Logs and schedules a flush after the response is sent.
 * Never pass secrets, request bodies or personal data in `attributes`.
 */
export function logToPostHog(
  severity: "info" | "warn" | "error",
  body: string,
  attributes: AnyValueMap = {},
): void {
  try {
    const target = getLogger();
    if (!target) return;
    target.emit({
      body,
      severityNumber: severity === "error" ? SeverityNumber.ERROR : severity === "warn" ? SeverityNumber.WARN : SeverityNumber.INFO,
      severityText: severity.toUpperCase(),
      attributes,
    });
    try {
      after(flushPostHogLogs);
    } catch {
      // Outside a request scope; the batch processor sends on its own timer.
    }
  } catch {
    // Log delivery must never affect the app.
  }
}
