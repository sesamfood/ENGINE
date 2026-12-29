import { logs } from "@opentelemetry/api-logs";
import { loggerProvider, posthogLogsConfigured } from "@/lib/server-logs";

export function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  if (!posthogLogsConfigured) {
    if (process.env.NODE_ENV !== "test") {
      console.warn(
        "PostHog Logs disabled: POSTHOG_API_KEY is missing or invalid.",
      );
    }
    return;
  }

  logs.setGlobalLoggerProvider(loggerProvider);
}
