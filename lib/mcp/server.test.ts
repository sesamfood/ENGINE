/// <reference types="vite/client" />
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ConvexError } from "convex/values";
import { getFunctionName } from "convex/server";
import {
  SETTINGS_CATALOG,
  SETTINGS_SECTION_IDS,
} from "./settings-catalog";
import {
  COVERED_AUTH_CLIENT_CALLS,
  COVERED_BY_SETTINGS_SERVICE,
  EXCLUDED_OPERATIONS,
  OPERATIONS,
} from "./operations";
import {
  MCP_PROTOCOL_VERSION,
  handleMcpMessage,
  handleMcpPayload,
  type JsonRpcSuccess,
} from "./server";
import type {
  ConvexClientLike,
  RuntimeAccessSnapshot,
} from "./settings-service";

type MockOverrides = {
  runtime?: Partial<{
    role: string;
    permissions: string[];
    locationScope: { all: boolean; ids: string[] };
    locations: Array<{ id: string; name: string }>;
    disabledFeatures: string[];
    nonEntitledFeatures: string[];
  }>;
  integrations?: Partial<{
    organizationId: string;
    workfeed: boolean;
    onlinepos: boolean;
    economic: boolean;
    wolt: boolean;
    gssupply: boolean;
    abcatering: boolean;
    unavailable: string[];
  }>;
  queries?: Record<string, unknown | ((args: unknown) => unknown)>;
  mutations?: Record<string, (args: unknown) => unknown>;
  actions?: Record<string, (args: unknown) => unknown>;
};

function createMockClient(overrides: MockOverrides = {}) {
  const mutationCalls: Array<{ name: string; args: unknown }> = [];
  const actionCalls: Array<{ name: string; args: unknown }> = [];

  const runtime = {
    role: "admin",
    granularity: "detail",
    permissions: [
      "organization.settings",
      "catalog.manage",
      "count.settings",
      "waste.settings",
      "expenses.settings",
      "goodsReceipts.settings",
      "foodSafety.manage",
      "staffFood.manage",
      "dashboard.manage",
      "dashboard.view",
      "integrations.manage",
      "dateLabels.print",
    ],
    locationScope: { all: true, ids: [] },
    locations: [
      { id: "loc_1", name: "København K" },
      { id: "loc_2", name: "Aarhus C" },
    ],
    kiosk: {
      isKioskAccount: false,
      kioskModeEnabled: false,
      locationId: null,
      locationName: null,
      role: "admin",
      settings: null,
      pinLocked: false,
    },
    disabledFeatures: [],
    nonEntitledFeatures: [],
    hideUnavailable: false,
    ...overrides.runtime,
  };

  const integrations = {
    organizationId: "org_1",
    workfeed: false,
    onlinepos: false,
    economic: false,
    wolt: false,
    gssupply: false,
    abcatering: false,
    unavailable: [],
    ...overrides.integrations,
  };

  const queryDefaults: Record<string, unknown> = {
    "access:getRuntimeContext": runtime,
    "integrations:getState": integrations,
    "transfers:getSettings": { maxFutureDays: 7 },
    "orderingSettings:getSettings": {
      includeRecipes: false,
      chooseSupplierFirst: true,
      coverageDays: 4,
      bufferPercent: 15,
    },
    "count:getCountSettings": {
      allowOutsideWindow: false,
      lockOtherFeaturesDuringCount: false,
      requireCountBeforeOpening: false,
      countSchedule: { type: "monthly", day: 0 },
    },
    "dateLabels:getSettings": {
      mode: "all",
      categoryIds: [],
      productIds: [],
      excludedProductIds: [],
      includeTime: false,
      updatedAt: 1000,
      categories: [],
    },
    "onlinePos:getSettings": {
      masters: [],
      connected: false,
      enabled: false,
      companyId: null,
      connectedAt: null,
    },
    "economic:getSettings": {
      organizationId: "org_1",
      connection: null,
    },
  };

  const client: ConvexClientLike = {
    query: vi.fn(async (ref, args) => {
      const name = getFunctionName(ref);
      const custom = overrides.queries?.[name];
      if (typeof custom === "function") return await custom(args);
      if (custom !== undefined) return custom;
      if (name in queryDefaults) return queryDefaults[name];
      throw new Error(`Unexpected query in test: ${name}`);
    }) as ConvexClientLike["query"],
    mutation: vi.fn(async (ref, args) => {
      const name = getFunctionName(ref);
      mutationCalls.push({ name, args });
      const custom = overrides.mutations?.[name];
      if (custom) return await custom(args);
      return null;
    }) as ConvexClientLike["mutation"],
    action: vi.fn(async (ref, args) => {
      const name = getFunctionName(ref);
      actionCalls.push({ name, args });
      const custom = overrides.actions?.[name];
      if (custom) return await custom(args);
      return null;
    }) as ConvexClientLike["action"],
  };

  return { client, mutationCalls, actionCalls };
}

async function callMcpTool(
  client: ConvexClientLike,
  name: string,
  args: Record<string, unknown> = {},
) {
  const response = await handleMcpMessage(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    },
    client,
  );
  expect(response).not.toBeNull();
  expect("result" in response!).toBe(true);
  return (response as JsonRpcSuccess).result as {
    content: Array<{ type: string; text: string }>;
    structuredContent: Record<string, unknown>;
    isError?: boolean;
  };
}

