import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { hasPermission, type PermissionId } from "../auth-permissions";
import { featureLabels, type FeatureId } from "../features";
import { integrationRegistry, type IntegrationId } from "../../integrations/registry";
import {
  getOrganizationSignatureError,
  normalizeOrganizationSignature,
} from "../../convex/lib/organizationSignature";
import {
  defaultOrganizationTheme,
  getOrganizationThemeError,
  normalizeOrganizationTheme,
  type OrganizationTheme,
} from "../../convex/lib/organizationTheme";
import {
  SETTINGS_CATALOG,
  SETTINGS_CATALOG_BY_ID,
  SETTINGS_REFERENCE_OPTIONS,
  isSettingsSectionId,
  suggestSettingsSections,
  type SettingsCategoryId,
  type SettingsSectionDefinition,
  type SettingsSectionId,
} from "./settings-catalog";

export type ConvexClientLike = {
  query: <Query extends FunctionReference<"query">>(
    query: Query,
    args: Query["_args"],
  ) => Promise<FunctionReturnType<Query>>;
  mutation: <Mutation extends FunctionReference<"mutation">>(
    mutation: Mutation,
    args: Mutation["_args"],
  ) => Promise<FunctionReturnType<Mutation>>;
  action: <Action extends FunctionReference<"action">>(
    action: Action,
    args: Action["_args"],
  ) => Promise<FunctionReturnType<Action>>;
};

export type RuntimeAccessSnapshot = {
  organizationId: string;
  role: string;
  permissions: Set<string>;
  locationScope: { all: boolean; ids: Set<string> };
  locations: Array<{ id: string; name: string }>;
  disabledFeatures: Set<FeatureId>;
  nonEntitledFeatures: Set<FeatureId>;
  integrations: {
    workfeed: boolean;
    onlinepos: boolean;
    economic: boolean;
    wolt: boolean;
    gssupply: boolean;
    abcatering: boolean;
    unavailable: Set<IntegrationId>;
  };
};

export type SectionAvailabilityStatus =
  | "available"
  | "feature_disabled"
  | "not_entitled"
  | "integration_disabled"
  | "integration_not_connected"
  | "missing_permission"
  | "requires_all_locations";

export type SectionAvailability = {
  available: boolean;
  canRead: boolean;
  canWrite: boolean;
  status: SectionAvailabilityStatus;
  featureCurrentlyDisabled?: boolean;
  reason?: string;
  actionHint?: string;
};

export type SectionReadResult =
  | {
      ok: true;
      section: SettingsSectionId;
      title: string;
      scope: "organization" | "location";
      locationId?: string;
      availability: SectionAvailability;
      values: Record<string, unknown>;
      options?: Record<string, unknown>;
      notes?: string[];
    }
  | {
      ok: false;
      section: string;
      errorCode: string;
      message: string;
      availability?: SectionAvailability;
      suggestions?: string[];
      availableLocations?: Array<{ id: string; name: string }>;
      actionHint?: string;
    };

export type SectionUpdateResult =
  | {
      ok: true;
      applied: boolean;
      dryRun: boolean;
      section: SettingsSectionId;
      title: string;
      locationId?: string;
      availability: SectionAvailability;
      before: Record<string, unknown>;
      after: Record<string, unknown>;
      warnings?: string[];
    }
  | {
      ok: false;
      applied: false;
      dryRun: boolean;
      section: string;
      errorCode: string;
      message: string;
      availability?: SectionAvailability;
      allowedFields?: string[];
      suggestions?: string[];
      availableLocations?: Array<{ id: string; name: string }>;
      actionHint?: string;
    };

const integrationNames: Record<IntegrationId, string> = Object.fromEntries(
  integrationRegistry.map((item) => [item.id, item.name]),
) as Record<IntegrationId, string>;

export async function loadRuntimeAccess(
  client: ConvexClientLike,
): Promise<RuntimeAccessSnapshot> {
  const [runtime, integrationState] = await Promise.all([
    client.query(api.access.getRuntimeContext, {}),
    client.query(api.integrations.getState, {}),
  ]);
  return {
    organizationId: integrationState.organizationId,
    role: runtime.role,
    permissions: new Set<string>(runtime.permissions),
    locationScope: {
      all: runtime.locationScope.all,
      ids: new Set<string>(runtime.locationScope.ids),
    },
    locations: runtime.locations.map((location) => ({
      id: location.id,
      name: location.name,
    })),
    disabledFeatures: new Set<FeatureId>(runtime.disabledFeatures),
    nonEntitledFeatures: new Set<FeatureId>(runtime.nonEntitledFeatures),
    integrations: {
      workfeed: integrationState.workfeed,
      onlinepos: integrationState.onlinepos,
      economic: integrationState.economic,
      wolt: integrationState.wolt,
      gssupply: integrationState.gssupply,
      abcatering: integrationState.abcatering,
      unavailable: new Set<IntegrationId>(integrationState.unavailable),
    },
  };
}

export type AvailabilityRequirements = {
  title: string;
  feature?: FeatureId;
  integration?: IntegrationId;
  requiredPermissions: readonly PermissionId[];
  /** When set, the caller must hold at least one of these permissions (in addition to requiredPermissions). */
  anyPermissions?: readonly PermissionId[];
  readPermissions?: readonly PermissionId[];
  requiresAllLocations?: boolean;
  /** When true, a disabled feature blocks execution (default false for settings sections). */
  requireEnabledFeature?: boolean;
};

