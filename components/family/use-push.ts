"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";

/** "unsupported" is also what an iPhone says until the app is on the home screen. */
export type PushState = "loading" | "unsupported" | "denied" | "off" | "on";

const isSupported = () =>
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function currentSubscription() {
  if (!isSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function toDevice(subscription: PushSubscription) {
  const { keys } = subscription.toJSON();
  return {
    endpoint: subscription.endpoint,
    p256dh: keys?.p256dh ?? "",
    auth: keys?.auth ?? "",
  };
}

async function readState(): Promise<PushState> {
  if (!isSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  return (await currentSubscription()) ? "on" : "off";
}

/** Notifications on this phone or in this browser. */
export function usePush() {
  const publicKey = useQuery(api.family.push.getPublicKey);
  const saveDevice = useMutation(api.family.push.saveDevice);
  const removeDevice = useMutation(api.family.push.removeDevice);
  const [state, setState] = useState<PushState>("loading");

  useEffect(() => {
    let stopped = false;
    const refresh = () =>
      void readState()
        .catch(() => "unsupported" as const)
        .then((next) => {
          if (!stopped) setState(next);
        });
    refresh();
    // The person can come back from the phone's settings.
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  /** Call it directly from a tap, or the phone will not ask. Resolves to whether it is on. */
  async function enable() {
    if (!publicKey) return false;
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      setState(permission === "denied" ? "denied" : "off");
      return false;
    }
    await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
    const { pushManager } = await navigator.serviceWorker.ready;
    // One made with an older key cannot be reused.
    await (await pushManager.getSubscription())?.unsubscribe();
    const subscription = await pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: publicKey,
    });
    try {
      await saveDevice(toDevice(subscription));
    } catch (error) {
      await subscription.unsubscribe();
      throw error;
    }
    setState("on");
    return true;
  }

  async function disable() {
    const subscription = await currentSubscription();
    if (subscription) {
      await removeDevice({ endpoint: subscription.endpoint });
      await subscription.unsubscribe();
    }
    setState("off");
  }

  return {
    state: publicKey === undefined ? "loading" : publicKey ? state : "unsupported",
    enable,
    disable,
  } satisfies { state: PushState; enable: unknown; disable: unknown };
}

/** After signing out, so the next person on the phone does not get the notifications. */
export async function unsubscribeDevice() {
  await (await currentSubscription())?.unsubscribe();
}

/**
 * Keeps the device with the person signed in on it. Returns what to do before signing out, while
 * the server still knows the person.
 */
export function usePushDevice(userId: string) {
  const saveDevice = useMutation(api.family.push.saveDevice);
  const removeDevice = useMutation(api.family.push.removeDevice);

  useEffect(() => {
    void currentSubscription()
      .then((subscription) => subscription && saveDevice(toDevice(subscription)))
      .catch(() => undefined);
  }, [saveDevice, userId]);

  return async function forget() {
    const subscription = await currentSubscription();
    if (!subscription) return;
    // It never settles without a connection. The server also drops the device the next time
    // it sends.
    await Promise.race([
      removeDevice({ endpoint: subscription.endpoint }),
      new Promise((resolve) => setTimeout(resolve, 1_500)),
    ]);
  };
}
