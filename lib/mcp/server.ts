import { z } from "zod";
import {
  SETTINGS_CATALOG,
  SETTINGS_CATALOG_BY_ID,
  SETTINGS_SECTION_IDS,
  buildSettingsGuideMarkdown,
  isSettingsSectionId,
  type SettingsCategoryId,
} from "./settings-catalog";
import {
  listOperationsOverview,
  readOperationData,
  runOperation,
} from "./operations-service";
import { OPERATION_GROUPS, type OperationGroupId } from "./operations";

export const MCP_PROTOCOL_VERSION = "2025-03-26";
const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-03-26", "2024-11-05"]);

export const MCP_SERVER_INFO = {
  name: "engine-settings-mcp",
  version: "1.0.0",
} as const;

import {
  batchSetupSettings,
  getSettingsGuidance,
  listReferenceOptions,
  listSettingsOverview,
  readSettingsSection,
  updateSettingsSection,
  type ConvexClientLike,
} from "./settings-service";

const SERVER_INSTRUCTIONS = [
  "Denne MCP-server dækker hele Administration: både indstillingssektioner og administration af produkter, kategorier, enheder, beholdere, tilpasninger, lokationer, Count-områder, leverandører, Food safety-kontroller, Staff food-regler, kiosk, brugere, roller og integrationer. Den kan også læse den daglige drift: bestillinger, Prepplan, transfers, varemodtagelse, Waste, dårlige leveringer, Count og lager, svind, Food safety, Staff food, vagtplan, registrerede salg, udgifter, månedsrapport, Wolt-ordrer og posteringer fra e-conomic. Driftsdata kan kun læses, ikke ændres.",
  "1. Kald `list_settings` for indstillingssektioner og `list_operations` for operationer i Administration og daglig drift (filtrér med `group` eller `operation` for at få det fulde JSON-inputskema).",
  "2. Brug `guide_settings` for at få spørgsmål til brugeren, anbefalede standardværdier, begrænsninger og faldgruber for indstillingssektioner.",
  "3. Brug `read_data` til læseoperationer og `run_operation` til skriveoperationer. Kør `dryRun: true` på `update_settings`, `batch_setup_settings` eller `run_operation` for at validere større ændringer før de gemmes.",
  "4. Destruktive operationer i `run_operation` kræver `confirm: true` efter brugerens bekræftelse. Ved erstat-alle-operationer (fx products.update, foodSafety.updateTemplate, count.saveSetup, kiosk.saveDayTasks, users.saveRolePermissions) skal du altid læse nuværende værdier først.",
  "5. Hemmeligheder (tokens, API-nøgler, adgangskoder, PIN-koder) og API-nøgleadministration går aldrig gennem MCP. Henvis brugeren til den præcise side under Administration fra `list_operations` (med `includeExcluded: true`).",
  "6. Hvis en sektion eller operation ikke er tilgængelig (fx ikke i abonnement, manglende rettighed eller inaktiv integration), forklar årsagen og handlingsforslaget (`actionHint`) pænt og fortsæt med resten.",
  "7. Find lokations-ID'er med `list_reference_options` (kind 'locations'). Den viser kun de lokationer, API-nøglen har adgang til, så et tomt svar gælder ikke nødvendigvis hele organisationen.",
  "8. Tidspunkter i svar er epoch-millisekunder (UTC); omregn dem til lokationens tidszone. Lister er sidevise: fortsæt med `continueCursor`, indtil `isDone` er true, før du konkluderer, at noget mangler, og nævn det, hvis `truncated` er true.",
  "9. Interne bestillinger har både en bestillingsdag (`planDate`) og en leveringsdag (`deliveryDate`), og de er ofte forskellige. Brug `ordering.listInternalOrders` til spørgsmål om interne bestillinger for en bestemt dag, og skriv i svaret, hvilken af de to dage du mener.",
].join("\n");

export type JsonRpcId = string | number | null;

export type JsonRpcRequest = {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: unknown;
};

export type JsonRpcSuccess = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result: unknown;
};

export type JsonRpcErrorResponse = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
};

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcErrorResponse;

const JSON_RPC_PARSE_ERROR = -32700;
const JSON_RPC_INVALID_REQUEST = -32600;
const JSON_RPC_METHOD_NOT_FOUND = -32601;
const JSON_RPC_INVALID_PARAMS = -32602;
const JSON_RPC_INTERNAL_ERROR = -32603;