export function evaluateAvailability(
  runtime: RuntimeAccessSnapshot,
  req: AvailabilityRequirements,
): SectionAvailability {
  if (req.feature && runtime.nonEntitledFeatures.has(req.feature)) {
    return {
      available: false,
      canRead: false,
      canWrite: false,
      status: "not_entitled",
      reason: `Funktionen ${featureLabels[req.feature]} er ikke en del af organisationens abonnement.`,
      actionHint:
        "Kontakt platformadministrator for at opgradere abonnementet, hvis funktionen skal bruges.",
    };
  }

  if (req.integration) {
    const name = integrationNames[req.integration];
    if (runtime.integrations.unavailable.has(req.integration)) {
      return {
        available: false,
        canRead: false,
        canWrite: false,
        status: "not_entitled",
        reason: `Integrationen ${name} er ikke en del af organisationens abonnement.`,
        actionHint:
          "Kontakt platformadministrator for at tilkøbe integrationen.",
      };
    }
    if (!runtime.integrations[req.integration]) {
      return {
        available: false,
        canRead: false,
        canWrite: false,
        status: "integration_disabled",
        reason: `Integrationen ${name} er ikke aktiveret i organisationen.`,
        actionHint: `Aktivér '${req.integration}' via sektionen 'integrations' først, og forbind derefter legitimationsoplysninger i Administration → Integrationer.`,
      };
    }
  }

  const hasAllRequired = req.requiredPermissions.every((permission) =>
    hasPermission(runtime.role, runtime.permissions, permission),
  );
  const hasAnyRequired =
    !req.anyPermissions ||
    req.anyPermissions.length === 0 ||
    req.anyPermissions.some((permission) =>
      hasPermission(runtime.role, runtime.permissions, permission),
    );
  const canWrite = hasAllRequired && hasAnyRequired;
  const canRead =
    canWrite ||
    (req.readPermissions !== undefined &&
      req.readPermissions.some((permission) =>
        hasPermission(runtime.role, runtime.permissions, permission),
      ));

  if (!canRead && !canWrite) {
    const reason = !hasAllRequired
      ? `API-nøglen mangler påkrævet rettighed: ${req.requiredPermissions.join(", ")}.`
      : `API-nøglen mangler mindst én påkrævet rettighed: ${(req.anyPermissions ?? []).join(" eller ")}.`;
    return {
      available: false,
      canRead: false,
      canWrite: false,
      status: "missing_permission",
      reason,
      actionHint:
        "En Administrator kan opdatere API-nøglens rettigheder under Administration → API.",
    };
  }

  if (req.requiresAllLocations && !runtime.locationScope.all) {
    return {
      available: false,
      canRead: false,
      canWrite: false,
      status: "requires_all_locations",
      reason: `${req.title} kræver adgang til alle lokationer i organisationen.`,
      actionHint:
        "Opret eller opdatér API-nøglen med adgang til alle lokationer under Administration → API.",
    };
  }

  if (req.feature && runtime.disabledFeatures.has(req.feature)) {
    if (req.requireEnabledFeature) {
      return {
        available: false,
        canRead: false,
        canWrite: false,
        status: "feature_disabled",
        featureCurrentlyDisabled: true,
        reason: `Modulet ${featureLabels[req.feature]} er slået fra i organisationen.`,
        actionHint: `Slå '${req.feature}' til i sektionen 'features' først.`,
      };
    }
    return {
      available: true,
      canRead,
      canWrite,
      status: "feature_disabled",
      featureCurrentlyDisabled: true,
      reason: `Modulet ${featureLabels[req.feature]} er slået fra i organisationen, men indstillingerne kan stadig konfigureres på forhånd.`,
      actionHint: `Slå '${req.feature}' til i sektionen 'features', når modulet skal tages i brug.`,
    };
  }

  return {
    available: true,
    canRead,
    canWrite,
    status: "available",
  };
}

export function evaluateSectionAvailability(
  runtime: RuntimeAccessSnapshot,
  section: SettingsSectionDefinition,
): SectionAvailability {
  return evaluateAvailability(runtime, {
    title: `Sektionen ${section.title}`,
    feature: section.feature,
    integration: section.integration,
    requiredPermissions: section.requiredPermissions,
    readPermissions: section.readPermissions,
    requiresAllLocations: section.requiresAllLocations,
  });
}

