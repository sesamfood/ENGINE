"use client";

import { useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";

// The box remembers its link here, so /screen opens it after a restart.
export const SCREEN_TOKEN_KEY = "screen-token";

// Shows a code until an administrator attaches this box to a screen.
export function ScreenPairing() {
  const start = useMutation(api.screens.startPairing);
  const [deviceKey, setDeviceKey] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const status = useQuery(api.screens.pairingStatus, deviceKey ? { deviceKey } : "skip");

  // Get a code, and a new one when the old one expires.
  useEffect(() => {
    if (deviceKey !== null && status !== null) return;
    let cancelled = false;
    let retry: number | undefined;
    start({})
      .then((result) => {
        if (!cancelled) setDeviceKey(result.deviceKey);
      })
      .catch(() => {
        if (!cancelled) retry = window.setTimeout(() => setAttempt((value) => value + 1), 30_000);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(retry);
    };
  }, [attempt, deviceKey, start, status]);

  const token = status?.token;
  useEffect(() => {
    if (!token) return;
    localStorage.setItem(SCREEN_TOKEN_KEY, token);
    window.location.replace(`/screen/${token}`);
  }, [token]);

  return <PairingCode code={status?.code ?? null} />;
}

export function PairingCode({ code }: { code: string | null }) {
  return (
    <div className="grid size-full place-items-center p-8 text-center">
      <div className="flex flex-col items-center gap-6">
        <p className="text-2xl text-white/70">Forbind skærmen</p>
        <p className="font-mono text-8xl font-semibold tracking-widest">{code ?? "······"}</p>
        <p className="max-w-xl text-xl text-white/70">
          Gå til Administration › Skærme, vælg Ny skærm, og indtast koden.
        </p>
      </div>
    </div>
  );
}
