import { describe, expect, it, vi } from "vitest";
import { ConvexError } from "convex/values";
import { getFunctionName } from "convex/server";
import {
  SETTINGS_CATALOG,
  SETTINGS_SECTION_IDS,
} from "./settings-catalog";
import {
  MCP_PROTOCOL_VERSION,
  handleMcpMessage,
  handleMcpPayload,
  type JsonRpcSuccess,
} from "./server";
import type { ConvexClientLike } from "./settings-service";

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
};

function createMockClient(overrides: MockOverrides = {}) {
  const mutationCalls: Array<{ name: string; args: unknown }> = [];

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
  };

  return { client, mutationCalls };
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
});
