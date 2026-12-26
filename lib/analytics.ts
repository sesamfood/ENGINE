import {
  isAnalyticsEventAllowed,
  redactAnalyticsProperties,
  redactAnalyticsUrl,
} from "@/lib/analytics-privacy";

type PostHogInstance = typeof import("posthog-js")["default"];
type CaptureProperties = Parameters<PostHogInstance["capture"]>[1];
type CaptureOptions = Parameters<PostHogInstance["capture"]>[2];
type IdentifyProperties = Parameters<PostHogInstance["identify"]>[1];
type IdentifySetOnceProperties = Parameters<PostHogInstance["identify"]>[2];
type GroupProperties = Parameters<PostHogInstance["group"]>[2];
type RegisterProperties = Parameters<PostHogInstance["register"]>[0];
type ExceptionProperties = Parameters<PostHogInstance["captureException"]>[1];
type SessionRecordingOptions = Parameters<
  PostHogInstance["startSessionRecording"]
>[0];
type SessionReplayUrlOptions = Parameters<
  PostHogInstance["get_session_replay_url"]
>[0];

type QueuedOperation = (client: PostHogInstance) => void;

const IDLE_FALLBACK_TIMEOUT_MS = 1500;
const MAX_QUEUE_SIZE = 100;

let loadedClient: PostHogInstance | null = null;
let loadPromise: Promise<PostHogInstance | null> | null = null;
let loadScheduled = false;
let warnedMissingToken = false;
let cleanupScheduledLoad: (() => void) | null = null;
const pendingQueue: QueuedOperation[] = [];

function getPostHogToken(): string | undefined {
  return process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
}

function getPostHogHost(): string | undefined {
  return process.env.NEXT_PUBLIC_POSTHOG_HOST;
}

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

function isEnabled(): boolean {
  return isBrowser() && Boolean(getPostHogToken());
}

function clearScheduledLoad() {
  if (cleanupScheduledLoad) {
    cleanupScheduledLoad();
    cleanupScheduledLoad = null;
  }
  loadScheduled = false;
}

function flushQueue(client: PostHogInstance) {
  if (pendingQueue.length === 0) return;
  const operations = pendingQueue.splice(0, pendingQueue.length);
  for (const operation of operations) {
    try {
      operation(client);
    } catch {
      // Analytics errors must never break application code.
    }
  }
}

function enqueue(operation: QueuedOperation, immediate: boolean) {
  if (!isEnabled()) return;

  if (loadedClient) {
    try {
      operation(loadedClient);
    } catch {
      // Analytics errors must never break application code.
    }
    return;
  }

  if (pendingQueue.length < MAX_QUEUE_SIZE) {
    pendingQueue.push(operation);
  }

  if (immediate) {
    void loadPostHog();
  } else {
    initAnalytics();
  }
}

async function loadPostHog(): Promise<PostHogInstance | null> {
  if (!isEnabled()) return null;
  if (loadedClient) return loadedClient;

  clearScheduledLoad();

  if (!loadPromise) {
    const token = getPostHogToken()!;
    const host = getPostHogHost();

    loadPromise = import("posthog-js")
      .then((posthogModule) => {
        const client = posthogModule.default;
        if (!client.__loaded) {
          client.init(token, {
            api_host: "/ingest",
            ui_host: host ?? "https://eu.posthog.com",
            defaults: "2026-01-30",
            capture_exceptions: true,
            // Tablets stay on all day, so end a session after a short pause in use.
            session_idle_timeout_seconds: 10 * 60,
            disable_session_recording: process.env.NODE_ENV === "development",
            // Flag requests bypass before_send and include unredacted initial URLs.
            advanced_disable_feature_flags: true,
            before_send(event) {
              if (!event) return null;
              if (!isAnalyticsEventAllowed(event.event, window.location.pathname)) {
                return null;
              }
              return {
                ...event,
                properties: redactAnalyticsProperties(event.properties),
                ...(event.$set
                  ? { $set: redactAnalyticsProperties(event.$set) }
                  : {}),
                ...(event.$set_once
                  ? { $set_once: redactAnalyticsProperties(event.$set_once) }
                  : {}),
              };
            },
            session_recording: {
              recordHeaders: false,
              recordBody: false,
              slimDOMOptions: { script: true },
              maskCapturedNetworkRequestFn: (request) => ({
                ...request,
                name: redactAnalyticsUrl(request.name),
              }),
              maskAttributeFn: (_name, value) =>
                value.startsWith("/") || /^https?:\/\//i.test(value)
                  ? redactAnalyticsUrl(value)
                  : value,
            },
            debug: process.env.NODE_ENV === "development",
          });
        }
        loadedClient = client;
        flushQueue(client);
        return client;
      })
      .catch(() => {
        loadPromise = null;
        return null;
      });
  }

  return loadPromise;
}