const listSettingsInputSchema = z.object({
  category: z
    .enum(["organisation", "drift", "app", "data-og-integrationer"])
    .optional()
    .describe("Valgfri filtrering på administrationskategori."),
  onlyAvailable: z
    .boolean()
    .optional()
    .describe("Sæt til true for kun at returnere tilgængelige sektioner."),
});

const guideSettingsInputSchema = z.object({
  section: z
    .string()
    .optional()
    .describe(
      `Valgfrit sektions-ID (${SETTINGS_SECTION_IDS.join(", ")}). Udelad for samlet opsætningsoversigt.`,
    ),
  locationId: z
    .string()
    .optional()
    .describe("Valgfrit locationId for lokationsbaserede sektioner (dateLabels, countSalesSource)."),
});

const getSettingsInputSchema = z.object({
  section: z
    .string()
    .describe(`Sektions-ID (${SETTINGS_SECTION_IDS.join(", ")}).`),
  locationId: z
    .string()
    .optional()
    .describe("Påkrævet for lokationsbaserede sektioner (dateLabels, countSalesSource)."),
});

const updateSettingsInputSchema = z.object({
  section: z
    .string()
    .describe(`Sektions-ID (${SETTINGS_SECTION_IDS.join(", ")}).`),
  changes: z
    .record(z.string(), z.unknown())
    .describe(
      "Delvis eller fuld opdatering af sektionens felter. Udeladte felter bevarer deres nuværende værdi.",
    ),
  locationId: z
    .string()
    .optional()
    .describe("Påkrævet for lokationsbaserede sektioner (dateLabels, countSalesSource)."),
  dryRun: z
    .boolean()
    .optional()
    .describe("Sæt til true for kun at validere og forhåndsvise ændringen uden at gemme."),
});

const batchSetupInputSchema = z.object({
  updates: z
    .array(
      z.object({
        section: z.string().describe("Sektions-ID."),
        changes: z.record(z.string(), z.unknown()).describe("Felter der skal ændres."),
        locationId: z.string().optional().describe("Valgfrit locationId."),
      }),
    )
    .min(1)
    .max(30)
    .describe("Ordnet liste over indstillingsopdateringer (køres én ad gangen)."),
  dryRun: z
    .boolean()
    .optional()
    .describe("Sæt til true for at forhåndsvise alle ændringer uden at gemme."),
});

const listReferenceOptionsInputSchema = z.object({
  kind: z
    .enum([
      "locations",
      "features",
      "integrations",
      "sidebarItems",
      "kioskPages",
      "targetableMetrics",
      "foodSafetyPages",
      "productTypes",
      "defaultExpenseCategories",
    ])
    .optional()
    .describe("Valgfri opslagstype. Udelad for at hente alle."),
});

const listOperationsInputSchema = z.object({
  group: z
    .enum(OPERATION_GROUPS)
    .optional()
    .describe(
      `Valgfri filtrering på gruppe (${OPERATION_GROUPS.join(", ")}). Returnerer fuldt JSON-inputskema når sat.`,
    ),
  operation: z
    .string()
    .optional()
    .describe(
      "Valgfrit operations-ID (fx 'products.create') for at hente fuld beskrivelse, tilgængelighed og JSON-inputskema for én operation.",
    ),
  onlyAvailable: z
    .boolean()
    .optional()
    .describe("Sæt til true for kun at vise tilgængelige operationer."),
  includeExcluded: z
    .boolean()
    .optional()
    .describe(
      "Sæt til true for også at inkludere handlinger, der kun kan udføres i browseren (API-nøgler og hemmeligheder) med sti og vejledning.",
    ),
});

const readDataInputSchema = z.object({
  operation: z
    .string()
    .describe("ID på en læseoperation fra list_operations (effect='read')."),
  input: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("Valgfri inputparametre til operationen (se skema via list_operations)."),
});

const runOperationInputSchema = z.object({
  operation: z
    .string()
    .describe("ID på en skriveoperation fra list_operations (effect='write')."),
  input: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("Inputparametre til operationen (se skema via list_operations)."),
  dryRun: z
    .boolean()
    .optional()
    .describe("Sæt til true for kun at validere input og tilgængelighed uden at skrive."),
  confirm: z
    .boolean()
    .optional()
    .describe("Påkrævet (true) for destruktive operationer efter brugerens bekræftelse."),
});

type ToolDefinition = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
};

function toToolInputSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { io: "input" }) as Record<
    string,
    unknown
  >;
  delete json.$schema;
  return json;
}

