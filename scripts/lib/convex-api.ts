import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const CONVEX_API_BASE = "https://api.convex.dev/v1";

export type ConvexDeployment = {
  name: string;
  deploymentType: string;
  isDefault: boolean;
  reference: string;
  projectId?: number;
  region?: string | null;
  deploymentUrl?: string;
  expiresAt?: number | null;
  lastDeployTime?: number | null;
};

export function isDeploymentRecord(value: unknown): value is ConvexDeployment {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.name === "string" &&
    typeof record.deploymentType === "string" &&
    typeof record.isDefault === "boolean" &&
    typeof record.reference === "string"
  );
}

export function readLocalConvexAccessToken(): string | null {
  const fromEnv = (
    process.env.CONVEX_ACCESS_TOKEN ??
    process.env.CONVEX_OVERRIDE_ACCESS_TOKEN ??
    ""
  ).trim();
  if (fromEnv) return fromEnv;

  const configPath = path.join(os.homedir(), ".convex", "config.json");
  if (!existsSync(configPath)) return null;

  try {
    const parsed = JSON.parse(readFileSync(configPath, "utf8")) as {
      accessToken?: unknown;
    };
    if (typeof parsed.accessToken === "string" && parsed.accessToken.trim()) {
      return parsed.accessToken.trim();
    }
  } catch {
    return null;
  }
  return null;
}

export function parseDeployKeyDeploymentName(
  deployKey: string | undefined,
): string | null {
  if (!deployKey) return null;
  const match = deployKey.trim().match(/^(?:dev|prod):([a-z0-9-]+)\|/i);
  return match?.[1] ?? null;
}

export function parseEnvValue(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (trimmed.startsWith('"')) {
    const endQuote = trimmed.indexOf('"', 1);
    return endQuote > 0 ? trimmed.slice(1, endQuote) : trimmed.slice(1);
  }
  if (trimmed.startsWith("'")) {
    const endQuote = trimmed.indexOf("'", 1);
    return endQuote > 0 ? trimmed.slice(1, endQuote) : trimmed.slice(1);
  }
  const commentIdx = trimmed.indexOf("#");
  return (commentIdx >= 0 ? trimmed.slice(0, commentIdx) : trimmed).trim();
}

export function parseEnvLocalConvexDeployment(
  envLocalPath: string,
): { type: string; name: string } | null {
  if (!existsSync(envLocalPath)) return null;
  const content = readFileSync(envLocalPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^CONVEX_DEPLOYMENT=(.*)$/);
    if (!match) continue;
    const value = parseEnvValue(match[1]);
    const depMatch = value.match(/^([a-z]+):([a-z0-9-]+)$/i);
    if (depMatch) {
      return { type: depMatch[1].toLowerCase(), name: depMatch[2] };
    }
  }
  return null;
}

export async function listDeployments(
  projectId: string | number,
  token: string,
  options?: { isDefault?: boolean; deploymentType?: string },
): Promise<ConvexDeployment[]> {
  const params = new URLSearchParams();
  if (options?.isDefault !== undefined) {
    params.set("isDefault", String(options.isDefault));
  }
  if (options?.deploymentType) {
    params.set("deploymentType", options.deploymentType);
  }
  const query = params.toString();
  const url = `${CONVEX_API_BASE}/projects/${encodeURIComponent(String(projectId))}/list_deployments${query ? `?${query}` : ""}`;
  const response = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `Convex list_deployments failed (${response.status} ${response.statusText}): ${body}`,
    );
  }

  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) {
    throw new Error(
      "Unexpected response from Convex list_deployments (expected array).",
    );
  }

  return payload.filter(isDeploymentRecord);
}

export async function getDeployment(
  deploymentName: string,
  token: string,
): Promise<ConvexDeployment | null> {
  const url = `${CONVEX_API_BASE}/deployments/${encodeURIComponent(deploymentName)}`;
  const response = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `Convex get deployment "${deploymentName}" failed (${response.status} ${response.statusText}): ${body}`,
    );
  }

  const payload: unknown = await response.json();
  if (!isDeploymentRecord(payload)) {
    throw new Error(
      `Unexpected response from Convex get deployment "${deploymentName}".`,
    );
  }
  return payload;
}

export async function createDeployment(
  projectId: string | number,
  token: string,
  args: {
    type: "dev" | "prod" | "preview";
    reference: string;
    isDefault?: boolean;
    region?: string | null;
    expiresAt?: number | null;
  },
): Promise<
  | { created: true; deployment: ConvexDeployment }
  | { created: false; alreadyExists: true }
> {
  const url = `${CONVEX_API_BASE}/projects/${encodeURIComponent(String(projectId))}/create_deployment`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      type: args.type,
      reference: args.reference,
      isDefault: args.isDefault ?? false,
      ...(args.region ? { region: args.region } : {}),
      ...(args.expiresAt !== undefined ? { expiresAt: args.expiresAt } : {}),
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    if (
      response.status === 409 ||
      /already exists|reference.*taken|duplicate/i.test(body)
    ) {
      return { created: false, alreadyExists: true };
    }
    throw new Error(
      `Convex create_deployment "${args.reference}" failed (${response.status} ${response.statusText}): ${body}`,
    );
  }

  const payload: unknown = await response.json();
  if (!isDeploymentRecord(payload)) {
    throw new Error(
      `Unexpected response from Convex create_deployment "${args.reference}".`,
    );
  }
  return { created: true, deployment: payload };
}

export async function updateDeployment(
  deploymentName: string,
  token: string,
  patch: {
    reference?: string | null;
    expiresAt?: number | null;
  },
): Promise<ConvexDeployment> {
  const url = `${CONVEX_API_BASE}/deployments/${encodeURIComponent(deploymentName)}`;
  const response = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(patch),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `Convex update deployment "${deploymentName}" failed (${response.status} ${response.statusText}): ${body}`,
    );
  }

  const payload: unknown = await response.json();
  if (!isDeploymentRecord(payload)) {
    throw new Error(
      `Unexpected response from Convex update deployment "${deploymentName}".`,
    );
  }
  return payload;
}

export async function deleteDeployment(
  deploymentName: string,
  token: string,
): Promise<void> {
  const url = `${CONVEX_API_BASE}/deployments/${encodeURIComponent(deploymentName)}/delete`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `Convex delete deployment "${deploymentName}" failed (${response.status} ${response.statusText}): ${body}`,
    );
  }
}

export async function createDeployKey(
  deploymentName: string,
  token: string,
  args: { name: string; expiresAt?: number | null },
): Promise<string> {
  const url = `${CONVEX_API_BASE}/deployments/${encodeURIComponent(deploymentName)}/create_deploy_key`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: args.name,
      ...(args.expiresAt !== undefined ? { expiresAt: args.expiresAt } : {}),
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `Convex create_deploy_key for "${deploymentName}" failed (${response.status} ${response.statusText}): ${body}`,
    );
  }

  const payload = (await response.json()) as { deployKey?: unknown };
  if (typeof payload.deployKey !== "string" || !payload.deployKey.trim()) {
    throw new Error(
      `Unexpected response from Convex create_deploy_key for "${deploymentName}".`,
    );
  }
  return payload.deployKey;
}

export async function deleteDeployKey(
  deploymentName: string,
  token: string,
  id: string,
): Promise<void> {
  const url = `${CONVEX_API_BASE}/deployments/${encodeURIComponent(deploymentName)}/delete_deploy_key`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ id }),
  });

  if (!response.ok && response.status !== 404) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `Convex delete_deploy_key for "${deploymentName}" failed (${response.status} ${response.statusText}): ${body}`,
    );
  }
}