export function extractErrorMessage(error: unknown): string {
  if (error instanceof ConvexError) {
    const data = error.data;
    if (typeof data === "string") return data;
    if (
      data &&
      typeof data === "object" &&
      "message" in data &&
      typeof (data as { message?: unknown }).message === "string"
    ) {
      return (data as { message: string }).message;
    }
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return "Ukendt fejl ved behandling af indstillingerne.";
}

function resolveLocation(
  runtime: RuntimeAccessSnapshot,
  locationId: string | undefined,
):
  | { ok: true; locationId: Id<"locations">; locationName: string }
  | {
      ok: false;
      errorCode: string;
      message: string;
      availableLocations: Array<{ id: string; name: string }>;
      actionHint: string;
    } {
  if (!locationId || !locationId.trim()) {
    return {
      ok: false,
      errorCode: "location_required",
      message: "Denne indstilling gælder pr. lokation og kræver et locationId.",
      availableLocations: runtime.locations,
      actionHint:
        "Vælg et locationId fra listen over tilgængelige lokationer, eller spørg brugeren hvilken lokation der skal konfigureres.",
    };
  }
  const match = runtime.locations.find((loc) => loc.id === locationId);
  if (!match) {
    return {
      ok: false,
      errorCode: "location_not_accessible",
      message: `Lokationen '${locationId}' blev ikke fundet eller er uden for API-nøglens lokationsadgang.`,
      availableLocations: runtime.locations,
      actionHint:
        "Brug et gyldigt locationId fra availableLocations.",
    };
  }
  return {
    ok: true,
    locationId: match.id as Id<"locations">,
    locationName: match.name,
  };
}

function unknownSectionError(section: string) {
  const suggestions = suggestSettingsSections(section);
  return {
    ok: false as const,
    section,
    errorCode: "unknown_setting_section",
    message: `Indstillingssektionen '${section}' findes ikke.`,
    suggestions:
      suggestions.length > 0
        ? suggestions
        : SETTINGS_CATALOG.map((item) => item.id),
    actionHint:
      "Kald list_settings for at se alle gyldige indstillingssektioner.",
  };
}

function validateAllowedKeys(
  section: SettingsSectionDefinition,
  changes: Record<string, unknown>,
): string[] {
  const allowed = new Set(section.fields.map((field) => field.name));
  return Object.keys(changes).filter((key) => !allowed.has(key));
}

export async function listSettingsOverview(
  client: ConvexClientLike,
  options?: { category?: SettingsCategoryId; onlyAvailable?: boolean },
) {
  const runtime = await loadRuntimeAccess(client);
  const sections = SETTINGS_CATALOG.filter(
    (section) => !options?.category || section.category === options.category,
  )
    .map((section) => {
      const availability = evaluateSectionAvailability(runtime, section);
      return {
        id: section.id,
        title: section.title,
        category: section.category,
        scope: section.scope,
        summary: section.summary,
        availability,
      };
    })
    .filter((entry) => !options?.onlyAvailable || entry.availability.available);

  return {
    organizationId: runtime.organizationId,
    role: runtime.role,
    hasAllLocationsAccess: runtime.locationScope.all,
    locations: runtime.locations,
    sections,
    operationsHint:
      "Brug `list_operations`, `read_data` og `run_operation` til at administrere produkter, kategorier, enheder, beholdere, lokationer, Count-områder, leverandører, Food safety-kontroller, brugere, roller og integrationer.",
  };
}

export async function getSettingsGuidance(
  client: ConvexClientLike,
  sectionId?: string,
  locationId?: string,
) {
  const runtime = await loadRuntimeAccess(client);
  if (!sectionId) {
    return {
      ok: true as const,
      recommendedWorkflow: [
        "1. Gennemgå tilgængelige sektioner (start med features, schedule, catalog og integrations).",
        "2. Stil brugeren de vigtigste spørgsmål for hver relevant sektion i stedet for at gætte.",
        "3. Kør update_settings eller batch_setup_settings med dryRun: true for at validere og vise en forhåndsvisning.",
        "4. Anvend ændringerne efter brugerens bekræftelse.",
      ],
      sections: SETTINGS_CATALOG.map((section) => ({
        id: section.id,
        title: section.title,
        category: section.category,
        scope: section.scope,
        summary: section.summary,
        availability: evaluateSectionAvailability(runtime, section),
        whenToUse: section.guidance.whenToUse,
      })),
    };
  }

  if (!isSettingsSectionId(sectionId)) {
    return unknownSectionError(sectionId);
  }

  const section = SETTINGS_CATALOG_BY_ID[sectionId];
  const availability = evaluateSectionAvailability(runtime, section);
  let current: Record<string, unknown> | null = null;
  let liveOptions: Record<string, unknown> | undefined;
  let currentNote: string | undefined;

  if (availability.available && availability.canRead) {
    if (section.scope === "location" && !locationId) {
      currentNote =
        "Angiv locationId for også at hente nuværende værdier for en bestemt lokation.";
      liveOptions = { locations: runtime.locations };
    } else {
      const read = await readSettingsSectionWithRuntime(
        client,
        runtime,
        sectionId,
        locationId,
      );
      if (read.ok) {
        current = read.values;
        liveOptions = read.options;
      } else {
        currentNote = read.message;
      }
    }
  }

  return {
    ok: true as const,
    section: section.id,
    title: section.title,
    category: section.category,
    scope: section.scope,
    summary: section.summary,
    availability,
    guidance: section.guidance,
    fields: section.fields,
    currentValues: current,
    ...(liveOptions ? { options: liveOptions } : {}),
    ...(currentNote ? { note: currentNote } : {}),
  };
}

export async function readSettingsSection(
  client: ConvexClientLike,
  sectionId: string,
  locationId?: string,
): Promise<SectionReadResult> {
  if (!isSettingsSectionId(sectionId)) {
    return unknownSectionError(sectionId);
  }
  const runtime = await loadRuntimeAccess(client);
  return await readSettingsSectionWithRuntime(
    client,
    runtime,
    sectionId,
    locationId,
  );
}

async function readSettingsSectionWithRuntime(
  client: ConvexClientLike,
  runtime: RuntimeAccessSnapshot,
  sectionId: SettingsSectionId,
  locationId?: string,
): Promise<SectionReadResult> {
  const section = SETTINGS_CATALOG_BY_ID[sectionId];
  const availability = evaluateSectionAvailability(runtime, section);
  if (!availability.available || !availability.canRead) {
    return {
      ok: false,
      section: sectionId,
      errorCode: availability.status,
      message:
        availability.reason ??
        `Indstillingssektionen '${section.title}' er ikke tilgængelig.`,
      availability,
      actionHint: availability.actionHint,
    };
  }

  try {
    switch (sectionId) {
      case "features": {
        const values: Record<string, boolean> = {};
        const nonEntitled: string[] = [];
        for (const featureId of Object.keys(featureLabels) as FeatureId[]) {
          if (runtime.nonEntitledFeatures.has(featureId)) {
            nonEntitled.push(featureId);
            values[featureId] = false;
          } else {
            values[featureId] = !runtime.disabledFeatures.has(featureId);
          }
        }
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values,
          options: {
            featureLabels,
            nonEntitledFeatures: nonEntitled,
          },
          notes:
            nonEntitled.length > 0
              ? [
                  `Følgende funktioner er ikke inkluderet i abonnementet og kan ikke aktiveres: ${nonEntitled.join(", ")}.`,
                ]
              : undefined,
        };
      }

      case "appearance": {
        const branding = await client.query(api.organization.getBranding, {});
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: {
            ...(branding.theme ?? defaultOrganizationTheme),
            signatureCompany: branding.signature.company,
            signatureWebsite: branding.signature.website,
            signatureSlogan: branding.signature.slogan,
          },
          notes: [
            branding.wideLogoUrl
              ? "Organisationen har et bredt logo uploadet."
              : "Intet bredt logo uploadet. Logoer uploades i Administration → Udseende.",
          ],
        };
      }

      case "sidebar": {
        const sidebar = await client.query(api.navigation.getSettings, {});
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: sidebar,
          options: { validItems: SETTINGS_REFERENCE_OPTIONS.sidebarItems },
        };
      }

      case "schedule": {
        const context = await client.query(api.employees.getContext, {});
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: { timeZone: context.timeZone },
          notes: context.usesDefaultTimeZone
            ? ["Bruger standardtidszonen (ikke eksplicit gemt endnu)."]
            : undefined,
        };
      }

      case "catalog": {
        const settings = await client.query(api.catalog.getSettings, {});
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: settings as Record<string, unknown>,
          options: { productTypes: SETTINGS_REFERENCE_OPTIONS.productTypes },
        };
      }

      case "ordering": {
        const settings = await client.query(api.orderingSettings.getSettings, {});
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: settings as Record<string, unknown>,
        };
      }

      case "transfers": {
        const settings = await client.query(api.transfers.getSettings, {});
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: settings as Record<string, unknown>,
        };
      }

      case "expenses": {
        const settings = await client.query(api.expenses.getSettings, {});
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: {
            to: settings.to,
            cc: settings.cc,
            bcc: settings.bcc,
            categories: settings.categories,
          },
        };
      }

      case "dateLabels": {
        const resolved = resolveLocation(runtime, locationId);
        if (!resolved.ok) {
          return { ...resolved, section: sectionId, availability };
        }
        const settings = await client.query(api.dateLabels.getSettings, {
          locationId: resolved.locationId,
        });
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          locationId: resolved.locationId,
          availability,
          values: {
            mode: settings.mode,
            categoryIds: settings.categoryIds,
            productIds: settings.productIds,
            excludedProductIds: settings.excludedProductIds,
            includeTime: settings.includeTime,
          },
          options: {
            locationName: resolved.locationName,
            updatedAt: settings.updatedAt,
            categories: settings.categories,
          },
        };
      }

      case "count": {
        const settings = await client.query(api.count.getCountSettings, {});
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: settings as Record<string, unknown>,
        };
      }

      case "countSalesSource": {
        const resolved = resolveLocation(runtime, locationId);
        if (!resolved.ok) {
          return { ...resolved, section: sectionId, availability };
        }
        const result = await client.query(api.countSales.getSettings, {});
        const loc = result.locations.find(
          (entry) => entry.id === resolved.locationId,
        );
        if (!loc) {
          return {
            ok: false,
            section: sectionId,
            errorCode: "location_not_found",
            message: `Lokationen '${resolved.locationId}' blev ikke fundet i Count-salgskilder.`,
            availableLocations: runtime.locations,
            availability,
          };
        }
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          locationId: resolved.locationId,
          availability,
          values: {
            salesSource: loc.savedSource ?? loc.effectiveSource,
          },
          options: {
            locationName: loc.name,
            savedSource: loc.savedSource,
            effectiveSource: loc.effectiveSource,
            onlinePosConnected: loc.onlinePosConnected,
            woltConnected: loc.woltConnected,
            stockSyncEnabled: loc.stockSyncEnabled,
          },
          notes: loc.stockSyncEnabled
            ? [
                "OnlinePOS-lagersynkronisering er aktiv på denne lokation, så Count er låst til 'onlinePos'.",
              ]
            : undefined,
        };
      }

      case "goodsReceipts": {
        const settings = await client.query(api.goodsReceipts.getSettings, {});
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: settings as Record<string, unknown>,
        };
      }

      case "waste": {
        const settings = await client.query(api.waste.getSettings, {});
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: settings as Record<string, unknown>,
        };
      }

      case "foodSafety": {
        const settings = await client.query(
          api.foodSafetyTemplates.getSettings,
          {},
        );
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: settings as Record<string, unknown>,
          options: {
            validPages: SETTINGS_REFERENCE_OPTIONS.foodSafetyPages,
          },
        };
      }

      case "staffFood": {
        const settings = await client.query(api.staffFood.getSettings, {});
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: {
            afterShiftMinutes: settings.afterShiftMinutes,
            wholeDay: settings.wholeDay,
          },
          options: {
            timeZone: settings.timeZone,
            tierCount: settings.tiers.length,
          },
        };
      }

      case "kiosk": {
        const [settings, dashboardOptions] = await Promise.all([
          client.query(api.kiosk.getAdminSettings, {}),
          client.query(api.kiosk.listDashboardOptions, {}),
        ]);
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: settings
            ? {
                enabledPages: settings.enabledPages,
                homePage: settings.homePage,
                inactivitySeconds: settings.inactivitySeconds,
                allowLeavingStartOfDay: settings.allowLeavingStartOfDay,
                pinFeatures: settings.pinFeatures,
                dashboards: settings.dashboards ?? [],
              }
            : {
                enabledPages: [],
                homePage: "",
                inactivitySeconds: null,
                allowLeavingStartOfDay: false,
                pinFeatures: [],
                dashboards: [],
              },
          options: {
            configured: settings !== null,
            availablePages: SETTINGS_REFERENCE_OPTIONS.kioskPages,
            availableDashboards: dashboardOptions,
          },
        };
      }

      case "feedback": {
        const settings = await client.query(api.feedback.getSettings, {});
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: {
            enabled: settings.enabled,
            destination: settings.destination,
            email: settings.email,
            linearTeamId: settings.linearTeamId,
            linearTeamName: settings.linearTeamName,
            linearKeyConfigured: settings.linearKeyConfigured,
            notionDatabaseId: settings.notionDatabaseId,
            notionDatabaseName: settings.notionDatabaseName,
            notionTokenConfigured: settings.notionTokenConfigured,
            notionProject: settings.notionProject,
          },
          notes: [
            "Hemmelige nøgler (Linear API-nøgle og Notion-token) håndteres aldrig via MCP. Indtast dem under Administration → Feedback (/administration/feedback).",
          ],
        };
      }

      case "manager": {
        const settings = await client.query(api.locationTargets.getSettings, {});
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: settings as Record<string, unknown>,
          options: {
            targetableMetrics: SETTINGS_REFERENCE_OPTIONS.targetableMetrics,
          },
        };
      }

      case "integrations": {
        const values: Record<string, boolean> = {
          workfeed: runtime.integrations.workfeed,
          onlinepos: runtime.integrations.onlinepos,
          economic: runtime.integrations.economic,
          wolt: runtime.integrations.wolt,
          gssupply: runtime.integrations.gssupply,
          abcatering: runtime.integrations.abcatering,
        };
        const unavailable = [...runtime.integrations.unavailable];
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values,
          options: {
            integrations: SETTINGS_REFERENCE_OPTIONS.integrations,
            unavailableIntegrations: unavailable,
          },
          notes:
            unavailable.length > 0
              ? [
                  `Følgende integrationer er ikke inkluderet i abonnementet: ${unavailable.join(", ")}.`,
                ]
              : undefined,
        };
      }

      case "integration.onlinepos": {
        const base = await client.query(api.onlinePos.getSettings, {});
        if (!base.connected) {
          const notConnected: SectionAvailability = {
            available: false,
            canRead: false,
            canWrite: false,
            status: "integration_not_connected",
            reason: "OnlinePOS er aktiveret, men ikke forbundet med legitimationsoplysninger endnu.",
            actionHint:
              "Forbind OnlinePOS i Administration → Integrationer før disse indstillinger kan ændres.",
          };
          return {
            ok: false,
            section: sectionId,
            errorCode: "integration_not_connected",
            message: notConnected.reason!,
            availability: notConnected,
            actionHint: notConnected.actionHint,
          };
        }
        const [stock, history, channels] = await Promise.all([
          client.query(api.onlinePosStock.getSettings, {}),
          client.query(api.onlinePosSync.getSalesHistory, {}),
          client.query(api.integrations.onlinepos.channels.getSalesChannels, {}),
        ]);
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: {
            stockSyncEnabled: stock.enabled,
            refundsToWaste: stock.refundsToWaste,
            salesRetentionDays: history.retentionDays,
            onlinePaymentTypes: channels.onlinePaymentTypes,
          },
          options: {
            observedPaymentTypes: channels.paymentTypes,
            locations: stock.locations,
          },
        };
      }

      case "integration.economic": {
        const settings = await client.query(api.economic.getSettings, {});
        if (!settings.connection) {
          const notConnected: SectionAvailability = {
            available: false,
            canRead: false,
            canWrite: false,
            status: "integration_not_connected",
            reason: "e-conomic er aktiveret, men ikke forbundet med legitimationsoplysninger endnu.",
            actionHint:
              "Forbind e-conomic i Administration → Integrationer først.",
          };
          return {
            ok: false,
            section: sectionId,
            errorCode: "integration_not_connected",
            message: notConnected.reason!,
            availability: notConnected,
            actionHint: notConnected.actionHint,
          };
        }
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: {
            journalNumber: settings.connection.journalNumber,
            bankAccountNumber: settings.connection.bankAccountNumber,
          },
          options: {
            agreementNumber: settings.connection.agreementNumber,
            companyName: settings.connection.companyName,
            currency: settings.connection.currency,
          },
        };
      }

      case "cashForecast": {
        const current = await client.query(api.cashForecast.getSettings, {});
        if (!current.connected) {
          const notConnected: SectionAvailability = {
            available: false,
            canRead: false,
            canWrite: false,
            status: "integration_not_connected",
            reason: "e-conomic er aktiveret, men ikke forbundet med legitimationsoplysninger endnu.",
            actionHint:
              "Forbind e-conomic i Administration → Integrationer først.",
          };
          return {
            ok: false,
            section: sectionId,
            errorCode: "integration_not_connected",
            message: notConnected.reason!,
            availability: notConnected,
            actionHint: notConnected.actionHint,
          };
        }
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: current.settings,
          options: { ...current.options, currency: current.currency },
          notes: ["Banksaldoen indtastes under Økonomi (/finance) og kan ikke ændres via MCP."],
        };
      }

      case "integration.abcatering": {
        const settings = await client.query(
          api.integrations.abcatering.api.getSettings,
          {},
        );
        if (!settings.connection) {
          const notConnected: SectionAvailability = {
            available: false,
            canRead: false,
            canWrite: false,
            status: "integration_not_connected",
            reason: "AB Catering er aktiveret, men ikke forbundet med legitimationsoplysninger endnu.",
            actionHint:
              "Forbind AB Catering i Administration → Integrationer først.",
          };
          return {
            ok: false,
            section: sectionId,
            errorCode: "integration_not_connected",
            message: notConnected.reason!,
            availability: notConnected,
            actionHint: notConnected.actionHint,
          };
        }
        return {
          ok: true,
          section: sectionId,
          title: section.title,
          scope: section.scope,
          availability,
          values: {
            sendOrders: settings.connection.sendOrders,
          },
          options: {
            customerNo: settings.connection.customerNo,
            customerName: settings.connection.customerName,
            department: settings.connection.department,
            supplierName: settings.connection.supplierName,
          },
        };
      }
    }
  } catch (error) {
    return {
      ok: false,
      section: sectionId,
      errorCode: "read_failed",
      message: extractErrorMessage(error),
      availability,
    };
  }
}

