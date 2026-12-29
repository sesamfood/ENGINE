import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { type Site, urlVariable } from "../lib/site-config";
import {
  type ConvexDeployment,
  createDeployKey,
  createDeployment,
  deleteDeployKey,
  listDeployments,
  parseDeployKeyDeploymentName,
  updateDeployment,
} from "./lib/convex-api";
import {
  PROTECTED_BRANCHES,
  sanitizeBranchSlug,
  toBranchDeploymentRef,
} from "./lib/convex-branch-ref";

// `bun run build` already type checks convex/, so the deploy skips its own check.
const convexDeployArgs = (site: string) => [
  "convex",
  "deploy",
  "--typecheck=disable",
  "--cmd",
  `bun run build:${site}`,
];

const DAY_MS = 24 * 60 * 60 * 1000;
const PREVIEW_RETENTION_DAYS = 5;
const REFRESH_THRESHOLD_DAYS = 4;
const TEMP_DEPLOY_KEY_TTL_MS = 60 * 60 * 1000;

function printHelp() {
  console.log(`Usage: bun run vercel:build <site>

Vercel build entrypoint that deploys Convex and builds the site in apps/<site>.
Every site deploys the backend of its own commit, so a site never goes live before
the functions it calls, whichever project Vercel builds first.

- In Production (or non-preview builds), runs \`bunx convex deploy --typecheck=disable --cmd "bun run build:<site>"\`.
- In Preview builds with CONVEX_ACCESS_TOKEN and CONVEX_PROJECT_ID set, targets
  (or creates and seeds) the isolated per-branch Convex dev deployment \`dev/<branch>\`
  so concurrent Vercel preview deployments never collide on a shared dev deployment.
- Preview builds of the \`dev\` branch run \`bunx convex deploy\` with CONVEX_DEPLOY_KEY,
  which should be a dev deploy key for the default dev deployment.

Environment variables (Preview):
  CONVEX_ACCESS_TOKEN         Convex Team or Personal Access Token
  CONVEX_PROJECT_ID           Numeric Convex project ID
  CONVEX_SOURCE_DEPLOYMENT    Optional source dev deployment name or reference for seeding
  CONVEX_PREVIEW_SKIP_DATA    Set to "1" to skip snapshot data seeding on newly created previews
  CONVEX_PREVIEW_SKIP_FILES   Set to "1" to omit file storage from snapshot seeding`);
}

function runCapture(
  cmd: string,
  args: string[],
  opts?: SpawnSyncOptions,
): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(cmd, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...opts,
  });
  if (result.error) {
    throw result.error;
  }
  return {
    status: result.status ?? 1,
    stdout: typeof result.stdout === "string" ? result.stdout : "",
    stderr: typeof result.stderr === "string" ? result.stderr : "",
  };
}

function runInherit(cmd: string, args: string[], opts?: SpawnSyncOptions) {
  const result = spawnSync(cmd, args, {
    stdio: "inherit",
    // Bun 1.3, which Vercel runs, leaves out variables set by this script unless they are passed.
    env: process.env,
    ...opts,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `Command failed (exit ${result.status ?? "unknown"}): ${cmd} ${args.join(" ")}`,
    );
  }
}

function buildConvexChildEnv(deployKey?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.CONVEX_DEPLOYMENT;
  delete env.CONVEX_DEPLOYMENT_TOKEN;
  delete env.CONVEX_OVERRIDE_ACCESS_TOKEN;
  delete env.CONVEX_URL;
  delete env.NEXT_PUBLIC_CONVEX_URL;
  delete env.NEXT_PUBLIC_CONVEX_SITE_URL;
  if (deployKey !== undefined) {
    env.CONVEX_DEPLOY_KEY = deployKey;
  }
  return env;
}

