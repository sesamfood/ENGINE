import type { FunctionReference } from "convex/server";
import { z } from "zod";
import {
  EXCLUDED_OPERATIONS,
  OPERATION_GROUPS,
  OPERATIONS,
  OPERATIONS_BY_ID,
  type OperationDefinition,
  type OperationGroupId,
} from "./operations";
import {
  evaluateAvailability,
  extractErrorMessage,
  loadRuntimeAccess,
  type ConvexClientLike,
  type RuntimeAccessSnapshot,
} from "./settings-service";

function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { io: "input" }) as Record<
    string,
    unknown
  >;
  delete json.$schema;
  return json;
}

function suggestOperations(query: string): string[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return OPERATIONS.slice(0, 10).map((op) => op.id);
  return OPERATIONS.filter(
    (op) =>
      op.id.toLowerCase().includes(needle) ||
      op.group.toLowerCase().includes(needle) ||
      op.title.toLowerCase().includes(needle),
  )
    .slice(0, 10)
    .map((op) => op.id);
}

function allowedInputKeys(op: OperationDefinition): string[] {
  return Object.keys(op.inputSchema.shape);
}

function evaluateOperationAvailability(
  runtime: RuntimeAccessSnapshot,
  op: OperationDefinition,
) {
  return evaluateAvailability(runtime, {
    title: `Operationen '${op.title}'`,
    feature: op.feature,
    integration: op.integration,
    requiredPermissions: op.requiredPermissions,
    anyPermissions: op.anyPermissions,
    requiresAllLocations: op.requiresAllLocations,
    requireEnabledFeature: true,
  });
}

function formatValidationError(
  op: OperationDefinition,
  error: z.ZodError,
) {
  const unrecognized = error.issues
    .filter((issue) => issue.code === "unrecognized_keys")
    .flatMap((issue) => ("keys" in issue && Array.isArray(issue.keys) ? issue.keys : []));
  const allowed = allowedInputKeys(op);
  if (unrecognized.length > 0) {
    return {
      ok: false as const,
      operation: op.id,
      errorCode: "unknown_fields",
      message: `Ukendte inputfelter til '${op.id}': ${unrecognized.join(", ")}.`,
      unknownFields: unrecognized,
      allowedFields: allowed,
      issues: error.issues,
      actionHint:
        allowed.length > 0
          ? `Tilladte felter for '${op.id}' er: ${allowed.join(", ")}. Kald list_operations med operation='${op.id}' for det fulde JSON-skema.`
          : `'${op.id}' tager ingen inputfelter (send {}).`,
    };
  }
  return {
    ok: false as const,
    operation: op.id,
    errorCode: "invalid_input",
    message: `Ugyldigt input til '${op.id}'.`,
    allowedFields: allowed,
    issues: error.issues,
    actionHint: `Kald list_operations med operation='${op.id}' for at se det præcise input-skema.`,
  };
}

export async function listOperationsOverview(
  client: ConvexClientLike,
  options?: {
    group?: OperationGroupId;
    operation?: string;
    onlyAvailable?: boolean;
    includeExcluded?: boolean;
  },
) {
  const runtime = await loadRuntimeAccess(client);

  if (options?.operation) {
    const op = OPERATIONS_BY_ID[options.operation];
    if (!op) {
      return {
        ok: false as const,
        errorCode: "unknown_operation",
        message: `Operationen '${options.operation}' findes ikke.`,
        suggestions: suggestOperations(options.operation),
        actionHint: "Kald list_operations uden filtre for at se alle grupper og operationer.",
      };
    }
    const availability = evaluateOperationAvailability(runtime, op);
    return {
      ok: true as const,
      operation: {
        id: op.id,
        group: op.group,
        title: op.title,
        description: op.description,
        effect: op.effect,
        destructive: Boolean(op.destructive),
        ...(op.destructiveWarning ? { destructiveWarning: op.destructiveWarning } : {}),
        availability,
        inputSchema: toJsonSchema(op.inputSchema),
      },
    };
  }

  const detailed = Boolean(options?.group);
  const filtered = OPERATIONS.filter(
    (op) => !options?.group || op.group === options.group,
  )
    .map((op) => {
      const availability = evaluateOperationAvailability(runtime, op);
      if (detailed) {
        return {
          id: op.id,
          group: op.group,
          title: op.title,
          description: op.description,
          effect: op.effect,
          destructive: Boolean(op.destructive),
          ...(op.destructiveWarning ? { destructiveWarning: op.destructiveWarning } : {}),
          availability,
          inputSchema: toJsonSchema(op.inputSchema),
        };
      }
      return {
        id: op.id,
        group: op.group,
        title: op.title,
        effect: op.effect,
        destructive: Boolean(op.destructive),
        available: availability.available,
        status: availability.status,
      };
    })
    .filter((entry) => {
      if (!options?.onlyAvailable) return true;
      return "availability" in entry ? entry.availability.available : entry.available;
    });

  const browserOnlyOperations = EXCLUDED_OPERATIONS.filter(
    (item) => item.category !== "out_of_scope",
  ).map((item) => ({
    title: item.title,
    category: item.category,
    pagePath: item.pagePath,
    instruction: item.instruction,
    reason: item.reason,
  }));

  return {
    ok: true as const,
    groups: [...OPERATION_GROUPS],
    totalOperations: filtered.length,
    operations: filtered,
    ...(options?.includeExcluded || detailed
      ? { browserOnlyOperations }
      : {
          browserOnlyCount: browserOnlyOperations.length,
          hint: "Filtrér med 'group' eller 'operation' for at få fulde JSON-inputskemaer og beskrivelser. Sæt includeExcluded: true for at se handlinger, der kun kan udføres i browseren (API-nøgler og hemmeligheder).",
        }),
  };
}