describe("Settings MCP server", () => {
  it("covers every section ID with complete metadata and user guidance", () => {
    const ids = SETTINGS_CATALOG.map((section) => section.id);
    expect(ids).toEqual([...SETTINGS_SECTION_IDS]);
    for (const section of SETTINGS_CATALOG) {
      expect(section.title.length).toBeGreaterThan(0);
      expect(section.summary.length).toBeGreaterThan(0);
      expect(section.guidance.whenToUse.length).toBeGreaterThan(0);
      expect(section.guidance.questionsToAsk.length).toBeGreaterThan(0);
      expect(section.guidance.recommendedDefaults.length).toBeGreaterThan(0);
      expect(section.fields.length).toBeGreaterThan(0);
    }
  });

  it("handles initialize, ping, notifications, tools/list, resources, and prompts", async () => {
    const { client } = createMockClient();

    const init = (await handleMcpMessage(
      {
        jsonrpc: "2.0",
        id: "init-1",
        method: "initialize",
        params: { protocolVersion: MCP_PROTOCOL_VERSION },
      },
      client,
    )) as JsonRpcSuccess;
    expect(init.result).toMatchObject({
      protocolVersion: MCP_PROTOCOL_VERSION,
      serverInfo: { name: "engine-settings-mcp" },
    });

    const notif = await handleMcpMessage(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      client,
    );
    expect(notif).toBeNull();

    const tools = (await handleMcpMessage(
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      client,
    )) as JsonRpcSuccess;
    const toolNames = (
      (tools.result as { tools: Array<{ name: string }> }).tools
    ).map((t) => t.name);
    expect(toolNames).toEqual([
      "list_settings",
      "guide_settings",
      "get_settings",
      "update_settings",
      "batch_setup_settings",
      "list_reference_options",
      "list_operations",
      "read_data",
      "run_operation",
    ]);

    const guide = (await handleMcpMessage(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "resources/read",
        params: { uri: "settings://guide" },
      },
      client,
    )) as JsonRpcSuccess;
    const guideText = (
      guide.result as { contents: Array<{ text: string }> }
    ).contents[0].text;
    expect(guideText).toContain("# Opsætningsguide til indstillinger");

    const prompt = (await handleMcpMessage(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "prompts/get",
        params: { name: "configure_section", arguments: { section: "count" } },
      },
      client,
    )) as JsonRpcSuccess;
    expect(
      (prompt.result as { messages: Array<{ content: { text: string } }> })
        .messages[0].content.text,
    ).toContain('section="count"');
  });

  it("fails gracefully when a setting is not entitled, missing permission, disabled, or disconnected", async () => {
    const { client } = createMockClient({
      runtime: {
        role: "member",
        permissions: ["organization.settings", "integrations.manage"],
        locationScope: { all: true, ids: [] },
        nonEntitledFeatures: ["waste"],
        disabledFeatures: ["transfers"],
      },
      integrations: {
        onlinepos: true,
        economic: false,
      },
    });

    // 1. Not entitled
    const wasteRead = await callMcpTool(client, "get_settings", {
      section: "waste",
    });
    expect(wasteRead.isError).toBe(true);
    expect(wasteRead.structuredContent).toMatchObject({
      ok: false,
      errorCode: "not_entitled",
    });

    // 2. Missing permission
    const countRead = await callMcpTool(client, "get_settings", {
      section: "count",
    });
    expect(countRead.isError).toBe(true);
    expect(countRead.structuredContent).toMatchObject({
      ok: false,
      errorCode: "missing_permission",
    });

    // 3. Integration disabled
    const econRead = await callMcpTool(client, "get_settings", {
      section: "integration.economic",
    });
    expect(econRead.isError).toBe(true);
    expect(econRead.structuredContent).toMatchObject({
      ok: false,
      errorCode: "integration_disabled",
    });

    // 4. Integration enabled but not connected
    const posRead = await callMcpTool(client, "get_settings", {
      section: "integration.onlinepos",
    });
    expect(posRead.isError).toBe(true);
    expect(posRead.structuredContent).toMatchObject({
      ok: false,
      errorCode: "integration_not_connected",
    });

    // 5. Feature disabled by org is still configurable with a clear note
    const transferRead = await callMcpTool(client, "get_settings", {
      section: "transfers",
    });
    expect(transferRead.isError).toBeUndefined();
    expect(transferRead.structuredContent).toMatchObject({
      ok: true,
      availability: {
        available: true,
        status: "feature_disabled",
        featureCurrentlyDisabled: true,
      },
    });
  });

  it("handles unknown sections, unknown fields, and missing locationId gracefully", async () => {
    const { client } = createMockClient();

    const unknown = await callMcpTool(client, "get_settings", {
      section: "nonexistent",
    });
    expect(unknown.isError).toBe(true);
    expect(unknown.structuredContent).toMatchObject({
      ok: false,
      errorCode: "unknown_setting_section",
    });

    const missingLoc = await callMcpTool(client, "get_settings", {
      section: "dateLabels",
    });
    expect(missingLoc.isError).toBe(true);
    expect(missingLoc.structuredContent).toMatchObject({
      ok: false,
      errorCode: "location_required",
      availableLocations: [
        { id: "loc_1", name: "København K" },
        { id: "loc_2", name: "Aarhus C" },
      ],
    });

    const badField = await callMcpTool(client, "update_settings", {
      section: "transfers",
      changes: { bogusField: 123 },
    });
    expect(badField.isError).toBe(true);
    expect(badField.structuredContent).toMatchObject({
      ok: false,
      errorCode: "unknown_fields",
      allowedFields: ["maxFutureDays"],
    });
  });

  it("merges partial updates, supports dryRun, and catches ConvexError cleanly", async () => {
    const { client, mutationCalls } = createMockClient();

    // dryRun should not call any mutation
    const preview = await callMcpTool(client, "update_settings", {
      section: "ordering",
      changes: { coverageDays: 7 },
      dryRun: true,
    });
    expect(preview.isError).toBeUndefined();
    expect(mutationCalls).toHaveLength(0);
    expect(preview.structuredContent).toMatchObject({
      ok: true,
      applied: false,
      dryRun: true,
      after: {
        includeRecipes: false,
        chooseSupplierFirst: true,
        coverageDays: 7,
        bufferPercent: 15,
      },
    });

    // Real update merges existing values with partial change
    const applied = await callMcpTool(client, "update_settings", {
      section: "ordering",
      changes: { coverageDays: 7 },
    });
    expect(applied.isError).toBeUndefined();
    expect(mutationCalls).toHaveLength(1);
    expect(mutationCalls[0]).toEqual({
      name: "orderingSettings:setSettings",
      args: {
        includeRecipes: false,
        chooseSupplierFirst: true,
        coverageDays: 7,
        bufferPercent: 15,
      },
    });

    // ConvexError from backend is surfaced cleanly
    const { client: failingClient } = createMockClient({
      mutations: {
        "transfers:setSettings": () => {
          throw new ConvexError("Antal dage skal være et heltal mellem 0 og 365");
        },
      },
    });
    const failed = await callMcpTool(failingClient, "update_settings", {
      section: "transfers",
      changes: { maxFutureDays: 999 },
    });
    expect(failed.isError).toBe(true);
    expect(failed.structuredContent).toMatchObject({
      ok: false,
      errorCode: "update_failed",
      message: "Antal dage skal være et heltal mellem 0 og 365",
    });
  });

  it("supports batch_setup_settings with partial availability and invalid JSON payloads", async () => {
    const { client, mutationCalls } = createMockClient({
      runtime: {
        nonEntitledFeatures: ["waste"],
      },
    });

    const batch = await callMcpTool(client, "batch_setup_settings", {
      updates: [
        { section: "transfers", changes: { maxFutureDays: 14 } },
        { section: "waste", changes: { popularityPeriod: "90Days" } },
      ],
    });
    expect(batch.isError).toBeUndefined();
    expect(batch.structuredContent).toMatchObject({
      summary: { total: 2, succeeded: 1, failed: 1 },
    });
    expect(mutationCalls).toHaveLength(1);

    const parseError = await handleMcpPayload("{bad json", client);
    expect(parseError.status).toBe(400);
    expect(parseError.body).toMatchObject({
      jsonrpc: "2.0",
      error: { code: -32700 },
    });
  });

  it("lists operations compactly unfiltered and with JSON schemas when filtered", async () => {
    const { client } = createMockClient({
      runtime: {
        permissions: ["catalog.manage", "locations.manage"],
      },
    });

    const compact = await callMcpTool(client, "list_operations", {});
    expect(compact.isError).toBeUndefined();
    const compactOps = compact.structuredContent.operations as Array<
      Record<string, unknown>
    >;
    expect(compactOps.length).toBe(OPERATIONS.length);
    expect(compactOps[0]).not.toHaveProperty("inputSchema");
    expect(compact.structuredContent.browserOnlyCount).toBeGreaterThan(0);

    const byGroup = await callMcpTool(client, "list_operations", {
      group: "units",
      includeExcluded: true,
    });
    expect(byGroup.isError).toBeUndefined();
    const unitOps = byGroup.structuredContent.operations as Array<
      Record<string, unknown>
    >;
    expect(unitOps.length).toBeGreaterThan(0);
    expect(unitOps[0]).toHaveProperty("inputSchema");
    expect(Array.isArray(byGroup.structuredContent.browserOnlyOperations)).toBe(
      true,
    );

    const single = await callMcpTool(client, "list_operations", {
      operation: "units.create",
    });
    expect(single.isError).toBeUndefined();
    expect(single.structuredContent.operation).toMatchObject({
      id: "units.create",
      group: "units",
      effect: "write",
    });

    const missing = await callMcpTool(client, "list_operations", {
      operation: "does.not.exist",
    });
    expect(missing.isError).toBe(true);
    expect(missing.structuredContent).toMatchObject({
      ok: false,
      errorCode: "unknown_operation",
    });
  });

  it("runs read_data and run_operation with dryRun, destructive confirmation, unknown key rejection, and denial checks", async () => {
    const { client, mutationCalls, actionCalls } = createMockClient({
      runtime: {
        role: "manager",
        permissions: [
          "catalog.manage",
          "organization.settings",
          "integrations.manage",
          "count.manage",
        ],
        locationScope: { all: true, ids: [] },
        disabledFeatures: ["count"],
        nonEntitledFeatures: ["dashboard"],
      },
      integrations: {
        economic: true,
        workfeed: false,
      },
      queries: {
        "catalog:listUnits": [{ id: "u1", name: "stk" }],
      },
      actions: {
        "feedback:listLinearTeams": () => [{ id: "t1", key: "OPS", name: "Ops" }],
      },
    });

    // Read query succeeds
    const unitsRead = await callMcpTool(client, "read_data", {
      operation: "units.list",
    });
    expect(unitsRead.isError).toBeUndefined();
    expect(unitsRead.structuredContent).toMatchObject({
      ok: true,
      operation: "units.list",
      data: [{ id: "u1", name: "stk" }],
    });

    // Read-only action succeeds and never passes secret args
    const teamsRead = await callMcpTool(client, "read_data", {
      operation: "organization.listFeedbackLinearTeams",
    });
    expect(teamsRead.isError).toBeUndefined();
    expect(actionCalls).toEqual([{ name: "feedback:listLinearTeams", args: {} }]);

    // Passing a secret field to listLinearTeams or feedback settings is rejected
    const secretOnLookup = await callMcpTool(client, "read_data", {
      operation: "organization.listFeedbackLinearTeams",
      input: { apiKey: "secret-key" },
    });
    expect(secretOnLookup.isError).toBe(true);
    expect(secretOnLookup.structuredContent).toMatchObject({
      ok: false,
      errorCode: "unknown_fields",
    });

    const secretOnFeedback = await callMcpTool(client, "update_settings", {
      section: "feedback",
      changes: { linearApiKey: "secret-key" },
    });
    expect(secretOnFeedback.isError).toBe(true);
    expect(secretOnFeedback.structuredContent).toMatchObject({
      ok: false,
      errorCode: "unknown_fields",
    });

    // Wrong tool errors
    const writeViaRead = await callMcpTool(client, "read_data", {
      operation: "units.create",
      input: { name: "kg" },
    });
    expect(writeViaRead.isError).toBe(true);
    expect(writeViaRead.structuredContent).toMatchObject({
      ok: false,
      errorCode: "wrong_tool",
    });

    // Unknown operation id
    const unknownOp = await callMcpTool(client, "run_operation", {
      operation: "units.nope",
    });
    expect(unknownOp.isError).toBe(true);
    expect(unknownOp.structuredContent).toMatchObject({
      ok: false,
      errorCode: "unknown_operation",
    });

    // Unknown keys rejected strictly (nothing stripped silently)
    const unknownKey = await callMcpTool(client, "run_operation", {
      operation: "units.create",
      input: { name: "kg", extraField: true },
    });
    expect(unknownKey.isError).toBe(true);
    expect(unknownKey.structuredContent).toMatchObject({
      ok: false,
      errorCode: "unknown_fields",
      unknownFields: ["extraField"],
      allowedFields: ["name", "pluralName"],
    });
    expect(mutationCalls).toHaveLength(0);

    // dryRun validates without writing
    const dry = await callMcpTool(client, "run_operation", {
      operation: "units.create",
      input: { name: "kg" },
      dryRun: true,
    });
    expect(dry.isError).toBeUndefined();
    expect(dry.structuredContent).toMatchObject({
      ok: true,
      applied: false,
      dryRun: true,
    });
    expect(mutationCalls).toHaveLength(0);

    // Destructive operation requires confirm: true
    const needsConfirm = await callMcpTool(client, "run_operation", {
      operation: "units.delete",
      input: { unitId: "u1" },
    });
    expect(needsConfirm.isError).toBe(true);
    expect(needsConfirm.structuredContent).toMatchObject({
      ok: false,
      applied: false,
      errorCode: "confirmation_required",
    });
    expect(mutationCalls).toHaveLength(0);

    // Destructive operation executes with confirm: true
    const confirmed = await callMcpTool(client, "run_operation", {
      operation: "units.delete",
      input: { unitId: "u1" },
      confirm: true,
    });
    expect(confirmed.isError).toBeUndefined();
    expect(confirmed.structuredContent).toMatchObject({
      ok: true,
      applied: true,
    });
    expect(mutationCalls).toEqual([
      { name: "catalog:deleteUnit", args: { unitId: "u1" } },
    ]);

    // Server fills expectedOrganizationId automatically for economic.disconnect
    const econDisconnect = await callMcpTool(client, "run_operation", {
      operation: "economic.disconnect",
      confirm: true,
    });
    expect(econDisconnect.isError).toBeUndefined();
    expect(mutationCalls[1]).toEqual({
      name: "economic:disconnect",
      args: { expectedOrganizationId: "org_1" },
    });

    // Permission denial
    const missingPerm = await callMcpTool(client, "read_data", {
      operation: "users.listMembers",
    });
    expect(missingPerm.isError).toBe(true);
    expect(missingPerm.structuredContent).toMatchObject({
      ok: false,
      errorCode: "missing_permission",
    });

    // Feature not entitled denial (organization.listCustomMetrics requires dashboard feature)
    const notEntitled = await callMcpTool(client, "read_data", {
      operation: "organization.listCustomMetrics",
    });
    expect(notEntitled.isError).toBe(true);
    expect(notEntitled.structuredContent).toMatchObject({
      ok: false,
      errorCode: "not_entitled",
    });

    // Feature disabled denial (count.listAdHocLocations requires count feature)
    const featureDisabled = await callMcpTool(client, "read_data", {
      operation: "count.listAdHocLocations",
    });
    expect(featureDisabled.isError).toBe(true);
    expect(featureDisabled.structuredContent).toMatchObject({
      ok: false,
      errorCode: "feature_disabled",
    });

    // anyPermissions allows ordering.listSuppliers with only ordering.plan
    const { client: plannerClient } = createMockClient({
      runtime: {
        role: "member",
        permissions: ["ordering.plan"],
      },
      queries: {
        "suppliers:list": [{ id: "sup_1", name: "Grønt" }],
      },
    });
    const plannerSuppliers = await callMcpTool(plannerClient, "read_data", {
      operation: "ordering.listSuppliers",
    });
    expect(plannerSuppliers.isError).toBeUndefined();
    expect(plannerSuppliers.structuredContent).toMatchObject({
      ok: true,
      data: [{ id: "sup_1", name: "Grønt" }],
    });

    // JSON schemas use io: "input" so defaulted fields are not required
    const productsListSpec = await callMcpTool(client, "list_operations", {
      operation: "products.list",
    });
    const productsListSchema = (
      productsListSpec.structuredContent.operation as {
        inputSchema: { required?: string[] };
      }
    ).inputSchema;
    expect(productsListSchema.required ?? []).not.toContain("status");
    expect(productsListSchema.required ?? []).not.toContain("search");

    // Integration disabled denial
    const integrationDisabled = await callMcpTool(client, "read_data", {
      operation: "workfeed.getSettings",
    });
    expect(integrationDisabled.isError).toBe(true);
    expect(integrationDisabled.structuredContent).toMatchObject({
      ok: false,
      errorCode: "integration_disabled",
    });
  });

  it("maintains full parity with all Administration api.* and authClient.organization calls", () => {
    const root = process.cwd();
    const scanDirs = [
      path.join(root, "apps/engine/app/administration"),
      path.join(root, "components/catalog"),
      path.join(root, "components/organization"),
      path.join(root, "components/integrations"),
    ];
    const integrationsDir = path.join(root, "integrations");
    for (const entry of fs.readdirSync(integrationsDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const compDir = path.join(integrationsDir, entry.name, "components");
        if (fs.existsSync(compDir)) scanDirs.push(compDir);
      }
    }
    const extraFiles = [
      path.join(root, "components/dashboard/custom-metric-builder.tsx"),
    ];

    function walkFiles(dir: string): string[] {
      const results: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) results.push(...walkFiles(full));
        else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".test.ts")) {
          results.push(full);
        }
      }
      return results;
    }

    const files = [
      ...scanDirs.flatMap((dir) => (fs.existsSync(dir) ? walkFiles(dir) : [])),
      ...extraFiles.filter((file) => fs.existsSync(file)),
    ];

    const coveredRefs = new Set<string>([
      ...OPERATIONS.map((op) => op.convexRefName),
      ...COVERED_BY_SETTINGS_SERVICE,
      ...EXCLUDED_OPERATIONS.map((item) => item.ref),
    ]);
    const coveredAuthClient = new Set<string>(
      Object.keys(COVERED_AUTH_CLIENT_CALLS),
    );

    const uncoveredApiRefs = new Set<string>();
    const uncoveredAuthCalls = new Set<string>();

    for (const file of files) {
      const src = fs.readFileSync(file, "utf8");
      for (const match of src.matchAll(/\bapi\.[a-zA-Z0-9_.]+/g)) {
        const ref = match[0];
        if (!coveredRefs.has(ref)) uncoveredApiRefs.add(ref);
      }
      for (const match of src.matchAll(/\bauthClient\.organization\.[a-zA-Z0-9_]+/g)) {
        const call = match[0];
        if (!coveredAuthClient.has(call)) uncoveredAuthCalls.add(call);
      }
    }

    expect([...uncoveredApiRefs].sort()).toEqual([]);
    expect([...uncoveredAuthCalls].sort()).toEqual([]);

    // Ensure unique operation IDs and every excluded item has a path and Danish instruction
    const opIds = OPERATIONS.map((op) => op.id);
    expect(new Set(opIds).size).toBe(opIds.length);
    for (const excluded of EXCLUDED_OPERATIONS) {
      expect(excluded.pagePath.startsWith("/")).toBe(true);
      expect(excluded.instruction.length).toBeGreaterThan(0);
      expect(excluded.reason.length).toBeGreaterThan(0);
    }
  });

  it("matches every registered MCP operation contract against its real Convex validator", async () => {
    type ConvexField = {
      fieldType: ConvexValidator;
      optional: boolean;
    };
    type ConvexObjectValidator = {
      type: "object";
      value: Record<string, ConvexField>;
    };
    type ConvexValidator =
      | ConvexObjectValidator
      | { type: "union"; value: ConvexValidator[] }
      | { type: "array"; value: ConvexValidator }
      | {
          type: "record";
          keys: ConvexValidator;
          values: { fieldType: ConvexValidator; optional: boolean };
        }
      | { type: "literal"; value: string | number | boolean }
      | { type: "id"; tableName: string }
      | { type: "string" }
      | { type: "number" }
      | { type: "boolean" }
      | { type: "bigint" }
      | { type: "null" }
      | { type: "bytes" }
      | { type: "any" };

    type JsonSchemaNode = {
      type?: string | string[];
      properties?: Record<string, JsonSchemaNode>;
      required?: string[];
      additionalProperties?: boolean | JsonSchemaNode;
      items?: JsonSchemaNode;
      enum?: Array<string | number | boolean>;
      const?: string | number | boolean;
      anyOf?: JsonSchemaNode[];
      oneOf?: JsonSchemaNode[];
      default?: unknown;
      format?: string;
      minimum?: number;
    };

    type RegisteredConvexFn = {
      isPublic?: boolean;
      isQuery?: boolean;
      isMutation?: boolean;
      isAction?: boolean;
      exportArgs: () => string;
    };

    const convexModules = import.meta.glob<Record<string, unknown>>([
      "../../convex/**/*.ts",
      "!../../convex/**/*.test.ts",
      "!../../convex/_generated/**",
    ]);

    // Only deliberately omitted secret arguments are allowlisted here.
    const OMITTED_SECRET_ARGS: Record<string, readonly string[]> = {
      "organization.listFeedbackLinearTeams": ["apiKey"],
      "organization.listFeedbackNotionDatabases": ["token"],
    };

    const mockRuntime: RuntimeAccessSnapshot = {
      organizationId: "org_test",
      role: "admin",
      permissions: new Set<string>(),
      locationScope: { all: true, ids: new Set<string>() },
      locations: [{ id: "loc_1", name: "København K" }],
      disabledFeatures: new Set(),
      nonEntitledFeatures: new Set(),
      integrations: {
        workfeed: true,
        onlinepos: true,
        economic: true,
        wolt: true,
        gssupply: true,
        abcatering: true,
        unavailable: new Set(),
      },
    };

    const isNullableJson = (node: JsonSchemaNode): boolean => {
      if (node.type === "null") return true;
      if (Array.isArray(node.type) && node.type.includes("null")) return true;
      const branches = node.anyOf ?? node.oneOf;
      return Boolean(branches?.some((branch) => branch.type === "null"));
    };

    const stripNullJson = (node: JsonSchemaNode): JsonSchemaNode => {
      if (Array.isArray(node.type) && node.type.includes("null")) {
        const rest = node.type.filter((t) => t !== "null");
        return { ...node, type: rest.length === 1 ? rest[0] : rest };
      }
      const branches = node.anyOf ?? node.oneOf;
      if (!branches) return node;
      const nonNull = branches.filter((branch) => branch.type !== "null");
      if (nonNull.length === 1) return nonNull[0];
      return { ...node, anyOf: nonNull, oneOf: undefined };
    };

    const extractLiteralValues = (
      node: JsonSchemaNode,
    ): Array<string | number | boolean> | null => {
      if (node.enum) return [...node.enum];
      if (node.const !== undefined) return [node.const];
      const branches = node.anyOf ?? node.oneOf;
      if (branches && branches.length > 0) {
        const vals: Array<string | number | boolean> = [];
        for (const branch of branches) {
          const sub = extractLiteralValues(branch);
          if (!sub) return null;
          vals.push(...sub);
        }
        return vals;
      }
      return null;
    };

    const isBareUnknown = (node: JsonSchemaNode): boolean =>
      node.type === undefined &&
      node.anyOf === undefined &&
      node.oneOf === undefined &&
      node.enum === undefined &&
      node.const === undefined &&
      node.properties === undefined;

    const findDiscriminantKey = (
      variants: ConvexObjectValidator[],
    ): string | null => {
      if (variants.length < 2) return null;
      const candidateKeys = Object.keys(variants[0].value);
      for (const key of candidateKeys) {
        const seen = new Set<string | number | boolean>();
        let valid = true;
        for (const variant of variants) {
          const field = variant.value[key];
          if (
            !field ||
            field.optional ||
            field.fieldType.type !== "literal"
          ) {
            valid = false;
            break;
          }
          if (seen.has(field.fieldType.value)) {
            valid = false;
            break;
          }
          seen.add(field.fieldType.value);
        }
        if (valid) return key;
      }
      return null;
    };

    const synthesizeSample = (
      node: JsonSchemaNode,
      includeOptional: boolean,
    ): unknown => {
      if (node.default !== undefined) return node.default;
      if (node.const !== undefined) return node.const;
      if (node.enum && node.enum.length > 0) return node.enum[0];
      const branches = node.anyOf ?? node.oneOf;
      if (branches && branches.length > 0) {
        const preferred =
          branches.find((b) => b.type !== "null") ?? branches[0];
        return synthesizeSample(preferred, includeOptional);
      }
      const primaryType = Array.isArray(node.type) ? node.type[0] : node.type;
      switch (primaryType) {
        case "string":
          if (node.format === "email") return "test@example.com";
          if (node.format === "date") return "2026-01-15";
          return "sample";
        case "number":
        case "integer":
          return Math.max(1, node.minimum ?? 1);
        case "boolean":
          return true;
        case "null":
          return null;
        case "array":
          return [];
        case "object": {
          const obj: Record<string, unknown> = {};
          const required = new Set(node.required ?? []);
          for (const [key, prop] of Object.entries(node.properties ?? {})) {
            if (includeOptional || required.has(key)) {
              obj[key] = synthesizeSample(prop, includeOptional);
            }
          }
          return obj;
        }
        default:
          return {};
      }
    };

    const valueMatchesConvex = (
      val: unknown,
      convex: ConvexValidator,
    ): boolean => {
      switch (convex.type) {
        case "any":
          return true;
        case "null":
          return val === null;
        case "string":
        case "id":
          return typeof val === "string";
        case "number":
          return typeof val === "number";
        case "bigint":
          return typeof val === "bigint" || typeof val === "number";
        case "boolean":
          return typeof val === "boolean";
        case "literal":
          return val === convex.value;
        case "array":
          return (
            Array.isArray(val) &&
            val.every((item) => valueMatchesConvex(item, convex.value))
          );
        case "union":
          return convex.value.some((member) =>
            valueMatchesConvex(val, member),
          );
        case "object": {
          if (typeof val !== "object" || val === null || Array.isArray(val)) {
            return false;
          }
          const rec = val as Record<string, unknown>;
          for (const [k, field] of Object.entries(convex.value)) {
            if (!(k in rec) || rec[k] === undefined) {
              if (!field.optional) return false;
            } else if (!valueMatchesConvex(rec[k], field.fieldType)) {
              return false;
            }
          }
          for (const k of Object.keys(rec)) {
            if (!(k in convex.value)) return false;
          }
          return true;
        }
        case "record":
          return typeof val === "object" && val !== null && !Array.isArray(val);
        default:
          return false;
      }
    };

    const compareValidator = (
      opId: string,
      convex: ConvexValidator,
      json: JsonSchemaNode | undefined,
      fieldPath: string,
      errors: string[],
    ): void => {
      if (!json || isBareUnknown(json)) {
        if (convex.type !== "any") {
          errors.push(`LOOSE_UNKNOWN ${opId} ${fieldPath || "<root>"} (convex=${convex.type})`);
        }
        return;
      }

      if (convex.type === "union") {
        const nonNull = convex.value.filter((m) => m.type !== "null");
        const convexNullable = nonNull.length !== convex.value.length;
        const zodNullable = isNullableJson(json);

        if (convexNullable && !zodNullable) {
          errors.push(`MISSING_NULL ${opId} ${fieldPath}`);
        }
        if (!convexNullable && zodNullable) {
          errors.push(`EXTRA_NULL ${opId} ${fieldPath}`);
        }

        const unwrapped = zodNullable ? stripNullJson(json) : json;
        if (nonNull.length === 0) {
          return;
        }
        if (nonNull.length === 1) {
          compareValidator(opId, nonNull[0], unwrapped, fieldPath, errors);
          return;
        }

        // Literal union / enum
        if (nonNull.every((m) => m.type === "literal")) {
          const convexVals = nonNull.map((m) =>
            m.type === "literal" ? m.value : "",
          );
          const zodVals = extractLiteralValues(unwrapped);
          const convexKey = [...convexVals].map(String).sort().join(",");
          const zodKey = zodVals
            ? [...zodVals].map(String).sort().join(",")
            : null;
          if (!zodVals || convexKey !== zodKey) {
            errors.push(
              `ENUM ${opId} ${fieldPath} convex=[${convexVals.join(",")}] zod=${zodVals ? `[${zodVals.join(",")}]` : (unwrapped.type ?? "unknown")}`,
            );
          }
          return;
        }

        const zodBranches = unwrapped.oneOf ?? unwrapped.anyOf;
        if (!zodBranches || zodBranches.length === 0) {
          errors.push(
            `LOOSE_UNION ${opId} ${fieldPath} expected ${nonNull.length} variants, got ${unwrapped.type ?? "non-union"}`,
          );
          return;
        }

        // Discriminated union of objects
        if (nonNull.every((m) => m.type === "object")) {
          const convexObjects = nonNull as ConvexObjectValidator[];
          const discriminant = findDiscriminantKey(convexObjects);
          if (discriminant) {
            const zodByTag = new Map<string, JsonSchemaNode>();
            for (const branch of zodBranches) {
              const prop = branch.properties?.[discriminant];
              const lits = prop ? extractLiteralValues(prop) : null;
              if (!lits || lits.length !== 1) {
                errors.push(
                  `UNION_DISCRIMINANT ${opId} ${fieldPath} missing literal '${discriminant}' in zod variant`,
                );
                continue;
              }
              zodByTag.set(String(lits[0]), branch);
            }

            const convexTags = new Set<string>();
            for (const variant of convexObjects) {
              const tagField = variant.value[discriminant].fieldType;
              const tag =
                tagField.type === "literal" ? String(tagField.value) : "";
              convexTags.add(tag);
              const matched = zodByTag.get(tag);
              if (!matched) {
                errors.push(
                  `UNION_MISSING_VARIANT ${opId} ${fieldPath}[${discriminant}=${tag}]`,
                );
                continue;
              }
              compareValidator(
                opId,
                variant,
                matched,
                `${fieldPath}[${discriminant}=${tag}]`,
                errors,
              );
            }
            for (const tag of zodByTag.keys()) {
              if (!convexTags.has(tag)) {
                errors.push(
                  `UNION_EXTRA_VARIANT ${opId} ${fieldPath}[${discriminant}=${tag}]`,
                );
              }
            }
            return;
          }
        }

        // General union: every Convex member must match a distinct Zod branch cleanly
        if (zodBranches.length !== nonNull.length) {
          errors.push(
            `UNION_ARITY ${opId} ${fieldPath} convex=${nonNull.length} zod=${zodBranches.length}`,
          );
          return;
        }
        const usedZod = new Set<number>();
        for (let i = 0; i < nonNull.length; i++) {
          let matchedIndex = -1;
          for (let j = 0; j < zodBranches.length; j++) {
            if (usedZod.has(j)) continue;
            const probeErrors: string[] = [];
            compareValidator(
              opId,
              nonNull[i],
              zodBranches[j],
              `${fieldPath}|${i}`,
              probeErrors,
            );
            if (probeErrors.length === 0) {
              matchedIndex = j;
              break;
            }
          }
          if (matchedIndex === -1) {
            errors.push(
              `UNION_VARIANT_MISMATCH ${opId} ${fieldPath} convex variant #${i} (${nonNull[i].type}) has no matching zod variant`,
            );
          } else {
            usedZod.add(matchedIndex);
          }
        }
        return;
      }

      // Non-union Convex type must not be nullable in Zod
      if (isNullableJson(json)) {
        errors.push(`EXTRA_NULL ${opId} ${fieldPath}`);
        return;
      }

      if (convex.type === "object") {
        if (json.type !== "object" || !json.properties) {
          errors.push(
            `LOOSE_OBJECT ${opId} ${fieldPath || "<root>"} expected object with explicit properties`,
          );
          return;
        }
        const requiredSet = new Set(json.required ?? []);
        for (const [key, field] of Object.entries(convex.value)) {
          const prop = json.properties[key];
          if (!prop) {
            errors.push(
              `${field.optional ? "MISSING_OPT" : "MISSING_REQ"} ${opId} ${fieldPath}.${key}`,
            );
            continue;
          }
          const zodRequired = requiredSet.has(key);
          if (!field.optional && !zodRequired && prop.default === undefined) {
            errors.push(`ZOD_OPTIONAL_CONVEX_REQUIRED ${opId} ${fieldPath}.${key}`);
          }
          if (field.optional && zodRequired) {
            errors.push(`ZOD_REQUIRED_CONVEX_OPTIONAL ${opId} ${fieldPath}.${key}`);
          }
          compareValidator(opId, field.fieldType, prop, `${fieldPath}.${key}`, errors);
        }
        for (const key of Object.keys(json.properties)) {
          if (!(key in convex.value)) {
            errors.push(`EXTRA_FIELD ${opId} ${fieldPath}.${key}`);
          }
        }
        return;
      }

      if (convex.type === "array") {
        if (json.type !== "array" || !json.items) {
          errors.push(`TYPE ${opId} ${fieldPath} expected array, got ${json.type}`);
          return;
        }
        compareValidator(opId, convex.value, json.items, `${fieldPath}[]`, errors);
        return;
      }

      if (convex.type === "record") {
        if (
          json.type !== "object" ||
          !json.additionalProperties ||
          typeof json.additionalProperties !== "object"
        ) {
          errors.push(
            `LOOSE_RECORD ${opId} ${fieldPath} expected record object with value schema`,
          );
          return;
        }
        compareValidator(
          opId,
          convex.values.fieldType,
          json.additionalProperties,
          `${fieldPath}[*]`,
          errors,
        );
        return;
      }

      if (convex.type === "literal") {
        const zodVals = extractLiteralValues(json);
        if (!zodVals || zodVals.length !== 1 || zodVals[0] !== convex.value) {
          errors.push(
            `LITERAL ${opId} ${fieldPath} expected ${String(convex.value)}, got ${JSON.stringify(zodVals ?? json.type)}`,
          );
        }
        return;
      }

      if (convex.type === "any") {
        return;
      }

      const expectedMap: Record<string, string[]> = {
        string: ["string"],
        id: ["string"],
        number: ["number", "integer"],
        bigint: ["integer"],
        boolean: ["boolean"],
        null: ["null"],
      };
      const allowedTypes = expectedMap[convex.type];
      if (allowedTypes) {
        const actual = typeof json.type === "string" ? json.type : undefined;
        if (!actual || !allowedTypes.includes(actual)) {
          errors.push(
            `TYPE ${opId} ${fieldPath} convex=${convex.type} zod=${String(json.type ?? "unknown")}`,
          );
        }
      }
    };

    const mismatches: string[] = [];

    for (const op of OPERATIONS) {
      const fnName = getFunctionName(op.ref as never);
      const [modulePath, exportName] = fnName.split(":");
      const expectedRefName = `api.${modulePath.replaceAll("/", ".")}.${exportName}`;
      if (op.convexRefName !== expectedRefName) {
        mismatches.push(
          `REFNAME ${op.id} expected=${expectedRefName} actual=${op.convexRefName}`,
        );
      }

      const loader = convexModules[`../../convex/${modulePath}.ts`];
      if (!loader) {
        mismatches.push(`MISSING_MODULE ${op.id} convex/${modulePath}.ts`);
        continue;
      }
      const mod = await loader();
      const fn = mod[exportName] as RegisteredConvexFn | undefined;
      if (!fn || typeof fn.exportArgs !== "function") {
        mismatches.push(`MISSING_FN ${op.id} ${fnName}`);
        continue;
      }

      const actualKind = fn.isQuery
        ? "query"
        : fn.isMutation
          ? "mutation"
          : fn.isAction
            ? "action"
            : "unknown";
      if (!fn.isPublic || actualKind !== op.convexKind) {
        mismatches.push(
          `KIND ${op.id} actual=${actualKind} public=${String(fn.isPublic)} expected=${op.convexKind}`,
        );
      }

      const convexArgs = JSON.parse(fn.exportArgs()) as ConvexValidator;
      const zodJson = z.toJSONSchema(op.inputSchema, {
        io: "input",
      }) as JsonSchemaNode;

      if (convexArgs.type !== "object") {
        compareValidator(op.id, convexArgs, zodJson, "", mismatches);
        continue;
      }

      const omittedSecrets = new Set(OMITTED_SECRET_ARGS[op.id] ?? []);
      // Ensure allowlisted secret args really are optional in Convex and absent from Zod
      for (const secretKey of omittedSecrets) {
        const field = convexArgs.value[secretKey];
        if (!field || !field.optional) {
          mismatches.push(
            `SECRET_ALLOWLIST_INVALID ${op.id} .${secretKey} is not an optional Convex arg`,
          );
        }
        if (zodJson.properties && secretKey in zodJson.properties) {
          mismatches.push(
            `SECRET_EXPOSED_IN_ZOD ${op.id} .${secretKey} must not be in inputSchema`,
          );
        }
      }

      if (!op.buildArgs) {
        compareValidator(op.id, convexArgs, zodJson, "", mismatches);
        continue;
      }

      // When buildArgs is present, test what Convex actually receives:
      // 1) Run buildArgs on synthesized minimal and full inputs and verify all produced values satisfy convexArgs
      const minimalRaw = synthesizeSample(zodJson, false) as Record<
        string,
        unknown
      >;
      const fullRaw = synthesizeSample(zodJson, true) as Record<
        string,
        unknown
      >;
      const minimalParsed = op.inputSchema.safeParse(minimalRaw);
      const fullParsed = op.inputSchema.safeParse(fullRaw);
      const minimalInput = (
        minimalParsed.success ? minimalParsed.data : minimalRaw
      ) as Record<string, unknown>;
      const fullInput = (
        fullParsed.success ? fullParsed.data : fullRaw
      ) as Record<string, unknown>;
      const minimalBuilt = op.buildArgs(minimalInput, mockRuntime);
      const fullBuilt = op.buildArgs(fullInput, mockRuntime);

      for (const [label, built] of [
        ["minimal", minimalBuilt],
        ["full", fullBuilt],
      ] as const) {
        for (const [key, field] of Object.entries(convexArgs.value)) {
          if (omittedSecrets.has(key)) {
            if (key in built && built[key] !== undefined) {
              mismatches.push(
                `SECRET_SENT_BY_BUILDARGS ${op.id} .${key} (${label})`,
              );
            }
            continue;
          }
          if (!(key in built) || built[key] === undefined) {
            if (!field.optional) {
              mismatches.push(
                `BUILDARGS_MISSING_REQ ${op.id} .${key} (${label})`,
              );
            }
          } else if (!valueMatchesConvex(built[key], field.fieldType)) {
            mismatches.push(
              `BUILDARGS_TYPE_MISMATCH ${op.id} .${key} (${label})`,
            );
          }
        }
        for (const key of Object.keys(built)) {
          if (!(key in convexArgs.value)) {
            mismatches.push(`BUILDARGS_EXTRA_FIELD ${op.id} .${key} (${label})`);
          }
        }
      }

      // 2) Also structurally compare all pass-through fields between zodJson and convexArgs
      const inputKeys = new Set(Object.keys(zodJson.properties ?? {}));
      const droppedByBuildArgs = new Set(
        [...inputKeys].filter((key) => !(key in fullBuilt)),
      );
      const injectedByBuildArgs = new Set(
        Object.keys(minimalBuilt).filter((key) => !inputKeys.has(key)),
      );
      const defaultedByBuildArgs = new Set(
        Object.keys(minimalBuilt).filter(
          (key) => inputKeys.has(key) && !(key in minimalInput),
        ),
      );

      const effectiveConvex: ConvexObjectValidator = {
        type: "object",
        value: Object.fromEntries(
          Object.entries(convexArgs.value)
            .filter(
              ([key]) =>
                !omittedSecrets.has(key) && !injectedByBuildArgs.has(key),
            )
            .map(([key, field]) => [
              key,
              defaultedByBuildArgs.has(key)
                ? { ...field, optional: true }
                : field,
            ]),
        ),
      };

      const effectiveZod: JsonSchemaNode = {
        ...zodJson,
        properties: Object.fromEntries(
          Object.entries(zodJson.properties ?? {}).filter(
            ([key]) => !droppedByBuildArgs.has(key),
          ),
        ),
        required: (zodJson.required ?? []).filter(
          (key) => !droppedByBuildArgs.has(key),
        ),
      };

      compareValidator(op.id, effectiveConvex, effectiveZod, "", mismatches);
    }

    expect(mismatches).toEqual([]);
  }, 60_000);
});
