"use client";

import { selectedLocationId } from "@/lib/location-preference";

import { AppPageHeader, PageTitle } from "@/components/app-page-header";

import { useLocationAccess } from "@/components/app-shell";
import { LocationField } from "@/components/location-field";
import { Field, FieldLabel } from "@/components/ui/field";
import type { Id } from "@/convex/_generated/dataModel";
import { setRegistrationLocation, useWasteLocation } from "@/lib/waste-prefs";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo } from "react";
import { useActiveOrganization } from "@/lib/active-organization";

type GoodsReceiptContextValue = {
  locationId: Id<"locations"> | null;
};

const GoodsReceiptContext = createContext<GoodsReceiptContextValue>({
  locationId: null,
});

export function useGoodsReceiptContext() {
  return useContext(GoodsReceiptContext);
}

function HeaderContent({
  controlId,
  locationId,
  locations,
  isLocked,
  lockedName,
  onLocationChange,
}: {
  controlId: string;
  locationId: Id<"locations"> | null;
  locations: Array<{ id: Id<"locations">; name: string }>;
  isLocked: boolean;
  lockedName?: string | null;
  onLocationChange: (value: string) => void;
}) {
  return (
    <div className="grid gap-5 sm:grid-cols-(--grid-cols-page-header) sm:items-center">
      <div className="flex min-w-0 flex-col gap-2">
        <PageTitle>
          Varemodtagelse
        </PageTitle>
      </div>
      <Field>
        <FieldLabel htmlFor={controlId} className="sr-only">Lokation</FieldLabel>
        <LocationField
          id={controlId}
          locations={locations}
          value={locationId}
          locked={isLocked}
          lockedName={lockedName}
          onValueChange={onLocationChange}
        />
      </Field>
    </div>
  );
}

export function GoodsReceiptHeader({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const organization = useActiveOrganization();
  const organizationId = organization.data?.id;
  const storedLocationId = useWasteLocation(organizationId);
  const { locations, isLocked, lockedId, lockedName } = useLocationAccess();
  const storedLocation = locations.find(
    (location) => location.id === storedLocationId,
  );
  const locationId = selectedLocationId({
    locations,
    storedId: storedLocationId,
    lockedId,
    isLocked,
  });

  useEffect(() => {
    if (!organizationId || isLocked || !locations.length) return;
    if (!storedLocation) {
      const fallback = locations[0]?.id ?? null;
      setRegistrationLocation(organizationId, fallback);
    }
  }, [isLocked, locations, organizationId, storedLocation]);

  function selectLocation(value: string) {
    if (!organizationId) return;
    const location = locations.find((item) => item.id === value);
    if (!location) return;
    setRegistrationLocation(organizationId, location.id);
    if (
      pathname !== "/goods-receipts" &&
      pathname !== "/goods-receipts/approvals"
    ) {
      router.push("/goods-receipts", { scroll: false });
    }
  }

  const contextValue = useMemo(() => ({ locationId }), [locationId]);

  const headerProps = {
    locationId,
    locations,
    isLocked,
    lockedName,
    onLocationChange: selectLocation,
  };

  return (
    <GoodsReceiptContext.Provider value={contextValue}>
      <AppPageHeader>
        <HeaderContent controlId="goods-receipt-location" {...headerProps} />
      </AppPageHeader>
      {children}
    </GoodsReceiptContext.Provider>
  );
}