export async function readOperationData(
  client: ConvexClientLike,
  args: { operation: string; input?: Record<string, unknown> },
) {
  const op = OPERATIONS_BY_ID[args.operation];
  if (!op) {
    return {
      ok: false as const,
      operation: args.operation,
      errorCode: "unknown_operation",
      message: `Operationen '${args.operation}' findes ikke.`,
      suggestions: suggestOperations(args.operation),
      actionHint: "Kald list_operations for at se gyldige læseoperationer.",
    };
  }
  if (op.effect !== "read") {
    return {
      ok: false as const,
      operation: op.id,
      errorCode: "wrong_tool",
      message: `Operationen '${op.id}' er en skriveoperation og kan ikke køres med read_data.`,
      actionHint: `Brug run_operation med operation='${op.id}' i stedet (eventuelt med dryRun: true først).`,
    };
  }

  const runtime = await loadRuntimeAccess(client);
  const availability = evaluateOperationAvailability(runtime, op);
  if (!availability.available) {
    return {
      ok: false as const,
      operation: op.id,
      errorCode: availability.status,
      message: availability.reason ?? `Operationen '${op.title}' er ikke tilgængelig.`,
      availability,
      actionHint: availability.actionHint,
    };
  }

  const parsed = op.inputSchema.safeParse(args.input ?? {});
  if (!parsed.success) {
    return formatValidationError(op, parsed.error);
  }

  const convexArgs = op.buildArgs
    ? op.buildArgs(parsed.data, runtime)
    : parsed.data;

  try {
    const data =
      op.convexKind === "action"
        ? await client.action(
            op.ref as FunctionReference<"action">,
            convexArgs as never,
          )
        : await client.query(
            op.ref as FunctionReference<"query">,
            convexArgs as never,
          );
    return {
      ok: true as const,
      operation: op.id,
      title: op.title,
      data,
    };
  } catch (error) {
    return {
      ok: false as const,
      operation: op.id,
      errorCode: "operation_failed",
      message: extractErrorMessage(error),
      actionHint:
        "Kontrollér argumenter, ID'er og forudsætninger (fx om integrationen er forbundet), og prøv igen.",
    };
  }
}

export async function runOperation(
  client: ConvexClientLike,
  args: {
    operation: string;
    input?: Record<string, unknown>;
    dryRun?: boolean;
    confirm?: boolean;
  },
) {
  const dryRun = Boolean(args.dryRun);
  const op = OPERATIONS_BY_ID[args.operation];
  if (!op) {
    return {
      ok: false as const,
      applied: false as const,
      dryRun,
      operation: args.operation,
      errorCode: "unknown_operation",
      message: `Operationen '${args.operation}' findes ikke.`,
      suggestions: suggestOperations(args.operation),
      actionHint: "Kald list_operations for at se gyldige skriveoperationer.",
    };
  }
  if (op.effect !== "write") {
    return {
      ok: false as const,
      applied: false as const,
      dryRun,
      operation: op.id,
      errorCode: "wrong_tool",
      message: `Operationen '${op.id}' er en læseoperation og skal køres med read_data.`,
      actionHint: `Brug read_data med operation='${op.id}' i stedet.`,
    };
  }

  const runtime = await loadRuntimeAccess(client);
  const availability = evaluateOperationAvailability(runtime, op);
  if (!availability.available) {
    return {
      ok: false as const,
      applied: false as const,
      dryRun,
      operation: op.id,
      errorCode: availability.status,
      message: availability.reason ?? `Operationen '${op.title}' er ikke tilgængelig.`,
      availability,
      actionHint: availability.actionHint,
    };
  }

  const parsed = op.inputSchema.safeParse(args.input ?? {});
  if (!parsed.success) {
    return {
      ...formatValidationError(op, parsed.error),
      applied: false as const,
      dryRun,
    };
  }

  if (dryRun) {
    return {
      ok: true as const,
      applied: false as const,
      dryRun: true as const,
      operation: op.id,
      title: op.title,
      destructive: Boolean(op.destructive),
      ...(op.destructiveWarning ? { warning: op.destructiveWarning } : {}),
      validatedInput: parsed.data,
    };
  }

  if (op.destructive && args.confirm !== true) {
    return {
      ok: false as const,
      applied: false as const,
      dryRun: false as const,
      operation: op.id,
      title: op.title,
      errorCode: "confirmation_required",
      message:
        op.destructiveWarning ??
        `Operationen '${op.title}' er destruktiv og kræver eksplicit bekræftelse.`,
      actionHint:
        "Vis brugeren hvad der sker, få deres bekræftelse, og kald derefter run_operation igen med confirm: true.",
    };
  }

  const convexArgs = op.buildArgs
    ? op.buildArgs(parsed.data, runtime)
    : parsed.data;

  try {
    const result =
      op.convexKind === "action"
        ? await client.action(
            op.ref as FunctionReference<"action">,
            convexArgs as never,
          )
        : await client.mutation(
            op.ref as FunctionReference<"mutation">,
            convexArgs as never,
          );
    return {
      ok: true as const,
      applied: true as const,
      dryRun: false as const,
      operation: op.id,
      title: op.title,
      result,
    };
  } catch (error) {
    return {
      ok: false as const,
      applied: false as const,
      dryRun: false as const,
      operation: op.id,
      errorCode: "operation_failed",
      message: extractErrorMessage(error),
      actionHint:
        "Kontrollér inputværdier, rettigheder og eksisterende data, og prøv igen.",
    };
  }
}
