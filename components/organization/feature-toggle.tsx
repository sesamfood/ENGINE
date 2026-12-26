"use client";

import { useMutation } from "convex/react";
import { startTransition, useOptimistic } from "react";
import { toast } from "sonner";
import { useAccess, usePermission } from "@/components/app-shell";
import { SettingsSwitchField } from "@/components/organization/settings-switch-field";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldDescription, FieldGroup } from "@/components/ui/field";
import { FormCardSkeleton } from "@/components/page-skeletons";
import { api } from "@/convex/_generated/api";
import { authClient } from "@/lib/auth-client";
import { featureLabels, type FeatureId } from "@/lib/features";
import { getUserErrorMessage } from "@/lib/user-errors";

export function FeatureToggle({ feature }: { feature: FeatureId }) {
  const { data: session } = authClient.useSession();
  return (
    <FeatureToggleControl
      key={`${session?.session.activeOrganizationId}:${session?.user.id}:${feature}`}
      feature={feature}
    />
  );
}

function FeatureToggleControl({ feature }: { feature: FeatureId }) {
  const access = useAccess();
  const canManage = usePermission("organization.settings");
  const setEnabled = useMutation(api.features.setEnabled);
  const [pending, setPending] = useOptimistic<boolean | null>(null);

  if (!access) return <FormCardSkeleton fields={1} className="max-w-3xl" />;

  const label = featureLabels[feature];
  const enabled = pending ?? !access.disabledFeatures.includes(feature);
  const entitled = !access.nonEntitledFeatures.includes(feature);

  function changeEnabled(nextEnabled: boolean) {
    if (!canManage || pending !== null) return;
    startTransition(async () => {
      setPending(nextEnabled);
      try {
        await setEnabled({ feature, enabled: nextEnabled });
        toast.success(`${label} er slået ${nextEnabled ? "til" : "fra"}`);
      } catch (error) {
        toast.error(
          getUserErrorMessage(error, "Indstillingen kunne ikke gemmes. Prøv igen."),
        );
      }
    });
  }

  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle>Aktivering</CardTitle>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <SettingsSwitchField
            label={label}
            checked={enabled}
            disabled={!canManage || !entitled}
            onCheckedChange={changeEnabled}
            help={{
              label: `aktivering af ${label}`,
              content:
                "Gælder hele organisationen. Når funktionen er slået fra, skjules den i sidemenuen og kan ikke bruges. Indstillinger og data bevares.",
            }}
            description={
              !entitled ? (
                <FieldDescription>
                  Funktionen er ikke en del af jeres abonnement.
                </FieldDescription>
              ) : !canManage ? (
                <FieldDescription>
                  Kontakt en administrator for at ændre indstillingen.
                </FieldDescription>
              ) : undefined
            }
          />
        </FieldGroup>
      </CardContent>
    </Card>
  );
}