function getGitBranchFallback(): string {
  const res = runCapture("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
  return res.status === 0 ? res.stdout.trim() : "";
}

function resolvePreviewTargetRef(branchName: string): string {
  if (PROTECTED_BRANCHES.has(branchName.toLowerCase())) {
    return `dev/preview-${sanitizeBranchSlug(branchName)}`;
  }
  return toBranchDeploymentRef(branchName);
}

function pickSourceDevDeployment(
  deployments: ConvexDeployment[],
): ConvexDeployment | null {
  const explicitSource = (process.env.CONVEX_SOURCE_DEPLOYMENT ?? "").trim();
  if (explicitSource) {
    const match = deployments.find(
      (dep) => dep.name === explicitSource || dep.reference === explicitSource,
    );
    if (!match) {
      throw new Error(
        `CONVEX_SOURCE_DEPLOYMENT "${explicitSource}" was not found in project deployments.`,
      );
    }
    return match;
  }

  const deployKeyDeploymentName = parseDeployKeyDeploymentName(
    process.env.CONVEX_DEPLOY_KEY,
  );
  if (deployKeyDeploymentName) {
    const match = deployments.find(
      (dep) =>
        dep.name === deployKeyDeploymentName && dep.deploymentType === "dev",
    );
    if (match) {
      return match;
    }
  }

  const defaultDevs = deployments
    .filter((dep) => dep.deploymentType === "dev" && dep.isDefault)
    .sort((a, b) => (b.lastDeployTime ?? 0) - (a.lastDeployTime ?? 0));

  return defaultDevs[0] ?? null;
}

function copyConvexEnvVarsByDeployKey(
  sourceName: string,
  sourceDeployKey: string,
  targetName: string,
  targetDeployKey: string,
  tmpDir: string,
) {
  console.log(
    `Copying Convex env vars from "${sourceName}" to "${targetName}"...`,
  );
  const listRes = runCapture("bunx", ["convex", "env", "list"], {
    env: buildConvexChildEnv(sourceDeployKey),
  });
  if (listRes.status !== 0) {
    if (listRes.stderr.trim()) process.stderr.write(listRes.stderr);
    throw new Error(`Failed to list Convex env vars from "${sourceName}".`);
  }

  const envBody = listRes.stdout.trim();
  if (!envBody) {
    console.log(`No Convex env vars found on "${sourceName}".`);
    return;
  }

  const envFile = path.join(tmpDir, "source.convex.env");
  writeFileSync(envFile, `${envBody}\n`, { mode: 0o600 });

  runInherit(
    "bunx",
    ["convex", "env", "set", "--force", "--from-file", envFile],
    { env: buildConvexChildEnv(targetDeployKey) },
  );
}

function cloneSnapshotByDeployKey(
  sourceName: string,
  sourceDeployKey: string,
  targetName: string,
  targetDeployKey: string,
  includeFileStorage: boolean,
  tmpDir: string,
) {
  const snapshotPath = path.join(tmpDir, "snapshot.zip");
  const exportArgs = ["convex", "export"];
  if (includeFileStorage) {
    exportArgs.push("--include-file-storage");
  }
  exportArgs.push("--path", snapshotPath);

  console.log(
    `Exporting snapshot from "${sourceName}"${includeFileStorage ? " (with file storage)" : ""}...`,
  );
  runInherit("bunx", exportArgs, {
    env: buildConvexChildEnv(sourceDeployKey),
  });

  console.log(`Importing snapshot into "${targetName}"...`);
  runInherit(
    "bunx",
    ["convex", "import", snapshotPath, "--replace-all", "-y"],
    { env: buildConvexChildEnv(targetDeployKey) },
  );
}

async function runIsolatedPreviewBuild(
  site: string,
  token: string,
  projectId: string,
): Promise<void> {
  if (!/^\d+$/.test(projectId)) {
    throw new Error(
      `CONVEX_PROJECT_ID must be a numeric Convex project ID, got "${projectId}".`,
    );
  }

  const branchName = (
    process.env.VERCEL_GIT_COMMIT_REF ?? getGitBranchFallback()
  ).trim();
  if (!branchName || branchName === "HEAD") {
    throw new Error(
      "Could not determine git branch name for Vercel preview build (VERCEL_GIT_COMMIT_REF is empty).",
    );
  }

  const targetRef = resolvePreviewTargetRef(branchName);
  const allDeployments = await listDeployments(projectId, token);

  const findTarget = (list: ConvexDeployment[]) =>
    list.filter(
      (dep) =>
        dep.deploymentType === "dev" &&
        dep.isDefault === false &&
        dep.reference === targetRef,
    );

  let target: ConvexDeployment;
  let created = false;
  const existingMatches = findTarget(allDeployments);

  if (existingMatches.length > 1) {
    throw new Error(
      `Expected at most 1 Convex deployment matching "${targetRef}", found ${existingMatches.length}.`,
    );
  }

  const sourceDeployment = pickSourceDevDeployment(allDeployments);

  if (existingMatches.length === 1) {
    target = existingMatches[0];
    console.log(
      `Reusing isolated Convex branch deployment "${target.name}" (reference: "${target.reference}") for branch "${branchName}".`,
    );

    const refreshThreshold = Date.now() + REFRESH_THRESHOLD_DAYS * DAY_MS;
    if (
      typeof target.expiresAt === "number" &&
      target.expiresAt < refreshThreshold
    ) {
      try {
        await updateDeployment(target.name, token, {
          expiresAt: Date.now() + PREVIEW_RETENTION_DAYS * DAY_MS,
        });
      } catch (error) {
        console.warn(
          `Warning: could not refresh expiration for "${target.name}": ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  } else {
    console.log(
      `Creating isolated Convex branch deployment "${targetRef}" for branch "${branchName}"${
        sourceDeployment?.region ? ` (region: ${sourceDeployment.region})` : ""
      }...`,
    );
    const createResult = await createDeployment(projectId, token, {
      type: "dev",
      reference: targetRef,
      isDefault: false,
      region: sourceDeployment?.region ?? null,
      expiresAt: Date.now() + PREVIEW_RETENTION_DAYS * DAY_MS,
    });

    if (createResult.created) {
      target = createResult.deployment;
      created = true;
    } else {
      console.log(
        `Deployment "${targetRef}" was created concurrently; selecting existing deployment...`,
      );
      const refreshed = await listDeployments(projectId, token, {
        isDefault: false,
      });
      const matches = findTarget(refreshed);
      if (matches.length !== 1) {
        throw new Error(
          `Expected 1 deployment for "${targetRef}" after concurrent creation, found ${matches.length}.`,
        );
      }
      target = matches[0];
    }
  }

  if (
    target.isDefault !== false ||
    target.deploymentType !== "dev" ||
    target.reference !== targetRef
  ) {
    throw new Error(
      `Refusing to deploy preview to unexpected deployment "${target.name}" (type=${target.deploymentType}, isDefault=${String(target.isDefault)}, reference=${target.reference}).`,
    );
  }

  const tempKeys: Array<{ deploymentName: string; keyName: string }> = [];
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "vercel-convex-preview-"));

  try {
    const keySuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const targetKeyName = `vercel-preview-${keySuffix}`;
    const targetDeployKey = await createDeployKey(target.name, token, {
      name: targetKeyName,
      expiresAt: Date.now() + TEMP_DEPLOY_KEY_TTL_MS,
    });
    tempKeys.push({ deploymentName: target.name, keyName: targetKeyName });

    if (created) {
      if (!sourceDeployment) {
        console.warn(
          "Warning: no source dev deployment found; skipping env var and snapshot seeding.",
        );
      } else {
        let sourceDeployKey: string;
        const existingKeyName = parseDeployKeyDeploymentName(
          process.env.CONVEX_DEPLOY_KEY,
        );
        if (
          process.env.CONVEX_DEPLOY_KEY &&
          existingKeyName === sourceDeployment.name
        ) {
          sourceDeployKey = process.env.CONVEX_DEPLOY_KEY;
        } else {
          const sourceKeyName = `vercel-preview-seed-${keySuffix}`;
          sourceDeployKey = await createDeployKey(
            sourceDeployment.name,
            token,
            {
              name: sourceKeyName,
              expiresAt: Date.now() + TEMP_DEPLOY_KEY_TTL_MS,
            },
          );
          tempKeys.push({
            deploymentName: sourceDeployment.name,
            keyName: sourceKeyName,
          });
        }

        copyConvexEnvVarsByDeployKey(
          sourceDeployment.name,
          sourceDeployKey,
          target.name,
          targetDeployKey,
          tmpDir,
        );

        const skipData = process.env.CONVEX_PREVIEW_SKIP_DATA === "1";
        const includeFileStorage =
          process.env.CONVEX_PREVIEW_SKIP_FILES !== "1";
        if (!skipData) {
          cloneSnapshotByDeployKey(
            sourceDeployment.name,
            sourceDeployKey,
            target.name,
            targetDeployKey,
            includeFileStorage,
            tmpDir,
          );
        }
      }
    }

    console.log(
      `Deploying Convex and building Next.js against "${target.name}" (${target.reference})...`,
    );
    runInherit("bunx", convexDeployArgs(site), {
      env: buildConvexChildEnv(targetDeployKey),
    });
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
    for (const { deploymentName, keyName } of tempKeys) {
      try {
        await deleteDeployKey(deploymentName, token, keyName);
      } catch (error) {
        console.warn(
          `Warning: failed to delete temporary deploy key "${keyName}" on "${deploymentName}": ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("-h") || args.includes("--help")) {
    printHelp();
    return;
  }

  const site = args[0];
  if (!site || !existsSync(path.resolve("apps", site))) {
    throw new Error(`Expected the name of a folder in apps/, got "${site ?? ""}".`);
  }

  const vercelEnv = (process.env.VERCEL_ENV ?? "").trim().toLowerCase();
  const branch = process.env.VERCEL_GIT_COMMIT_REF;
  // Vercel builds any branch as production until a new project has a production deployment.
  if (vercelEnv === "production" && branch !== "main") {
    throw new Error(`Refusing to deploy "${branch ?? ""}" to production, only main may.`);
  }

  if (vercelEnv !== "preview") {
    runInherit("bunx", convexDeployArgs(site));
    return;
  }

  // The build type checks every site, and each one's config needs all the addresses.
  process.env[urlVariable(site as Site)] ??= `https://${process.env.VERCEL_BRANCH_URL}`;

  // The `dev` branch mirrors main onto the default dev deployment via its branch-scoped CONVEX_DEPLOY_KEY.
  const existingDeployKey = (process.env.CONVEX_DEPLOY_KEY ?? "").trim();
  if (
    process.env.VERCEL_GIT_COMMIT_REF === "dev" ||
    existingDeployKey.startsWith("preview:")
  ) {
    runInherit("bunx", convexDeployArgs(site));
    return;
  }

  const token = (process.env.CONVEX_ACCESS_TOKEN ?? "").trim();
  const projectId = (process.env.CONVEX_PROJECT_ID ?? "").trim();
  if (!token || !projectId) {
    console.warn(
      "Warning: CONVEX_ACCESS_TOKEN and/or CONVEX_PROJECT_ID are not configured for Vercel Preview. " +
        "Falling back to CONVEX_DEPLOY_KEY, which targets a single shared deployment and can fail when multiple preview deployments run concurrently.",
    );
    runInherit("bunx", convexDeployArgs(site));
    return;
  }

  await runIsolatedPreviewBuild(site, token, projectId);
}

main().catch((error) => {
  console.error(
    error instanceof Error ? `Error: ${error.message}` : String(error),
  );
  process.exit(1);
});
