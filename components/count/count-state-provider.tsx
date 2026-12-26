"use client";

import type { FunctionReturnType } from "convex/server";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { usePathname } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  useKiosk,
  useLocationAccess,
  usePermission,
} from "@/components/app-shell";
import { setCountLocation, useCountLocation } from "@/lib/count-prefs";
import { selectedLocationId } from "@/lib/location-preference";
import { useLastDefined } from "@/lib/use-last-defined";
import { useActiveOrganization } from "@/lib/active-organization";

type CountState = FunctionReturnType<typeof api.count.getCountState>;
type LocationOption = { id: Id<"locations">; name: string };

type CountStateContextValue = {
  organizationId: string | undefined;
  locations: LocationOption[];
  isLocked: boolean;
  lockedId: Id<"locations"> | null;
  lockedName: string | null | undefined;
  locationId: Id<"locations"> | null;
  canRegister: boolean;
  state: CountState | undefined;
};

const CountStateContext = createContext<CountStateContextValue | null>(null);

function minuteTimestamp() {
  return Math.floor(Date.now() / 60_000) * 60_000;
}

// The minute last asked for. Opening Count again within the time its answer is
// kept shows that answer while the current one loads.
let lastQueryNow = 0;
const ANSWER_KEPT_MS = 2 * 60_000;

function firstQueryNow() {
  const now = minuteTimestamp();
  return now - lastQueryNow < ANSWER_KEPT_MS ? lastQueryNow : now;
}

export function CountStateProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const organization = useActiveOrganization();
  const organizationId = organization.data?.id;
  const storedLocationId = useCountLocation(organizationId);
  const { locations, isLocked, lockedId, lockedName } = useLocationAccess();
  const kiosk = useKiosk();
  const canRegister =
    usePermission("count.register") ||
    Boolean(
      kiosk?.kioskModeEnabled &&
      kiosk.settings?.enabledPages.includes("count.register"),
    );
  const locationId = selectedLocationId({
    locations,
    storedId: storedLocationId,
    lockedId,
    isLocked,
  });

  useEffect(() => {
    if (!organizationId || isLocked) return;
    const valid = locations.some(
      (location) => location.id === storedLocationId,
    );
    if (!valid) {
      setCountLocation(organizationId, locations[0]?.id ?? null);
    }
  }, [isLocked, locations, organizationId, storedLocationId]);

  const [queryNow, setQueryNow] = useState(firstQueryNow);

  useEffect(() => {
    if (pathname !== "/count") return;
    const timeout = window.setTimeout(() => setQueryNow(minuteTimestamp()), 0);
    return () => window.clearTimeout(timeout);
  }, [locationId, pathname]);

  useEffect(() => {
    lastQueryNow = queryNow;
  }, [queryNow]);

  const queriedState = useQuery(
    api.count.getCountState,
    canRegister && pathname === "/count" && locationId
      ? { locationId, now: queryNow }
      : "skip",
  );
  const state = useLastDefined(queriedState, locationId);

  useEffect(() => {
    const nextTransitionAt = state?.nextTransitionAt;
    if (
      pathname !== "/count" ||
      nextTransitionAt === null ||
      nextTransitionAt === undefined
    ) {
      return;
    }
    // Safari pauses timers while the iPad sleeps and resumes them with their remaining
    // delay, so one long timeout fires hours late. Poll the clock instead.
    const check = () => {
      if (Date.now() >= nextTransitionAt) setQueryNow(minuteTimestamp());
    };
    const interval = window.setInterval(check, 30_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", check);
    };
  }, [pathname, state?.nextTransitionAt]);

  const contextValue = useMemo(
    () => ({
      organizationId,
      locations,
      isLocked,
      lockedId,
      lockedName,
      locationId,
      canRegister,
      state,
    }),
    [
      canRegister,
      isLocked,
      locationId,
      locations,
      lockedId,
      lockedName,
      organizationId,
      state,
    ],
  );

  return (
    <CountStateContext.Provider value={contextValue}>
      {children}
    </CountStateContext.Provider>
  );
}

export function useCountState() {
  const context = useContext(CountStateContext);
  if (!context) {
    throw new Error("CountStateProvider mangler");
  }
  return context;
}