export const MCP_TOOLS: readonly ToolDefinition[] = [
  {
    name: "list_settings",
    description:
      "Viser alle indstillingssektioner i systemet sammen med live tilgængelighed (abonnement, integrationer, rettigheder og lokationsadgang). Kald altid denne først.",
    inputSchema: toToolInputSchema(listSettingsInputSchema),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "guide_settings",
    description:
      "Returnerer opsætningsguide, spørgsmål til brugeren, anbefalede standardværdier, feltspecifikationer, faldgruber og nuværende værdier for en indstillingssektion (eller samlet oversigt).",
    inputSchema: toToolInputSchema(guideSettingsInputSchema),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "get_settings",
    description:
      "Henter nuværende værdier og tilhørende valgmuligheder for én indstillingssektion. Fejler pænt med årsag og handlingsforslag hvis sektionen ikke er tilgængelig.",
    inputSchema: toToolInputSchema(getSettingsInputSchema),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "update_settings",
    description:
      "Opdaterer én indstillingssektion (understøtter delvise opdateringer og dryRun-forhåndsvisning). Fejler pænt hvis sektionen ikke er tilgængelig eller en regel brydes.",
    inputSchema: toToolInputSchema(updateSettingsInputSchema),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "batch_setup_settings",
    description:
      "Opdaterer flere indstillingssektioner i rækkefølge (ideel til førstegangsopsætning). Understøtter dryRun og fortsætter pænt hvis en enkelt sektion ikke er tilgængelig.",
    inputSchema: toToolInputSchema(batchSetupInputSchema),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: "list_reference_options",
    description:
      "Slår gyldige referenceværdier op (lokationer, funktioner, integrationer, sidemenupunkter, kiosksider, målinger, Food safety-sider, produkttyper m.m.).",
    inputSchema: toToolInputSchema(listReferenceOptionsInputSchema),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "list_operations",
    description:
      "Viser operationer i Administration (produkter, kategorier, enheder, beholdere, lokationer, Count-områder, leverandører, Food safety-kontroller, brugere, roller, integrationer m.m.) og læseoperationer for daglig drift (bestillinger, Prepplan, transfers, varemodtagelse, Waste, Count, Food safety, Staff food, vagtplan, salg, udgifter m.m.) med live tilgængelighed. Filtrér med group eller operation for at få JSON-inputskema.",
    inputSchema: toToolInputSchema(listOperationsInputSchema),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "read_data",
    description:
      "Kører en læseoperation (effect='read') fra list_operations for at hente data fra Administration eller den daglige drift.",
    inputSchema: toToolInputSchema(readDataInputSchema),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "run_operation",
    description:
      "Kører en skriveoperation (effect='write') fra list_operations. Understøtter dryRun (validerer uden at skrive) og kræver confirm: true for destruktive handlinger.",
    inputSchema: toToolInputSchema(runOperationInputSchema),
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
];

export const MCP_RESOURCES = [
  {
    uri: "settings://catalog",
    name: "Settings Catalog",
    description:
      "Komplet struktureret katalog over alle indstillingssektioner, felter, standardværdier, begrænsninger og vejledning.",
    mimeType: "application/json",
  },
  {
    uri: "settings://guide",
    name: "Settings Setup Guide",
    description:
      "Trin-for-trin opsætningsguide til at rådgive brugere om de rigtige indstillinger.",
    mimeType: "text/markdown",
  },
] as const;

export const MCP_PROMPTS = [
  {
    name: "setup_organization",
    description:
      "Guider brugeren gennem førstegangsopsætning af organisationens indstillinger trin for trin.",
    arguments: [
      {
        name: "focus",
        description:
          "Valgfrit fokusområde (fx 'organisation', 'drift', 'app', 'data-og-integrationer').",
        required: false,
      },
    ],
  },
  {
    name: "configure_section",
    description:
      "Guider brugeren gennem opsætning eller ændring af én bestemt indstillingssektion.",
    arguments: [
      {
        name: "section",
        description: `Sektions-ID (${SETTINGS_SECTION_IDS.join(", ")}).`,
        required: true,
      },
    ],
  },
  {
    name: "audit_settings",
    description:
      "Gennemgår alle tilgængelige indstillinger i organisationen og fremhæver manglende opsætning eller mulige forbedringer.",
    arguments: [],
  },
] as const;

function rpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcErrorResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  };
}

function rpcSuccess(id: JsonRpcId, result: unknown): JsonRpcSuccess {
  return { jsonrpc: "2.0", id, result };
}

