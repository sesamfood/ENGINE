import type { FunctionReference } from "convex/server";
import { z } from "zod";
import { api } from "../../convex/_generated/api";
import { allergens, type AllergenId } from "../allergens";
import type { PermissionId } from "../auth-permissions";
import { dashboardDatasets } from "../dashboard/datasets";
import {
  rangePresets,
  visualizationIds,
  type CustomMetricDatasetId,
} from "../dashboard/types";
import {
  addDays,
  DEFAULT_TIME_ZONE,
  inclusiveDateRangeDays,
  zonedStart,
} from "../date";
import { expiryUnits, type Expiry } from "../expiry";
import type { FeatureId } from "../features";
import { kioskDestinations, type KioskDestinationId } from "../kiosk";
import { kioskDayTaskIcons } from "../kiosk-day";
import type { IntegrationId } from "../../integrations/registry";
import type { RuntimeAccessSnapshot } from "./settings-service";

export const OPERATION_GROUPS = [
  "products",
  "categories",
  "units",
  "containers",
  "modifiers",
  "locations",
  "count",
  "ordering",
  "prepPlan",
  "transfers",
  "goodsReceipts",
  "waste",
  "invoices",
  "expenses",
  "foodSafety",
  "staffFood",
  "employees",
  "dashboard",
  "kiosk",
  "screens",
  "organization",
  "users",
  "integrations.onlinepos",
  "integrations.workfeed",
  "integrations.wolt",
  "integrations.economic",
  "integrations.suppliers",
] as const;

export type OperationGroupId = (typeof OPERATION_GROUPS)[number];

export type OperationDefinition = {
  id: string;
  group: OperationGroupId;
  title: string;
  description: string;
  convexKind: "query" | "mutation" | "action";
  effect: "read" | "write";
  ref:
    | FunctionReference<"query">
    | FunctionReference<"mutation">
    | FunctionReference<"action">;
  convexRefName: string;
  inputSchema: z.ZodObject<z.ZodRawShape>;
  buildArgs?: (
    input: Record<string, unknown>,
    runtime: RuntimeAccessSnapshot,
  ) => Record<string, unknown>;
  requiredPermissions: readonly PermissionId[];
  /** When set, caller must hold at least one of these permissions (in addition to requiredPermissions). */
  anyPermissions?: readonly PermissionId[];
  feature?: FeatureId;
  integration?: IntegrationId;
  requiresAllLocations?: boolean;
  destructive?: boolean;
  destructiveWarning?: string;
};

export type ExcludedOperation = {
  ref: string;
  category: "api_keys" | "secrets" | "out_of_scope";
  title: string;
  pagePath: string;
  instruction: string;
  reason: string;
};

const idStr = z.string().min(1);
const emptySchema = z.object({}).strict();
const paginationFields = {
  cursor: z
    .string()
    .nullable()
    .optional()
    .describe("Pagineringscursor fra forrige svar (continueCursor), eller null for første side."),
  numItems: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Antal elementer pr. side (1–100, standard 50)."),
};

const allergenIds = allergens.map((item) => item.id) as [
  AllergenId,
  ...AllergenId[],
];
const expiryUnitValues = expiryUnits.map((item) => item.value) as [
  Expiry["unit"],
  ...Expiry["unit"][],
];
const kioskDestinationIds = kioskDestinations.map((item) => item.id) as [
  KioskDestinationId,
  ...KioskDestinationId[],
];
const customMetricDatasetIds = Object.keys(dashboardDatasets) as [
  CustomMetricDatasetId,
  ...CustomMetricDatasetId[],
];

function withPagination(input: Record<string, unknown>) {
  const { cursor, numItems, ...rest } = input;
  return {
    ...rest,
    paginationOpts: {
      cursor: (cursor as string | null | undefined) ?? null,
      numItems: (numItems as number | undefined) ?? 50,
    },
  };
}

function validTimeZone(value: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const timeZoneField = z
  .string()
  .refine(validTimeZone, "Ukendt tidszone")
  .default(DEFAULT_TIME_ZONE)
  .describe("IANA-tidszone, som datoerne læses i (standard Europe/Copenhagen).");

/** Strict input with an inclusive fromDate–toDate period of at most `maxDays` days. */
function dateRangeSchema<Fields extends z.ZodRawShape>(
  maxDays: number,
  fields: Fields,
) {
  return z
    .object({
      fromDate: z.iso.date().describe("Første dag i perioden (YYYY-MM-DD)."),
      toDate: z.iso
        .date()
        .describe(`Sidste dag i perioden, inklusive (YYYY-MM-DD). Højst ${maxDays} dage i alt.`),
      ...fields,
    })
    .strict()
    .refine(
      (input) => {
        const { fromDate, toDate } = input as { fromDate: string; toDate: string };
        const days = inclusiveDateRangeDays(fromDate, toDate);
        return days >= 1 && days <= maxDays;
      },
      `Perioden skal være mellem 1 og ${maxDays} dage`,
    );
}

/** Turns fromDate/toDate/timeZone into inclusive epoch-ms bounds. */
function withTimeRange(input: Record<string, unknown>) {
  const { fromDate, toDate, timeZone, ...rest } = input;
  const zone = (timeZone as string | undefined) ?? DEFAULT_TIME_ZONE;
  return {
    ...rest,
    startAt: zonedStart(fromDate as string, zone),
    endAt: zonedStart(addDays(toDate as string, 1), zone) - 1,
  };
}

function withDateKeys(input: Record<string, unknown>) {
  const { fromDate, toDate, ...rest } = input;
  return { ...rest, fromDateKey: fromDate, toDateKey: toDate };
}

function withNow(input: Record<string, unknown>) {
  return { ...input, now: Date.now() };
}

const optionalLocationField = idStr
  .optional()
  .describe("Lokations-ID (hentes med list_reference_options, kind 'locations'). Udelad for alle lokationer, API-nøglen har adgang til.");
const locationField = idStr.describe(
  "Lokations-ID (hentes med list_reference_options, kind 'locations').",
);
const foodSafetyControlTypes = [
  "temperature",
  "cleaning",
  "receiving",
  "shelfLife",
  "hygiene",
  "pest",
  "other",
] as const;

const categoryRefSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("existing"), id: idStr }).strict(),
  z.object({ kind: z.literal("new"), name: z.string().min(1) }).strict(),
]);

const unitRefSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("existing"), id: idStr }).strict(),
  z.object({ kind: z.literal("new"), name: z.string().min(1) }).strict(),
]);

const productUnitInputSchema = z
  .object({
    unit: unitRefSchema,
    factorToDefault: z.number().positive(),
    containerId: idStr.nullable().optional(),
    isDefault: z.boolean(),
  })
  .strict();

const ingredientInputSchema = z
  .object({
    productId: idStr,
    quantity: z.number().positive(),
    unitId: idStr,
    removable: z.boolean().optional(),
    packaging: z.boolean().optional(),
    salesChannel: z.enum(["all", "online", "store"]).optional(),
  })
  .strict();

const recipeYieldSchema = z
  .object({
    quantity: z.number().positive(),
    unit: unitRefSchema,
  })
  .strict()
  .nullable()
  .optional();

const addableIngredientSchema = z
  .object({
    productId: idStr,
    quantity: z.number().positive().optional(),
    unitId: idStr.optional(),
  })
  .strict();

const expirySchema = z
  .object({
    value: z.number().int().positive().describe("Holdbarhedens antal i den valgte enhed."),
    unit: z
      .enum(expiryUnitValues)
      .describe("Holdbarhedsenhed: hours (timer), days (dage) eller months (måneder)."),
  })
  .strict()
  .nullable()
  .optional()
  .describe("Standard holdbarhed til datomærkning (eller null for ingen).");

const productTypeSchema = z
  .enum(["dry", "wet", "piece"])
  .describe("Produkttype: dry (tørvare/vægt), wet (væske/volumen) eller piece (styk).");

const productWriteFields = {
  name: z.string().min(1).describe("Produktnavn."),
  categories: z
    .array(categoryRefSchema)
    .describe("Kategorier (brug ID fra categories.list eller opret ny med kind='new')."),
  units: z
    .array(productUnitInputSchema)
    .describe("Produktets enheder (brug ID fra units.list eller kind='new'). Mindst én skal have isDefault=true."),
  ingredients: z
    .array(ingredientInputSchema)
    .describe("Opskriftens ingredienser (productId fra products.list, unitId fra units.list)."),
  recipeYield: recipeYieldSchema.describe("Batchstørrelsen: hvor meget ingredienserne giver (mængde og enhed), eller null for én standardenhed."),
  addableIngredients: z
    .array(addableIngredientSchema)
    .optional()
    .describe("Ingredienser som kan tilvælges på produktet (productId fra products.list)."),
  maxTemperatureCelsius: z
    .number()
    .nullable()
    .optional()
    .describe("Maksimumtemperatur i °C til varemodtagelse og Food safety (eller null)."),
  prepLeadTimeHours: z
    .number()
    .nullable()
    .optional()
    .describe("Forberedelsestid i timer til prepplan (eller null)."),
  prepMethod: z.string().nullable().optional().describe("Udfaset: brug prepSteps. Teksten vises kun som ét trin, når produktet ikke har trin."),
  prepSteps: z
    .array(
      z
        .object({
          description: z.string().max(5000).describe("Hvad der skal gøres i trinnet. Må kun være tom, hvis trinnet har en video."),
          minutes: z
            .number()
            .int()
            .min(1)
            .max(1440)
            .nullable()
            .describe("Tid i hele minutter for en hel batch (recipeYield), ikke for den bestilte mængde, eller null."),
          videoStorageId: idStr
            .nullable()
            .describe("Storage-ID for trinnets video fra products.get, eller null. Nye videoer uploades i Prepplan eller på produktsiden."),
        })
        .strict(),
    )
    .max(50)
    .optional()
    .describe("Produktets trin i Prepplan i rækkefølge. Erstatter alle trin. Udelad for at beholde dem. Send ikke videoUrl med fra products.get."),
  prepCutoffPercent: z
    .number()
    .nullable()
    .optional()
    .describe("Afskæringsprocent for prepplan (eller null)."),
  expiry: expirySchema,
  salesPrice: z
    .number()
    .int()
    .nonnegative()
    .nullable()
    .optional()
    .describe("Salgspris i mindste valutaenhed (fx øre: 4900 = 49,00 kr.), eller null."),
  costPrice: z
    .number()
    .int()
    .nonnegative()
    .nullable()
    .optional()
    .describe("Kostpris pr. standardenhed ekskl. moms i mindste valutaenhed (fx øre: 2500 = 25,00 kr.), eller null."),
  allergens: z
    .array(z.enum(allergenIds))
    .optional()
    .describe("Produktets egne EU-allergener."),
  productType: productTypeSchema.optional(),
};

const forecastProfileSchema = z
  .union([
    z
      .object({
        latitude: z.number().describe("Breddegrad for lokationen."),
        longitude: z.number().describe("Længdegrad for lokationen."),
        countryCode: z.string().min(2).describe("ISO 3166-1 alpha-2 landekode (fx 'DK')."),
        subdivisionCode: z.string().optional().describe("Valgfri regionskode (fx 'DK-84')."),
        addressLabel: z.string().optional().describe("Læsbar adresseetiket."),
      })
      .strict(),
    z
      .object({
        source: z.literal("google"),
        countryCode: z.string().optional().describe("Valgfri ISO-landekode (fx 'DK')."),
        subdivisionCode: z.string().optional().describe("Valgfri regionskode."),
      })
      .strict(),
  ])
  .describe("Prognoseprofil til vejr- og helligdagsdata: enten eksplicitte koordinater eller source='google'.");

const locationUpdateFields = {
  locationId: idStr.describe("Lokations-ID (hentes med locations.list)."),
  marketId: idStr.nullable().describe("Markeds-ID (hentes med organization.listMarkets) eller null."),
  legalEntityId: idStr
    .nullable()
    .describe("Juridisk enheds-ID (hentes med organization.listLegalEntities) eller null."),
  operatorId: idStr.nullable().describe("Operatør-ID (hentes med organization.listOperators) eller null."),
  ownershipType: z
    .enum(["owned", "franchise", "jointVenture", "license"])
    .nullable()
    .describe("Ejerskabstype (owned, franchise, jointVenture, license) eller null."),
  conceptVersion: z.string().nullable().describe("Konceptversion eller null."),
  openedAt: z
    .number()
    .nullable()
    .describe("Åbningsdato som Unix-tidsstempel i millisekunder, eller null."),
  currency: z.string().nullable().describe("Valutakode (fx 'DKK') eller null."),
  timeZone: z.string().nullable().describe("IANA-tidszone (fx 'Europe/Copenhagen') eller null."),
  status: z
    .enum(["planned", "open", "temporarilyClosed", "closed"])
    .nullable()
    .describe("Lokationsstatus (planned, open, temporarilyClosed, closed) eller null."),
  hiddenFromDashboards: z.boolean().optional().describe("Skjul lokationen fra dashboards."),
  forecastProfile: forecastProfileSchema.nullable().optional(),
};

const foodSafetyControlTypeSchema = z
  .enum([
    "temperature",
    "cleaning",
    "receiving",
    "shelfLife",
    "hygiene",
    "pest",
    "other",
  ])
  .describe("Kontroltype i Food safety.");

const foodSafetyScheduleSchema = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("daily") }).strict(),
    z
      .object({
        type: z.literal("weekly"),
        weekdays: z
          .array(z.number().int().min(0).max(6))
          .min(1)
          .max(7)
          .describe("Ugedage: 0 = søndag, 1 = mandag, ..., 6 = lørdag."),
      })
      .strict(),
    z
      .object({
        type: z.literal("monthly"),
        days: z
          .array(z.number().int().min(0).max(28))
          .min(1)
          .max(29)
          .describe("Dage i måneden: 1–28 eller 0 for sidste dag i måneden."),
      })
      .strict(),
    z
      .object({
        type: z.literal("interval"),
        intervalDays: z.number().int().min(1).describe("Antal dage mellem hver kontrol."),
        anchorDate: z.string().min(1).describe("Startdato i formatet YYYY-MM-DD."),
      })
      .strict(),
  ])
  .describe("Tidsplan for hvornår kontrollen skal udføres.");

const foodSafetyFieldSchema = z
  .discriminatedUnion("type", [
    z
      .object({
        key: z.string().min(1),
        label: z.string().min(1),
        type: z.literal("number"),
        required: z.boolean(),
        unit: z.string().optional(),
        min: z.number().optional(),
        max: z.number().optional(),
        decimals: z.number().int().optional(),
      })
      .strict(),
    z
      .object({
        key: z.string().min(1),
        label: z.string().min(1),
        type: z.literal("checkbox"),
        required: z.boolean(),
        mustBeChecked: z.boolean(),
      })
      .strict(),
    z
      .object({
        key: z.string().min(1),
        label: z.string().min(1),
        type: z.literal("choice"),
        required: z.boolean(),
        options: z.array(
          z
            .object({
              value: z.string().min(1),
              label: z.string().min(1),
              compliant: z.boolean(),
            })
            .strict(),
        ),
      })
      .strict(),
    z
      .object({
        key: z.string().min(1),
        label: z.string().min(1),
        type: z.literal("text"),
        required: z.boolean(),
        maxLength: z.number().int().positive().optional(),
      })
      .strict(),
    z
      .object({
        key: z.string().min(1),
        label: z.string().min(1),
        type: z.literal("attachment"),
        required: z.boolean(),
        maxFiles: z.number().int().positive(),
      })
      .strict(),
  ])
  .describe("Felt i Food safety-kontrolskabelon.");

const foodSafetyTemplateFields = {
  name: z.string().min(1).describe("Skabelonens navn."),
  description: z.string().describe("Kort beskrivelse af kontrollen."),
  instructions: z.string().optional().describe("Udførlig vejledning til medarbejderne."),
  imageStorageId: idStr.nullable().optional().describe("Storage-ID for vejledningsbillede eller null."),
  videoStorageId: idStr.nullable().optional().describe("Storage-ID for vejledningsvideo eller null."),
  controlType: foodSafetyControlTypeSchema,
  productTemperaturesEnabled: z.boolean().optional(),
  toolProductIds: z
    .array(idStr)
    .optional()
    .describe("Produkt-ID'er på udstyr/redskaber (hentes med products.list)."),
  schedule: foodSafetyScheduleSchema,
  startMinuteOfDay: z
    .number()
    .int()
    .min(0)
    .max(1439)
    .optional()
    .describe("Starttidspunkt i minutter fra midnat (0–1439, fx 480 = 08:00)."),
  dueMinuteOfDay: z
    .number()
    .int()
    .min(0)
    .max(1439)
    .optional()
    .describe("Frist i minutter fra midnat (0–1439, fx 1320 = 22:00)."),
  fields: z.array(foodSafetyFieldSchema).describe("Kontrolfelter der skal udfyldes."),
  allLocations: z.boolean().describe("True hvis kontrollen gælder alle lokationer."),
  locationIds: z
    .array(idStr)
    .describe("Lokations-ID'er når allLocations=false (hentes med locations.list)."),
  responsibleRole: z.string().optional().describe("Ansvarlig rollenøgle (fx 'manager' eller brugerdefineret rolle)."),
};

const supplierForecastFields = {
  coverageDays: z
    .number()
    .int()
    .min(1)
    .max(28)
    .describe("Dækningsdage til bestillingsprognose (heltal 1–28)."),
  bufferPercent: z
    .number()
    .int()
    .min(0)
    .max(100)
    .describe("Sikkerhedsbuffer i procent til bestillingsprognose (heltal 0–100)."),
};

const customMetricFilterSchema = z
  .object({
    field: z.string().min(1),
    op: z.enum(["in", "notIn"]),
    values: z.array(z.string()),
  })
  .strict();

const customMetricQuerySpecSchema = z
  .object({
    dataset: z.enum(customMetricDatasetIds).describe("Datasæt der forespørges i."),
    measure: z.string().min(1).describe("Målingens ID inden for det valgte datasæt."),
    filters: z.array(customMetricFilterSchema),
  })
  .strict();

const customMetricDimensionFilterSchema = z
  .object({
    op: z.enum(["in", "notIn"]),
    values: z.array(z.string()),
    namePatterns: z.array(z.string()).optional(),
  })
  .strict();

const customMetricBucketSchema = z.enum(["day", "week", "month"]);

const customMetricSpecSchema = z
  .discriminatedUnion("kind", [
    z
      .object({
        kind: z.literal("single"),
        query: customMetricQuerySpecSchema,
        dimension: z.string().optional(),
        dimensionFilter: customMetricDimensionFilterSchema.optional(),
        bucket: customMetricBucketSchema,
        limit: z.number().int().positive().optional(),
      })
      .strict(),
    z
      .object({
        kind: z.literal("ratio"),
        numerator: customMetricQuerySpecSchema,
        denominator: customMetricQuerySpecSchema,
        dimension: z.string().optional(),
        dimensionFilter: customMetricDimensionFilterSchema.optional(),
        bucket: customMetricBucketSchema,
        limit: z.number().int().positive().optional(),
      })
      .strict(),
  ])
  .describe("Specifikation for tilpasset dashboard-måling (single eller ratio).");

const dashboardScopeSchema = z
  .object({
    mode: z.enum(["aggregate", "compare"]).describe("aggregate (samlet) eller compare (sammenlign)."),
    locationIds: z
      .array(idStr)
      .nullable()
      .describe("Valgte lokations-ID'er (hentes med locations.list) eller null for alle."),
    level: z
      .enum(["organization", "market", "operator", "location"])
      .optional()
      .describe("Niveau for lokationsvalg."),
    parentId: z.string().optional().describe("Markeds- eller operatør-ID ved filtrering på niveau."),
  })
  .strict();

const dashboardRangeSchema = z
  .object({
    preset: z.enum(rangePresets).describe("Foruddefineret periode eller 'custom'."),
    from: z.string().optional().describe("Fra-dato i formatet YYYY-MM-DD (ved preset='custom')."),
    to: z.string().optional().describe("Til-dato i formatet YYYY-MM-DD (ved preset='custom')."),
  })
  .strict();

const kioskDayTaskSchema = z
  .object({
    title: z.string().min(1).describe("Opgavens titel (maks. 200 tegn)."),
    description: z.string().optional().describe("Valgfri uddybning (maks. 1000 tegn)."),
    icon: z.enum(kioskDayTaskIcons).optional().describe("Ikonnavn til opgaven."),
    link: z
      .enum(kioskDestinationIds)
      .optional()
      .describe("Kioskside opgaven linker til (hent gyldige med kiosk.getDayTaskLinkablePages)."),
    kind: z
      .literal("cashReport")
      .optional()
      .describe("Sæt til 'cashReport' for kasserapport-opgaven (kun i endOfDay, højst én)."),
  })
  .strict();

const ingredientOnlinePosMappingSchema = z
  .object({
    ingredientProductId: idStr.describe("Ingrediensens produkt-ID (hentes med products.list)."),
    onlinePosProductId: z
      .number()
      .int()
      .positive()
      .describe("OnlinePOS-produktets numeriske ID (hentes med onlinepos.listProducts)."),
  })
  .strict();