export async function updateSettingsSection(
  client: ConvexClientLike,
  input: {
    section: string;
    changes: Record<string, unknown>;
    locationId?: string;
    dryRun?: boolean;
  },
): Promise<SectionUpdateResult> {
  const dryRun = input.dryRun === true;
  if (!isSettingsSectionId(input.section)) {
    return { ...unknownSectionError(input.section), applied: false, dryRun };
  }

  const section = SETTINGS_CATALOG_BY_ID[input.section];
  if (
    !input.changes ||
    typeof input.changes !== "object" ||
    Array.isArray(input.changes) ||
    Object.keys(input.changes).length === 0
  ) {
    return {
      ok: false,
      applied: false,
      dryRun,
      section: input.section,
      errorCode: "empty_changes",
      message: "Angiv mindst ét indstillingsfelt i changes.",
      allowedFields: section.fields.map((field) => field.name),
    };
  }

  const unknownKeys = validateAllowedKeys(section, input.changes);
  if (unknownKeys.length > 0) {
    return {
      ok: false,
      applied: false,
      dryRun,
      section: input.section,
      errorCode: "unknown_fields",
      message: `Ukendte indstillingsfelter for '${section.id}': ${unknownKeys.join(", ")}.`,
      allowedFields: section.fields.map((field) => field.name),
      actionHint:
        "Kald guide_settings for at se præcise feltnavne, typer og begrænsninger.",
    };
  }

  const runtime = await loadRuntimeAccess(client);
  return await updateSettingsSectionWithRuntime(
    client,
    runtime,
    input.section,
    input.changes,
    input.locationId,
    dryRun,
  );
}