function toolResult(payload: unknown, isError = false) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
    structuredContent: payload,
    ...(isError ? { isError: true } : {}),
  };
}

async function callTool(
  client: ConvexClientLike,
  name: string,
  rawArgs: unknown,
) {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  switch (name) {
    case "list_settings": {
      const parsed = listSettingsInputSchema.safeParse(args);
      if (!parsed.success) {
        return toolResult(
          {
            ok: false,
            errorCode: "invalid_arguments",
            message: "Ugyldige parametre til list_settings.",
            issues: parsed.error.issues,
          },
          true,
        );
      }
      const data = await listSettingsOverview(client, {
        category: parsed.data.category as SettingsCategoryId | undefined,
        onlyAvailable: parsed.data.onlyAvailable,
      });
      return toolResult(data, false);
    }

    case "guide_settings": {
      const parsed = guideSettingsInputSchema.safeParse(args);
      if (!parsed.success) {
        return toolResult(
          {
            ok: false,
            errorCode: "invalid_arguments",
            message: "Ugyldige parametre til guide_settings.",
            issues: parsed.error.issues,
          },
          true,
        );
      }
      const data = await getSettingsGuidance(
        client,
        parsed.data.section,
        parsed.data.locationId,
      );
      return toolResult(data, !data.ok);
    }

    case "get_settings": {
      const parsed = getSettingsInputSchema.safeParse(args);
      if (!parsed.success) {
        return toolResult(
          {
            ok: false,
            errorCode: "invalid_arguments",
            message: "Ugyldige parametre til get_settings.",
            issues: parsed.error.issues,
          },
          true,
        );
      }
      const data = await readSettingsSection(
        client,
        parsed.data.section,
        parsed.data.locationId,
      );
      return toolResult(data, !data.ok);
    }

    case "update_settings": {
      const parsed = updateSettingsInputSchema.safeParse(args);
      if (!parsed.success) {
        return toolResult(
          {
            ok: false,
            errorCode: "invalid_arguments",
            message: "Ugyldige parametre til update_settings.",
            issues: parsed.error.issues,
          },
          true,
        );
      }
      const data = await updateSettingsSection(client, parsed.data);
      return toolResult(data, !data.ok);
    }

    case "batch_setup_settings": {
      const parsed = batchSetupInputSchema.safeParse(args);
      if (!parsed.success) {
        return toolResult(
          {
            ok: false,
            errorCode: "invalid_arguments",
            message: "Ugyldige parametre til batch_setup_settings.",
            issues: parsed.error.issues,
          },
          true,
        );
      }
      const data = await batchSetupSettings(client, parsed.data);
      return toolResult(data, data.summary.succeeded === 0 && data.summary.failed > 0);
    }

    case "list_reference_options": {
      const parsed = listReferenceOptionsInputSchema.safeParse(args);
      if (!parsed.success) {
        return toolResult(
          {
            ok: false,
            errorCode: "invalid_arguments",
            message: "Ugyldige parametre til list_reference_options.",
            issues: parsed.error.issues,
          },
          true,
        );
      }
      const data = await listReferenceOptions(client, parsed.data.kind);
      return toolResult(data, !data.ok);
    }

    case "list_operations": {
      const parsed = listOperationsInputSchema.safeParse(args);
      if (!parsed.success) {
        return toolResult(
          {
            ok: false,
            errorCode: "invalid_arguments",
            message: "Ugyldige parametre til list_operations.",
            issues: parsed.error.issues,
          },
          true,
        );
      }
      const data = await listOperationsOverview(client, {
        group: parsed.data.group as OperationGroupId | undefined,
        operation: parsed.data.operation,
        onlyAvailable: parsed.data.onlyAvailable,
        includeExcluded: parsed.data.includeExcluded,
      });
      return toolResult(data, !data.ok);
    }

    case "read_data": {
      const parsed = readDataInputSchema.safeParse(args);
      if (!parsed.success) {
        return toolResult(
          {
            ok: false,
            errorCode: "invalid_arguments",
            message: "Ugyldige parametre til read_data.",
            issues: parsed.error.issues,
          },
          true,
        );
      }
      const data = await readOperationData(client, parsed.data);
      return toolResult(data, !data.ok);
    }

    case "run_operation": {
      const parsed = runOperationInputSchema.safeParse(args);
      if (!parsed.success) {
        return toolResult(
          {
            ok: false,
            errorCode: "invalid_arguments",
            message: "Ugyldige parametre til run_operation.",
            issues: parsed.error.issues,
          },
          true,
        );
      }
      const data = await runOperation(client, parsed.data);
      return toolResult(data, !data.ok);
    }

    default:
      return null;
  }
}

