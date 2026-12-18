"use client";

import { useEffect, useSyncExternalStore } from "react";
import { SCREEN_TOKEN_KEY, ScreenPairing } from "@/components/screens/screen-pairing";

const noSubscription = () => () => {};

// The address a box opens on boot: its saved screen, or a pairing code.
export function ScreenStart() {
  // null while rendering on the server, "" when nothing is saved.
  const token = useSyncExternalStore(
    noSubscription,
    () => localStorage.getItem(SCREEN_TOKEN_KEY) ?? "",
    () => null,
  );

  useEffect(() => {
    if (token) window.location.replace(`/screen/${token}`);
  }, [token]);

  return (
    <main className="fixed inset-0 cursor-none overflow-hidden bg-black text-white select-none">
      {token === "" ? <ScreenPairing /> : null}
    </main>
  );
}