async function updateSettingsSectionWithRuntime(
  client: ConvexClientLike,
  runtime: RuntimeAccessSnapshot,
  sectionId: SettingsSectionId,
  changes: Record<string, unknown>,
  locationId: string | undefined,
  dryRun: boolean,
): Promise<SectionUpdateResult> {
  const section = SETTINGS_CATALOG_BY_ID[sectionId];
  const availability = evaluateSectionAvailability(runtime, section);

  if (!availability.available || !availability.canWrite) {
    return {
      ok: false,
      applied: false,
      dryRun,
      section: sectionId,
      errorCode: !availability.available
        ? availability.status
        : "missing_permission",
      message: !availability.available
        ? availability.reason ?? `Sektionen '${section.title}' er ikke tilgængelig.`
        : `API-nøglen kan læse '${section.title}', men mangler skriverettighed: ${section.requiredPermissions.join(", ")}.`,
      availability,
      actionHint: availability.actionHint,
    };
  }

  const currentRead = await readSettingsSectionWithRuntime(
    client,
    runtime,
    sectionId,
    locationId,
  );
  if (!currentRead.ok) {
    return {
      ok: false,
      applied: false,
      dryRun,
      section: sectionId,
      errorCode: currentRead.errorCode,
      message: currentRead.message,
      availability: currentRead.availability,
      availableLocations: currentRead.availableLocations,
      actionHint: currentRead.actionHint,
    };
  }

  const before = currentRead.values;
  const warnings: string[] = [];
  if (availability.featureCurrentlyDisabled) {
    warnings.push(
      availability.reason ??
        "Modulet er i øjeblikket slået fra i organisationen.",
    );
  }

  try {
    switch (sectionId) {
      case "features": {
        const updates: Array<{ feature: FeatureId; enabled: boolean }> = [];
        for (const [key, value] of Object.entries(changes)) {
          const feature = key as FeatureId;
          if (typeof value !== "boolean") {
            return {
              ok: false,
              applied: false,
              dryRun,
              section: sectionId,
              errorCode: "invalid_field_type",
              message: `Feltet '${key}' skal være true eller false.`,
              availability,
            };
          }
          if (value && runtime.nonEntitledFeatures.has(feature)) {
            return {
              ok: false,
              applied: false,
              dryRun,
              section: sectionId,
              errorCode: "feature_not_entitled",
              message: `Funktionen ${featureLabels[feature]} (${feature}) er ikke en del af organisationens abonnement og kan ikke aktiveres.`,
              availability,
              actionHint:
                "Udelad denne funktion, eller opgradér organisationens abonnement.",
            };
          }
          updates.push({ feature, enabled: value });
        }
        const proposed = { ...before, ...changes };
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: proposed,
            warnings: warnings.length ? warnings : undefined,
          };
        }
        for (const update of updates) {
          await client.mutation(api.features.setEnabled, update);
        }
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: proposed,
          warnings: warnings.length ? warnings : undefined,
        };
      }

      case "appearance": {
        const merged = { ...before, ...changes } as Record<string, unknown>;
        const mode = merged.mode === "custom" ? "custom" : "automatic";
        const theme: OrganizationTheme =
          mode === "automatic"
            ? {
                mode: "automatic",
                primary: String(merged.primary ?? defaultOrganizationTheme.primary),
                foreground: String(
                  merged.foreground ?? defaultOrganizationTheme.foreground,
                ),
                background: String(
                  merged.background ?? defaultOrganizationTheme.background,
                ),
              }
            : {
                mode: "custom",
                primary: String(merged.primary ?? ""),
                primaryForeground: String(merged.primaryForeground ?? ""),
                foreground: String(merged.foreground ?? ""),
                background: String(merged.background ?? ""),
                surface: String(merged.surface ?? ""),
                muted: String(merged.muted ?? ""),
                mutedForeground: String(merged.mutedForeground ?? ""),
                accent: String(merged.accent ?? ""),
                border: String(merged.border ?? ""),
              };
        const signatureKeys = ["signatureCompany", "signatureWebsite", "signatureSlogan"];
        const wrongType = signatureKeys.find(
          (key) => key in changes && typeof changes[key] !== "string",
        );
        if (wrongType) {
          return {
            ok: false,
            applied: false,
            dryRun,
            section: sectionId,
            errorCode: "invalid_field_type",
            message: `Feltet '${wrongType}' skal være tekst.`,
            availability,
          };
        }
        const signature = normalizeOrganizationSignature({
          company: String(merged.signatureCompany ?? ""),
          website: String(merged.signatureWebsite ?? ""),
          slogan: String(merged.signatureSlogan ?? ""),
        });
        const after = {
          ...theme,
          signatureCompany: signature.company,
          signatureWebsite: signature.website,
          signatureSlogan: signature.slogan,
        };
        const changesTheme = Object.keys(changes).some((key) => !signatureKeys.includes(key));
        const changesSignature = Object.keys(changes).some((key) => signatureKeys.includes(key));
        // Two mutations save this section, so check both parts before saving either.
        const problem =
          (changesTheme && getOrganizationThemeError(normalizeOrganizationTheme(theme))) ||
          (changesSignature && getOrganizationSignatureError(signature));
        if (problem) throw new Error(problem);
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after,
            warnings: warnings.length ? warnings : undefined,
          };
        }
        if (changesTheme) await client.mutation(api.organization.setTheme, { theme });
        if (changesSignature) {
          await client.mutation(api.organization.setSignature, signature);
        }
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after,
          warnings: warnings.length ? warnings : undefined,
        };
      }

      case "sidebar": {
        const proposed = {
          itemOrder: changes.itemOrder ?? before.itemOrder,
          hiddenItems: changes.hiddenItems ?? before.hiddenItems,
        } as Required<FunctionArgs<typeof api.navigation.saveOrder>>;
        if (
          (changes.itemOrder === undefined && changes.hiddenItems === undefined) ||
          !Array.isArray(proposed.itemOrder) ||
          !Array.isArray(proposed.hiddenItems)
        ) {
          return {
            ok: false,
            applied: false,
            dryRun,
            section: sectionId,
            errorCode: "invalid_field_type",
            message: 
              "Angiv itemOrder som en liste over alle sidemenupunkter, hiddenItems som en liste over de skjulte, eller begge.",
            availability,
          };
        }
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: proposed,
          };
        }
        await client.mutation(api.navigation.saveOrder, proposed);
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: proposed,
        };
      }

      case "schedule": {
        if (typeof changes.timeZone !== "string" || !changes.timeZone.trim()) {
          return {
            ok: false,
            applied: false,
            dryRun,
            section: sectionId,
            errorCode: "invalid_field_type",
            message: "timeZone skal være et gyldigt IANA-tidszonenavn.",
            availability,
          };
        }
        const proposed = { timeZone: changes.timeZone.trim() };
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: proposed,
            warnings: warnings.length ? warnings : undefined,
          };
        }
        await client.mutation(api.employees.setTimeZone, proposed);
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: proposed,
          warnings: warnings.length ? warnings : undefined,
        };
      }

      case "catalog": {
        const proposed = { ...before, ...changes };
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: proposed,
          };
        }
        await client.mutation(
          api.catalog.setSettings,
          changes as Parameters<
            typeof client.mutation<typeof api.catalog.setSettings>
          >[1],
        );
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: proposed,
        };
      }

      case "ordering": {
        const merged = { ...before, ...changes } as Parameters<
          typeof client.mutation<typeof api.orderingSettings.setSettings>
        >[1];
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: merged as Record<string, unknown>,
            warnings: warnings.length ? warnings : undefined,
          };
        }
        await client.mutation(api.orderingSettings.setSettings, merged);
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: merged as Record<string, unknown>,
          warnings: warnings.length ? warnings : undefined,
        };
      }

      case "transfers": {
        const merged = { ...before, ...changes } as { maxFutureDays: number };
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: merged,
            warnings: warnings.length ? warnings : undefined,
          };
        }
        await client.mutation(api.transfers.setSettings, merged);
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: merged,
          warnings: warnings.length ? warnings : undefined,
        };
      }

      case "expenses": {
        const merged = { ...before, ...changes } as {
          to: string[];
          cc: string[];
          bcc: string[];
          categories: Array<{ id: string; label: string; enabled: boolean }>;
        };
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: merged,
            warnings: warnings.length ? warnings : undefined,
          };
        }
        await client.mutation(api.expenses.setSettings, {
          expectedOrganizationId: runtime.organizationId,
          to: merged.to,
          cc: merged.cc,
          bcc: merged.bcc,
          categories: merged.categories,
        });
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: merged,
          warnings: warnings.length ? warnings : undefined,
        };
      }

      case "dateLabels": {
        const merged = { ...before, ...changes } as {
          mode: "all" | "selected";
          categoryIds: Id<"categories">[];
          productIds: Id<"products">[];
          excludedProductIds: Id<"products">[];
          includeTime: boolean;
        };
        const expectedUpdatedAt =
          (currentRead.options?.updatedAt as number | null | undefined) ?? null;
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            locationId: currentRead.locationId,
            availability,
            before,
            after: merged,
            warnings: warnings.length ? warnings : undefined,
          };
        }
        await client.mutation(api.dateLabels.saveSettings, {
          locationId: currentRead.locationId as Id<"locations">,
          mode: merged.mode,
          categoryIds: merged.categoryIds,
          productIds: merged.productIds,
          excludedProductIds: merged.excludedProductIds,
          includeTime: merged.includeTime,
          expectedUpdatedAt,
        });
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          locationId: currentRead.locationId,
          availability,
          before,
          after: merged,
          warnings: warnings.length ? warnings : undefined,
        };
      }

      case "count": {
        const merged = { ...before, ...changes } as Parameters<
          typeof client.mutation<typeof api.count.setCountSettings>
        >[1];
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: merged as Record<string, unknown>,
            warnings: warnings.length ? warnings : undefined,
          };
        }
        await client.mutation(api.count.setCountSettings, merged);
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: merged as Record<string, unknown>,
          warnings: warnings.length ? warnings : undefined,
        };
      }

      case "countSalesSource": {
        const salesSource = changes.salesSource as
          | "onlinePos"
          | "wolt"
          | "combined";
        const proposed = { salesSource };
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            locationId: currentRead.locationId,
            availability,
            before,
            after: proposed,
            warnings: warnings.length ? warnings : undefined,
          };
        }
        await client.mutation(api.countSales.setSource, {
          locationId: currentRead.locationId as Id<"locations">,
          salesSource,
        });
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          locationId: currentRead.locationId,
          availability,
          before,
          after: proposed,
          warnings: warnings.length ? warnings : undefined,
        };
      }

      case "goodsReceipts": {
        const merged = { ...before, ...changes } as {
          transferDeliveryNotePhotoEnabled: boolean;
        };
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: merged,
            warnings: warnings.length ? warnings : undefined,
          };
        }
        await client.mutation(api.goodsReceipts.setSettings, merged);
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: merged,
          warnings: warnings.length ? warnings : undefined,
        };
      }

      case "waste": {
        const merged = { ...before, ...changes } as Parameters<
          typeof client.mutation<typeof api.waste.setSettings>
        >[1];
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: merged as Record<string, unknown>,
            warnings: warnings.length ? warnings : undefined,
          };
        }
        await client.mutation(api.waste.setSettings, merged);
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: merged as Record<string, unknown>,
          warnings: warnings.length ? warnings : undefined,
        };
      }

      case "foodSafety": {
        const merged = { ...before, ...changes } as Parameters<
          typeof client.mutation<typeof api.foodSafetyTemplates.saveSettings>
        >[1];
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: merged as Record<string, unknown>,
            warnings: warnings.length ? warnings : undefined,
          };
        }
        await client.mutation(api.foodSafetyTemplates.saveSettings, {
          lateSubmissionDays: merged.lateSubmissionDays,
          requireSecondPersonApproval: merged.requireSecondPersonApproval,
          blockDuringCount: merged.blockDuringCount,
          hiddenPages: merged.hiddenPages,
        });
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: merged as Record<string, unknown>,
          warnings: warnings.length ? warnings : undefined,
        };
      }

      case "staffFood": {
        const merged = { ...before, ...changes } as {
          afterShiftMinutes: number;
          wholeDay: boolean;
        };
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: merged,
            warnings: warnings.length ? warnings : undefined,
          };
        }
        await client.mutation(api.staffFood.setAvailability, {
          afterShiftMinutes: merged.afterShiftMinutes,
          wholeDay: merged.wholeDay,
        });
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: merged,
          warnings: warnings.length ? warnings : undefined,
        };
      }

      case "kiosk": {
        const merged = { ...before, ...changes } as Parameters<
          typeof client.mutation<typeof api.kiosk.saveSettings>
        >[1];
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: merged as Record<string, unknown>,
          };
        }
        await client.mutation(api.kiosk.saveSettings, {
          enabledPages: merged.enabledPages,
          homePage: merged.homePage,
          inactivitySeconds: merged.inactivitySeconds,
          allowLeavingStartOfDay: merged.allowLeavingStartOfDay,
          pinFeatures: merged.pinFeatures,
          ...(merged.dashboards && merged.dashboards.length > 0
            ? { dashboards: merged.dashboards }
            : {}),
        });
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: merged as Record<string, unknown>,
        };
      }

      case "feedback": {
        const merged = { ...before, ...changes } as Record<string, unknown>;
        const proposedSafe = {
          enabled: Boolean(merged.enabled),
          destination: merged.destination as "email" | "linear" | "notion",
          email: (merged.email as string | null) ?? null,
          linearTeamId: (merged.linearTeamId as string | null) ?? null,
          linearTeamName: (merged.linearTeamName as string | null) ?? null,
          notionDatabaseId: (merged.notionDatabaseId as string | null) ?? null,
          notionDatabaseName:
            (merged.notionDatabaseName as string | null) ?? null,
        };
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: proposedSafe,
          };
        }
        await client.mutation(api.feedback.saveSettings, {
          enabled: proposedSafe.enabled,
          destination: proposedSafe.destination,
          ...(typeof merged.email === "string" ? { email: merged.email } : {}),
          ...(typeof merged.linearTeamId === "string"
            ? { linearTeamId: merged.linearTeamId }
            : {}),
          ...(typeof merged.linearTeamName === "string"
            ? { linearTeamName: merged.linearTeamName }
            : {}),
          ...(typeof merged.notionDatabaseId === "string"
            ? { notionDatabaseId: merged.notionDatabaseId }
            : {}),
          ...(typeof merged.notionDatabaseName === "string"
            ? { notionDatabaseName: merged.notionDatabaseName }
            : {}),
        });
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: proposedSafe,
        };
      }

      case "manager": {
        const targetMetricIds = changes.targetMetricIds as Parameters<
          typeof client.mutation<typeof api.locationTargets.saveSettings>
        >[1]["targetMetricIds"];
        const proposed = { targetMetricIds };
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: proposed,
            warnings: warnings.length ? warnings : undefined,
          };
        }
        await client.mutation(api.locationTargets.saveSettings, {
          targetMetricIds,
        });
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: proposed,
          warnings: warnings.length ? warnings : undefined,
        };
      }

      case "integrations": {
        const updates: Array<{ integration: IntegrationId; enabled: boolean }> =
          [];
        for (const [key, value] of Object.entries(changes)) {
          const integration = key as IntegrationId;
          if (typeof value !== "boolean") {
            return {
              ok: false,
              applied: false,
              dryRun,
              section: sectionId,
              errorCode: "invalid_field_type",
              message: `Feltet '${key}' skal være true eller false.`,
              availability,
            };
          }
          if (value && runtime.integrations.unavailable.has(integration)) {
            return {
              ok: false,
              applied: false,
              dryRun,
              section: sectionId,
              errorCode: "integration_not_entitled",
              message: `Integrationen ${integrationNames[integration]} (${integration}) er ikke en del af organisationens abonnement.`,
              availability,
            };
          }
          updates.push({ integration, enabled: value });
        }
        const proposed = { ...before, ...changes };
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: proposed,
          };
        }
        for (const update of updates) {
          await client.mutation(api.integrations.setEnabled, {
            integration: update.integration,
            enabled: update.enabled,
            expectedOrganizationId: runtime.organizationId,
          });
        }
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: proposed,
        };
      }

      case "integration.onlinepos": {
        const proposed = { ...before, ...changes };
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: proposed,
          };
        }
        if (typeof changes.stockSyncEnabled === "boolean") {
          await client.mutation(api.onlinePosStock.setEnabled, {
            enabled: changes.stockSyncEnabled,
            syncSinceLastCount: Boolean(changes.syncSinceLastCount),
            ...(typeof changes.refundsToWaste === "boolean"
              ? { refundsToWaste: changes.refundsToWaste }
              : {}),
          });
        } else if (typeof changes.refundsToWaste === "boolean") {
          await client.mutation(api.onlinePosStock.setRefundsToWaste, {
            enabled: changes.refundsToWaste,
          });
        }
        if (typeof changes.salesRetentionDays === "number") {
          await client.mutation(api.onlinePosSync.setSalesRetentionDays, {
            days: changes.salesRetentionDays,
          });
        }
        if (Array.isArray(changes.onlinePaymentTypes)) {
          await client.mutation(
            api.integrations.onlinepos.channels.setOnlinePaymentTypes,
            { paymentTypes: changes.onlinePaymentTypes as string[] },
          );
        }
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: proposed,
        };
      }

      case "integration.economic": {
        const merged = { ...before, ...changes } as {
          journalNumber: number | null;
          bankAccountNumber: number;
        };
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: merged,
          };
        }
        await client.mutation(api.economic.saveOptions, {
          expectedOrganizationId: runtime.organizationId,
          journalNumber: merged.journalNumber,
          bankAccountNumber: merged.bankAccountNumber,
        });
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: merged,
        };
      }

      case "cashForecast": {
        const merged = { ...before, ...changes };
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: merged,
            warnings: ["Værdierne kontrolleres først, når ændringen gemmes."],
          };
        }
        await client.mutation(api.cashForecast.saveSettings, {
          expectedOrganizationId: runtime.organizationId,
          changes: changes as FunctionArgs<typeof api.cashForecast.saveSettings>["changes"],
        });
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: merged,
        };
      }

      case "integration.abcatering": {
        const merged = { ...before, ...changes } as { sendOrders: boolean };
        if (dryRun) {
          return {
            ok: true,
            applied: false,
            dryRun: true,
            section: sectionId,
            title: section.title,
            availability,
            before,
            after: merged,
          };
        }
        await client.mutation(api.integrations.abcatering.api.setSendOrders, {
          sendOrders: merged.sendOrders,
        });
        return {
          ok: true,
          applied: true,
          dryRun: false,
          section: sectionId,
          title: section.title,
          availability,
          before,
          after: merged,
        };
      }
    }
  } catch (error) {
    return {
      ok: false,
      applied: false,
      dryRun,
      section: sectionId,
      errorCode: "update_failed",
      message: extractErrorMessage(error),
      availability,
      actionHint:
        "Kald guide_settings for at kontrollere krav og begrænsninger for denne sektion.",
    };
  }
}