function readResource(uri: string) {
  if (uri === "settings://catalog") {
    return {
      contents: [
        {
          uri,
          mimeType: "application/json",
          text: JSON.stringify(SETTINGS_CATALOG, null, 2),
        },
      ],
    };
  }
  if (uri === "settings://guide") {
    return {
      contents: [
        {
          uri,
          mimeType: "text/markdown",
          text: buildSettingsGuideMarkdown(),
        },
      ],
    };
  }
  return null;
}

function getPrompt(name: string, rawArgs: unknown) {
  const args =
    rawArgs && typeof rawArgs === "object"
      ? (rawArgs as Record<string, unknown>)
      : {};

  if (name === "setup_organization") {
    const focus = typeof args.focus === "string" ? args.focus.trim() : "";
    return {
      description:
        "Trin-for-trin opsætning af organisationens indstillinger.",
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              "Hjælp mig med at opsætte organisationens indstillinger.",
              focus ? `Fokusområde: ${focus}.` : "",
              "Start med at kalde `list_settings` for indstillinger og `list_operations` for administrationsoperationer (produkter, lokationer, brugere, roller, integrationer m.m.).",
              "Brug derefter `guide_settings` til at stille mig konkrete spørgsmål om de relevante områder, forklar anbefalede standardvalg og eventuelle begrænsninger, og spring utilgængelige sektioner over med en kort forklaring.",
              "Før du gemmer ændringer, kør `dryRun: true` og vis mig en oversigt til godkendelse.",
            ]
              .filter(Boolean)
              .join("\n"),
          },
        },
      ],
    };
  }

  if (name === "configure_section") {
    const section = typeof args.section === "string" ? args.section.trim() : "";
    if (!section || !isSettingsSectionId(section)) {
      return {
        error: `Ugyldigt sektions-ID '${section}'. Gyldige sektioner: ${SETTINGS_SECTION_IDS.join(", ")}.`,
      };
    }
    const def = SETTINGS_CATALOG_BY_ID[section];
    return {
      description: `Opsæt eller ændr ${def.title}.`,
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              `Hjælp mig med at opsætte eller ændre indstillingerne for "${def.title}" (${def.id}).`,
              `Kald først \`guide_settings\` med section="${def.id}" for at se nuværende værdier, tilgængelighed og spørgsmål.`,
              "Hvis sektionen ikke er tilgængelig, forklar venligt hvorfor og hvad der skal til.",
              "Ellers stil mig de relevante spørgsmål, anbefal de bedste valg, kør en `dryRun: true` forhåndsvisning, og gem først når jeg bekræfter.",
            ].join("\n"),
          },
        },
      ],
    };
  }

  if (name === "audit_settings") {
    return {
      description:
        "Gennemgang af organisationens nuværende indstillinger.",
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              "Gennemgå organisationens nuværende indstillinger.",
              "1. Kald `list_settings` for at se tilgængelige og utilgængelige sektioner.",
              "2. Læs nuværende værdier for de tilgængelige sektioner med `get_settings`.",
              "3. Giv en overskuelig opsummering med anbefalinger til forbedringer eller manglende opsætning, uden at ændre noget før jeg beder om det.",
            ].join("\n"),
          },
        },
      ],
    };
  }

  return null;
}