export function initAnalytics(): void {
  if (!isBrowser()) return;

  if (!getPostHogToken()) {
    if (process.env.NODE_ENV === "development" && !warnedMissingToken) {
      warnedMissingToken = true;
      // Optional analytics must not prevent React from hydrating the application.
      console.warn(
        "PostHog is disabled because NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is not configured.",
      );
    }
    return;
  }

  if (loadedClient || loadPromise || loadScheduled) return;
  loadScheduled = true;

  let idleId: number | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let onLoadListener: (() => void) | null = null;

  const triggerLoad = () => {
    clearScheduledLoad();
    void loadPostHog();
  };

  const scheduleAfterLoad = () => {
    if (typeof window.requestIdleCallback === "function") {
      idleId = window.requestIdleCallback(triggerLoad, {
        timeout: IDLE_FALLBACK_TIMEOUT_MS,
      });
    } else {
      timeoutId = setTimeout(triggerLoad, 0);
    }
  };

  cleanupScheduledLoad = () => {
    if (idleId !== null && typeof window.cancelIdleCallback === "function") {
      window.cancelIdleCallback(idleId);
      idleId = null;
    }
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    if (onLoadListener) {
      window.removeEventListener("load", onLoadListener);
      onLoadListener = null;
    }
  };

  if (document.readyState === "complete") {
    scheduleAfterLoad();
  } else {
    onLoadListener = () => {
      onLoadListener = null;
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      scheduleAfterLoad();
    };
    window.addEventListener("load", onLoadListener, { once: true });
    timeoutId = setTimeout(triggerLoad, IDLE_FALLBACK_TIMEOUT_MS);
  }
}

export function flushAnalytics(): Promise<void> {
  if (!isEnabled()) return Promise.resolve();
  return loadPostHog().then(() => undefined);
}

export function captureEvent(
  eventName: string,
  properties?: CaptureProperties,
  options?: CaptureOptions,
): void {
  enqueue((client) => {
    client.capture(eventName, properties, options);
  }, true);
}

export function identifyUser(
  distinctId: string,
  userPropertiesToSet?: IdentifyProperties,
  userPropertiesToSetOnce?: IdentifySetOnceProperties,
): void {
  enqueue((client) => {
    client.identify(distinctId, userPropertiesToSet, userPropertiesToSetOnce);
  }, false);
}

export function setAnalyticsGroup(
  groupType: string,
  groupKey: string,
  groupPropertiesToSet?: GroupProperties,
): void {
  enqueue((client) => {
    client.group(groupType, groupKey, groupPropertiesToSet);
  }, false);
}

export function registerAnalyticsProperties(
  properties: RegisterProperties,
  days?: number,
): void {
  enqueue((client) => {
    client.register(properties, days);
  }, false);
}

export function resetAnalytics(resetDeviceId?: boolean): void {
  enqueue((client) => {
    client.reset(resetDeviceId);
  }, true);
}

export function captureException(
  error: unknown,
  additionalProperties?: ExceptionProperties,
): void {
  enqueue((client) => {
    client.captureException(error, additionalProperties);
  }, true);
}

export function startSessionRecording(
  override?: SessionRecordingOptions,
): void {
  enqueue((client) => {
    client.startSessionRecording(override);
  }, true);
}

/** Stops session recording on pages with staff data. Returns a function that resumes it. */
export function pauseSessionRecording(): () => void {
  enqueue((client) => client.stopSessionRecording(), false);
  return () => {
    if (process.env.NODE_ENV !== "development") startSessionRecording();
  };
}

export function getSessionReplayUrl(
  options?: SessionReplayUrlOptions,
): string | undefined {
  if (!loadedClient?.__loaded) return undefined;
  return loadedClient.get_session_replay_url(options);
}