export const OPERATIONS: readonly OperationDefinition[] = [
  // ── Products ──────────────────────────────────────────────────────────────
  {
    id: "products.list",
    group: "products",
    title: "Hent produkter (pagineret)",
    description: "Henter en pagineret liste over produkter med filter på status, kategori, søgetekst og sortering.",
    convexKind: "query",
    effect: "read",
    ref: api.catalog.listProducts,
    convexRefName: "api.catalog.listProducts",
    inputSchema: z
      .object({
        status: z.enum(["active", "archived"]).default("active"),
        categoryId: idStr.optional(),
        search: z.string().default(""),
        sort: z.enum(["name", "nameDesc", "created", "updated"]).optional(),
        ...paginationFields,
      })
      .strict(),
    buildArgs: withPagination,
    requiredPermissions: [],
  },
  {
    id: "products.listActivePage",
    group: "products",
    title: "Hent aktive produkter (pagineret)",
    description: "Henter aktive produkter sidevis til valg i opskrifter og tilpasninger.",
    convexKind: "query",
    effect: "read",
    ref: api.catalog.listActiveProductsPage,
    convexRefName: "api.catalog.listActiveProductsPage",
    inputSchema: z.object(paginationFields).strict(),
    buildArgs: withPagination,
    requiredPermissions: [],
  },
  {
    id: "products.listActiveSearchPage",
    group: "products",
    title: "Hent søgbare aktive produkter (pagineret)",
    description: "Henter aktive produktvalgmuligheder sidevis (bruges bl.a. ved produktkobling).",
    convexKind: "query",
    effect: "read",
    ref: api.catalog.listActiveProductSearchOptionsPage,
    convexRefName: "api.catalog.listActiveProductSearchOptionsPage",
    inputSchema: z.object(paginationFields).strict(),
    buildArgs: withPagination,
    requiredPermissions: [],
  },
  {
    id: "products.get",
    group: "products",
    title: "Hent produktdetaljer",
    description: "Henter fulde oplysninger om ét produkt inkl. enheder, kategorier og ingredienser.",
    convexKind: "query",
    effect: "read",
    ref: api.catalog.getProduct,
    convexRefName: "api.catalog.getProduct",
    inputSchema: z.object({ productId: idStr }).strict(),
    requiredPermissions: [],
  },
  {
    id: "products.formOptions",
    group: "products",
    title: "Hent formularvalg til produkter",
    description: "Henter kategorier, enheder, beholdere og katalogindstillinger til oprettelse/redigering af produkter.",
    convexKind: "query",
    effect: "read",
    ref: api.catalog.listFormOptions,
    convexRefName: "api.catalog.listFormOptions",
    inputSchema: emptySchema,
    requiredPermissions: [],
  },
  {
    id: "products.usages",
    group: "products",
    title: "Hent produktets anvendelser",
    description: "Viser hvilke opskrifter, menuer og koblinger der bruger et produkt.",
    convexKind: "query",
    effect: "read",
    ref: api.catalog.listProductUsages,
    convexRefName: "api.catalog.listProductUsages",
    inputSchema: z.object({ productId: idStr }).strict(),
    requiredPermissions: [],
  },
  {
    id: "products.export",
    group: "products",
    title: "Eksportér produkter (pagineret)",
    description: "Henter eksportrækker for produkter sidevis.",
    convexKind: "query",
    effect: "read",
    ref: api.catalog.exportProducts,
    convexRefName: "api.catalog.exportProducts",
    inputSchema: z.object(paginationFields).strict(),
    buildArgs: withPagination,
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "products.listUnitMigration",
    group: "products",
    title: "Hent produkter til enhedsmigrering",
    description: "Henter produkter som mangler migrering til standardenhedssystemet.",
    convexKind: "query",
    effect: "read",
    ref: api.catalog.listUnitMigration,
    convexRefName: "api.catalog.listUnitMigration",
    inputSchema: emptySchema,
    requiredPermissions: [],
  },
  {
    id: "products.create",
    group: "products",
    title: "Opret produkt",
    description: "Opretter et nyt produkt med kategorier, enheder og eventuelle ingredienser.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.createProduct,
    convexRefName: "api.catalog.createProduct",
    inputSchema: z.object(productWriteFields).strict(),
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "products.update",
    group: "products",
    title: "Opdatér produkt",
    description: "Erstatter alle produktets felter. Læs altid produktet først med products.get og send hele det opdaterede objekt.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.updateProduct,
    convexRefName: "api.catalog.updateProduct",
    inputSchema: z
      .object({
        productId: idStr,
        ...productWriteFields,
        unconvertedStock: z.enum(["keep", "reset"]).optional(),
      })
      .strict(),
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "products.archive",
    group: "products",
    title: "Arkivér produkt",
    description: "Arkiverer et produkt, så det skjules i daglig drift men bevarer historik.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.archiveProduct,
    convexRefName: "api.catalog.archiveProduct",
    inputSchema: z.object({ productId: idStr }).strict(),
    requiredPermissions: ["catalog.manage"],
    destructive: true,
    destructiveWarning: "Produktet arkiveres og kan ikke vælges i daglige arbejdsgange før det gendannes.",
  },
  {
    id: "products.restore",
    group: "products",
    title: "Gendan produkt",
    description: "Gendanner et arkiveret produkt til aktiv status.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.restoreProduct,
    convexRefName: "api.catalog.restoreProduct",
    inputSchema: z.object({ productId: idStr }).strict(),
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "products.delete",
    group: "products",
    title: "Slet produkt",
    description: "Sletter et produkt permanent (kun muligt hvis det ikke har blokerende historik).",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.deleteProduct,
    convexRefName: "api.catalog.deleteProduct",
    inputSchema: z.object({ productId: idStr }).strict(),
    requiredPermissions: ["catalog.manage"],
    destructive: true,
    destructiveWarning: "Produktet slettes permanent og kan ikke gendannes.",
  },
  {
    id: "products.bulkUpdateCategory",
    group: "products",
    title: "Skift kategori på flere produkter",
    description: "Tilføjer eller flytter en liste af produkter til en valgt kategori.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.bulkUpdateProductCategory,
    convexRefName: "api.catalog.bulkUpdateProductCategory",
    inputSchema: z
      .object({
        productIds: z.array(idStr).min(1),
        categoryId: idStr,
      })
      .strict(),
    requiredPermissions: ["catalog.manage"],
    destructive: true,
    destructiveWarning: "Ændrer kategori på alle valgte produkter samlet.",
  },
  {
    id: "products.addUnit",
    group: "products",
    title: "Tilføj enhed til produkt",
    description: "Tilføjer en ny enhed og omregningsfaktor til et eksisterende produkt.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.addProductUnit,
    convexRefName: "api.catalog.addProductUnit",
    inputSchema: z
      .object({
        productId: idStr,
        unit: unitRefSchema,
        factorToDefault: z.number().positive(),
      })
      .strict(),
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "products.migrateUnit",
    group: "products",
    title: "Migrér produktenhed",
    description: "Migrerer et produkt til en produkttype og omregningsfaktor til standardenheden.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.migrateProductUnit,
    convexRefName: "api.catalog.migrateProductUnit",
    inputSchema: z
      .object({
        productId: idStr,
        productType: productTypeSchema,
        factorToStandard: z.number().positive(),
      })
      .strict(),
    requiredPermissions: ["catalog.manage"],
    destructive: true,
    destructiveWarning:
      "Migrerer produktet permanent til den valgte produkttype og omregner enheder og lager til standardenheden. Kan ikke fortrydes.",
  },
  {
    id: "products.importRow",
    group: "products",
    title: "Importér produktrække",
    description: "Importerer eller overskriver ét produkt fra en importrække.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.importProduct,
    convexRefName: "api.catalog.importProduct",
    inputSchema: z
      .object({
        name: z.string().min(1),
        categories: z.array(z.string()),
        units: z
          .array(
            z
              .object({
                name: z.string().min(1).describe("Enhedsnavn (fx 'kg', 'g', 'stk')."),
                factorToDefault: z.number().positive().describe("Omregningsfaktor til standardenheden."),
                isDefault: z.boolean().describe("True hvis enheden er produktets standardenhed."),
              })
              .strict(),
          )
          .describe("Produktets enheder til import."),
        overwrite: z.boolean().describe("True for at overskrive et eksisterende produkt med samme navn."),
        maxTemperatureCelsius: z.number().nullable().optional().describe("Maksimumtemperatur i °C eller null."),
        typeConversion: z
          .number()
          .positive()
          .optional()
          .describe("Omregningsfaktor hvis produktet skifter produkttype (1 nuværende standardenhed = X nye)."),
      })
      .strict(),
    requiredPermissions: ["catalog.manage"],
    destructive: true,
    destructiveWarning:
      "Med overwrite=true overskrives eksisterende produktets kategorier, enheder og temperaturgrænse fuldstændigt.",
  },
  {
    id: "products.importIngredients",
    group: "products",
    title: "Importér ingredienser til produkt",
    description: "Importerer ingredienser og tilvalgsingredienser til et eksisterende produkt.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.importProductIngredients,
    convexRefName: "api.catalog.importProductIngredients",
    inputSchema: z
      .object({
        productId: idStr.describe("Produkt-ID (hentes med products.list)."),
        ingredients: z
          .array(
            z
              .object({
                productId: idStr.describe("Ingrediensens produkt-ID (hentes med products.list)."),
                quantity: z.number().positive().describe("Mængde i angivet enhed."),
                unitName: z.string().min(1).describe("Enhedsnavn der matcher en eksisterende enhed (hentes med units.list)."),
                removable: z.boolean().optional().describe("Kan fjernes ved bestilling."),
                packaging: z.boolean().optional().describe("Er emballage."),
              })
              .strict(),
          )
          .describe("Ingredienser der tilknyttes produktet."),
        addableIngredients: z
          .array(
            z
              .object({
                productId: idStr.describe("Tilvalgsingrediensens produkt-ID (hentes med products.list)."),
                quantity: z.number().positive().optional().describe("Standardmængde ved tilvalg."),
                unitName: z.string().min(1).optional().describe("Enhedsnavn (hentes med units.list)."),
              })
              .strict(),
          )
          .optional()
          .describe("Valgfri liste over tilvalgsingredienser."),
      })
      .strict(),
    requiredPermissions: ["catalog.manage"],
    destructive: true,
    destructiveWarning:
      "Erstatter alle eksisterende ingredienser og tilvalgsingredienser på produktet. Læs produktet først med products.get og send den komplette liste.",
  },
  {
    id: "products.generateImageUploadUrl",
    group: "products",
    title: "Generér upload-URL til produkt-/beholderbillede",
    description: "Opretter en kortlivet Convex upload-URL. Upload billedet direkte til URL'en og kald derefter products.setImage eller containers.setImage med storageId.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.generateProductImageUploadUrl,
    convexRefName: "api.catalog.generateProductImageUploadUrl",
    inputSchema: emptySchema,
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "products.setImage",
    group: "products",
    title: "Tilknyt billede til produkt",
    description: "Knytter et uploadet storageId (fra products.generateImageUploadUrl) til et produkt.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.setProductImage,
    convexRefName: "api.catalog.setProductImage",
    inputSchema: z.object({ productId: idStr, storageId: idStr }).strict(),
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "products.removeImage",
    group: "products",
    title: "Fjern produktbillede",
    description: "Fjerner det tilknyttede billede fra et produkt.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.removeProductImage,
    convexRefName: "api.catalog.removeProductImage",
    inputSchema: z.object({ productId: idStr }).strict(),
    requiredPermissions: ["catalog.manage"],
    destructive: true,
    destructiveWarning: "Produktbilledet fjernes.",
  },

  // ── Categories ────────────────────────────────────────────────────────────
  {
    id: "categories.list",
    group: "categories",
    title: "Hent kategorier",
    description: "Henter alle produktkategorier inkl. hierarki og produktantal.",
    convexKind: "query",
    effect: "read",
    ref: api.catalog.listCategories,
    convexRefName: "api.catalog.listCategories",
    inputSchema: emptySchema,
    requiredPermissions: [],
  },
  {
    id: "categories.listOptions",
    group: "categories",
    title: "Hent kategorivalgmuligheder",
    description: "Henter kompakt liste af kategorier til filtre og dropdowns.",
    convexKind: "query",
    effect: "read",
    ref: api.catalog.listCategoryOptions,
    convexRefName: "api.catalog.listCategoryOptions",
    inputSchema: emptySchema,
    requiredPermissions: [],
  },
  {
    id: "categories.create",
    group: "categories",
    title: "Opret kategori",
    description: "Opretter en ny produktkategori på rodniveau, som underkategori eller som overkategori.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.createCategory,
    convexRefName: "api.catalog.createCategory",
    inputSchema: z
      .object({
        name: z.string().min(1),
        placement: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("root") }).strict(),
          z.object({ kind: z.literal("child"), parentCategoryId: idStr }).strict(),
          z.object({ kind: z.literal("parent"), childCategoryId: idStr }).strict(),
        ]),
      })
      .strict(),
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "categories.update",
    group: "categories",
    title: "Opdatér kategori",
    description: "Omdøber en kategori eller flytter den til en anden overkategori.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.updateCategory,
    convexRefName: "api.catalog.updateCategory",
    inputSchema: z
      .object({
        categoryId: idStr,
        name: z.string().min(1),
        parentCategoryId: idStr.nullable(),
      })
      .strict(),
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "categories.delete",
    group: "categories",
    title: "Slet kategori",
    description: "Sletter en produktkategori.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.deleteCategory,
    convexRefName: "api.catalog.deleteCategory",
    inputSchema: z.object({ categoryId: idStr }).strict(),
    requiredPermissions: ["catalog.manage"],
    destructive: true,
    destructiveWarning: "Kategorien slettes permanent.",
  },

  // ── Units ─────────────────────────────────────────────────────────────────
  {
    id: "units.list",
    group: "units",
    title: "Hent enheder",
    description: "Henter alle enheder i organisationens katalog.",
    convexKind: "query",
    effect: "read",
    ref: api.catalog.listUnits,
    convexRefName: "api.catalog.listUnits",
    inputSchema: emptySchema,
    requiredPermissions: [],
  },
  {
    id: "units.create",
    group: "units",
    title: "Opret enhed",
    description: "Opretter en ny måleenhed med valgfrit flertalsnavn.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.createUnit,
    convexRefName: "api.catalog.createUnit",
    inputSchema: z
      .object({ name: z.string().min(1), pluralName: z.string().optional() })
      .strict(),
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "units.rename",
    group: "units",
    title: "Omdøb enhed",
    description: "Ændrer navn og eventuelt flertalsnavn på en eksisterende enhed.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.renameUnit,
    convexRefName: "api.catalog.renameUnit",
    inputSchema: z
      .object({
        unitId: idStr,
        name: z.string().min(1),
        pluralName: z.string().optional(),
      })
      .strict(),
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "units.merge",
    group: "units",
    title: "Flet enheder",
    description: "Fletter sourceUnitId ind i targetUnitId og opdaterer alle referencer.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.mergeUnits,
    convexRefName: "api.catalog.mergeUnits",
    inputSchema: z
      .object({ sourceUnitId: idStr, targetUnitId: idStr })
      .strict(),
    requiredPermissions: ["catalog.manage"],
    destructive: true,
    destructiveWarning: "Kildeenheden slettes og alle produkter og registreringer flyttes til målenheden.",
  },
  {
    id: "units.delete",
    group: "units",
    title: "Slet enhed",
    description: "Sletter en ubrugt enhed permanent.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalog.deleteUnit,
    convexRefName: "api.catalog.deleteUnit",
    inputSchema: z.object({ unitId: idStr }).strict(),
    requiredPermissions: ["catalog.manage"],
    destructive: true,
    destructiveWarning: "Enheden slettes permanent.",
  },

  // ── Containers ────────────────────────────────────────────────────────────
  {
    id: "containers.list",
    group: "containers",
    title: "Hent beholdere",
    description: "Henter alle beholdere med tara-vægt, kapacitet og status.",
    convexKind: "query",
    effect: "read",
    ref: api.containers.list,
    convexRefName: "api.containers.list",
    inputSchema: emptySchema,
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "containers.create",
    group: "containers",
    title: "Opret beholder",
    description: "Opretter en ny beholder med vægt i gram og valgfri kapacitet i ml.",
    convexKind: "mutation",
    effect: "write",
    ref: api.containers.create,
    convexRefName: "api.containers.create",
    inputSchema: z
      .object({
        name: z.string().min(1),
        weightGrams: z.number().nonnegative(),
        capacityMilliliters: z.number().positive().nullable(),
      })
      .strict(),
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "containers.update",
    group: "containers",
    title: "Opdatér beholder",
    description: "Opdaterer navn, vægt og kapacitet på en beholder.",
    convexKind: "mutation",
    effect: "write",
    ref: api.containers.update,
    convexRefName: "api.containers.update",
    inputSchema: z
      .object({
        containerId: idStr,
        name: z.string().min(1),
        weightGrams: z.number().nonnegative(),
        capacityMilliliters: z.number().positive().nullable(),
      })
      .strict(),
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "containers.setStatus",
    group: "containers",
    title: "Skift beholderstatus",
    description: "Skifter en beholder mellem aktiv og arkiveret.",
    convexKind: "mutation",
    effect: "write",
    ref: api.containers.setStatus,
    convexRefName: "api.containers.setStatus",
    inputSchema: z
      .object({
        containerId: idStr,
        status: z.enum(["active", "archived"]),
      })
      .strict(),
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "containers.setImage",
    group: "containers",
    title: "Tilknyt billede til beholder",
    description: "Knytter et uploadet storageId (fra products.generateImageUploadUrl) til en beholder.",
    convexKind: "mutation",
    effect: "write",
    ref: api.containers.setImage,
    convexRefName: "api.containers.setImage",
    inputSchema: z.object({ containerId: idStr, storageId: idStr }).strict(),
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "containers.removeImage",
    group: "containers",
    title: "Fjern beholderbillede",
    description: "Fjerner det tilknyttede billede fra en beholder.",
    convexKind: "mutation",
    effect: "write",
    ref: api.containers.removeImage,
    convexRefName: "api.containers.removeImage",
    inputSchema: z.object({ containerId: idStr }).strict(),
    requiredPermissions: ["catalog.manage"],
    destructive: true,
    destructiveWarning: "Beholderbilledet fjernes.",
  },

  // ── Modifiers ─────────────────────────────────────────────────────────────
  {
    id: "modifiers.overview",
    group: "modifiers",
    title: "Hent tilpasningsoversigt",
    description: "Henter standardmængder for tilvalg og produkter med tilpasninger (tilvalg/fravalg).",
    convexKind: "query",
    effect: "read",
    ref: api.catalogModifiers.getOverview,
    convexRefName: "api.catalogModifiers.getOverview",
    inputSchema: emptySchema,
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "modifiers.saveProductModifiers",
    group: "modifiers",
    title: "Gem produkttilpasninger",
    description: "Gemmer fravalg og tilvalg på én eller flere produkter samlet.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalogModifiers.saveProductModifiers,
    convexRefName: "api.catalogModifiers.saveProductModifiers",
    inputSchema: z
      .object({
        productIds: z.array(idStr).min(1),
        removals: z.array(
          z.object({ ingredientProductId: idStr, removable: z.boolean() }).strict(),
        ),
        additions: z.array(
          z
            .object({
              ingredientProductId: idStr,
              enabled: z.boolean(),
              quantity: z.number().positive().optional(),
              unitId: idStr.optional(),
            })
            .strict(),
        ),
      })
      .strict(),
    requiredPermissions: ["catalog.manage"],
    destructive: true,
    destructiveWarning:
      "Overskriver tilvalgs- og fravalgsindstillinger samlet på alle valgte produkter.",
  },
  {
    id: "modifiers.saveAdditionDefault",
    group: "modifiers",
    title: "Gem standardmængde for tilvalg",
    description: "Gemmer standardmængde og enhed for et tilvalgsprodukt.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalogModifiers.saveAdditionDefault,
    convexRefName: "api.catalogModifiers.saveAdditionDefault",
    inputSchema: z
      .object({
        ingredientProductId: idStr,
        quantity: z.number().positive(),
        unitId: idStr,
      })
      .strict(),
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "modifiers.deleteAdditionDefault",
    group: "modifiers",
    title: "Slet standardmængde for tilvalg",
    description: "Fjerner standardmængden for et tilvalgsprodukt.",
    convexKind: "mutation",
    effect: "write",
    ref: api.catalogModifiers.deleteAdditionDefault,
    convexRefName: "api.catalogModifiers.deleteAdditionDefault",
    inputSchema: z.object({ ingredientProductId: idStr }).strict(),
    requiredPermissions: ["catalog.manage"],
    destructive: true,
    destructiveWarning: "Standardmængden for tilvalget fjernes.",
  },

  // ── Locations & Master data ───────────────────────────────────────────────
  {
    id: "locations.list",
    group: "locations",
    title: "Hent lokationer",
    description: "Henter organisationens lokationer med stamdata-oversigt.",
    convexKind: "query",
    effect: "read",
    ref: api.locations.listLocations,
    convexRefName: "api.locations.listLocations",
    inputSchema: emptySchema,
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "locations.getDetails",
    group: "locations",
    title: "Hent lokationsdetaljer",
    description: "Henter detaljer, adresse/Google Place-id, marked, operatør og prognoseprofil for én lokation.",
    convexKind: "query",
    effect: "read",
    ref: api.locations.getLocationDetails,
    convexRefName: "api.locations.getLocationDetails",
    inputSchema: z.object({ locationId: idStr }).strict(),
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "locations.getOpeningHours",
    group: "locations",
    title: "Hent åbningstider",
    description: "Henter ugentlige åbningstider og særåbningstider for en lokation.",
    convexKind: "query",
    effect: "read",
    ref: api.locations.getOpeningHours,
    convexRefName: "api.locations.getOpeningHours",
    inputSchema: z.object({ locationId: idStr }).strict(),
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "locations.create",
    group: "locations",
    title: "Opret lokation",
    description: "Opretter en ny lokation i organisationen.",
    convexKind: "mutation",
    effect: "write",
    ref: api.locations.createLocation,
    convexRefName: "api.locations.createLocation",
    inputSchema: z.object({ name: z.string().min(1) }).strict(),
    requiredPermissions: ["locations.manage"],
    requiresAllLocations: true,
  },
  {
    id: "locations.rename",
    group: "locations",
    title: "Omdøb lokation",
    description: "Ændrer navnet på en lokation.",
    convexKind: "mutation",
    effect: "write",
    ref: api.locations.renameLocation,
    convexRefName: "api.locations.renameLocation",
    inputSchema: z.object({ locationId: idStr, name: z.string().min(1) }).strict(),
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "locations.update",
    group: "locations",
    title: "Opdatér lokationsstamdata",
    description: "Opdaterer stamdata (marked, operatør, juridisk enhed, tidszone, valuta m.m.) for en lokation uden Google Places-adresseopslag. Læs først med locations.getDetails.",
    convexKind: "mutation",
    effect: "write",
    ref: api.locations.updateLocation,
    convexRefName: "api.locations.updateLocation",
    inputSchema: z.object(locationUpdateFields).strict(),
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "locations.delete",
    group: "locations",
    title: "Slet lokation",
    description: "Sletter en lokation permanent.",
    convexKind: "mutation",
    effect: "write",
    ref: api.locations.deleteLocation,
    convexRefName: "api.locations.deleteLocation",
    inputSchema: z.object({ locationId: idStr }).strict(),
    requiredPermissions: ["locations.manage"],
    destructive: true,
    destructiveWarning: "Lokationen slettes permanent.",
  },
  {
    id: "locations.setOpeningHours",
    group: "locations",
    title: "Gem åbningstider",
    description: "Erstatter alle ugentlige åbningstider og særåbningstider for en lokation. Læs først med locations.getOpeningHours.",
    convexKind: "mutation",
    effect: "write",
    ref: api.locations.setOpeningHours,
    convexRefName: "api.locations.setOpeningHours",
    inputSchema: z
      .object({
        locationId: idStr.describe("Lokations-ID (hentes med locations.list)."),
        mode: z
          .enum(["sameEveryDay", "byWeekday"])
          .describe("Åbningstidstilstand: sameEveryDay (ens alle dage) eller byWeekday (pr. ugedag)."),
        weekly: z
          .array(
            z
              .object({
                weekday: z
                  .number()
                  .int()
                  .min(0)
                  .max(6)
                  .describe("Ugedag: 0 = mandag, 1 = tirsdag, ..., 6 = søndag."),
                closed: z.boolean().describe("True hvis lokationen er lukket denne ugedag."),
                openMinuteOfDay: z
                  .number()
                  .int()
                  .min(0)
                  .max(1439)
                  .describe("Åbningstid i minutter fra midnat (0–1439, fx 600 = 10:00)."),
                closeMinuteOfDay: z
                  .number()
                  .int()
                  .min(0)
                  .max(1439)
                  .describe("Lukketid i minutter fra midnat (0–1439, fx 1320 = 22:00)."),
              })
              .strict(),
          )
          .describe("Ugentlige åbningstider (alle 7 ugedage 0–6)."),
        specials: z
          .array(
            z
              .object({
                date: z.string().min(1).describe("Dato i formatet YYYY-MM-DD."),
                closed: z.boolean().describe("True hvis lokationen er lukket denne dato."),
                openMinuteOfDay: z
                  .number()
                  .int()
                  .min(0)
                  .max(1439)
                  .describe("Åbningstid i minutter fra midnat (0–1439)."),
                closeMinuteOfDay: z
                  .number()
                  .int()
                  .min(0)
                  .max(1439)
                  .describe("Lukketid i minutter fra midnat (0–1439)."),
              })
              .strict(),
          )
          .describe("Særåbningstider og lukkedage på konkrete datoer."),
      })
      .strict(),
    requiredPermissions: ["locations.manage"],
    destructive: true,
    destructiveWarning:
      "Erstatter alle ugentlige åbningstider og særåbningstider for lokationen. Læs først med locations.getOpeningHours og send hele værdien.",
  },
  {
    id: "locations.searchAddress",
    group: "locations",
    title: "Søg adresse via Google Places",
    description: "Søger efter forslag til Google-lokation for en lokation.",
    convexKind: "action",
    effect: "read",
    ref: api.googlePlaces.search,
    convexRefName: "api.googlePlaces.search",
    inputSchema: z
      .object({
        locationId: idStr,
        query: z.string().min(3).max(200),
        sessionToken: z.string().min(8),
        countryCode: z.string().length(2).optional(),
      })
      .strict(),
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "locations.addressDetails",
    group: "locations",
    title: "Hent Google Places-adressedetaljer",
    description: "Henter fulde adressedetaljer for et Google placeId.",
    convexKind: "action",
    effect: "read",
    ref: api.googlePlaces.details,
    convexRefName: "api.googlePlaces.details",
    inputSchema: z
      .object({
        locationId: idStr,
        placeId: z.string().min(1),
        sessionToken: z.string().min(8).optional(),
      })
      .strict(),
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "locations.saveDetails",
    group: "locations",
    title: "Gem lokationsdetaljer inkl. Google-adresse",
    description: "Gemmer lokationens stamdata, prognoseprofil og verificerer/gemmer Google Place-id. Læs først med locations.getDetails og send nuværende googlePlaceId som expectedGooglePlaceId.",
    convexKind: "action",
    effect: "write",
    ref: api.googlePlaces.saveLocation,
    convexRefName: "api.googlePlaces.saveLocation",
    inputSchema: z
      .object({
        ...locationUpdateFields,
        googlePlaceId: z.string().nullable(),
        expectedGooglePlaceId: z.string().nullable(),
      })
      .strict(),
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "locations.listMarkets",
    group: "locations",
    title: "Hent markeder",
    description: "Henter organisationens markeder (valuta og tidszone).",
    convexKind: "query",
    effect: "read",
    ref: api.masterData.listMarkets,
    convexRefName: "api.masterData.listMarkets",
    inputSchema: emptySchema,
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "locations.createMarket",
    group: "locations",
    title: "Opret marked",
    description: "Opretter et nyt marked med valgfri valuta og tidszone.",
    convexKind: "mutation",
    effect: "write",
    ref: api.masterData.createMarket,
    convexRefName: "api.masterData.createMarket",
    inputSchema: z
      .object({
        name: z.string().min(1),
        currency: z.string().nullable().optional(),
        timeZone: z.string().nullable().optional(),
      })
      .strict(),
    requiredPermissions: ["locations.manage"],
    requiresAllLocations: true,
  },
  {
    id: "locations.updateMarket",
    group: "locations",
    title: "Opdatér marked",
    description: "Opdaterer navn, valuta og tidszone på et marked.",
    convexKind: "mutation",
    effect: "write",
    ref: api.masterData.updateMarket,
    convexRefName: "api.masterData.updateMarket",
    inputSchema: z
      .object({
        marketId: idStr,
        name: z.string().min(1),
        currency: z.string().nullable().optional(),
        timeZone: z.string().nullable().optional(),
      })
      .strict(),
    requiredPermissions: ["locations.manage"],
    requiresAllLocations: true,
  },
  {
    id: "locations.deleteMarket",
    group: "locations",
    title: "Slet marked",
    description: "Sletter et marked permanent.",
    convexKind: "mutation",
    effect: "write",
    ref: api.masterData.deleteMarket,
    convexRefName: "api.masterData.deleteMarket",
    inputSchema: z.object({ marketId: idStr }).strict(),
    requiredPermissions: ["locations.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Markedet slettes permanent.",
  },
  {
    id: "locations.listOperators",
    group: "locations",
    title: "Hent operatører",
    description: "Henter organisationens operatører.",
    convexKind: "query",
    effect: "read",
    ref: api.masterData.listOperators,
    convexRefName: "api.masterData.listOperators",
    inputSchema: emptySchema,
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "locations.createOperator",
    group: "locations",
    title: "Opret operatør",
    description: "Opretter en ny operatør.",
    convexKind: "mutation",
    effect: "write",
    ref: api.masterData.createOperator,
    convexRefName: "api.masterData.createOperator",
    inputSchema: z
      .object({
        name: z.string().min(1),
        legalEntityId: idStr.nullable().optional(),
        contactEmail: z.string().nullable().optional(),
        status: z.enum(["active", "inactive"]),
      })
      .strict(),
    requiredPermissions: ["locations.manage"],
    requiresAllLocations: true,
  },
  {
    id: "locations.updateOperator",
    group: "locations",
    title: "Opdatér operatør",
    description: "Opdaterer en operatør.",
    convexKind: "mutation",
    effect: "write",
    ref: api.masterData.updateOperator,
    convexRefName: "api.masterData.updateOperator",
    inputSchema: z
      .object({
        operatorId: idStr,
        name: z.string().min(1),
        legalEntityId: idStr.nullable().optional(),
        contactEmail: z.string().nullable().optional(),
        status: z.enum(["active", "inactive"]),
      })
      .strict(),
    requiredPermissions: ["locations.manage"],
    requiresAllLocations: true,
  },
  {
    id: "locations.deleteOperator",
    group: "locations",
    title: "Slet operatør",
    description: "Sletter en operatør permanent.",
    convexKind: "mutation",
    effect: "write",
    ref: api.masterData.deleteOperator,
    convexRefName: "api.masterData.deleteOperator",
    inputSchema: z.object({ operatorId: idStr }).strict(),
    requiredPermissions: ["locations.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Operatøren slettes permanent.",
  },
  {
    id: "locations.listLegalEntities",
    group: "locations",
    title: "Hent juridiske enheder",
    description: "Henter organisationens juridiske enheder (CVR/registreringsnummer).",
    convexKind: "query",
    effect: "read",
    ref: api.masterData.listLegalEntities,
    convexRefName: "api.masterData.listLegalEntities",
    inputSchema: emptySchema,
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "locations.createLegalEntity",
    group: "locations",
    title: "Opret juridisk enhed",
    description: "Opretter en ny juridisk enhed.",
    convexKind: "mutation",
    effect: "write",
    ref: api.masterData.createLegalEntity,
    convexRefName: "api.masterData.createLegalEntity",
    inputSchema: z
      .object({
        name: z.string().min(1),
        registrationNumber: z.string().nullable().optional(),
      })
      .strict(),
    requiredPermissions: ["locations.manage"],
    requiresAllLocations: true,
  },
  {
    id: "locations.updateLegalEntity",
    group: "locations",
    title: "Opdatér juridisk enhed",
    description: "Opdaterer en juridisk enhed.",
    convexKind: "mutation",
    effect: "write",
    ref: api.masterData.updateLegalEntity,
    convexRefName: "api.masterData.updateLegalEntity",
    inputSchema: z
      .object({
        legalEntityId: idStr,
        name: z.string().min(1),
        registrationNumber: z.string().nullable().optional(),
      })
      .strict(),
    requiredPermissions: ["locations.manage"],
    requiresAllLocations: true,
  },
  {
    id: "locations.deleteLegalEntity",
    group: "locations",
    title: "Slet juridisk enhed",
    description: "Sletter en juridisk enhed permanent.",
    convexKind: "mutation",
    effect: "write",
    ref: api.masterData.deleteLegalEntity,
    convexRefName: "api.masterData.deleteLegalEntity",
    inputSchema: z.object({ legalEntityId: idStr }).strict(),
    requiredPermissions: ["locations.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Den juridiske enhed slettes permanent.",
  },

  // ── Count ─────────────────────────────────────────────────────────────────
  {
    id: "count.listAreas",
    group: "count",
    title: "Hent Count-områder for lokation",
    description: "Henter optællingsområder for en lokation.",
    convexKind: "query",
    effect: "read",
    ref: api.countAreas.listForManagement,
    convexRefName: "api.countAreas.listForManagement",
    inputSchema: z.object({ locationId: idStr }).strict(),
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "count.getLocationProductOrder",
    group: "count",
    title: "Hent produktrækkefølge for Count-områder",
    description: "Henter den gemte produktrækkefølge pr. Count-område på en lokation.",
    convexKind: "query",
    effect: "read",
    ref: api.countAreas.getLocationProductOrder,
    convexRefName: "api.countAreas.getLocationProductOrder",
    inputSchema: z.object({ locationId: idStr }).strict(),
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "count.createArea",
    group: "count",
    title: "Opret Count-område",
    description: "Opretter et nyt optællingsområde på en lokation.",
    convexKind: "mutation",
    effect: "write",
    ref: api.countAreas.create,
    convexRefName: "api.countAreas.create",
    inputSchema: z.object({ locationId: idStr, name: z.string().min(1) }).strict(),
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "count.renameArea",
    group: "count",
    title: "Omdøb Count-område",
    description: "Ændrer navnet på et Count-område.",
    convexKind: "mutation",
    effect: "write",
    ref: api.countAreas.rename,
    convexRefName: "api.countAreas.rename",
    inputSchema: z.object({ countAreaId: idStr, name: z.string().min(1) }).strict(),
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "count.removeArea",
    group: "count",
    title: "Slet Count-område",
    description: "Sletter et Count-område fra en lokation.",
    convexKind: "mutation",
    effect: "write",
    ref: api.countAreas.remove,
    convexRefName: "api.countAreas.remove",
    inputSchema: z.object({ countAreaId: idStr }).strict(),
    requiredPermissions: ["locations.manage"],
    destructive: true,
    destructiveWarning: "Count-området slettes.",
  },
  {
    id: "count.saveSetup",
    group: "count",
    title: "Gem samlet Count-opsætning for lokation",
    description: "Erstatter lokationens aktive produkter, ubrugte produkter, ekskluderinger og produktrækkefølge pr. område. Læs først med count.getLocationProductsConfig, count.getLocationExclusions og count.getLocationProductOrder.",
    convexKind: "mutation",
    effect: "write",
    ref: api.countAreas.saveSetup,
    convexRefName: "api.countAreas.saveSetup",
    inputSchema: z
      .object({
        locationId: idStr,
        productIds: z.array(idStr),
        unusedProductIds: z.array(idStr),
        excludedProductIds: z.array(idStr),
        orders: z.array(
          z
            .object({
              countAreaId: idStr.nullable(),
              productIds: z.array(idStr),
            })
            .strict(),
        ),
      })
      .strict(),
    requiredPermissions: ["locations.manage"],
    destructive: true,
    destructiveWarning:
      "Erstatter lokationens aktive produkter, ekskluderinger og produktrækkefølge i alle Count-områder. Læs først den nuværende opsætning og send den komplette værdi.",
  },
  {
    id: "count.setProductOrder",
    group: "count",
    title: "Gem produktrækkefølge i Count-område",
    description: "Erstatter produktrækkefølgen i ét Count-område (eller uden område med countAreaId: null).",
    convexKind: "mutation",
    effect: "write",
    ref: api.countAreas.setProductOrder,
    convexRefName: "api.countAreas.setProductOrder",
    inputSchema: z
      .object({
        locationId: idStr,
        countAreaId: idStr.nullable(),
        productIds: z.array(idStr),
      })
      .strict(),
    requiredPermissions: ["locations.manage"],
    destructive: true,
    destructiveWarning:
      "Erstatter hele produktrækkefølgen i det valgte Count-område. Læs først med count.getLocationProductOrder og send den komplette liste.",
  },
  {
    id: "count.getOrganizationExclusions",
    group: "count",
    title: "Hent organisationens Count-ekskluderinger",
    description: "Henter produkter der er undtaget fra Count i hele organisationen.",
    convexKind: "query",
    effect: "read",
    ref: api.countExclusions.getOrganization,
    convexRefName: "api.countExclusions.getOrganization",
    inputSchema: emptySchema,
    requiredPermissions: ["count.settings"],
  },
  {
    id: "count.setOrganizationExclusions",
    group: "count",
    title: "Gem organisationens Count-ekskluderinger",
    description: "Erstatter listen over produkter undtaget fra Count i hele organisationen. Læs først med count.getOrganizationExclusions.",
    convexKind: "mutation",
    effect: "write",
    ref: api.countExclusions.setOrganization,
    convexRefName: "api.countExclusions.setOrganization",
    inputSchema: z.object({ productIds: z.array(idStr) }).strict(),
    requiredPermissions: ["count.settings"],
    destructive: true,
    destructiveWarning:
      "Erstatter alle organisationsdækkende Count-ekskluderinger. Læs først med count.getOrganizationExclusions og send den komplette liste.",
  },
  {
    id: "count.getLocationExclusions",
    group: "count",
    title: "Hent lokationens Count-ekskluderinger",
    description: "Henter produkter undtaget fra Count på én lokation.",
    convexKind: "query",
    effect: "read",
    ref: api.countExclusions.getLocation,
    convexRefName: "api.countExclusions.getLocation",
    inputSchema: z.object({ locationId: idStr }).strict(),
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "count.getLocationProductsConfig",
    group: "count",
    title: "Hent lokationens produktkonfiguration",
    description: "Henter hvilke produkter der er aktive på en lokation.",
    convexKind: "query",
    effect: "read",
    ref: api.locationProducts.getConfiguration,
    convexRefName: "api.locationProducts.getConfiguration",
    inputSchema: z.object({ locationId: idStr }).strict(),
    requiredPermissions: ["locations.manage"],
  },
  {
    id: "count.listAdHocLocations",
    group: "count",
    title: "Hent status for ekstra Counts",
    description: "Viser hvilke lokationer der har åbne ekstra Counts (ad hoc).",
    convexKind: "query",
    effect: "read",
    ref: api.count.listAdHocCountLocations,
    convexRefName: "api.count.listAdHocCountLocations",
    inputSchema: emptySchema,
    feature: "count",
    requiredPermissions: ["count.manage"],
  },
  {
    id: "count.openAdHoc",
    group: "count",
    title: "Åbn ekstra Count",
    description: "Åbner en ekstra Count på en lokation uden for den faste plan. Den erstatter ikke den planlagte Count; brug count.openScheduled for at åbne månedens Count før tid.",
    convexKind: "mutation",
    effect: "write",
    ref: api.count.openAdHocCount,
    convexRefName: "api.count.openAdHocCount",
    inputSchema: z
      .object({ locationId: idStr, continueFromLatest: z.boolean() })
      .strict(),
    feature: "count",
    requiredPermissions: ["count.manage"],
  },
  {
    id: "count.openScheduled",
    group: "count",
    title: "Åbn planlagt Count før tid",
    description:
      "Åbner den planlagte Count (fx månedens Count) på én lokation, før Count-vinduet åbner. Hent periodKey med count.getState, og brug kun operationen, når canOpenEarly er true. Er perioden allerede registreret før vinduet, bliver den registrering til en ekstra Count, og en ny, tom Count åbnes for perioden.",
    convexKind: "mutation",
    effect: "write",
    ref: api.count.openScheduledCount,
    convexRefName: "api.count.openScheduledCount",
    inputSchema: z
      .object({
        locationId: locationField,
        periodKey: z.string().describe("periodKey fra count.getState, fx 2026-12."),
      })
      .strict(),
    feature: "count",
    requiredPermissions: ["count.manage"],
    destructive: true,
    destructiveWarning:
      "Den planlagte Count åbnes nu. Er perioden allerede registreret før Count-vinduet, bliver den registrering permanent til en ekstra Count. Mængder og lager bevares.",
  },
  {
    id: "count.cancelAdHoc",
    group: "count",
    title: "Annullér ekstra Count",
    description: "Annullerer et åbent ekstra Count på en lokation.",
    convexKind: "mutation",
    effect: "write",
    ref: api.count.cancelAdHocCount,
    convexRefName: "api.count.cancelAdHocCount",
    inputSchema: z.object({ locationId: idStr }).strict(),
    feature: "count",
    requiredPermissions: ["count.manage"],
    destructive: true,
    destructiveWarning: "Det åbne ekstra Count annulleres for lokationen.",
  },
  {
    id: "count.getStockRecalculationStatus",
    group: "count",
    title: "Hent status for lagergenberegning",
    description: "Henter status for igangværende eller seneste OnlinePOS-lagergenberegning.",
    convexKind: "query",
    effect: "read",
    ref: api.onlinePosStock.getRecalculationStatus,
    convexRefName: "api.onlinePosStock.getRecalculationStatus",
    inputSchema: emptySchema,
    integration: "onlinepos",
    requiredPermissions: ["count.settings"],
  },
  {
    id: "count.requestStockRecalculation",
    group: "count",
    title: "Start lagergenberegning",
    description: "Starter en genberegning af lagerbevægelser fra et givent tidspunkt (epoch ms).",
    convexKind: "mutation",
    effect: "write",
    ref: api.onlinePosStock.requestRecalculation,
    convexRefName: "api.onlinePosStock.requestRecalculation",
    inputSchema: z
      .object({
        locationId: idStr.optional(),
        from: z.number().int().positive(),
      })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["count.settings"],
    destructive: true,
    destructiveWarning:
      "Genberegner historiske lagerfradrag fra OnlinePOS for den valgte lokation (eller alle lokationer) fra det angivne tidspunkt.",
  },

  // ── Ordering (Suppliers & Internal Orders) ────────────────────────────────
  {
    id: "ordering.listSuppliers",
    group: "ordering",
    title: "Hent leverandører",
    description: "Henter alle bestillingsleverandører i organisationen.",
    convexKind: "query",
    effect: "read",
    ref: api.suppliers.list,
    convexRefName: "api.suppliers.list",
    inputSchema: emptySchema,
    requiredPermissions: [],
    anyPermissions: ["ordering.plan", "organization.settings"],
  },
  {
    id: "ordering.createSupplier",
    group: "ordering",
    title: "Opret leverandør",
    description: "Opretter en ny leverandør med e-mail og prognoseindstillinger.",
    convexKind: "mutation",
    effect: "write",
    ref: api.suppliers.create,
    convexRefName: "api.suppliers.create",
    inputSchema: z
      .object({
        name: z.string().min(1),
        email: z.string().nullable(),
        ...supplierForecastFields,
        applyPrepCutoff: z.boolean().optional(),
      })
      .strict(),
    requiredPermissions: ["organization.settings"],
  },
  {
    id: "ordering.updateSupplier",
    group: "ordering",
    title: "Opdatér leverandør",
    description: "Opdaterer en leverandørs navn, e-mail og prognoseindstillinger.",
    convexKind: "mutation",
    effect: "write",
    ref: api.suppliers.update,
    convexRefName: "api.suppliers.update",
    inputSchema: z
      .object({
        supplierId: idStr,
        name: z.string().min(1),
        email: z.string().nullable(),
        ...supplierForecastFields,
        applyPrepCutoff: z.boolean().optional(),
      })
      .strict(),
    requiredPermissions: ["organization.settings"],
  },
  {
    id: "ordering.removeSupplier",
    group: "ordering",
    title: "Slet leverandør",
    description: "Sletter en leverandør permanent.",
    convexKind: "mutation",
    effect: "write",
    ref: api.suppliers.remove,
    convexRefName: "api.suppliers.remove",
    inputSchema: z.object({ supplierId: idStr }).strict(),
    requiredPermissions: ["organization.settings"],
    destructive: true,
    destructiveWarning: "Leverandøren slettes permanent.",
  },
  {
    id: "ordering.getInternalOrderSettings",
    group: "ordering",
    title: "Hent opsætning for interne leverandører",
    description: "Henter opsætningen for lokationer der fungerer som interne leverandører (fx centralkøkken).",
    convexKind: "query",
    effect: "read",
    ref: api.internalOrders.getSettings,
    convexRefName: "api.internalOrders.getSettings",
    inputSchema: emptySchema,
    requiredPermissions: ["organization.settings"],
  },
  {
    id: "ordering.saveInternalOrderSupplier",
    group: "ordering",
    title: "Gem intern leverandør",
    description: "Opretter eller opdaterer en lokation som intern leverandør med sortiment, bestillingsdage, prepdage, leveringsdage, kategorier der vises nederst, og prognoseindstillinger.",
    convexKind: "mutation",
    effect: "write",
    ref: api.internalOrders.saveSupplier,
    convexRefName: "api.internalOrders.saveSupplier",
    inputSchema: z
      .object({
        locationId: idStr.describe("Lokations-ID for den interne leverandør (hentes med locations.list)."),
        active: z.boolean(),
        allLocations: z.boolean(),
        orderingLocationIds: z
          .array(idStr)
          .describe("Lokations-ID'er der må bestille herfra når allLocations=false (hentes med locations.list)."),
        productIds: z.array(idStr).describe("Produkt-ID'er i sortimentet (hentes med products.list)."),
        orderWindowWeekdays: z
          .array(z.number().int().min(0).max(6))
          .optional()
          .describe("Bestillingsdage: 0 = søndag, 1 = mandag, ..., 6 = lørdag."),
        orderDeadlineMinute: z
          .number()
          .int()
          .min(0)
          .max(1439)
          .optional()
          .describe("Bestillingsfrist på bestillingsvinduets dag (aftenen før prepdagen) som minutter efter midnat. Standard er 1290 (kl. 21.30)."),
        prepWeekdays: z
          .array(z.number().int().min(0).max(6))
          .min(1)
          .optional()
          .describe("Prepdage i Prepplanen: 0 = søndag, ..., 6 = lørdag. Standard er mandag og torsdag ([1, 4])."),
        deliveryWeekdays: z
          .array(z.number().int().min(0).max(6))
          .min(1)
          .optional()
          .describe("Leveringsdage under Prepplan → Levering: 0 = søndag, ..., 6 = lørdag. Bestillinger leveres på første leveringsdag fra og med dagen efter bestillingsvinduet. Standard er tirsdag og fredag ([2, 5])."),
        allowExtraOrders: z.boolean().optional(),
        planDayChoices: z.number().int().min(1).max(14).optional(),
        bottomCategoryIds: z
          .array(idStr)
          .optional()
          .describe("Kategori-ID'er (hentes med categories.list), hvis produkter og underkategorier vises nederst på bestillingen under en overskrift pr. kategori, fx emballage. Udelad for at beholde de gemte."),
        disabledUnitIds: z
          .array(idStr)
          .optional()
          .describe("Enheds-ID'er der er slået fra generelt (hentes med units.list)."),
        unitOverrides: z
          .array(
            z
              .object({
                productId: idStr.describe("Produkt-ID (hentes med products.list)."),
                unitId: idStr.describe("Enheds-ID (hentes med units.list)."),
                enabled: z.boolean().describe("True for at tillade enheden for dette produkt."),
              })
              .strict(),
          )
          .optional()
          .describe("Overstyring af tilladte enheder pr. produkt."),
        ...supplierForecastFields,
      })
      .strict(),
    requiredPermissions: ["organization.settings"],
  },
  {
    id: "ordering.removeInternalOrderSupplier",
    group: "ordering",
    title: "Fjern intern leverandør",
    description: "Fjerner en lokation som intern leverandør.",
    convexKind: "mutation",
    effect: "write",
    ref: api.internalOrders.removeSupplier,
    convexRefName: "api.internalOrders.removeSupplier",
    inputSchema: z.object({ locationId: idStr }).strict(),
    requiredPermissions: ["organization.settings"],
    destructive: true,
    destructiveWarning: "Lokationen fjernes som intern leverandør.",
  },

  // ── Food safety templates ─────────────────────────────────────────────────
  {
    id: "foodSafety.listTemplates",
    group: "foodSafety",
    title: "Hent Food safety-kontroller (pagineret)",
    description: "Henter aktive eller arkiverede kontrolskabeloner sidevis.",
    convexKind: "query",
    effect: "read",
    ref: api.foodSafetyTemplates.listTemplates,
    convexRefName: "api.foodSafetyTemplates.listTemplates",
    inputSchema: z
      .object({
        status: z.enum(["active", "archived"]).default("active"),
        ...paginationFields,
      })
      .strict(),
    buildArgs: withPagination,
    requiredPermissions: ["foodSafety.manage"],
  },
  {
    id: "foodSafety.getTemplate",
    group: "foodSafety",
    title: "Hent Food safety-kontrol",
    description: "Henter fuld specifikation og felter for én kontrolskabelon.",
    convexKind: "query",
    effect: "read",
    ref: api.foodSafetyTemplates.getTemplate,
    convexRefName: "api.foodSafetyTemplates.getTemplate",
    inputSchema: z.object({ templateId: idStr }).strict(),
    requiredPermissions: ["foodSafety.manage"],
  },
  {
    id: "foodSafety.getTemplateDateContext",
    group: "foodSafety",
    title: "Hent datokontekst for kontrolskabelon",
    description: "Henter lokationens tidszone og dato-kontekst for planlægning af en kontrol.",
    convexKind: "query",
    effect: "read",
    ref: api.foodSafetyTemplates.getTemplateDateContext,
    convexRefName: "api.foodSafetyTemplates.getTemplateDateContext",
    inputSchema: z
      .object({ locationId: idStr, now: z.number().int().optional() })
      .strict(),
    buildArgs: (input) => ({
      locationId: input.locationId,
      now: (input.now as number | undefined) ?? Date.now(),
    }),
    requiredPermissions: ["foodSafety.manage"],
  },
  {
    id: "foodSafety.listResponsibleRoles",
    group: "foodSafety",
    title: "Hent ansvarlige roller til Food safety",
    description: "Henter roller som kan vælges som ansvarlig på en Food safety-kontrol.",
    convexKind: "query",
    effect: "read",
    ref: api.foodSafetyTemplates.listResponsibleRoles,
    convexRefName: "api.foodSafetyTemplates.listResponsibleRoles",
    inputSchema: emptySchema,
    requiredPermissions: ["foodSafety.manage"],
  },
  {
    id: "foodSafety.generateImageUploadUrl",
    group: "foodSafety",
    title: "Generér upload-URL til Food safety-billede",
    description: "Opretter en kortlivet Convex upload-URL til billede på en kontrolskabelon.",
    convexKind: "mutation",
    effect: "write",
    ref: api.foodSafetyTemplates.generateImageUploadUrl,
    convexRefName: "api.foodSafetyTemplates.generateImageUploadUrl",
    inputSchema: emptySchema,
    requiredPermissions: ["foodSafety.manage"],
  },
  {
    id: "foodSafety.createTemplate",
    group: "foodSafety",
    title: "Opret Food safety-kontrol",
    description: "Opretter en ny Food safety-kontrolskabelon med tidsplan, lokationer og felter.",
    convexKind: "mutation",
    effect: "write",
    ref: api.foodSafetyTemplates.createTemplate,
    convexRefName: "api.foodSafetyTemplates.createTemplate",
    inputSchema: z.object(foodSafetyTemplateFields).strict(),
    requiredPermissions: ["foodSafety.manage"],
  },
  {
    id: "foodSafety.updateTemplate",
    group: "foodSafety",
    title: "Opdatér Food safety-kontrol",
    description: "Opretter en ny version af kontrolskabelonen med alle felter. Læs altid skabelonen først med foodSafety.getTemplate, bevar eksisterende feltnøgler eller angiv fjernede nøgler i removedFieldKeys, og angiv reason.",
    convexKind: "mutation",
    effect: "write",
    ref: api.foodSafetyTemplates.updateTemplate,
    convexRefName: "api.foodSafetyTemplates.updateTemplate",
    inputSchema: z
      .object({
        templateId: idStr,
        ...foodSafetyTemplateFields,
        reason: z.string().min(1),
        removedFieldKeys: z.array(z.string()).optional(),
      })
      .strict(),
    requiredPermissions: ["foodSafety.manage"],
  },
  {
    id: "foodSafety.archiveTemplate",
    group: "foodSafety",
    title: "Arkivér Food safety-kontrol",
    description: "Arkiverer en kontrolskabelon med begrundelse (reason).",
    convexKind: "mutation",
    effect: "write",
    ref: api.foodSafetyTemplates.archiveTemplate,
    convexRefName: "api.foodSafetyTemplates.archiveTemplate",
    inputSchema: z
      .object({ templateId: idStr, reason: z.string().min(1) })
      .strict(),
    requiredPermissions: ["foodSafety.manage"],
    destructive: true,
    destructiveWarning: "Kontrollen arkiveres og vises ikke længere i daglige kontroller.",
  },
  {
    id: "foodSafety.restoreTemplate",
    group: "foodSafety",
    title: "Gendan Food safety-kontrol",
    description: "Gendanner en arkiveret kontrolskabelon med begrundelse (reason).",
    convexKind: "mutation",
    effect: "write",
    ref: api.foodSafetyTemplates.restoreTemplate,
    convexRefName: "api.foodSafetyTemplates.restoreTemplate",
    inputSchema: z
      .object({ templateId: idStr, reason: z.string().min(1) })
      .strict(),
    requiredPermissions: ["foodSafety.manage"],
  },

  // ── Staff food ────────────────────────────────────────────────────────────
  {
    id: "staffFood.saveTier",
    group: "staffFood",
    title: "Gem Staff food-regel (trin)",
    description: "Opretter eller opdaterer en Staff food-regel baseret på vagtlængde, roller og tildelinger.",
    convexKind: "mutation",
    effect: "write",
    ref: api.staffFood.saveTier,
    convexRefName: "api.staffFood.saveTier",
    inputSchema: z
      .object({
        tierId: idStr
          .optional()
          .describe("Eksisterende trin-ID ved redigering (udelad for at oprette nyt)."),
        minimumShiftMinutes: z
          .number()
          .int()
          .nonnegative()
          .describe("Mindste vagtlængde i minutter for at udløse reglen (fx 240 = 4 timer)."),
        roleNames: z.array(z.string()).optional().describe("Valgfri liste over Workfeed-rollenavne."),
        allowances: z
          .array(
            z
              .object({
                categoryId: idStr.describe("Primær kategori-ID (hentes med categories.list)."),
                categoryIds: z
                  .array(idStr)
                  .optional()
                  .describe("Valgfri gruppe af kategori-ID'er (hentes med categories.list)."),
                amount: z.number().int().positive().describe("Antal tilladte produkter i gruppen."),
                swapCategoryIds: z
                  .array(idStr)
                  .optional()
                  .describe("Kategori-ID'er der må byttes til (hentes med categories.list)."),
                productIds: z
                  .array(idStr)
                  .describe("Produkt-ID'er der indgår i tildelingen (hentes med products.list)."),
              })
              .strict(),
          )
          .describe("Kategori- og produkttildelinger for reglen (1–20 stk.)."),
      })
      .strict(),
    requiredPermissions: ["staffFood.manage"],
  },
  {
    id: "staffFood.deleteTier",
    group: "staffFood",
    title: "Slet Staff food-regel",
    description: "Sletter en Staff food-regel permanent.",
    convexKind: "mutation",
    effect: "write",
    ref: api.staffFood.deleteTier,
    convexRefName: "api.staffFood.deleteTier",
    inputSchema: z.object({ tierId: idStr }).strict(),
    requiredPermissions: ["staffFood.manage"],
    destructive: true,
    destructiveWarning: "Staff food-reglen slettes permanent.",
  },

  // ── Kiosk & Day tasks ─────────────────────────────────────────────────────
  {
    id: "kiosk.getDefaultPages",
    group: "kiosk",
    title: "Hent standard kiosksider",
    description: "Henter organisationens standard kiosksider som kioskkonti arver.",
    convexKind: "query",
    effect: "read",
    ref: api.kiosk.getDefaultPages,
    convexRefName: "api.kiosk.getDefaultPages",
    inputSchema: emptySchema,
    requiredPermissions: ["members.manage", "roles.manage"],
    requiresAllLocations: true,
  },
  {
    id: "kiosk.listPinLocations",
    group: "kiosk",
    title: "Hent PIN-status pr. lokation",
    description: "Viser hvilke lokationer der har en kiosk-PIN opsat (returnerer aldrig selve PIN-koden).",
    convexKind: "query",
    effect: "read",
    ref: api.kiosk.listPinLocations,
    convexRefName: "api.kiosk.listPinLocations",
    inputSchema: emptySchema,
    requiredPermissions: ["organization.settings"],
  },
  {
    id: "kiosk.listAccounts",
    group: "kiosk",
    title: "Hent kioskkonti",
    description: "Henter alle kioskkonti med lokation, rolle, aktive sessioner og egne kiosksider.",
    convexKind: "query",
    effect: "read",
    ref: api.kiosk.listAccounts,
    convexRefName: "api.kiosk.listAccounts",
    inputSchema: emptySchema,
    requiredPermissions: ["members.manage", "roles.manage"],
    requiresAllLocations: true,
  },
  {
    id: "kiosk.updateAccount",
    group: "kiosk",
    title: "Opdatér kioskkonto",
    description: "Opdaterer navn, lokation, rolle og eventuelle egne kiosksider på en kioskkonto.",
    convexKind: "mutation",
    effect: "write",
    ref: api.kiosk.updateAccount,
    convexRefName: "api.kiosk.updateAccount",
    inputSchema: z
      .object({
        memberId: idStr,
        name: z.string().min(1),
        locationId: idStr,
        role: z.enum(["admin", "manager", "member"]),
        pages: z
          .object({
            enabledPages: z.array(z.string()).min(1),
            homePage: z.string().min(1),
          })
          .strict()
          .nullable(),
      })
      .strict(),
    requiredPermissions: ["members.manage", "roles.manage"],
    requiresAllLocations: true,
  },
  {
    id: "kiosk.revokeAccountSessions",
    group: "kiosk",
    title: "Log kioskkonto ud på alle enheder",
    description: "Tilbagekalder alle aktive sessioner for en kioskkonto.",
    convexKind: "mutation",
    effect: "write",
    ref: api.kiosk.revokeAccountSessions,
    convexRefName: "api.kiosk.revokeAccountSessions",
    inputSchema: z.object({ memberId: idStr }).strict(),
    requiredPermissions: ["members.manage", "roles.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Alle tablets logget ind med denne kioskkonto bliver logget ud med det samme.",
  },
  {
    id: "kiosk.deleteAccount",
    group: "kiosk",
    title: "Slet kioskkonto",
    description: "Sletter en kioskkonto og alle dens sessioner permanent.",
    convexKind: "mutation",
    effect: "write",
    ref: api.kiosk.deleteAccount,
    convexRefName: "api.kiosk.deleteAccount",
    inputSchema: z.object({ memberId: idStr }).strict(),
    requiredPermissions: ["members.manage", "roles.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Kioskkontoen og dens aktive sessioner slettes permanent.",
  },
  {
    id: "kiosk.getLinkableDayPages",
    group: "kiosk",
    title: "Hent linkbare sider til dagsopgaver",
    description: "Henter sider som kan linkes fra åbnings- og lukkeopgaver i kiosken.",
    convexKind: "query",
    effect: "read",
    ref: api.kioskDay.getLinkablePages,
    convexRefName: "api.kioskDay.getLinkablePages",
    inputSchema: emptySchema,
    requiredPermissions: ["kiosk.dayTasks.manage"],
  },
  {
    id: "kiosk.getDayTasks",
    group: "kiosk",
    title: "Hent dagsopgaver for lokation",
    description: "Henter åbnings- og lukkeopgaver (startOfDay/endOfDay) for en lokation.",
    convexKind: "query",
    effect: "read",
    ref: api.kioskDay.getTasks,
    convexRefName: "api.kioskDay.getTasks",
    inputSchema: z.object({ locationId: idStr }).strict(),
    requiredPermissions: ["kiosk.dayTasks.manage"],
  },
  {
    id: "kiosk.saveDayTasks",
    group: "kiosk",
    title: "Gem dagsopgaver for lokation",
    description: "Erstatter alle åbnings- og lukkeopgaver for en lokation. Læs altid først med kiosk.getDayTasks og send hele listen.",
    convexKind: "mutation",
    effect: "write",
    ref: api.kioskDay.saveTasks,
    convexRefName: "api.kioskDay.saveTasks",
    inputSchema: z
      .object({
        locationId: idStr.describe("Lokations-ID (hentes med locations.list)."),
        startOfDay: z.array(kioskDayTaskSchema).describe("Åbningsopgaver for dagen (maks. 50)."),
        endOfDay: z.array(kioskDayTaskSchema).describe("Lukkeopgaver for dagen (maks. 50)."),
      })
      .strict(),
    requiredPermissions: ["kiosk.dayTasks.manage"],
    destructive: true,
    destructiveWarning:
      "Erstatter alle åbnings- og lukkeopgaver for lokationen. Læs altid først med kiosk.getDayTasks og send hele listen.",
  },

  // ── Screens ───────────────────────────────────────────────────────────────
  {
    id: "screens.overview",
    group: "screens",
    title: "Hent skærme og medier",
    description: "Henter organisationens skærme med lokation, retning, link-token, seneste heartbeat (lastSeenAt) og playliste, samt mediebiblioteket og lokationerne.",
    convexKind: "query",
    effect: "read",
    ref: api.screens.overview,
    convexRefName: "api.screens.overview",
    inputSchema: emptySchema,
    requiredPermissions: ["screens.manage"],
    requiresAllLocations: true,
  },
  {
    id: "screens.nowPlaying",
    group: "screens",
    title: "Hent det, skærmene viser nu",
    description: "Henter det medie, hver skærm senest har meldt, at den viser. Skærme, der aldrig har afspillet noget, mangler på listen. Svaret kan være op til 1 minut gammelt. Er skærmen offline, er det det sidste, den viste. Brug screens.overview til navne og lastSeenAt.",
    convexKind: "query",
    effect: "read",
    ref: api.screens.nowPlaying,
    convexRefName: "api.screens.nowPlaying",
    inputSchema: emptySchema,
    requiredPermissions: ["screens.manage"],
    requiresAllLocations: true,
  },
  {
    id: "screens.create",
    group: "screens",
    title: "Opret skærm",
    description: "Opretter en skærm på en lokation med en tom playliste og forbinder afspilleren, der viser koden. Retning og opløsning vælges bagefter med screens.update. Opløsningen starter på den, skærmen anbefaler. Svaret er { ok: false, error } ved en forkert kode.",
    convexKind: "mutation",
    effect: "write",
    ref: api.screens.createScreen,
    convexRefName: "api.screens.createScreen",
    inputSchema: z.object({ name: z.string().min(1).max(100), locationId: idStr, code: z.string().min(1).max(12).describe("Koden, som afspilleren viser på skærmen. Skærmen oprettes kun, hvis koden findes og er fri.") }).strict(),
    requiredPermissions: ["screens.manage"],
    requiresAllLocations: true,
  },
  {
    id: "screens.update",
    group: "screens",
    title: "Opdatér skærm",
    description: "Opdaterer navn, lokation, retning og opløsning på en skærm.",
    convexKind: "mutation",
    effect: "write",
    ref: api.screens.updateScreen,
    convexRefName: "api.screens.updateScreen",
    inputSchema: z.object({ screenId: idStr, name: z.string().min(1).max(100), locationId: idStr, orientation: z.enum(["landscape", "portrait", "landscape-flipped", "portrait-flipped"]).describe("Skærmens retning: landscape (liggende), portrait (stående, drejet 90° med uret), landscape-flipped (liggende på hovedet) eller portrait-flipped (stående, drejet 90° mod uret)."), resolution: z.enum(["720p", "1080p", "2160p"]).optional().describe("Den opløsning, de færdige afspillere skifter skærmen til. Standard 1080p. 2160p (4K) kræver en 4K-skærm. Udelades den ved opdatering, beholdes den nuværende.") }).strict(),
    requiredPermissions: ["screens.manage"],
    requiresAllLocations: true,
  },
  {
    id: "screens.delete",
    group: "screens",
    title: "Slet skærm",
    description: "Sletter en skærm og dens playliste. Medierne bevares.",
    convexKind: "mutation",
    effect: "write",
    ref: api.screens.deleteScreen,
    convexRefName: "api.screens.deleteScreen",
    inputSchema: z.object({ screenId: idStr }).strict(),
    requiredPermissions: ["screens.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Skærmen og dens playliste slettes, og linket holder op med at virke.",
  },
  {
    id: "screens.regenerateLink",
    group: "screens",
    title: "Lav nyt skærmlink",
    description: "Erstatter skærmens link-token og returnerer det nye. Det gamle link virker indtil oldLinkExpiresAt (epoch-ms, højst 30 dage frem) eller holder op med det samme, når den er null. En skærm har ét gammelt link ad gangen: et nyt skift afslutter det forrige gamle link.",
    convexKind: "mutation",
    effect: "write",
    ref: api.screens.regenerateScreenLink,
    convexRefName: "api.screens.regenerateScreenLink",
    inputSchema: z
      .object({
        screenId: idStr,
        oldLinkExpiresAt: z.number().int().nullable().describe("Hvornår det gamle link holder op (epoch-ms), eller null for med det samme."),
      })
      .strict(),
    requiredPermissions: ["screens.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Skærme på det gamle link holder op med at afspille, når det udløber.",
  },
  {
    id: "screens.showOrientationGuide",
    group: "screens",
    title: "Vis retningspil på skærm",
    description: "Viser en stor pil på skærmen i den valgte retning i op til 2 minutter, så brugeren kan se, om pilen peger opad, før retningen gemmes med screens.update. orientation null fjerner pilen.",
    convexKind: "mutation",
    effect: "write",
    ref: api.screens.showOrientationGuide,
    convexRefName: "api.screens.showOrientationGuide",
    inputSchema: z.object({ screenId: idStr, orientation: z.enum(["landscape", "portrait", "landscape-flipped", "portrait-flipped"]).nullable() }).strict(),
    requiredPermissions: ["screens.manage"],
    requiresAllLocations: true,
  },
  {
    id: "screens.endOldLink",
    group: "screens",
    title: "Stop gammelt skærmlink",
    description: "Stopper skærmens gamle link med det samme, før det udløber.",
    convexKind: "mutation",
    effect: "write",
    ref: api.screens.endOldLink,
    convexRefName: "api.screens.endOldLink",
    inputSchema: z.object({ screenId: idStr }).strict(),
    requiredPermissions: ["screens.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Skærme, der stadig bruger det gamle link, holder op med at afspille.",
  },
  {
    id: "screens.disconnectDevices",
    group: "screens",
    title: "Fjern enheder fra skærm",
    description: "Afbryder alle afspillere, der er forbundet til skærmen. De viser deres faste kode igen, så de kan forbindes til en anden skærm.",
    convexKind: "mutation",
    effect: "write",
    ref: api.screens.disconnectDevices,
    convexRefName: "api.screens.disconnectDevices",
    inputSchema: z.object({ screenId: idStr }).strict(),
    requiredPermissions: ["screens.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Afspillerne holder op med at vise skærmen, indtil de forbindes igen.",
  },
  {
    id: "screens.pair",
    group: "screens",
    title: "Forbind skærmenhed",
    description: "Forbinder en afspiller, der viser en parringskode, til skærmen. Koden står på afspillerens skærm. De færdige afspillere har en fast kode, der virker, så længe de ikke er forbundet; andre koder udløber efter 30 minutter.",
    convexKind: "mutation",
    effect: "write",
    ref: api.screens.pairScreen,
    convexRefName: "api.screens.pairScreen",
    inputSchema: z.object({ screenId: idStr, code: z.string().min(1).max(12).describe("Koden fra afspillerens skærm.") }).strict(),
    requiredPermissions: ["screens.manage"],
    requiresAllLocations: true,
  },
  {
    id: "screens.savePlaylist",
    group: "screens",
    title: "Gem playliste",
    description: "Erstatter skærmens playliste. seconds overstyrer et billedes visningstid (null = mediets egen tid). fit bestemmer, hvordan mediet vises, når det har en anden form end skærmen. Læs den nuværende playliste med screens.overview først.",
    convexKind: "mutation",
    effect: "write",
    ref: api.screens.savePlaylist,
    convexRefName: "api.screens.savePlaylist",
    inputSchema: z.object({ screenId: idStr, items: z.array(z.object({ mediaId: idStr, seconds: z.number().int().min(1).max(3600).nullable(), fit: z.enum(["contain", "cover", "fill"]).optional().describe("contain (vis hele med sorte kanter, standard), cover (fyld skærmen og beskær) eller fill (stræk).") }).strict()).max(100) }).strict(),
    requiredPermissions: ["screens.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Erstatter hele playlisten. Send den komplette liste.",
  },
  {
    id: "screens.generateMediaUploadUrl",
    group: "screens",
    title: "Generér upload-URL til skærmmedie",
    description: "Opretter en kortlivet Convex upload-URL. Upload et billede (JPEG, PNG, WebP, højst 20 MB) eller en MP4-video (højst 200 MB, 1080p) og kald derefter screens.addMedia med storageId.",
    convexKind: "mutation",
    effect: "write",
    ref: api.screens.generateMediaUploadUrl,
    convexRefName: "api.screens.generateMediaUploadUrl",
    inputSchema: emptySchema,
    requiredPermissions: ["screens.manage"],
    requiresAllLocations: true,
  },
  {
    id: "screens.addMedia",
    group: "screens",
    title: "Tilføj skærmmedie",
    description: "Tilføjer en uploadet fil (fra screens.generateMediaUploadUrl) til mediebiblioteket.",
    convexKind: "mutation",
    effect: "write",
    ref: api.screens.addMedia,
    convexRefName: "api.screens.addMedia",
    inputSchema: z.object({ storageId: idStr, name: z.string().min(1).max(100) }).strict(),
    requiredPermissions: ["screens.manage"],
    requiresAllLocations: true,
  },
  {
    id: "screens.updateMedia",
    group: "screens",
    title: "Opdatér skærmmedie",
    description: "Opdaterer navn og visningstid i sekunder (bruges for billeder).",
    convexKind: "mutation",
    effect: "write",
    ref: api.screens.updateMedia,
    convexRefName: "api.screens.updateMedia",
    inputSchema: z.object({ mediaId: idStr, name: z.string().min(1).max(100), seconds: z.number().int().min(1).max(3600) }).strict(),
    requiredPermissions: ["screens.manage"],
    requiresAllLocations: true,
  },
  {
    id: "screens.deleteMedia",
    group: "screens",
    title: "Slet skærmmedie",
    description: "Sletter et medie og fjerner det fra alle playlister.",
    convexKind: "mutation",
    effect: "write",
    ref: api.screens.deleteMedia,
    convexRefName: "api.screens.deleteMedia",
    inputSchema: z.object({ mediaId: idStr }).strict(),
    requiredPermissions: ["screens.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Mediet slettes og fjernes fra alle skærmes playlister.",
  },

  // ── Organization (Logos, Custom Metrics, Feedback lookups) ────────────────
  {
    id: "organization.generateLogoUploadUrl",
    group: "organization",
    title: "Generér upload-URL til logo",
    description: "Opretter en kortlivet Convex upload-URL til organisationens logo eller brede logo. Kald derefter organization.setLogo eller organization.setWideLogo med storageId.",
    convexKind: "mutation",
    effect: "write",
    ref: api.organization.generateLogoUploadUrl,
    convexRefName: "api.organization.generateLogoUploadUrl",
    inputSchema: emptySchema,
    requiredPermissions: ["organization.settings"],
  },
  {
    id: "organization.setLogo",
    group: "organization",
    title: "Gem organisationslogo",
    description: "Tilknytter et uploadet storageId som organisationens kvadratiske logo.",
    convexKind: "mutation",
    effect: "write",
    ref: api.organization.setLogo,
    convexRefName: "api.organization.setLogo",
    inputSchema: z.object({ storageId: idStr }).strict(),
    requiredPermissions: ["organization.settings"],
  },
  {
    id: "organization.removeLogo",
    group: "organization",
    title: "Fjern organisationslogo",
    description: "Fjerner organisationens kvadratiske logo.",
    convexKind: "mutation",
    effect: "write",
    ref: api.organization.removeLogo,
    convexRefName: "api.organization.removeLogo",
    inputSchema: emptySchema,
    requiredPermissions: ["organization.settings"],
    destructive: true,
    destructiveWarning: "Organisationslogoet fjernes.",
  },
  {
    id: "organization.setWideLogo",
    group: "organization",
    title: "Gem bredt organisationslogo",
    description: "Tilknytter et uploadet storageId som organisationens brede logo.",
    convexKind: "mutation",
    effect: "write",
    ref: api.organization.setWideLogo,
    convexRefName: "api.organization.setWideLogo",
    inputSchema: z.object({ storageId: idStr }).strict(),
    requiredPermissions: ["organization.settings"],
  },
  {
    id: "organization.removeWideLogo",
    group: "organization",
    title: "Fjern bredt organisationslogo",
    description: "Fjerner organisationens brede logo.",
    convexKind: "mutation",
    effect: "write",
    ref: api.organization.removeWideLogo,
    convexRefName: "api.organization.removeWideLogo",
    inputSchema: emptySchema,
    requiredPermissions: ["organization.settings"],
    destructive: true,
    destructiveWarning: "Det brede organisationslogo fjernes.",
  },
  {
    id: "organization.listCustomMetrics",
    group: "organization",
    title: "Hent tilpassede målinger",
    description: "Henter organisationens bibliotek af tilpassede dashboard-målinger.",
    convexKind: "query",
    effect: "read",
    ref: api.customMetrics.list,
    convexRefName: "api.customMetrics.list",
    inputSchema: emptySchema,
    feature: "dashboard",
    requiredPermissions: ["dashboard.view"],
  },
  {
    id: "organization.listCustomMetricProductOptions",
    group: "organization",
    title: "Hent produktvalg til tilpasset måling",
    description: "Henter produkter der kan vælges i en produktgrupperet tilpasset måling.",
    convexKind: "query",
    effect: "read",
    ref: api.customMetrics.listProductOptions,
    convexRefName: "api.customMetrics.listProductOptions",
    inputSchema: z
      .object({
        spec: customMetricSpecSchema,
        scope: dashboardScopeSchema,
        range: dashboardRangeSchema,
        now: z
          .number()
          .int()
          .optional()
          .describe("Aktuelt Unix-tidsstempel i millisekunder (udfyldes automatisk hvis udeladt)."),
      })
      .strict(),
    buildArgs: (input) => ({
      ...input,
      now: (input.now as number | undefined) ?? Date.now(),
    }),
    feature: "dashboard",
    requiredPermissions: ["dashboard.manage"],
  },
  {
    id: "organization.listCustomMetricFilterValues",
    group: "organization",
    title: "Hent filterværdier til tilpasset måling",
    description: "Henter gyldige filterværdier for et felt i en tilpasset måling.",
    convexKind: "query",
    effect: "read",
    ref: api.customMetrics.listFilterValues,
    convexRefName: "api.customMetrics.listFilterValues",
    inputSchema: z
      .object({
        spec: customMetricSpecSchema,
        field: z.string().min(1).describe("Feltnavn der skal hentes filterværdier for."),
        scope: dashboardScopeSchema,
        range: dashboardRangeSchema,
        now: z
          .number()
          .int()
          .optional()
          .describe("Aktuelt Unix-tidsstempel i millisekunder (udfyldes automatisk hvis udeladt)."),
      })
      .strict(),
    buildArgs: (input) => ({
      ...input,
      now: (input.now as number | undefined) ?? Date.now(),
    }),
    feature: "dashboard",
    requiredPermissions: ["dashboard.manage"],
  },
  {
    id: "organization.previewCustomMetric",
    group: "organization",
    title: "Forhåndsvis tilpasset måling",
    description: "Beregner forhåndsvisning af en tilpasset måling uden at gemme den.",
    convexKind: "query",
    effect: "read",
    ref: api.customMetrics.preview,
    convexRefName: "api.customMetrics.preview",
    inputSchema: z
      .object({
        spec: customMetricSpecSchema,
        visualization: z.enum(visualizationIds).describe("Visualiseringstype til forhåndsvisning."),
        scope: dashboardScopeSchema,
        range: dashboardRangeSchema,
        now: z
          .number()
          .int()
          .optional()
          .describe("Aktuelt Unix-tidsstempel i millisekunder (udfyldes automatisk hvis udeladt)."),
      })
      .strict(),
    buildArgs: (input) => ({
      ...input,
      now: (input.now as number | undefined) ?? Date.now(),
    }),
    feature: "dashboard",
    requiredPermissions: ["dashboard.manage"],
  },
  {
    id: "organization.createCustomMetric",
    group: "organization",
    title: "Opret tilpasset måling",
    description: "Opretter en ny genbrugelig tilpasset måling i organisationens bibliotek.",
    convexKind: "mutation",
    effect: "write",
    ref: api.customMetrics.create,
    convexRefName: "api.customMetrics.create",
    inputSchema: z
      .object({
        name: z.string().min(1),
        description: z.string().optional(),
        spec: customMetricSpecSchema,
      })
      .strict(),
    feature: "dashboard",
    requiredPermissions: ["dashboard.manage"],
  },
  {
    id: "organization.updateCustomMetric",
    group: "organization",
    title: "Opdatér tilpasset måling",
    description: "Opdaterer en tilpasset måling. Læs først med organization.listCustomMetrics og send updatedAt som expectedUpdatedAt.",
    convexKind: "mutation",
    effect: "write",
    ref: api.customMetrics.update,
    convexRefName: "api.customMetrics.update",
    inputSchema: z
      .object({
        metricId: idStr.describe("Målings-ID (hentes med organization.listCustomMetrics)."),
        name: z.string().min(1),
        description: z.string().optional(),
        spec: customMetricSpecSchema,
        expectedUpdatedAt: z
          .number()
          .describe("Forventet updatedAt-tidsstempel fra organization.listCustomMetrics (optimistisk lås)."),
      })
      .strict(),
    feature: "dashboard",
    requiredPermissions: ["dashboard.manage"],
  },
  {
    id: "organization.removeCustomMetric",
    group: "organization",
    title: "Slet tilpasset måling",
    description: "Sletter en tilpasset måling permanent (kun muligt hvis den ikke bruges af widgets).",
    convexKind: "mutation",
    effect: "write",
    ref: api.customMetrics.remove,
    convexRefName: "api.customMetrics.remove",
    inputSchema: z.object({ metricId: idStr }).strict(),
    feature: "dashboard",
    requiredPermissions: ["dashboard.manage"],
    destructive: true,
    destructiveWarning: "Den tilpassede måling slettes permanent.",
  },
  {
    id: "organization.listFeedbackLinearTeams",
    group: "organization",
    title: "Hent Linear-teams til Feedback",
    description: "Slår tilgængelige Linear-teams op med organisationens gemte Linear API-nøgle (modtager aldrig nøgler via MCP).",
    convexKind: "action",
    effect: "read",
    ref: api.feedback.listLinearTeams,
    convexRefName: "api.feedback.listLinearTeams",
    inputSchema: emptySchema,
    buildArgs: () => ({}),
    requiredPermissions: ["organization.settings"],
  },
  {
    id: "organization.listFeedbackNotionDatabases",
    group: "organization",
    title: "Hent Notion-databaser til Feedback",
    description: "Slår tilgængelige Notion-databaser op med organisationens gemte Notion-token (modtager aldrig tokens via MCP).",
    convexKind: "action",
    effect: "read",
    ref: api.feedback.listNotionDatabases,
    convexRefName: "api.feedback.listNotionDatabases",
    inputSchema: emptySchema,
    buildArgs: () => ({}),
    requiredPermissions: ["organization.settings"],
  },

  // ── Users & Roles ─────────────────────────────────────────────────────────
  {
    id: "users.listMembers",
    group: "users",
    title: "Hent brugere",
    description: "Henter organisationens brugere inkl. rolle, lokationsadgang og kioskstatus.",
    convexKind: "query",
    effect: "read",
    ref: api.access.listMembers,
    convexRefName: "api.access.listMembers",
    inputSchema: z
      .object({
        search: z.string().optional(),
        role: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      })
      .strict(),
    requiredPermissions: ["members.manage"],
  },
  {
    id: "users.listInvitations",
    group: "users",
    title: "Hent brugerinvitationer",
    description: "Henter organisationens brugerinvitationer (standard: afventende).",
    convexKind: "query",
    effect: "read",
    ref: api.access.listInvitations,
    convexRefName: "api.access.listInvitations",
    inputSchema: z
      .object({
        status: z
          .enum(["pending", "accepted", "rejected", "canceled", "all"])
          .optional(),
        limit: z.number().int().min(1).max(200).optional(),
      })
      .strict(),
    requiredPermissions: ["members.manage"],
  },
  {
    id: "users.inviteMember",
    group: "users",
    title: "Invitér bruger",
    description: "Sender en e-mailinvitation til en ny bruger med den valgte rolle (inden for API-nøglens tilladelser; Administrator kan ikke inviteres via API-nøgle).",
    convexKind: "action",
    effect: "write",
    ref: api.access.inviteMember,
    convexRefName: "api.access.inviteMember",
    inputSchema: z
      .object({
        email: z.string().email(),
        role: z.string().min(1),
        resend: z.boolean().optional(),
      })
      .strict(),
    requiredPermissions: ["members.manage", "roles.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning:
      "Sender en ekstern invitations-e-mail til adressen og giver brugeren adgang til organisationen med den valgte rolle.",
  },
  {
    id: "users.cancelInvitation",
    group: "users",
    title: "Annullér invitation",
    description: "Annullerer en afventende brugerinvitation.",
    convexKind: "mutation",
    effect: "write",
    ref: api.access.cancelInvitation,
    convexRefName: "api.access.cancelInvitation",
    inputSchema: z.object({ invitationId: idStr }).strict(),
    requiredPermissions: ["members.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Invitationen annulleres, og invitationslinket bliver ugyldigt.",
  },
  {
    id: "users.updateMemberRole",
    group: "users",
    title: "Skift brugerens rolle",
    description: "Ændrer rollen på en eksisterende bruger (både nuværende og ny rolle skal ligge inden for API-nøglens tilladelser).",
    convexKind: "mutation",
    effect: "write",
    ref: api.access.updateMemberRole,
    convexRefName: "api.access.updateMemberRole",
    inputSchema: z
      .object({ memberId: idStr, role: z.string().min(1) })
      .strict(),
    requiredPermissions: ["members.manage", "roles.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning:
      "Ændrer brugerens rolle og tilladelser i organisationen med det samme.",
  },
  {
    id: "users.removeMember",
    group: "users",
    title: "Fjern bruger",
    description: "Fjerner en bruger fra organisationen og rydder lokationsadgang (og kioskdata hvis det er en kioskkonto).",
    convexKind: "mutation",
    effect: "write",
    ref: api.access.removeMember,
    convexRefName: "api.access.removeMember",
    inputSchema: z.object({ memberId: idStr }).strict(),
    requiredPermissions: ["members.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Brugeren mister adgangen til organisationen.",
  },
  {
    id: "users.listMemberLocationAccess",
    group: "users",
    title: "Hent brugernes lokationsadgang",
    description: "Henter lokationsadgang pr. bruger samt tilgængelige lokationer og operatører.",
    convexKind: "query",
    effect: "read",
    ref: api.access.listMemberLocationAccess,
    convexRefName: "api.access.listMemberLocationAccess",
    inputSchema: emptySchema,
    requiredPermissions: ["members.manage"],
  },
  {
    id: "users.setMemberLocationAccess",
    group: "users",
    title: "Opdatér brugerens lokationsadgang",
    description: "Sætter hvilke lokationer en bruger har adgang til (alle, udvalgte eller operatør) med begrundelse (reason).",
    convexKind: "mutation",
    effect: "write",
    ref: api.access.setMemberLocationAccess,
    convexRefName: "api.access.setMemberLocationAccess",
    inputSchema: z
      .object({
        userId: idStr,
        scope: z.enum(["all", "selected", "operator"]),
        locationIds: z.array(idStr),
        operatorId: idStr.optional(),
        reason: z.string().min(1),
      })
      .strict(),
    requiredPermissions: ["members.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning:
      "Erstatter brugerens lokationsadgang med det samme. Læs først med users.listMemberLocationAccess og send den komplette konfiguration.",
  },
  {
    id: "users.listRoles",
    group: "users",
    title: "Hent roller",
    description: "Henter nøgler og navne på alle roller i organisationen.",
    convexKind: "query",
    effect: "read",
    ref: api.access.listRoles,
    convexRefName: "api.access.listRoles",
    inputSchema: emptySchema,
    requiredPermissions: ["members.manage"],
  },
  {
    id: "users.listRolePermissions",
    group: "users",
    title: "Hent roller og tilladelser",
    description: "Henter alle roller med deres aktuelle tilladelser og datavisningsniveau (granularity).",
    convexKind: "query",
    effect: "read",
    ref: api.access.listRolePermissions,
    convexRefName: "api.access.listRolePermissions",
    inputSchema: emptySchema,
    requiredPermissions: ["roles.manage"],
  },
  {
    id: "users.ensureRoles",
    group: "users",
    title: "Sikr systemroller",
    description: "Sikrer at standardrollerne (Administrator, Manager, Medlem) er oprettet i organisationen.",
    convexKind: "mutation",
    effect: "write",
    ref: api.access.ensureRoles,
    convexRefName: "api.access.ensureRoles",
    inputSchema: emptySchema,
    requiredPermissions: ["roles.manage"],
  },
  {
    id: "users.createRole",
    group: "users",
    title: "Opret rolle",
    description: "Opretter en ny brugerdefineret rolle uden tilladelser.",
    convexKind: "mutation",
    effect: "write",
    ref: api.access.createRole,
    convexRefName: "api.access.createRole",
    inputSchema: z.object({ name: z.string().min(1) }).strict(),
    requiredPermissions: ["roles.manage"],
  },
  {
    id: "users.renameRole",
    group: "users",
    title: "Omdøb rolle",
    description: "Ændrer visningsnavnet på en brugerdefineret rolle (API-nøglen kan ikke omdøbe sin egen rolle).",
    convexKind: "mutation",
    effect: "write",
    ref: api.access.renameRole,
    convexRefName: "api.access.renameRole",
    inputSchema: z
      .object({ role: z.string().min(1), name: z.string().min(1) })
      .strict(),
    requiredPermissions: ["roles.manage"],
  },
  {
    id: "users.deleteRole",
    group: "users",
    title: "Slet rolle",
    description: "Sletter en ubrugt brugerdefineret rolle.",
    convexKind: "mutation",
    effect: "write",
    ref: api.access.deleteRole,
    convexRefName: "api.access.deleteRole",
    inputSchema: z.object({ role: z.string().min(1) }).strict(),
    requiredPermissions: ["roles.manage"],
    destructive: true,
    destructiveWarning: "Rollen slettes permanent.",
  },
  {
    id: "users.saveRolePermissions",
    group: "users",
    title: "Gem rolletilladelser",
    description: "Erstatter alle tilladelser for en rolle. Læs altid først med users.listRolePermissions og send hele listen samt reason. API-nøglen kan ikke ændre sin egen rolle eller tildele tilladelser uden for sin egen politik.",
    convexKind: "mutation",
    effect: "write",
    ref: api.access.saveRolePermissions,
    convexRefName: "api.access.saveRolePermissions",
    inputSchema: z
      .object({
        role: z.string().min(1),
        permissions: z.array(z.string()),
        granularity: z.enum(["detail", "aggregate", "anonymous"]).optional(),
        reason: z.string().min(1),
      })
      .strict(),
    requiredPermissions: ["roles.manage"],
    destructive: true,
    destructiveWarning:
      "Erstatter alle tilladelser for rollen og påvirker alle brugere med rollen med det samme. Læs altid først med users.listRolePermissions og send den komplette liste.",
  },

  // ── Integrations: OnlinePOS ───────────────────────────────────────────────
  {
    id: "onlinepos.listProducts",
    group: "integrations.onlinepos",
    title: "Hent OnlinePOS-produkter",
    description: "Henter produkter direkte fra den forbundne OnlinePOS-masterforbindelse.",
    convexKind: "action",
    effect: "read",
    ref: api.onlinePos.listProducts,
    convexRefName: "api.onlinePos.listProducts",
    inputSchema: z.object({ integrationId: idStr.optional() }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.listMappingOptions",
    group: "integrations.onlinepos",
    title: "Hent OnlinePOS-koblingsmuligheder",
    description: "Henter eksisterende produktkoblinger og masterforbindelser i OnlinePOS.",
    convexKind: "query",
    effect: "read",
    ref: api.onlinePos.listMappingOptions,
    convexRefName: "api.onlinePos.listMappingOptions",
    inputSchema: z.object({ integrationId: idStr.optional() }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.getProductMapping",
    group: "integrations.onlinepos",
    title: "Hent OnlinePOS-produktkobling",
    description: "Henter OnlinePOS-koblingen for ét produkt.",
    convexKind: "query",
    effect: "read",
    ref: api.onlinePos.getProductMapping,
    convexRefName: "api.onlinePos.getProductMapping",
    inputSchema: z
      .object({ integrationId: idStr.optional(), productId: idStr })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.setProductMapping",
    group: "integrations.onlinepos",
    title: "Gem OnlinePOS-produktkobling",
    description: "Kobler et produkt til et OnlinePOS-produkt-id (eller fjerner koblingen med null).",
    convexKind: "action",
    effect: "write",
    ref: api.onlinePos.setProductMapping,
    convexRefName: "api.onlinePos.setProductMapping",
    inputSchema: z
      .object({
        integrationId: idStr.optional(),
        productId: idStr,
        onlinePosProductId: z.number().int().positive().nullable(),
        previousOnlinePosProductId: z.number().int().positive().nullable().optional(),
      })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.getModifierMappings",
    group: "integrations.onlinepos",
    title: "Hent OnlinePOS-tilpasningskoblinger",
    description: "Henter koblinger mellem OnlinePOS-tilvalg/fravalg og ingredienser.",
    convexKind: "query",
    effect: "read",
    ref: api.onlinePos.getModifierMappings,
    convexRefName: "api.onlinePos.getModifierMappings",
    inputSchema: z.object({ integrationId: idStr.optional() }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.setModifierMapping",
    group: "integrations.onlinepos",
    title: "Gem OnlinePOS-tilpasningskobling",
    description: "Kobler en tilpasning (addition/removal) til et OnlinePOS-produkt-id (eller null).",
    convexKind: "action",
    effect: "write",
    ref: api.onlinePos.setModifierMapping,
    convexRefName: "api.onlinePos.setModifierMapping",
    inputSchema: z
      .object({
        expectedIntegrationId: idStr,
        kind: z.enum(["addition", "removal"]),
        ingredientProductId: idStr,
        onlinePosProductId: z.number().int().positive().nullable(),
        previousOnlinePosProductId: z.number().int().positive().nullable().optional(),
      })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.getIngredientAdditionSettings",
    group: "integrations.onlinepos",
    title: "Hent OnlinePOS-tilvalgsindstillinger for produkt",
    description: "Henter ingredienstilvalgskoblinger i OnlinePOS.",
    convexKind: "query",
    effect: "read",
    ref: api.onlinePos.getIngredientAdditionSettings,
    convexRefName: "api.onlinePos.getIngredientAdditionSettings",
    inputSchema: z
      .object({ integrationId: idStr.optional(), productId: idStr.optional() })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.setIngredientAdditionMappings",
    group: "integrations.onlinepos",
    title: "Gem OnlinePOS-tilvalgskoblinger for produkt",
    description: "Gemmer OnlinePOS-koblinger for tilvalgsingredienser på et produkt.",
    convexKind: "action",
    effect: "write",
    ref: api.onlinePos.setIngredientAdditionMappings,
    convexRefName: "api.onlinePos.setIngredientAdditionMappings",
    inputSchema: z
      .object({
        productId: idStr.describe("Produkt-ID (hentes med products.list)."),
        expectedIntegrationId: idStr.describe(
          "OnlinePOS-forbindelsens ID (hentes med onlinepos.listLocationConnections).",
        ),
        mappings: z
          .array(ingredientOnlinePosMappingSchema)
          .describe("Koblinger mellem tilvalgsingrediens og OnlinePOS-produkt."),
      })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
    destructive: true,
    destructiveWarning:
      "Erstatter alle OnlinePOS-tilvalgskoblinger for produktet. Læs først med onlinepos.getIngredientAdditionSettings og send den komplette liste.",
  },
  {
    id: "onlinepos.getIngredientRemovalSettings",
    group: "integrations.onlinepos",
    title: "Hent OnlinePOS-fravalgsindstillinger for produkt",
    description: "Henter ingrediensfravalgskoblinger i OnlinePOS.",
    convexKind: "query",
    effect: "read",
    ref: api.onlinePos.getIngredientRemovalSettings,
    convexRefName: "api.onlinePos.getIngredientRemovalSettings",
    inputSchema: z
      .object({ integrationId: idStr.optional(), productId: idStr.optional() })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.setIngredientRemovalMappings",
    group: "integrations.onlinepos",
    title: "Gem OnlinePOS-fravalgskoblinger for produkt",
    description: "Gemmer OnlinePOS-koblinger for fravalgsingredienser på et produkt.",
    convexKind: "action",
    effect: "write",
    ref: api.onlinePos.setIngredientRemovalMappings,
    convexRefName: "api.onlinePos.setIngredientRemovalMappings",
    inputSchema: z
      .object({
        productId: idStr.describe("Produkt-ID (hentes med products.list)."),
        expectedIntegrationId: idStr
          .optional()
          .describe("Valgfrit OnlinePOS-forbindelses-ID (hentes med onlinepos.listLocationConnections)."),
        mappings: z
          .array(ingredientOnlinePosMappingSchema)
          .describe("Koblinger mellem fravalgsingrediens og OnlinePOS-produkt."),
      })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
    destructive: true,
    destructiveWarning:
      "Erstatter alle OnlinePOS-fravalgskoblinger for produktet. Læs først med onlinepos.getIngredientRemovalSettings og send den komplette liste.",
  },
  {
    id: "onlinepos.listLocationConnections",
    group: "integrations.onlinepos",
    title: "Hent OnlinePOS-lokationsforbindelser",
    description: "Henter tilknyttede OnlinePOS-forbindelser og mastervalg pr. lokation.",
    convexKind: "query",
    effect: "read",
    ref: api.onlinePos.listLocationConnections,
    convexRefName: "api.onlinePos.listLocationConnections",
    inputSchema: emptySchema,
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.setLocationMaster",
    group: "integrations.onlinepos",
    title: "Vælg OnlinePOS-master for lokation",
    description: "Tilknytter en lokation til en bestemt OnlinePOS-masterforbindelse.",
    convexKind: "mutation",
    effect: "write",
    ref: api.onlinePos.setLocationMaster,
    convexRefName: "api.onlinePos.setLocationMaster",
    inputSchema: z.object({ locationId: idStr, integrationId: idStr }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
    destructive: true,
    destructiveWarning:
      "Skifter hvilken OnlinePOS-masterforbindelse og produktkatalog lokationen bruger til salg og lagersynkronisering.",
  },
  {
    id: "onlinepos.renameConnection",
    group: "integrations.onlinepos",
    title: "Omdøb OnlinePOS-masterforbindelse",
    description: "Ændrer visningsnavnet på en OnlinePOS-masterforbindelse.",
    convexKind: "mutation",
    effect: "write",
    ref: api.onlinePos.renameConnection,
    convexRefName: "api.onlinePos.renameConnection",
    inputSchema: z
      .object({ integrationId: idStr, name: z.string().min(1) })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
  },
  {
    id: "onlinepos.disconnect",
    group: "integrations.onlinepos",
    title: "Afbryd OnlinePOS-masterforbindelse",
    description: "Afbryder en OnlinePOS-masterforbindelse uden at slette historiske salgsdata.",
    convexKind: "mutation",
    effect: "write",
    ref: api.onlinePos.disconnect,
    convexRefName: "api.onlinePos.disconnect",
    inputSchema: z.object({ integrationId: idStr }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "OnlinePOS-masterforbindelsen afbrydes. Legitimationsoplysninger fjernes og skal indtastes igen i browseren ved genforbindelse.",
  },
  {
    id: "onlinepos.disconnectLocation",
    group: "integrations.onlinepos",
    title: "Afbryd OnlinePOS på lokation",
    description: "Afbryder OnlinePOS-forbindelsen på én lokation.",
    convexKind: "mutation",
    effect: "write",
    ref: api.onlinePos.disconnectLocation,
    convexRefName: "api.onlinePos.disconnectLocation",
    inputSchema: z.object({ locationId: idStr }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
    destructive: true,
    destructiveWarning: "Lokationens OnlinePOS-forbindelse afbrydes.",
  },
  {
    id: "onlinepos.listMenus",
    group: "integrations.onlinepos",
    title: "Hent OnlinePOS-menuer",
    description: "Henter opsatte OnlinePOS-menuer og deres produktgrupper.",
    convexKind: "query",
    effect: "read",
    ref: api.onlinePosMenus.list,
    convexRefName: "api.onlinePosMenus.list",
    inputSchema: z.object({ integrationId: idStr.optional() }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.listMenuProducts",
    group: "integrations.onlinepos",
    title: "Hent OnlinePOS-produkter til menuer",
    description: "Henter OnlinePOS-produkter som kan kobles til en menu.",
    convexKind: "action",
    effect: "read",
    ref: api.onlinePosMenus.listOnlinePosProducts,
    convexRefName: "api.onlinePosMenus.listOnlinePosProducts",
    inputSchema: z.object({ integrationId: idStr.optional() }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.saveMenu",
    group: "integrations.onlinepos",
    title: "Gem OnlinePOS-menu",
    description: "Opretter eller opdaterer en OnlinePOS-menu med grupper og produkter.",
    convexKind: "action",
    effect: "write",
    ref: api.onlinePosMenus.save,
    convexRefName: "api.onlinePosMenus.save",
    inputSchema: z
      .object({
        integrationId: idStr
          .optional()
          .describe("Valgfrit OnlinePOS-forbindelses-ID (hentes med onlinepos.listLocationConnections)."),
        menuId: idStr
          .nullable()
          .describe("Eksisterende menu-ID (hentes med onlinepos.listMenus) eller null for ny menu."),
        name: z.string().min(1).describe("Menunavn."),
        onlinePosProductId: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("OnlinePOS-produktets numeriske ID (hentes med onlinepos.listMenuOnlinePosProducts)."),
        groups: z
          .array(
            z
              .object({
                id: z.string().min(1).describe("Unikt gruppe-ID inden for menuen."),
                title: z.string().min(1).describe("Gruppens titel (fx 'Drikkevarer')."),
                quantity: z.number().int().positive().describe("Antal valg i gruppen."),
                productIds: z
                  .array(idStr)
                  .describe("Produkt-ID'er i gruppen (hentes med products.list)."),
              })
              .strict(),
          )
          .describe("Menugrupper og deres produkter (maks. 20)."),
      })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.removeMenu",
    group: "integrations.onlinepos",
    title: "Slet OnlinePOS-menu",
    description: "Sletter en OnlinePOS-menu.",
    convexKind: "mutation",
    effect: "write",
    ref: api.onlinePosMenus.remove,
    convexRefName: "api.onlinePosMenus.remove",
    inputSchema: z.object({ menuId: idStr }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
    destructive: true,
    destructiveWarning: "OnlinePOS-menuen slettes permanent.",
  },
  {
    id: "onlinepos.linkMenuSoldProduct",
    group: "integrations.onlinepos",
    title: "Kobl solgt OnlinePOS-produkt til menu",
    description: "Tilføjer et observeret solgt OnlinePOS-produkt til en eksisterende menu.",
    convexKind: "mutation",
    effect: "write",
    ref: api.onlinePosMenus.linkSoldProduct,
    convexRefName: "api.onlinePosMenus.linkSoldProduct",
    inputSchema: z
      .object({
        integrationId: idStr,
        menuId: idStr,
        onlinePosProductId: z.number().int().positive(),
      })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.unlinkMenuProduct",
    group: "integrations.onlinepos",
    title: "Fjern OnlinePOS-produkt fra menu",
    description: "Fjerner en OnlinePOS-produktkobling fra en menu.",
    convexKind: "mutation",
    effect: "write",
    ref: api.onlinePosMenus.unlinkOnlinePosProduct,
    convexRefName: "api.onlinePosMenus.unlinkOnlinePosProduct",
    inputSchema: z
      .object({
        menuId: idStr,
        onlinePosProductId: z.number().int().positive(),
        integrationId: idStr.optional(),
      })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
    destructive: true,
    destructiveWarning: "OnlinePOS-produktet fjernes fra menuen.",
  },
  {
    id: "onlinepos.getUnmappedSales",
    group: "integrations.onlinepos",
    title: "Hent ukoblede OnlinePOS-salg",
    description: "Viser solgte OnlinePOS-produkter uden kobling siden et givent tidspunkt (epoch ms).",
    convexKind: "query",
    effect: "read",
    ref: api.integrations.onlinepos.salesAlerts.getUnmappedSales,
    convexRefName: "api.integrations.onlinepos.salesAlerts.getUnmappedSales",
    inputSchema: z.object({ since: z.number().int().positive() }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.getProductsWithoutIngredients",
    group: "integrations.onlinepos",
    title: "Hent solgte produkter uden ingredienser",
    description: "Viser koblede solgte produkter som mangler ingredienser.",
    convexKind: "query",
    effect: "read",
    ref: api.integrations.onlinepos.salesAlerts.getProductsWithoutIngredients,
    convexRefName:
      "api.integrations.onlinepos.salesAlerts.getProductsWithoutIngredients",
    inputSchema: z.object({ since: z.number().int().positive() }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "onlinepos.getUncoupledModifiers",
    group: "integrations.onlinepos",
    title: "Hent ukoblede OnlinePOS-tilpasninger",
    description: "Viser observerede tilpasninger fra salg der mangler kobling.",
    convexKind: "query",
    effect: "read",
    ref: api.integrations.onlinepos.salesAlerts.getUncoupledModifiers,
    convexRefName: "api.integrations.onlinepos.salesAlerts.getUncoupledModifiers",
    inputSchema: z.object({ since: z.number().int().positive() }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "onlinepos.getModifierSetup",
    group: "integrations.onlinepos",
    title: "Hent opsætning for tilpasningsadvarsel",
    description: "Henter produkt- og tilpasningsoplysninger til løsning af en tilpasningsadvarsel.",
    convexKind: "query",
    effect: "read",
    ref: api.integrations.onlinepos.salesAlerts.getModifierSetup,
    convexRefName: "api.integrations.onlinepos.salesAlerts.getModifierSetup",
    inputSchema: z
      .object({
        ingredientProductId: idStr,
        kind: z.enum(["addition", "removal"]),
      })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "onlinepos.setSoldProductIgnored",
    group: "integrations.onlinepos",
    title: "Ignorér/vis ukoblet salgsprodukt",
    description: "Markerer om et ukoblet OnlinePOS-salgsprodukt skal ignoreres i advarsler.",
    convexKind: "mutation",
    effect: "write",
    ref: api.integrations.onlinepos.salesAlerts.setSoldProductIgnored,
    convexRefName: "api.integrations.onlinepos.salesAlerts.setSoldProductIgnored",
    inputSchema: z
      .object({
        integrationId: idStr,
        onlinePosProductId: z.number().int().positive(),
        ignored: z.boolean(),
      })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.setMissingIngredientsIgnored",
    group: "integrations.onlinepos",
    title: "Ignorér/vis advarsel om manglende ingredienser",
    description: "Markerer om advarslen om manglende ingredienser for et produkt skal ignoreres.",
    convexKind: "mutation",
    effect: "write",
    ref: api.integrations.onlinepos.salesAlerts.setMissingIngredientsIgnored,
    convexRefName:
      "api.integrations.onlinepos.salesAlerts.setMissingIngredientsIgnored",
    inputSchema: z.object({ productId: idStr, ignored: z.boolean() }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "onlinepos.setModifierPairIgnored",
    group: "integrations.onlinepos",
    title: "Ignorér/vis ukoblet tilpasningspar",
    description: "Markerer om en ukoblet kombination af OnlinePOS-tilpasning og produkt skal ignoreres.",
    convexKind: "mutation",
    effect: "write",
    ref: api.integrations.onlinepos.salesAlerts.setModifierPairIgnored,
    convexRefName:
      "api.integrations.onlinepos.salesAlerts.setModifierPairIgnored",
    inputSchema: z
      .object({
        integrationId: idStr,
        onlinePosProductId: z.number().int().positive(),
        productId: idStr,
        ignored: z.boolean(),
      })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["catalog.manage"],
  },
  {
    id: "onlinepos.backfillRecentPaymentTypes",
    group: "integrations.onlinepos",
    title: "Efterudfyld betalingstyper på seneste salg",
    description: "Igangsætter efterudfyldning af betalingstyper for nylige salg.",
    convexKind: "mutation",
    effect: "write",
    ref: api.integrations.onlinepos.channels.backfillRecentPaymentTypes,
    convexRefName:
      "api.integrations.onlinepos.channels.backfillRecentPaymentTypes",
    inputSchema: emptySchema,
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning:
      "Igangsætter masseopdatering af betalingstyper på tværs af organisationens seneste salg.",
  },
  {
    id: "onlinepos.importSalesHistory",
    group: "integrations.onlinepos",
    title: "Importér OnlinePOS-salgshistorik",
    description: "Starter import af historiske salg fra en startdato (YYYY-MM-DD).",
    convexKind: "mutation",
    effect: "write",
    ref: api.onlinePosSync.importSalesHistory,
    convexRefName: "api.onlinePosSync.importSalesHistory",
    inputSchema: z
      .object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning:
      "Igangsætter en omfattende import og opdatering af historiske OnlinePOS-salg for alle tilknyttede lokationer fra den valgte dato.",
  },
  {
    id: "onlinepos.retryStock",
    group: "integrations.onlinepos",
    title: "Genforsøg OnlinePOS-lagersynkronisering",
    description: "Genforsøger fejlede lagerposteringer fra OnlinePOS på en lokation.",
    convexKind: "mutation",
    effect: "write",
    ref: api.onlinePosStock.retry,
    convexRefName: "api.onlinePosStock.retry",
    inputSchema: z.object({ locationId: idStr }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.getSalesContext",
    group: "integrations.onlinepos",
    title: "Hent salgskontekst",
    description: "Henter lokationer og synkroniseringsstatus for gemte salg.",
    convexKind: "query",
    effect: "read",
    ref: api.sales.getContext,
    convexRefName: "api.sales.getContext",
    inputSchema: emptySchema,
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.inspectStoredSales",
    group: "integrations.onlinepos",
    title: "Inspicér gemte salg for dato",
    description: "Viser gemte dagsopsummeringer og ordrer for en bestemt dato (YYYY-MM-DD).",
    convexKind: "query",
    effect: "read",
    ref: api.sales.inspectStoredSales,
    convexRefName: "api.sales.inspectStoredSales",
    inputSchema: z
      .object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
      .strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
  },
  {
    id: "onlinepos.listSalesOrders",
    group: "integrations.onlinepos",
    title: "Hent salgsordrer (pagineret)",
    description: "Henter gemte salgsordrer for et tidsinterval (epoch ms) sidevis.",
    convexKind: "query",
    effect: "read",
    ref: api.sales.listOrders,
    convexRefName: "api.sales.listOrders",
    inputSchema: z
      .object({
        locationId: idStr.nullable(),
        from: z.number().int(),
        to: z.number().int(),
        ...paginationFields,
      })
      .strict(),
    buildArgs: withPagination,
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.getSalesOrder",
    group: "integrations.onlinepos",
    title: "Hent salgsordredetaljer",
    description: "Henter linjer og detaljer for én gemt salgsordre.",
    convexKind: "query",
    effect: "read",
    ref: api.sales.getOrder,
    convexRefName: "api.sales.getOrder",
    inputSchema: z.object({ orderId: idStr }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "onlinepos.requestSalesSync",
    group: "integrations.onlinepos",
    title: "Anmod om salgssynkronisering",
    description: "Igangsætter en manuel salgssynkronisering for en lokation (eller alle lokationer med locationId: null).",
    convexKind: "mutation",
    effect: "write",
    ref: api.sales.requestSync,
    convexRefName: "api.sales.requestSync",
    inputSchema: z.object({ locationId: idStr.nullable() }).strict(),
    integration: "onlinepos",
    requiredPermissions: ["integrations.manage"],
  },

  // ── Integrations: Workfeed ────────────────────────────────────────────────
  {
    id: "workfeed.getSettings",
    group: "integrations.workfeed",
    title: "Hent Workfeed-status",
    description: "Henter forbindelsesstatus og metadata for Workfeed (returnerer aldrig API-nøgle).",
    convexKind: "query",
    effect: "read",
    ref: api.workfeed.getSettings,
    convexRefName: "api.workfeed.getSettings",
    inputSchema: emptySchema,
    integration: "workfeed",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "workfeed.listDepartments",
    group: "integrations.workfeed",
    title: "Hent Workfeed-afdelinger",
    description: "Henter afdelinger fra den forbundne Workfeed-konto.",
    convexKind: "action",
    effect: "read",
    ref: api.workfeed.listDepartments,
    convexRefName: "api.workfeed.listDepartments",
    inputSchema: emptySchema,
    integration: "workfeed",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "workfeed.listLocationMappings",
    group: "integrations.workfeed",
    title: "Hent Workfeed-lokationskoblinger",
    description: "Henter koblinger mellem lokationer og Workfeed-afdelinger.",
    convexKind: "query",
    effect: "read",
    ref: api.workfeed.listLocationMappings,
    convexRefName: "api.workfeed.listLocationMappings",
    inputSchema: emptySchema,
    integration: "workfeed",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "workfeed.saveLocationMapping",
    group: "integrations.workfeed",
    title: "Kobl lokation til Workfeed-afdeling",
    description: "Gemmer kobling mellem en lokation og en Workfeed-afdeling.",
    convexKind: "action",
    effect: "write",
    ref: api.workfeed.saveLocationMapping,
    convexRefName: "api.workfeed.saveLocationMapping",
    inputSchema: z
      .object({ locationId: idStr, departmentId: z.string().min(1) })
      .strict(),
    integration: "workfeed",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "workfeed.removeLocationMapping",
    group: "integrations.workfeed",
    title: "Fjern Workfeed-lokationskobling",
    description: "Fjerner koblingen mellem en lokation og Workfeed.",
    convexKind: "mutation",
    effect: "write",
    ref: api.workfeed.removeLocationMapping,
    convexRefName: "api.workfeed.removeLocationMapping",
    inputSchema: z.object({ locationId: idStr }).strict(),
    integration: "workfeed",
    requiredPermissions: ["integrations.manage"],
    destructive: true,
    destructiveWarning: "Koblingen til Workfeed-afdelingen fjernes for lokationen.",
  },
  {
    id: "workfeed.disconnect",
    group: "integrations.workfeed",
    title: "Afbryd Workfeed",
    description: "Afbryder Workfeed-forbindelsen uden at slette historik.",
    convexKind: "mutation",
    effect: "write",
    ref: api.workfeed.disconnect,
    convexRefName: "api.workfeed.disconnect",
    inputSchema: emptySchema,
    integration: "workfeed",
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Workfeed-forbindelsen afbrydes og skal forbindes igen i browseren.",
  },

  // ── Integrations: Wolt ────────────────────────────────────────────────────
  {
    id: "wolt.getOverview",
    group: "integrations.wolt",
    title: "Hent Wolt-oversigt",
    description: "Henter forbindelsesstatus pr. lokation, partner-venue-koblinger, dead-letters og produktkoblinger for Wolt.",
    convexKind: "query",
    effect: "read",
    ref: api.wolt.getIntegrationOverview,
    convexRefName: "api.wolt.getIntegrationOverview",
    inputSchema: emptySchema,
    integration: "wolt",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "wolt.getCredentialsStatus",
    group: "integrations.wolt",
    title: "Hent Wolt-nøglestatus",
    description: "Viser om Wolt-nøgler er opsat og miljø (returnerer aldrig hemmeligheder).",
    convexKind: "query",
    effect: "read",
    ref: api.woltCredentials.getSettings,
    convexRefName: "api.woltCredentials.getSettings",
    inputSchema: emptySchema,
    integration: "wolt",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "wolt.listObservedItems",
    group: "integrations.wolt",
    title: "Hent observerede Wolt-varer",
    description: "Henter varer observeret i Wolt-ordrer til produktkobling.",
    convexKind: "query",
    effect: "read",
    ref: api.wolt.listObservedItems,
    convexRefName: "api.wolt.listObservedItems",
    inputSchema: z.object({ locationId: idStr.nullable() }).strict(),
    integration: "wolt",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "wolt.setPartnerVenueMapping",
    group: "integrations.wolt",
    title: "Gem Wolt partner-venue-id",
    description: "Knytter et Wolt partner-venue-id til en lokation.",
    convexKind: "mutation",
    effect: "write",
    ref: api.wolt.setPartnerVenueMapping,
    convexRefName: "api.wolt.setPartnerVenueMapping",
    inputSchema: z
      .object({ locationId: idStr, partnerVenueId: z.string().min(1) })
      .strict(),
    integration: "wolt",
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
  },
  {
    id: "wolt.removePartnerVenueMapping",
    group: "integrations.wolt",
    title: "Fjern Wolt partner-venue-id",
    description: "Fjerner partner-venue-koblingen fra en lokation.",
    convexKind: "mutation",
    effect: "write",
    ref: api.wolt.removePartnerVenueMapping,
    convexRefName: "api.wolt.removePartnerVenueMapping",
    inputSchema: z.object({ locationId: idStr }).strict(),
    integration: "wolt",
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Partner-venue-koblingen fjernes fra lokationen.",
  },
  {
    id: "wolt.saveProductMapping",
    group: "integrations.wolt",
    title: "Gem Wolt-produktkobling",
    description: "Kobler en Wolt-vare (via SKU, GTIN, POS-id eller navn) til et produkt i kataloget.",
    convexKind: "mutation",
    effect: "write",
    ref: api.wolt.saveProductMapping,
    convexRefName: "api.wolt.saveProductMapping",
    inputSchema: z
      .object({
        locationId: idStr.nullable(),
        matchType: z.enum(["sku", "gtin", "posId", "name"]),
        matchValue: z.string().min(1),
        productId: idStr,
      })
      .strict(),
    integration: "wolt",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "wolt.deleteProductMapping",
    group: "integrations.wolt",
    title: "Slet Wolt-produktkobling",
    description: "Fjerner en Wolt-produktkobling.",
    convexKind: "mutation",
    effect: "write",
    ref: api.wolt.deleteProductMapping,
    convexRefName: "api.wolt.deleteProductMapping",
    inputSchema: z.object({ mappingId: idStr }).strict(),
    integration: "wolt",
    requiredPermissions: ["integrations.manage"],
    destructive: true,
    destructiveWarning: "Wolt-produktkoblingen slettes.",
  },
  {
    id: "wolt.retryDeadLetters",
    group: "integrations.wolt",
    title: "Genforsøg fejlede Wolt-hændelser",
    description: "Sætter op til 100 fejlede (dead-letter) Wolt-webhook-hændelser i kø igen for en lokation.",
    convexKind: "mutation",
    effect: "write",
    ref: api.wolt.retryDeadLetters,
    convexRefName: "api.wolt.retryDeadLetters",
    inputSchema: z.object({ locationId: idStr }).strict(),
    integration: "wolt",
    requiredPermissions: ["integrations.manage"],
  },
  {
    id: "wolt.disconnectLocation",
    group: "integrations.wolt",
    title: "Afbryd Wolt på lokation",
    description: "Afbryder Wolt-forbindelsen på en lokation uden at slette ordrehistorik.",
    convexKind: "mutation",
    effect: "write",
    ref: api.wolt.disconnectLocation,
    convexRefName: "api.wolt.disconnectLocation",
    inputSchema: z.object({ locationId: idStr }).strict(),
    integration: "wolt",
    requiredPermissions: ["integrations.manage"],
    destructive: true,
    destructiveWarning: "Lokationens Wolt-forbindelse afbrydes og skal godkendes igen i browseren.",
  },

  // ── Integrations: e-conomic ───────────────────────────────────────────────
  {
    id: "economic.listJournals",
    group: "integrations.economic",
    title: "Hent e-conomic-kassekladder",
    description: "Henter tilgængelige kassekladder fra den forbundne e-conomic-aftale.",
    convexKind: "action",
    effect: "read",
    ref: api.economic.listJournals,
    convexRefName: "api.economic.listJournals",
    inputSchema: emptySchema,
    integration: "economic",
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
  },
  {
    id: "economic.listJournalEntries",
    group: "integrations.economic",
    title: "Hent posteringer i en e-conomic-kassekladde",
    description:
      "Henter de ikke-bogførte posteringer i en kassekladde direkte fra e-conomic. Udelad journalNumber for at bruge kassekladden, der er valgt for Økonomi; andre numre kan findes med economic.listJournals, som kræver tilladelsen integrations.manage. Beløb er i øre (minor units): amount i posteringens valuta (currency), amountInBaseCurrency i aftalens grundvaluta. Datoer er YYYY-MM-DD.",
    convexKind: "action",
    effect: "read",
    ref: api.economicFinance.listJournalEntries,
    convexRefName: "api.economicFinance.listJournalEntries",
    inputSchema: z
      .object({
        journalNumber: z.number().int().positive().optional().describe("Kassekladdens nummer i e-conomic."),
      })
      .strict(),
    integration: "economic",
    requiredPermissions: ["finance.view"],
    requiresAllLocations: true,
  },
  {
    id: "economic.listBookedEntries",
    group: "integrations.economic",
    title: "Hent bogførte posteringer fra e-conomic",
    description:
      "Henter bogførte posteringer på tværs af alle konti direkte fra e-conomic for en periode (bogføringsdato). entryType er e-conomics posteringstype, fx financeVoucher, supplierInvoice eller customerPayment. Beløb er i øre (minor units): amount i posteringens valuta (currency), amountInBaseCurrency i aftalens grundvaluta. Datoer er YYYY-MM-DD.",
    convexKind: "action",
    effect: "read",
    ref: api.economicFinance.listBookedEntries,
    convexRefName: "api.economicFinance.listBookedEntries",
    inputSchema: dateRangeSchema(92, {}),
    integration: "economic",
    requiredPermissions: ["finance.view"],
    requiresAllLocations: true,
  },
  {
    id: "economic.listSuppliers",
    group: "integrations.economic",
    title: "Hent leverandører fra e-conomic",
    description: "Henter leverandørernes id og navn fra e-conomic til varekøb og faste udgifter i sektionen 'cashForecast'.",
    convexKind: "action",
    effect: "read",
    ref: api.cashForecast.listSuppliers,
    convexRefName: "api.cashForecast.listSuppliers",
    inputSchema: emptySchema,
    integration: "economic",
    requiredPermissions: ["finance.settings"],
    requiresAllLocations: true,
  },
  {
    id: "economic.disconnect",
    group: "integrations.economic",
    title: "Afbryd e-conomic",
    description: "Fjerner forbindelsen til e-conomic.",
    convexKind: "mutation",
    effect: "write",
    ref: api.economic.disconnect,
    convexRefName: "api.economic.disconnect",
    inputSchema: emptySchema,
    buildArgs: (_input, runtime) => ({
      expectedOrganizationId: runtime.organizationId,
    }),
    integration: "economic",
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Forbindelsen til e-conomic fjernes, og nøgler skal indtastes igen i browseren.",
  },

  // ── Integrations: Supplier catalogs (GS Supply & AB Catering) ─────────────
  {
    id: "gssupply.getSettings",
    group: "integrations.suppliers",
    title: "Hent GS Supply-status",
    description: "Henter forbindelsesstatus for GS Supply (returnerer kun maskeret URL-forhåndsvisning).",
    convexKind: "query",
    effect: "read",
    ref: api.integrations.gssupply.api.getSettings,
    convexRefName: "api.integrations.gssupply.api.getSettings",
    inputSchema: emptySchema,
    integration: "gssupply",
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
  },
  {
    id: "gssupply.disconnect",
    group: "integrations.suppliers",
    title: "Afbryd GS Supply",
    description: "Afbryder forbindelsen til GS Supply uden at slette eksisterende produktkoblinger.",
    convexKind: "mutation",
    effect: "write",
    ref: api.integrations.gssupply.api.disconnect,
    convexRefName: "api.integrations.gssupply.api.disconnect",
    inputSchema: emptySchema,
    integration: "gssupply",
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Forbindelsen til GS Supply afbrydes.",
  },
  {
    id: "abcatering.disconnect",
    group: "integrations.suppliers",
    title: "Afbryd AB Catering",
    description: "Afbryder forbindelsen til AB Catering uden at slette eksisterende produktkoblinger.",
    convexKind: "mutation",
    effect: "write",
    ref: api.integrations.abcatering.api.disconnect,
    convexRefName: "api.integrations.abcatering.api.disconnect",
    inputSchema: emptySchema,
    integration: "abcatering",
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
    destructive: true,
    destructiveWarning: "Forbindelsen til AB Catering afbrydes.",
  },

  // ── Daily operations (read-only) ──────────────────────────────────────────
  {
    id: "ordering.listInternalOrders",
    group: "ordering",
    title: "Hent interne bestillinger for en periode",
    description:
      "Viser hvilke lokationer der har bestilt internt hos en leverandørlokation (fx et centralkøkken) for bestemte dage, med status, antal linjer, hvem der bestilte og hvornår. Brug dateField 'deliveryDate' til spørgsmål om levering og 'planDate' til bestillingsdagen. planDate er bestillingsdagen (dagen efter bestillingsvinduet), ikke leveringsdagen. Der leveres på leverandørens første leveringsdag på eller efter planDate. Svaret har begge datoer. Annullerede bestillinger er med og har fulfillmentStatus 'cancelled'. Er coversAllLocations false, kan der findes bestillinger fra lokationer, API-nøglen ikke har adgang til. Ekstra bestillinger uden bestillingsdag er ikke med; find dem med ordering.listOrders. Produktlinjer hentes med ordering.getOrder.",
    convexKind: "query",
    effect: "read",
    ref: api.ordering.listInternalOrders,
    convexRefName: "api.ordering.listInternalOrders",
    inputSchema: dateRangeSchema(31, {
      dateField: z
        .enum(["planDate", "deliveryDate"])
        .describe("Om perioden gælder leveringsdagen ('deliveryDate') eller bestillingsdagen ('planDate')."),
      locationId: optionalLocationField,
      fulfillingLocationId: idStr
        .optional()
        .describe("ID på den lokation, der leverer. Udelad for alle interne leverandører."),
    }),
    feature: "ordering",
    requiredPermissions: ["ordering.plan"],
  },
  {
    id: "ordering.listOrders",
    group: "ordering",
    title: "Hent bestillingshistorik (pagineret)",
    description:
      "Henter en lokations bestillinger, nyeste først: eksterne, interne og supermarkedskøb. range filtrerer på, hvornår bestillingen blev afgivet, ikke på levering. Interne bestillinger har fulfillingLocationId (leverandørlokationen, med navn i supplierName), fulfillmentStatus og planDate. planDate er bestillingsdagen (dagen efter bestillingsvinduet), ikke leveringsdagen. Der leveres på leverandørens første leveringsdag på eller efter planDate.",
    convexKind: "query",
    effect: "read",
    ref: api.ordering.listHistory,
    convexRefName: "api.ordering.listHistory",
    inputSchema: z
      .object({
        locationId: locationField,
        range: z
          .object({ fromDate: z.iso.date(), toDate: z.iso.date() })
          .strict()
          .optional()
          .describe("Periode, hvor bestillingen blev afgivet (YYYY-MM-DD, begge dage inklusive)."),
        ...paginationFields,
      })
      .strict(),
    buildArgs: withPagination,
    feature: "ordering",
    requiredPermissions: ["ordering.plan"],
  },
  {
    id: "ordering.getOrder",
    group: "ordering",
    title: "Hent bestilling",
    description:
      "Henter én bestilling med alle produktlinjer, status, kommentar, og hvem der afgav den. planDate er bestillingsdagen (dagen efter bestillingsvinduet), ikke leveringsdagen. Der leveres på leverandørens første leveringsdag på eller efter planDate.",
    convexKind: "query",
    effect: "read",
    ref: api.ordering.getHistory,
    convexRefName: "api.ordering.getHistory",
    inputSchema: z.object({ orderId: idStr }).strict(),
    feature: "ordering",
    requiredPermissions: ["ordering.plan"],
  },
  {
    id: "prepPlan.get",
    group: "prepPlan",
    title: "Hent Prepplan og levering",
    description:
      "Henter Prepplan for en leverandørlokation og dag: bestillinger, produkter i preprækkefølge med mængde pr. lokation, antal batches, ingredienser, trin, afkrydsninger og pakninger med temperatur. date rykkes frem til den første prepdag (view 'prep') eller leveringsdag (view 'delivery') på eller efter datoen. Svaret viser den valgte dag i plan.date og leveringsdagen i plan.deliveryDate. Kontrollér plan.locationId: Er den ønskede lokation ikke tilgængelig som leverandør, vises den første tilgængelige i stedet.",
    convexKind: "query",
    effect: "read",
    ref: api.prepPlans.get,
    convexRefName: "api.prepPlans.get",
    inputSchema: z
      .object({
        view: z
          .enum(["prep", "delivery"])
          .optional()
          .describe("Om date er en prepdag eller en leveringsdag (standard 'delivery')."),
        locationId: idStr
          .optional()
          .describe("ID på leverandørlokationen. Udelad for den første tilgængelige."),
        date: z.iso.date().optional().describe("Dag (YYYY-MM-DD). Udelad for i dag."),
      })
      .strict(),
    buildArgs: withNow,
    feature: "ordering",
    requiredPermissions: ["prepplan.use"],
  },
  {
    id: "transfers.list",
    group: "transfers",
    title: "Hent transfers (pagineret)",
    description:
      "Henter Transferhistorik for en periode, nyeste først, med lokationer, ansvarlig, antal produkter, temperaturafvigelse og modtagestatus. En API-nøgle med begrænset lokationsadgang ser kun transfers til eller fra sine lokationer.",
    convexKind: "query",
    effect: "read",
    ref: api.transfers.listTransfers,
    convexRefName: "api.transfers.listTransfers",
    inputSchema: dateRangeSchema(92, { timeZone: timeZoneField, ...paginationFields }),
    buildArgs: (input) => withPagination(withTimeRange(input)),
    feature: "transfers",
    requiredPermissions: ["transfers.view"],
  },
  {
    id: "transfers.get",
    group: "transfers",
    title: "Hent transfer",
    description:
      "Henter én transfer med transferlinjer, temperaturer og modtagne mængder.",
    convexKind: "query",
    effect: "read",
    ref: api.transfers.getTransfer,
    convexRefName: "api.transfers.getTransfer",
    inputSchema: z.object({ transferId: idStr }).strict(),
    feature: "transfers",
    requiredPermissions: ["transfers.view"],
  },
  {
    id: "transfers.listOpenInternalOrders",
    group: "transfers",
    title: "Hent åbne interne bestillinger",
    description:
      "Henter interne bestillinger, der venter på en transfer fra de leverandørlokationer, API-nøglen har adgang til (højst 100, ældste først). Svaret er null, når interne bestillinger ikke er i brug. createdAt er bestillingstidspunktet, ikke leveringsdagen.",
    convexKind: "query",
    effect: "read",
    ref: api.internalOrders.listOpenOrders,
    convexRefName: "api.internalOrders.listOpenOrders",
    inputSchema: emptySchema,
    feature: "transfers",
    requiredPermissions: ["transfers.manage"],
  },
  {
    id: "transfers.getOpenInternalOrder",
    group: "transfers",
    title: "Hent åben intern bestilling",
    description:
      "Henter produktlinjer for én intern bestilling, der venter på transfer. Svaret er 'cancelled' for en annulleret bestilling og null, når transferen allerede er oprettet.",
    convexKind: "query",
    effect: "read",
    ref: api.internalOrders.getOpenOrder,
    convexRefName: "api.internalOrders.getOpenOrder",
    inputSchema: z.object({ orderId: idStr }).strict(),
    feature: "transfers",
    requiredPermissions: ["transfers.manage"],
  },
  {
    id: "goodsReceipts.listPendingTransfers",
    group: "goodsReceipts",
    title: "Hent transfers, der mangler modtagelse",
    description:
      "Henter transfers på vej til en lokation, som endnu ikke er registreret modtaget (højst 100).",
    convexKind: "query",
    effect: "read",
    ref: api.goodsReceipts.listPendingTransfers,
    convexRefName: "api.goodsReceipts.listPendingTransfers",
    inputSchema: z.object({ locationId: locationField }).strict(),
    feature: "goodsReceipts",
    requiredPermissions: ["goodsReceipts.register"],
  },
  {
    id: "goodsReceipts.listPendingOrders",
    group: "goodsReceipts",
    title: "Hent bestillinger, der mangler modtagelse",
    description:
      "Henter en lokations bestillinger hos eksterne leverandører, som endnu ikke er registreret modtaget (højst 100).",
    convexKind: "query",
    effect: "read",
    ref: api.goodsReceipts.listPendingOrders,
    convexRefName: "api.goodsReceipts.listPendingOrders",
    inputSchema: z.object({ locationId: locationField }).strict(),
    feature: "goodsReceipts",
    requiredPermissions: ["goodsReceipts.register"],
  },
  {
    id: "goodsReceipts.listPendingApprovals",
    group: "goodsReceipts",
    title: "Hent varemodtagelser, der mangler godkendelse",
    description:
      "Henter en lokations modtagne transfers og manuelle varemodtagelser, som endnu ikke er godkendt, med bestilte, sendte og modtagne mængder og temperaturer (højst 25, ældste først).",
    convexKind: "query",
    effect: "read",
    ref: api.receiptApprovals.listPending,
    convexRefName: "api.receiptApprovals.listPending",
    inputSchema: z.object({ locationId: locationField }).strict(),
    feature: "goodsReceipts",
    requiredPermissions: ["goodsReceipts.approve"],
  },
  {
    id: "waste.listRegistrations",
    group: "waste",
    title: "Hent Waste-registreringer (pagineret)",
    description:
      "Henter de enkelte Waste-registreringer for en periode, nyeste først, med produkt, mængde, lokation, og hvem der registrerede. Annullerede registreringer er med og skal ikke tælles i summer.",
    convexKind: "query",
    effect: "read",
    ref: api.waste.listRegistrations,
    convexRefName: "api.waste.listRegistrations",
    inputSchema: dateRangeSchema(92, { locationId: optionalLocationField, timeZone: timeZoneField, ...paginationFields }),
    buildArgs: (input) => withPagination(withTimeRange(input)),
    feature: "waste",
    requiredPermissions: ["waste.report"],
  },
  {
    id: "waste.getReport",
    group: "waste",
    title: "Hent Waste-rapport",
    description:
      "Henter Waste summeret pr. lokation og produkt for en periode. Annullerede registreringer er ikke med. state 'ready' betyder, at rows er komplet. Ved 'building' eller 'fallback' er rows tom, uden at det betyder nul Waste; vælg en kortere periode eller brug waste.listRegistrations.",
    convexKind: "query",
    effect: "read",
    ref: api.waste.getReportSummary,
    convexRefName: "api.waste.getReportSummary",
    inputSchema: dateRangeSchema(92, { locationId: optionalLocationField, timeZone: timeZoneField }),
    buildArgs: withTimeRange,
    feature: "waste",
    requiredPermissions: ["waste.export"],
  },
  {
    id: "waste.listBadDeliveries",
    group: "waste",
    title: "Hent dårlige leveringer (pagineret)",
    description:
      "Henter dårlige leveringer for en periode, nyeste først, med lokation, registreringsperson, status og e-mailstatus.",
    convexKind: "query",
    effect: "read",
    ref: api.badDeliveries.listBadDeliveries,
    convexRefName: "api.badDeliveries.listBadDeliveries",
    inputSchema: dateRangeSchema(92, { locationId: optionalLocationField, timeZone: timeZoneField, ...paginationFields }),
    buildArgs: (input) => withPagination(withTimeRange(input)),
    feature: "waste",
    requiredPermissions: ["waste.report"],
  },
  {
    id: "waste.getBadDelivery",
    group: "waste",
    title: "Hent dårlig levering",
    description:
      "Henter én dårlig levering med produktlinjer, kommentar, billeder og e-mailmodtagere.",
    convexKind: "query",
    effect: "read",
    ref: api.badDeliveries.getBadDelivery,
    convexRefName: "api.badDeliveries.getBadDelivery",
    inputSchema: z.object({ badDeliveryId: idStr }).strict(),
    feature: "waste",
    requiredPermissions: ["waste.report"],
  },
  {
    id: "count.getState",
    group: "count",
    title: "Hent Count-status",
    description:
      "Viser, om en lokations Count er åben, Count-vinduets tider, fremdrift pr. område, om den planlagte Count kan åbnes før tid (canOpenEarly), og hvornår og af hvem den aktuelle Count blev indsendt.",
    convexKind: "query",
    effect: "read",
    ref: api.count.getCountState,
    convexRefName: "api.count.getCountState",
    inputSchema: z.object({ locationId: locationField }).strict(),
    buildArgs: withNow,
    feature: "count",
    requiredPermissions: ["count.register"],
  },
  {
    id: "count.getQuantities",
    group: "count",
    title: "Hent optalte mængder",
    description:
      "Henter optalte mængder i én Count pr. område, produkt og enhed. Hent countId med count.getState eller count.getShrinkage, og slå produkt- og enheds-ID'er op med products.get og units.list.",
    convexKind: "query",
    effect: "read",
    ref: api.count.getCountQuantities,
    convexRefName: "api.count.getCountQuantities",
    inputSchema: z.object({ locationId: locationField, countId: idStr }).strict(),
    feature: "count",
    requiredPermissions: ["count.register"],
  },
  {
    id: "count.listStock",
    group: "count",
    title: "Hent lagerbeholdning (pagineret)",
    description:
      "Henter en lokations aktuelle lagerbeholdning pr. produkt.",
    convexKind: "query",
    effect: "read",
    ref: api.count.listLocationStockPage,
    convexRefName: "api.count.listLocationStockPage",
    inputSchema: z.object({ locationId: locationField, ...paginationFields }).strict(),
    buildArgs: withPagination,
    feature: "count",
    requiredPermissions: ["count.viewStock"],
  },
  {
    id: "count.getWasteReport",
    group: "count",
    title: "Hent afstemning for en Count",
    description:
      "Sammenligner forventet, solgt og optalt mængde for en indsendt Count. Viser kun produkter med en difference. Når salesIncluded er false, forklarer salesOmittedReason, hvorfor salg ikke er trukket fra.",
    convexKind: "query",
    effect: "read",
    ref: api.countSales.buildCountWasteReport,
    convexRefName: "api.countSales.buildCountWasteReport",
    inputSchema: z.object({ countId: idStr }).strict(),
    feature: "count",
    requiredPermissions: ["count.export"],
  },
  {
    id: "count.getShrinkage",
    group: "count",
    title: "Hent svind",
    description:
      "Henter svind pr. Count og produkt for en lokation. Svind er stockBefore minus counted. stockBefore har allerede salg trukket fra, når sales ikke er null. Når truncated er true, mangler der rækker; vælg en kortere periode.",
    convexKind: "query",
    effect: "read",
    ref: api.shrinkage.getOverview,
    convexRefName: "api.shrinkage.getOverview",
    inputSchema: dateRangeSchema(31, { locationId: locationField, timeZone: timeZoneField }),
    buildArgs: (input) => {
      const { startAt, endAt, ...rest } = withTimeRange(input);
      return { ...rest, from: startAt, to: endAt };
    },
    feature: "count",
    requiredPermissions: ["count.shrinkage"],
  },
  {
    id: "foodSafety.listToday",
    group: "foodSafety",
    title: "Hent dagens kontroller",
    description:
      "Henter kontroller, der skal udføres på en lokation den valgte dag, og manglende kontroller fra tidligere dage. Angiv altid locationId, når API-nøglen har adgang til flere lokationer.",
    convexKind: "query",
    effect: "read",
    ref: api.foodSafety.listToday,
    convexRefName: "api.foodSafety.listToday",
    inputSchema: z
      .object({
        locationId: idStr
          .optional()
          .describe("Lokations-ID (hentes med list_reference_options, kind 'locations')."),
        date: z.iso.date().describe("Dag (YYYY-MM-DD)."),
      })
      .strict(),
    buildArgs: ({ date, ...rest }) => ({ ...rest, dateKey: date }),
    feature: "foodSafety",
    requiredPermissions: ["foodSafety.perform"],
  },
  {
    id: "foodSafety.listPlan",
    group: "foodSafety",
    title: "Hent kontrolplan og status",
    description:
      "Henter planlagte kontroller for en periode med status: udført, godkendt, afvigelse eller ikke udført. Sæt status til 'notCompleted' for kun at se manglende kontroller; kontroller med dueAt i fremtiden er endnu ikke for sene. Når truncated er true, mangler der rækker; vælg en kortere periode eller én lokation.",
    convexKind: "query",
    effect: "read",
    ref: api.foodSafetyOverview.listFoodSafetyPlan,
    convexRefName: "api.foodSafetyOverview.listFoodSafetyPlan",
    inputSchema: dateRangeSchema(31, { 
      locationId: optionalLocationField,
      controlType: z.enum(foodSafetyControlTypes).optional().describe("Kontroltype."),
      status: z.literal("notCompleted").optional(),
      performedBy: idStr.optional().describe("Bruger-ID på den, der udførte kontrollen."),
    }),
    buildArgs: withDateKeys,
    feature: "foodSafety",
    requiredPermissions: ["foodSafety.view"],
  },
  {
    id: "foodSafety.listRecords",
    group: "foodSafety",
    title: "Hent udførte kontroller (pagineret)",
    description:
      "Henter udførte kontroller med en bestemt status for en periode.",
    convexKind: "query",
    effect: "read",
    ref: api.foodSafetyOverview.listFoodSafetyEntries,
    convexRefName: "api.foodSafetyOverview.listFoodSafetyEntries",
    inputSchema: dateRangeSchema(92, { 
      locationId: optionalLocationField,
      controlType: z.enum(foodSafetyControlTypes).optional().describe("Kontroltype."),
      status: z.enum(["completed", "approved", "deviation"]),
      performedBy: idStr.optional().describe("Bruger-ID på den, der udførte kontrollen."),
      ...paginationFields,
    }),
    buildArgs: (input) => withPagination(withDateKeys(input)),
    feature: "foodSafety",
    requiredPermissions: ["foodSafety.view"],
  },
  {
    id: "foodSafety.getRecord",
    group: "foodSafety",
    title: "Hent udført kontrol",
    description:
      "Henter én udført kontrol med felter, værdier, afvigelse, korrigerende handling, billeder og revisioner. Er historyNextRevision ikke null, hentes resten med foodSafety.listRecordHistory.",
    convexKind: "query",
    effect: "read",
    ref: api.foodSafetyOverview.getFoodSafetyRecord,
    convexRefName: "api.foodSafetyOverview.getFoodSafetyRecord",
    inputSchema: z.object({ entryId: idStr }).strict(),
    feature: "foodSafety",
    requiredPermissions: ["foodSafety.view"],
  },
  {
    id: "foodSafety.listRecordHistory",
    group: "foodSafety",
    title: "Hent flere revisioner af en kontrol",
    description:
      "Henter de næste revisioner af en udført kontrol.",
    convexKind: "query",
    effect: "read",
    ref: api.foodSafetyOverview.listFoodSafetyHistory,
    convexRefName: "api.foodSafetyOverview.listFoodSafetyHistory",
    inputSchema: z
      .object({
        entryId: idStr,
        afterRevision: z
          .number()
          .int()
          .min(0)
          .describe("historyNextRevision eller nextRevision fra forrige svar."),
      })
      .strict(),
    feature: "foodSafety",
    requiredPermissions: ["foodSafety.view"],
  },
  {
    id: "foodSafety.listTraceability",
    group: "foodSafety",
    title: "Hent sporbarhed for modtagne varer (pagineret)",
    description:
      "Henter modtagne transfers og varemodtagelser på en modtagende lokation, godkendte og ikke-godkendte, med datoer, temperaturer, produkter og mængder. Perioden gælder modtagelsesdatoen.",
    convexKind: "query",
    effect: "read",
    ref: api.receiptApprovals.listTraceability,
    convexRefName: "api.receiptApprovals.listTraceability",
    inputSchema: dateRangeSchema(366, {
      locationId: locationField,
      ...paginationFields,
      numItems: z
        .number()
        .int()
        .min(1)
        .max(25)
        .default(25)
        .describe("Antal elementer pr. side (1–25, standard 25)."),
    }),
    buildArgs: (input) => withPagination(withDateKeys(input)),
    feature: "foodSafety",
    requiredPermissions: ["foodSafety.view"],
  },
  {
    id: "foodSafety.listAllergens",
    group: "foodSafety",
    title: "Hent allergenoversigt",
    description:
      "Henter solgte produkter på en lokation med allergener. Når truncated er true, mangler der produkter i listen.",
    convexKind: "query",
    effect: "read",
    ref: api.allergens.listForLocation,
    convexRefName: "api.allergens.listForLocation",
    inputSchema: z.object({ locationId: locationField }).strict(),
    feature: "foodSafety",
    requiredPermissions: [],
    anyPermissions: ["foodSafety.perform", "foodSafety.view", "foodSafety.export"],
  },
  {
    id: "staffFood.listRegistrations",
    group: "staffFood",
    title: "Hent Staff food-registreringer (pagineret)",
    description:
      "Henter Staff food-registreringer for en periode, nyeste først, med medarbejdernavn, produkt, mængde og vagtlængde. Indeholder personoplysninger. Annullerede registreringer er med og skal ikke tælles i summer.",
    convexKind: "query",
    effect: "read",
    ref: api.staffFood.exportRegistrations,
    convexRefName: "api.staffFood.exportRegistrations",
    inputSchema: dateRangeSchema(92, { locationId: optionalLocationField, timeZone: timeZoneField, ...paginationFields }),
    buildArgs: (input) => withPagination(withTimeRange(input)),
    feature: "staffFood",
    requiredPermissions: ["staffFood.report"],
  },
  {
    id: "staffFood.listMissing",
    group: "staffFood",
    title: "Hent manglende Staff food-registreringer",
    description:
      "Henter afsluttede vagter, der gav ret til Staff food, men ikke har en registrering, samt medarbejdere med flere manglende i træk. Indeholder personoplysninger. Når truncated er true, er ikke alle vagter i perioden gennemgået.",
    convexKind: "query",
    effect: "read",
    ref: api.staffFood.missingRegistrations,
    convexRefName: "api.staffFood.missingRegistrations",
    inputSchema: dateRangeSchema(31, { locationId: optionalLocationField, timeZone: timeZoneField }),
    buildArgs: (input) => withNow(withTimeRange(input)),
    feature: "staffFood",
    requiredPermissions: ["staffFood.report"],
  },
  {
    id: "invoices.list",
    group: "invoices",
    title: "Hent registrerede salg (pagineret)",
    description:
      "Henter salg registreret under Salg, nyeste salgsdato først. price er i valutaens mindste enhed (fx øre). POS-ordrer hentes med onlinepos.listSalesOrders.",
    convexKind: "query",
    effect: "read",
    ref: api.invoices.list,
    convexRefName: "api.invoices.list",
    inputSchema: z.object({ locationId: optionalLocationField, ...paginationFields }).strict(),
    buildArgs: withPagination,
    feature: "invoices",
    requiredPermissions: ["invoices.view"],
  },
  {
    id: "invoices.get",
    group: "invoices",
    title: "Hent registreret salg",
    description:
      "Henter ét registreret salg med produktlinjer, kommentar og kvittering.",
    convexKind: "query",
    effect: "read",
    ref: api.invoices.get,
    convexRefName: "api.invoices.get",
    inputSchema: z.object({ invoiceId: idStr }).strict(),
    feature: "invoices",
    requiredPermissions: ["invoices.view"],
  },
  {
    id: "expenses.list",
    group: "expenses",
    title: "Hent udgifter (pagineret)",
    description:
      "Henter en lokations udgifter, nyeste udgiftsdato først. Beløb er i valutaens mindste enhed (fx øre). Kræver en rolle med adgang til detaljerede data.",
    convexKind: "query",
    effect: "read",
    ref: api.expenses.list,
    convexRefName: "api.expenses.list",
    inputSchema: z.object({ locationId: locationField, ...paginationFields }).strict(),
    buildArgs: withPagination,
    feature: "expenses",
    requiredPermissions: ["expenses.view"],
  },
  {
    id: "expenses.get",
    group: "expenses",
    title: "Hent udgift",
    description:
      "Henter én udgift med beløb, moms, kategori, kommentar og link til bilag. Kræver en rolle med adgang til detaljerede data.",
    convexKind: "query",
    effect: "read",
    ref: api.expenses.get,
    convexRefName: "api.expenses.get",
    inputSchema: z.object({ expenseId: idStr }).strict(),
    feature: "expenses",
    requiredPermissions: ["expenses.view"],
  },
  {
    id: "employees.getSchedule",
    group: "employees",
    title: "Hent vagtplan for en uge",
    description:
      "Henter en lokations vagtplan for én uge med medarbejdernavn, vagttider og rolle. Indeholder personoplysninger.",
    convexKind: "query",
    effect: "read",
    ref: api.employees.listWeek,
    convexRefName: "api.employees.listWeek",
    inputSchema: z
      .object({
        locationId: locationField,
        weekStart: z.iso.date().describe("Ugens mandag (YYYY-MM-DD)."),
      })
      .strict(),
    feature: "employees",
    requiredPermissions: ["employees.schedule"],
  },
  {
    id: "employees.list",
    group: "employees",
    title: "Hent medarbejdere (pagineret)",
    description:
      "Henter en lokations medarbejdere med navn, billede, roller og lokationer. Indeholder personoplysninger. En side kan være tom, selv om isDone er false; fortsæt med continueCursor.",
    convexKind: "query",
    effect: "read",
    ref: api.employees.listDirectory,
    convexRefName: "api.employees.listDirectory",
    inputSchema: z
      .object({
        locationId: locationField,
        search: z.string().default("").describe("Søg på navn."),
        activeOnly: z.boolean().default(true),
        ...paginationFields,
      })
      .strict(),
    buildArgs: withPagination,
    feature: "employees",
    requiredPermissions: ["employees.directory"],
  },
  {
    id: "dashboard.getMonthlyReport",
    group: "dashboard",
    title: "Hent månedsrapport",
    description:
      "Henter månedsrapporten med omsætning, lønestimat, vareforbrug og budget for de valgte lokationer. Kræver en rolle med adgang til detaljerede data.",
    convexKind: "query",
    effect: "read",
    ref: api.monthlyKpi.getReport,
    convexRefName: "api.monthlyKpi.getReport",
    inputSchema: z
      .object({
        month: z
          .string()
          .regex(/^\d{4}-\d{2}$/)
          .describe("Måned (YYYY-MM)."),
        locationIds: z
          .array(idStr)
          .max(200)
          .nullable()
          .describe("Lokations-ID'er, eller null for alle lokationer, API-nøglen har adgang til."),
      })
      .strict(),
    buildArgs: withNow,
    feature: "dashboard",
    requiredPermissions: ["dashboard.view", "dashboard.viewFinancials"],
  },
  {
    id: "dashboard.listLocationTargets",
    group: "dashboard",
    title: "Hent lokationsmål",
    description:
      "Henter en lokations mål for de målinger, rollen må se.",
    convexKind: "query",
    effect: "read",
    ref: api.locationTargets.list,
    convexRefName: "api.locationTargets.list",
    inputSchema: z.object({ locationId: locationField }).strict(),
    feature: "dashboard",
    requiredPermissions: ["dashboard.view"],
  },
  {
    id: "wolt.listOrders",
    group: "integrations.wolt",
    title: "Hent Wolt-ordrer (pagineret)",
    description:
      "Henter Wolt-ordrer for en periode, nyeste først, med status, type og omsætning. Beløb er i valutaens mindste enhed (fx øre).",
    convexKind: "query",
    effect: "read",
    ref: api.wolt.listOrders,
    convexRefName: "api.wolt.listOrders",
    inputSchema: dateRangeSchema(89, {
      locationId: idStr
        .nullable()
        .default(null)
        .describe("Lokations-ID, eller null for alle lokationer, API-nøglen har adgang til."),
      status: z.enum(["created", "production", "ready", "delivered", "canceled", "other"]).nullable().default(null),
      orderType: z.enum(["instant", "preorder", "other"]).nullable().default(null),
      displayNumber: z.string().min(1).nullable().default(null).describe("Ordrenummer."),
      timeZone: timeZoneField,
      ...paginationFields,
    }),
    buildArgs: (input) => {
      const { startAt, endAt, ...rest } = withTimeRange(input);
      return withPagination({ ...rest, from: startAt, to: endAt + 1 });
    },
    feature: "woltOrders",
    integration: "wolt",
    requiredPermissions: ["sales.viewDetail"],
  },
  {
    id: "wolt.getOrder",
    group: "integrations.wolt",
    title: "Hent Wolt-ordre",
    description:
      "Henter én Wolt-ordre med varelinjer, produktkoblinger og statushistorik.",
    convexKind: "query",
    effect: "read",
    ref: api.wolt.getOrder,
    convexRefName: "api.wolt.getOrder",
    inputSchema: z.object({ orderId: idStr }).strict(),
    feature: "woltOrders",
    integration: "wolt",
    requiredPermissions: ["sales.viewDetail"],
  },
  {
    id: "wolt.getOrderHealth",
    group: "integrations.wolt",
    title: "Hent Wolt-ordrekildestatus",
    description:
      "Viser, om Wolt-ordrer modtages som forventet for de lokationer, API-nøglen har adgang til.",
    convexKind: "query",
    effect: "read",
    ref: api.wolt.getOrderSourceHealth,
    convexRefName: "api.wolt.getOrderSourceHealth",
    inputSchema: emptySchema,
    feature: "woltOrders",
    integration: "wolt",
    requiredPermissions: ["sales.viewDetail"],
  },
];

export const OPERATIONS_BY_ID: Readonly<Record<string, OperationDefinition>> =
  Object.fromEntries(OPERATIONS.map((op) => [op.id, op]));

/** Convex references already handled by the 22 single-object settings sections. */
export const COVERED_BY_SETTINGS_SERVICE: readonly string[] = [
  "api.features.setEnabled",
  "api.organization.getBranding",
  "api.organization.setTheme",
  "api.organization.setSignature",
  "api.navigation.getSettings",
  "api.navigation.getOrder",
  "api.navigation.saveOrder",
  "api.employees.getContext",
  "api.employees.setTimeZone",
  "api.catalog.getSettings",
  "api.catalog.setSettings",
  "api.orderingSettings.getSettings",
  "api.orderingSettings.setSettings",
  "api.transfers.getSettings",
  "api.transfers.setSettings",
  "api.expenses.getSettings",
  "api.expenses.setSettings",
  "api.dateLabels.getSettings",
  "api.dateLabels.setSettings",
  "api.count.getCountSettings",
  "api.count.setCountSettings",
  "api.countSales.getSettings",
  "api.countSales.setSource",
  "api.goodsReceipts.getSettings",
  "api.goodsReceipts.setSettings",
  "api.waste.getSettings",
  "api.waste.setSettings",
  "api.foodSafetyTemplates.getSettings",
  "api.foodSafetyTemplates.saveSettings",
  "api.staffFood.getSettings",
  "api.staffFood.setAvailability",
  "api.kiosk.getAdminSettings",
  "api.kiosk.listDashboardOptions",
  "api.kiosk.saveSettings",
  "api.feedback.getSettings",
  "api.feedback.saveSettings",
  "api.locationTargets.getSettings",
  "api.locationTargets.saveSettings",
  "api.integrations.setEnabled",
  "api.onlinePos.getSettings",
  "api.onlinePosStock.getSettings",
  "api.onlinePosStock.setEnabled",
  "api.onlinePosStock.setRefundsToWaste",
  "api.onlinePosSync.getSalesHistory",
  "api.onlinePosSync.setSalesRetentionDays",
  "api.integrations.onlinepos.channels.getSalesChannels",
  "api.integrations.onlinepos.channels.setOnlinePaymentTypes",
  "api.economic.getSettings",
  "api.economic.saveOptions",
  "api.cashForecast.getSettings",
  "api.cashForecast.saveSettings",
  "api.integrations.abcatering.api.getSettings",
  "api.integrations.abcatering.api.setSendOrders",
];

/** Better Auth organization calls in Administration that are covered by Convex users.* operations. */
export const COVERED_AUTH_CLIENT_CALLS: Readonly<Record<string, string>> = {
  "authClient.organization.listMembers": "users.listMembers",
  "authClient.organization.listInvitations": "users.listInvitations",
  "authClient.organization.inviteMember": "users.inviteMember",
  "authClient.organization.updateMemberRole": "users.updateMemberRole",
  "authClient.organization.removeMember": "users.removeMember",
  "authClient.organization.cancelInvitation": "users.cancelInvitation",
};

/** Operations intentionally excluded from MCP (API keys, secrets, browser sessions, and the e-conomic pages). */
export const EXCLUDED_OPERATIONS: readonly ExcludedOperation[] = [
  {
    ref: "api.apiKeys.list",
    category: "api_keys",
    title: "Vis API-nøgler",
    pagePath: "/administration/api",
    instruction: "Åbn Administration → API (/administration/api) i browseren for at se og administrere API-nøgler.",
    reason: "apiKeys.manage er forbeholdt menneskelige brugere.",
  },
  {
    ref: "api.apiKeys.getAdminOptions",
    category: "api_keys",
    title: "Hent API-nøgleindstillinger",
    pagePath: "/administration/api",
    instruction: "Åbn Administration → API (/administration/api) i browseren for at administrere API-nøgler.",
    reason: "apiKeys.manage er forbeholdt menneskelige brugere.",
  },
  {
    ref: "api.apiKeys.create",
    category: "api_keys",
    title: "Opret API-nøgle",
    pagePath: "/administration/api",
    instruction: "Opret nye API-nøgler under Administration → API (/administration/api) i browseren.",
    reason: "apiKeys.manage er forbeholdt menneskelige brugere og returnerer en hemmelig nøgle.",
  },
  {
    ref: "api.apiKeys.updatePolicy",
    category: "api_keys",
    title: "Opdatér API-nøglepolitik",
    pagePath: "/administration/api",
    instruction: "Redigér API-nøglers rettigheder under Administration → API (/administration/api) i browseren.",
    reason: "apiKeys.manage er forbeholdt menneskelige brugere.",
  },
  {
    ref: "api.apiKeys.rotate",
    category: "api_keys",
    title: "Rotér API-nøgle",
    pagePath: "/administration/api",
    instruction: "Rotér API-nøgler under Administration → API (/administration/api) i browseren.",
    reason: "apiKeys.manage er forbeholdt menneskelige brugere og returnerer en hemmelig nøgle.",
  },
  {
    ref: "api.apiKeys.revoke",
    category: "api_keys",
    title: "Tilbagekald API-nøgle",
    pagePath: "/administration/api",
    instruction: "Tilbagekald API-nøgler under Administration → API (/administration/api) i browseren.",
    reason: "apiKeys.manage er forbeholdt menneskelige brugere.",
  },
  {
    ref: "api.onlinePos.connect",
    category: "secrets",
    title: "Forbind OnlinePOS-master",
    pagePath: "/administration/integrations/onlinepos",
    instruction: "Indtast OnlinePOS API-token og firma-id under Administration → Integrationer → OnlinePOS (/administration/integrations/onlinepos).",
    reason: "Kræver OnlinePOS API-token (hemmeligheder sendes aldrig via MCP).",
  },
  {
    ref: "api.onlinePos.connectLocation",
    category: "secrets",
    title: "Forbind OnlinePOS-lokation",
    pagePath: "/administration/integrations/onlinepos",
    instruction: "Indtast lokationens OnlinePOS API-token under Administration → Integrationer → OnlinePOS (/administration/integrations/onlinepos).",
    reason: "Kræver OnlinePOS API-token (hemmeligheder sendes aldrig via MCP).",
  },
  {
    ref: "api.workfeed.connect",
    category: "secrets",
    title: "Forbind Workfeed",
    pagePath: "/administration/integrations/workfeed",
    instruction: "Indtast Workfeed API-nøgle og firma-id under Administration → Integrationer → Workfeed (/administration/integrations/workfeed).",
    reason: "Kræver Workfeed API-nøgle (hemmeligheder sendes aldrig via MCP).",
  },
  {
    ref: "api.economic.connect",
    category: "secrets",
    title: "Forbind e-conomic",
    pagePath: "/administration/integrations/economic",
    instruction: "Indtast appnøgle og aftalenøgle under Administration → Integrationer → e-conomic (/administration/integrations/economic).",
    reason: "Kræver e-conomic tokens (hemmeligheder sendes aldrig via MCP).",
  },
  {
    ref: "api.woltCredentials.save",
    category: "secrets",
    title: "Gem Wolt-legitimationsoplysninger",
    pagePath: "/administration/integrations/wolt",
    instruction: "Indtast Wolt client secret, webhook secret og API-nøgle under Administration → Integrationer → Wolt (/administration/integrations/wolt).",
    reason: "Kræver Wolt-hemmeligheder (sendes aldrig via MCP).",
  },
  {
    ref: "api.wolt.beginSsio",
    category: "secrets",
    title: "Forbind Wolt-lokation (OAuth)",
    pagePath: "/administration/integrations/wolt",
    instruction: "Start Wolt OAuth-godkendelsen i browseren under Administration → Integrationer → Wolt (/administration/integrations/wolt).",
    reason: "Kræver interaktiv OAuth-godkendelse i browseren.",
  },
  {
    ref: "api.integrations.gssupply.api.connect",
    category: "secrets",
    title: "Forbind GS Supply",
    pagePath: "/administration/integrations/gssupply",
    instruction: "Indtast GS Supply-katalog-URL under Administration → Integrationer → GS Supply (/administration/integrations/gssupply).",
    reason: "Katalog-URL'en indeholder hemmelig adgangsnøgle (sendes aldrig via MCP).",
  },
  {
    ref: "api.integrations.abcatering.api.connect",
    category: "secrets",
    title: "Forbind AB Catering",
    pagePath: "/administration/integrations/abcatering",
    instruction: "Indtast API-nøgle, brugernavn og adgangskode under Administration → Integrationer → AB Catering (/administration/integrations/abcatering).",
    reason: "Kræver AB Catering-legitimationsoplysninger (sendes aldrig via MCP).",
  },
  {
    ref: "api.kiosk.addAccount",
    category: "secrets",
    title: "Opret kioskkonto",
    pagePath: "/administration/kiosk",
    instruction: "Opret nye kioskkonti med adgangskode under Administration → Kiosk (/administration/kiosk).",
    reason: "Kræver adgangskode (hemmeligheder sendes aldrig via MCP).",
  },
  {
    ref: "api.kiosk.changePassword",
    category: "secrets",
    title: "Skift adgangskode på kioskkonto",
    pagePath: "/administration/kiosk",
    instruction: "Skift adgangskode på kioskkonti under Administration → Kiosk (/administration/kiosk).",
    reason: "Kræver adgangskode (hemmeligheder sendes aldrig via MCP).",
  },
  {
    ref: "api.kiosk.changeLocationPin",
    category: "secrets",
    title: "Indstil kiosk-PIN for lokation",
    pagePath: "/administration/kiosk",
    instruction: "Indstil eller fjern lokationens kiosk-PIN under Administration → Kiosk (/administration/kiosk).",
    reason: "Kræver PIN-kode (hemmeligheder sendes aldrig via MCP).",
  },
  {
    ref: "api.kiosk.enterSessionKiosk",
    category: "out_of_scope",
    title: "Skift nuværende session til kiosktilstand",
    pagePath: "/administration/kiosk",
    instruction: "Skift til kiosktilstand direkte på den relevante tablet i browseren.",
    reason: "Påvirker kun brugerens egen browsersession.",
  },
  {
    ref: "api.screens.watchPlaying",
    category: "out_of_scope",
    title: "Følg skærmenes afspilning live",
    pagePath: "/administration/screens",
    instruction: "Åbn Administration → Skærme (/administration/screens) for at følge hvert skift. Brug screens.nowPlaying til det senest meldte medie.",
    reason: "Holdes kun aktiv, mens siden er åben i browseren.",
  },
  {
    ref: "api.economicFinance.getOverview",
    category: "out_of_scope",
    title: "Økonomi-oversigt (drift)",
    pagePath: "/finance",
    instruction: "Åbn Økonomi (/finance) for løbende bank- og bogføringsoversigt.",
    reason: "Driftsside uden for Administration.",
  },
  {
    ref: "api.economicFinance.fetchData",
    category: "out_of_scope",
    title: "Hent økonomidata (drift)",
    pagePath: "/finance",
    instruction: "Åbn Økonomi (/finance) for at hente e-conomic-posteringer.",
    reason: "Driftsside uden for Administration.",
  },
  {
    ref: "api.cashForecast.getStatus",
    category: "out_of_scope",
    title: "Status for likviditetsoverblik (drift)",
    pagePath: "/finance",
    instruction: "Åbn Økonomi (/finance) for at se likviditetsoverblikket.",
    reason: "Driftsside uden for Administration.",
  },
  {
    ref: "api.cashForecast.getForecast",
    category: "out_of_scope",
    title: "Beregn likviditetsoverblik (drift)",
    pagePath: "/finance",
    instruction: "Åbn Økonomi (/finance) for at se likviditetsoverblikket.",
    reason: "Driftsside uden for Administration.",
  },
  {
    ref: "api.economicFinance.setManualBankBalance",
    category: "out_of_scope",
    title: "Opdatér manuel banksaldo (drift)",
    pagePath: "/finance",
    instruction: "Opdatér manuel banksaldo under Økonomi (/finance).",
    reason: "Driftsside uden for Administration.",
  },
  {
    ref: "api.wolt.getOrderLocations",
    category: "out_of_scope",
    title: "Hent Wolt-ordrelokationer (drift)",
    pagePath: "/wolt-orders",
    instruction: "Hent lokationer med list_reference_options, kind 'locations'.",
    reason: "Dækkes af list_reference_options.",
  },
  {
    ref: "api.access.listMemberAvatars",
    category: "out_of_scope",
    title: "Vis brugernes avatarer",
    pagePath: "/administration/users",
    instruction: "Åbn Brugere i Administration (/administration/users) for at se avatarerne.",
    reason: "Avatarer er kun billeder til skærmen.",
  },
  {
    ref: "api.family.people.getDataSettings",
    category: "out_of_scope",
    title: "Vis databeskyttelse i SESAM FAMILY",
    pagePath: "/settings",
    instruction: "Åbn Databeskyttelse i SESAM FAMILY (/settings) i browseren.",
    reason: "Personaledata i SESAM FAMILY er forbeholdt menneskelige brugere.",
  },
  {
    ref: "api.family.people.saveDataSettings",
    category: "out_of_scope",
    title: "Ret databeskyttelse i SESAM FAMILY",
    pagePath: "/settings",
    instruction:
      "Ret dataansvarlig, kontakt og slettefrist under Databeskyttelse i SESAM FAMILY (/settings).",
    reason: "Personaledata i SESAM FAMILY er forbeholdt menneskelige brugere.",
  },
];
