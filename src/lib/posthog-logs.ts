import { SeverityNumber, type AnyValueMap, type Logger } from "@opentelemetry/api-logs";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";

// Dedicated PostHog logger. Only lines emitted through postHogLog() are exported; the app's existing
// console/safeError output is untouched and is not routed here.
// To also export the app's existing logs, call postHogLog() from the existing logging helper (e.g. src/lib/safe-log.ts).

let loggerProvider: LoggerProvider | null = null;
let logger: Logger | null = null;
let hasWarnedMissingConfig = false;

function getLogger(): Logger | null {
  if (logger) return logger;

  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim().replace(/\/+$/, "");
  if (!token || !host) {
    if (!hasWarnedMissingConfig && process.env.NODE_ENV !== "production") {
      hasWarnedMissingConfig = true;
      const missing = !token ? "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN" : "NEXT_PUBLIC_POSTHOG_HOST";
      console.warn(
        `${missing} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missing} is configured`
      );
    }
    return null;
  }

  // Take the logger from the provider we construct, not the global logs API.
  loggerProvider = new LoggerProvider({
    resource: resourceFromAttributes({ "service.name": "simply-fit" }),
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
  logger = loggerProvider.getLogger("simply-fit-server");
  return logger;
}

/** Emit one purpose-written log line to PostHog Logs. Never throws; never waits on delivery. */
export function postHogLog(level: "info" | "warn" | "error", body: string, attributes: AnyValueMap = {}) {
  try {
    getLogger()?.emit({
      body,
      severityNumber: level === "error" ? SeverityNumber.ERROR : level === "warn" ? SeverityNumber.WARN : SeverityNumber.INFO,
      severityText: level.toUpperCase(),
      attributes,
    });
  } catch {
    // Logging must never fail the app's own work.
  }
}

/** Flush buffered lines. Call inside after() so it runs once the response has been sent. */
export async function flushPostHogLogs() {
  try {
    await loggerProvider?.forceFlush();
  } catch {
    // Delivery failures are ignored.
  }
}