export async function handleMcpMessage(
  rawMessage: unknown,
  client: ConvexClientLike,
): Promise<JsonRpcResponse | null> {
  if (
    !rawMessage ||
    typeof rawMessage !== "object" ||
    Array.isArray(rawMessage)
  ) {
    return rpcError(null, JSON_RPC_INVALID_REQUEST, "Invalid JSON-RPC request.");
  }

  const msg = rawMessage as Partial<JsonRpcRequest>;
  const id: JsonRpcId =
    typeof msg.id === "string" || typeof msg.id === "number" || msg.id === null
      ? msg.id
      : null;
  const isNotification = msg.id === undefined;

  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return isNotification
      ? null
      : rpcError(id, JSON_RPC_INVALID_REQUEST, "Invalid JSON-RPC 2.0 envelope.");
  }

  try {
    switch (msg.method) {
      case "initialize": {
        const params =
          msg.params && typeof msg.params === "object"
            ? (msg.params as { protocolVersion?: unknown })
            : {};
        const requestedVersion =
          typeof params.protocolVersion === "string" &&
          SUPPORTED_PROTOCOL_VERSIONS.has(params.protocolVersion)
            ? params.protocolVersion
            : MCP_PROTOCOL_VERSION;
        return rpcSuccess(id, {
          protocolVersion: requestedVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: MCP_SERVER_INFO,
          instructions: SERVER_INSTRUCTIONS,
        });
      }

      case "notifications/initialized":
      case "notifications/cancelled":
        return null;

      case "ping":
        return rpcSuccess(id, {});

      case "tools/list":
        return rpcSuccess(id, { tools: MCP_TOOLS });

      case "tools/call": {
        if (!msg.params || typeof msg.params !== "object") {
          return rpcError(
            id,
            JSON_RPC_INVALID_PARAMS,
            "tools/call requires params with 'name'.",
          );
        }
        const { name, arguments: toolArgs } = msg.params as {
          name?: unknown;
          arguments?: unknown;
        };
        if (typeof name !== "string" || !name.trim()) {
          return rpcError(
            id,
            JSON_RPC_INVALID_PARAMS,
            "Tool 'name' must be a non-empty string.",
          );
        }
        const result = await callTool(client, name, toolArgs);
        if (!result) {
          return rpcError(
            id,
            JSON_RPC_METHOD_NOT_FOUND,
            `Unknown tool '${name}'.`,
          );
        }
        return rpcSuccess(id, result);
      }

      case "resources/list":
        return rpcSuccess(id, { resources: MCP_RESOURCES });

      case "resources/read": {
        if (!msg.params || typeof msg.params !== "object") {
          return rpcError(
            id,
            JSON_RPC_INVALID_PARAMS,
            "resources/read requires params with 'uri'.",
          );
        }
        const { uri } = msg.params as { uri?: unknown };
        if (typeof uri !== "string") {
          return rpcError(
            id,
            JSON_RPC_INVALID_PARAMS,
            "Resource 'uri' must be a string.",
          );
        }
        const content = readResource(uri);
        if (!content) {
          return rpcError(
            id,
            JSON_RPC_INVALID_PARAMS,
            `Unknown resource '${uri}'.`,
          );
        }
        return rpcSuccess(id, content);
      }

      case "prompts/list":
        return rpcSuccess(id, { prompts: MCP_PROMPTS });

      case "prompts/get": {
        if (!msg.params || typeof msg.params !== "object") {
          return rpcError(
            id,
            JSON_RPC_INVALID_PARAMS,
            "prompts/get requires params with 'name'.",
          );
        }
        const { name, arguments: promptArgs } = msg.params as {
          name?: unknown;
          arguments?: unknown;
        };
        if (typeof name !== "string") {
          return rpcError(
            id,
            JSON_RPC_INVALID_PARAMS,
            "Prompt 'name' must be a string.",
          );
        }
        const prompt = getPrompt(name, promptArgs);
        if (!prompt) {
          return rpcError(
            id,
            JSON_RPC_INVALID_PARAMS,
            `Unknown prompt '${name}'.`,
          );
        }
        if ("error" in prompt && typeof prompt.error === "string") {
          return rpcError(id, JSON_RPC_INVALID_PARAMS, prompt.error);
        }
        return rpcSuccess(id, prompt);
      }

      default:
        return isNotification
          ? null
          : rpcError(
              id,
              JSON_RPC_METHOD_NOT_FOUND,
              `Method '${msg.method}' is not supported.`,
            );
    }
  } catch (error) {
    return isNotification
      ? null
      : rpcError(
          id,
          JSON_RPC_INTERNAL_ERROR,
          error instanceof Error ? error.message : "Internal MCP error.",
        );
  }
}

export async function handleMcpPayload(
  rawBody: string,
  client: ConvexClientLike,
): Promise<{ status: number; body: unknown | null }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody) as unknown;
  } catch {
    return {
      status: 400,
      body: rpcError(null, JSON_RPC_PARSE_ERROR, "Parse error: invalid JSON."),
    };
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      return {
        status: 400,
        body: rpcError(
          null,
          JSON_RPC_INVALID_REQUEST,
          "Invalid Request: empty batch.",
        ),
      };
    }
    const responses: JsonRpcResponse[] = [];
    for (const item of parsed) {
      const response = await handleMcpMessage(item, client);
      if (response) responses.push(response);
    }
    if (responses.length === 0) {
      return { status: 202, body: null };
    }
    return { status: 200, body: responses };
  }

  const response = await handleMcpMessage(parsed, client);
  if (!response) {
    return { status: 202, body: null };
  }
  return { status: 200, body: response };
}
