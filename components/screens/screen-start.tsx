"use client";

import { useEffect, useSyncExternalStore } from "react";
import { ScreenDevice } from "@/components/screens/screen-device";
import { SCREEN_TOKEN_KEY, ScreenPairing } from "@/components/screens/screen-pairing";

const noSubscription = () => () => {};

// The address a box opens on boot. A box that passes its own key is attached by the server.
export function ScreenStart({
  deviceKey,
  display,
}: {
  deviceKey?: string;
  display?: { name: string; modes: string[] };
}) {
  return deviceKey ? <ScreenDevice deviceKey={deviceKey} display={display} /> : <SavedScreen />;
}

// Without a key: the screen this browser saved, or a pairing code.
function SavedScreen() {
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