export async function batchSetupSettings(
  client: ConvexClientLike,
  input: {
    updates: Array<{
      section: string;
      changes: Record<string, unknown>;
      locationId?: string;
    }>;
    dryRun?: boolean;
  },
) {
  const dryRun = input.dryRun === true;
  const results: SectionUpdateResult[] = [];
  for (const item of input.updates) {
    // Reload runtime on each step when applying (e.g. if features or integrations were just toggled).
    const result = await updateSettingsSection(client, {
      section: item.section,
      changes: item.changes,
      locationId: item.locationId,
      dryRun,
    });
    results.push(result);
  }
  const succeeded = results.filter((entry) => entry.ok).length;
  const failed = results.length - succeeded;
  return {
    dryRun,
    summary: {
      total: results.length,
      succeeded,
      failed,
    },
    results,
  };
}

export async function listReferenceOptions(
  client: ConvexClientLike,
  kind?: string,
) {
  const runtime = await loadRuntimeAccess(client);
  const all = {
    locations: runtime.locations,
    ...SETTINGS_REFERENCE_OPTIONS,
  };
  if (!kind) return { ok: true as const, options: all };
  if (!(kind in all)) {
    return {
      ok: false as const,
      errorCode: "unknown_reference_kind",
      message: `Ukendt opslagstype '${kind}'.`,
      validKinds: Object.keys(all),
    };
  }
  return {
    ok: true as const,
    kind,
    values: all[kind as keyof typeof all],
  };
}
