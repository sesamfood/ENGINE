"use client";

import { useEffect, useSyncExternalStore } from "react";

type Choice = { outcome: "accepted" | "dismissed" };
// Older browsers only give the answer in userChoice.
type InstallEvent = Event & { prompt: () => Promise<Choice | undefined>; userChoice: Promise<Choice> };
type InstallState = "manual" | "ready" | "installed";

let installEvent: InstallEvent | null = null;
let state: InstallState = "manual";
const listeners = new Set<() => void>();

function setState(next: InstallState) {
  state = next;
  for (const listener of listeners) listener();
}

/**
 * Android browsers offer the installation once, soon after the page loads. This is in the root
 * layout, so the offer is kept until the guide needs it.
 */
export function InstallListener() {
  useEffect(() => {
    const keep = (event: Event) => {
      event.preventDefault();
      installEvent = event as InstallEvent;
      setState("ready");
    };
    const installed = () => setState("installed");
    window.addEventListener("beforeinstallprompt", keep);
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener("beforeinstallprompt", keep);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);
  return null;
}

async function install() {
  const event = installEvent;
  if (!event) return;
  // The browser accepts each offer once. After a no, the guide shows the steps instead.
  installEvent = null;
  try {
    const { outcome } = (await event.prompt()) ?? (await event.userChoice);
    setState(outcome === "accepted" ? "installed" : "manual");
  } catch {
    setState("manual");
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useInstall() {
  return {
    state: useSyncExternalStore(
      subscribe,
      () => state,
      () => "manual" as const,
    ),
    install,
  };
}
