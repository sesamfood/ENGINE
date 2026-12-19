"use client";

import { useMutation, useQuery } from "convex/react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { PairingCode } from "@/components/screens/screen-pairing";
import { ScreenPlayer } from "@/components/screens/screen-player";
import { api } from "@/convex/_generated/api";

// Only for starting without network. The server decides the screen.
const DEVICE_TOKEN_KEY = "screen-device-token";

const noSubscription = () => () => {};

// A box with its own key: it shows the same code until it is attached, then plays
// its screen, and follows the screen's new links.
// The box reads its screen's name and resolutions over HDMI and reports them on every start.
export function ScreenDevice({
  deviceKey,
  display,
}: {
  deviceKey: string;
  display?: { name: string; modes: string[] };
}) {
  const register = useMutation(api.screens.registerDevice);
  const status = useQuery(api.screens.deviceStatus, { deviceKey });
  const saved = useSyncExternalStore(
    noSubscription,
    () => localStorage.getItem(DEVICE_TOKEN_KEY),
    () => null,
  );
  const [attempt, setAttempt] = useState(0);
  const [registered, setRegistered] = useState(false);
  const displayKey = JSON.stringify(display ?? null);

  // Registers the key, or updates its screen, once per start. Retries while offline.
  useEffect(() => {
    if (registered) return;
    let retry: number | undefined;
    const reported = JSON.parse(displayKey) as typeof display | null;
    register({ deviceKey, display: reported ?? undefined })
      .then(() => setRegistered(true))
      .catch(() => {
        retry = window.setTimeout(() => setAttempt((value) => value + 1), 30_000);
      });
    return () => window.clearTimeout(retry);
  }, [attempt, deviceKey, displayKey, register, registered]);

  useEffect(() => {
    if (!status) return;
    if (status.token) localStorage.setItem(DEVICE_TOKEN_KEY, status.token);
    else localStorage.removeItem(DEVICE_TOKEN_KEY);
  }, [status]);

  const token = status === undefined ? saved : status?.token;
  if (token) return <ScreenPlayer key={token} token={token} device />;
  return (
    <main className="fixed inset-0 cursor-none overflow-hidden bg-black text-white select-none">
      <PairingCode code={status?.code ?? null} />
    </main>
  );
}
