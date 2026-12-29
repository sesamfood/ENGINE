import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  getDeployment,
  listDeployments,
  parseEnvLocalConvexDeployment,
  parseEnvValue,
  readLocalConvexAccessToken,
  updateDeployment,
} from "./lib/convex-api";
import {
  isTemporaryT3Branch,
  isTemporaryT3DeploymentRef,
  PROTECTED_BRANCHES,
  toBranchDeploymentRef,
} from "./lib/convex-branch-ref";

type Options = {
  name?: string;
  source: string;
  region?: string;
  expiration: string;
  waitRenameMs: number;
  includeFileStorage: boolean;
  skipData: boolean;
  skipPush: boolean;
  skipInstall: boolean;
  reseed: boolean;
  worktreeOnly: boolean;
  help: boolean;
};

const DEFAULT_WAIT_RENAME_MS = 15_000;
const RENAME_POLL_INTERVAL_MS = 400;
const IMPORT_ATTEMPTS = 3;

function printHelp() {
  console.log(`Usage: bun run convex:branch [name] [options]

Create (or select) an isolated Convex dev deployment for the current branch/worktree,
copy Convex environment variables from the source deployment, push backend code,
and seed it with a snapshot export.

Options:
  --name <slug>          Explicit deployment name (default: derived from git branch)
  --source <ref>         Source deployment to clone from (default: dev)
  --region <region>      Deployment region (default: matches source deployment region)
  --expiration <value>   Deployment expiration (default: "in 5 days"; use "none" to keep)
  --wait-rename-ms <ms>  Max ms to wait when started on a temporary T3 branch (default: 15000)
  --no-files             Skip file storage when exporting/importing snapshot
  --no-data              Skip data export/import (create deployment + env + push only)
  --no-push              Skip \`convex dev --once\` push
  --reseed               Re-copy env vars and re-import data even if deployment exists
  --worktree-only        Exit cleanly when run in the main checkout instead of a worktree
  --skip-install         Skip automatic \`bun install\` when node_modules is missing
  -h, --help             Show this help message`);
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    source: "dev",
    expiration: "in 5 days",
    waitRenameMs: DEFAULT_WAIT_RENAME_MS,
    includeFileStorage: true,
    skipData: false,
    skipPush: false,
    skipInstall: false,
    reseed: false,
    worktreeOnly: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else if (arg === "--name") {
      options.name = requireValue(argv, ++i, "--name");
    } else if (arg === "--source") {
      options.source = requireValue(argv, ++i, "--source");
    } else if (arg === "--region") {
      options.region = requireValue(argv, ++i, "--region");
    } else if (arg === "--expiration") {
      options.expiration = requireValue(argv, ++i, "--expiration");
    } else if (arg === "--wait-rename-ms") {
      const raw = requireValue(argv, ++i, "--wait-rename-ms");
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new Error(`Invalid --wait-rename-ms value: "${raw}"`);
      }
      options.waitRenameMs = Math.floor(parsed);
    } else if (arg === "--no-files") {
      options.includeFileStorage = false;
    } else if (arg === "--no-data") {
      options.skipData = true;
    } else if (arg === "--no-push") {
      options.skipPush = true;
    } else if (arg === "--reseed") {
      options.reseed = true;
    } else if (arg === "--worktree-only") {
      options.worktreeOnly = true;
    } else if (arg === "--skip-install") {
      options.skipInstall = true;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!options.name) {
      options.name = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  return options;
}

function requireValue(argv: string[], index: number, flag: string): string {
  const value = argv[index];
  if (!value || value.startsWith("-")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function convexChildEnv(): NodeJS.ProcessEnv {
  // Bun auto-loads .env.local into process.env at startup; clear Convex vars so
  // child CLI calls always read the updated .env.local on disk.
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.CONVEX_DEPLOYMENT;
  delete env.CONVEX_URL;
  delete env.NEXT_PUBLIC_CONVEX_URL;
  delete env.NEXT_PUBLIC_CONVEX_SITE_URL;
  return env;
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

function runConvexCapture(args: string[]) {
  return runCapture("bunx", ["convex", ...args], { env: convexChildEnv() });
}

function runConvexInherit(args: string[]) {
  return runInherit("bunx", ["convex", ...args], { env: convexChildEnv() });
}

function getGitRepoContext(): {
  isWorktree: boolean;
  mainRepoRoot: string;
} {
  const gitDirRes = runCapture("git", ["rev-parse", "--git-dir"]);
  const commonDirRes = runCapture("git", ["rev-parse", "--git-common-dir"]);
  if (gitDirRes.status !== 0 || commonDirRes.status !== 0) {
    throw new Error("Not inside a git repository.");
  }

  const gitDir = path.resolve(gitDirRes.stdout.trim());
  const commonDir = path.resolve(commonDirRes.stdout.trim());
  const isWorktree = gitDir !== commonDir;
  const mainRepoRoot = path.dirname(commonDir);

  return { isWorktree, mainRepoRoot };
}

function getCurrentGitBranch(): string {
  const branchRes = runCapture("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
  const rawBranch = branchRes.status === 0 ? branchRes.stdout.trim() : "";
  return rawBranch && rawBranch !== "HEAD"
    ? rawBranch
    : path.basename(process.cwd());
}

async function resolveBranchName(waitRenameMs: number): Promise<string> {
  const initialBranch = getCurrentGitBranch();
  if (!isTemporaryT3Branch(initialBranch) || waitRenameMs <= 0) {
    return initialBranch;
  }

  console.log(
    `Detected temporary T3 branch "${initialBranch}"; waiting up to ${Math.ceil(waitRenameMs / 1000)}s for branch rename...`,
  );
  const deadline = Date.now() + waitRenameMs;
  while (Date.now() < deadline) {
    await sleep(RENAME_POLL_INTERVAL_MS);
    const currentBranch = getCurrentGitBranch();
    if (currentBranch !== initialBranch && !isTemporaryT3Branch(currentBranch)) {
      console.log(`Branch renamed to "${currentBranch}".`);
      return currentBranch;
    }
  }

  const finalBranch = getCurrentGitBranch();
  if (finalBranch !== initialBranch) {
    console.log(`Branch renamed to "${finalBranch}".`);
    return finalBranch;
  }

  console.log(
    `Branch is still "${initialBranch}"; continuing and will re-check after setup.`,
  );
  return initialBranch;
}

function syncConvexSiteUrl(envLocalPath: string): {
  convexUrl?: string;
  convexSiteUrl?: string;
} {
  if (!existsSync(envLocalPath)) return {};

  const content = readFileSync(envLocalPath, "utf8");
  const lines = content.split(/\r?\n/);

  let convexUrl: string | undefined;
  for (const line of lines) {
    const match = line.match(/^NEXT_PUBLIC_CONVEX_URL=(.*)$/);
    if (match) {
      convexUrl = parseEnvValue(match[1]);
      break;
    }
  }

  if (!convexUrl || !convexUrl.includes(".convex.cloud")) {
    return { convexUrl };
  }

  const convexSiteUrl = convexUrl.replace(/\.convex\.cloud(\/?)$/, ".convex.site$1");
  let foundSiteUrl = false;
  const updated = lines.map((line) => {
    if (line.startsWith("NEXT_PUBLIC_CONVEX_SITE_URL=")) {
      foundSiteUrl = true;
      return `NEXT_PUBLIC_CONVEX_SITE_URL=${convexSiteUrl}`;
    }
    return line;
  });

  if (!foundSiteUrl) {
    const urlIdx = updated.findIndex((line) =>
      line.startsWith("NEXT_PUBLIC_CONVEX_URL="),
    );
    const insertAt = urlIdx >= 0 ? urlIdx + 1 : updated.length;
    updated.splice(insertAt, 0, `NEXT_PUBLIC_CONVEX_SITE_URL=${convexSiteUrl}`);
  }

  writeFileSync(envLocalPath, updated.join("\n"), "utf8");
  return { convexUrl, convexSiteUrl };
}

function bootstrapWorktree(mainRepoRoot: string, skipInstall: boolean) {
  const localEnvPath = path.resolve(".env.local");
  const mainEnvPath = path.join(mainRepoRoot, ".env.local");

  if (!existsSync(localEnvPath)) {
    if (existsSync(mainEnvPath)) {
      console.log(`Copying base .env.local from ${mainRepoRoot}...`);
      copyFileSync(mainEnvPath, localEnvPath);
    } else {
      throw new Error(
        `No .env.local found in current directory or ${mainRepoRoot}. Run \`bunx convex dev\` in the main checkout first.`,
      );
    }
  }

  if (!skipInstall && !existsSync(path.resolve("node_modules"))) {
    console.log("Installing dependencies with bun install...");
    runInherit("bun", ["install", "--frozen-lockfile"]);
  }
}

async function detectSourceRegion(
  mainRepoRoot: string,
  source: string,
  accessToken: string | null,
): Promise<string | undefined> {
  if (!accessToken || source !== "dev") return undefined;

  const mainEnvDep = parseEnvLocalConvexDeployment(
    path.join(mainRepoRoot, ".env.local"),
  );
  if (!mainEnvDep || mainEnvDep.type !== "dev") return undefined;

  try {
    const deployment = await getDeployment(mainEnvDep.name, accessToken);
    return deployment?.region ?? undefined;
  } catch {
    return undefined;
  }
}

async function maybeRenameExistingTemporaryDeployment(
  envLocalPath: string,
  targetRef: string,
  accessToken: string | null,
): Promise<boolean> {
  if (!accessToken || isTemporaryT3DeploymentRef(targetRef)) return false;

  const localDep = parseEnvLocalConvexDeployment(envLocalPath);
  if (!localDep || localDep.type !== "dev") return false;

  try {
    const current = await getDeployment(localDep.name, accessToken);
    if (
      !current ||
      current.isDefault ||
      current.deploymentType !== "dev" ||
      !isTemporaryT3DeploymentRef(current.reference) ||
      current.reference === targetRef
    ) {
      return false;
    }

    if (current.projectId !== undefined) {
      const existing = await listDeployments(current.projectId, accessToken, {
        isDefault: false,
      });
      if (existing.some((dep) => dep.reference === targetRef)) {
        return false;
      }
    }

    console.log(
      `Renaming existing worktree Convex deployment "${current.name}" from "${current.reference}" to "${targetRef}"...`,
    );
    await updateDeployment(current.name, accessToken, { reference: targetRef });
    return true;
  } catch (error) {
    console.warn(
      `Warning: could not rename temporary deployment "${localDep.name}": ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return false;
  }
}

async function maybeSyncReferenceAfterLateRename(
  envLocalPath: string,
  currentRef: string,
  source: string,
  accessToken: string | null,
): Promise<string> {
  if (!accessToken) return currentRef;

  const latestBranch = getCurrentGitBranch();
  if (
    PROTECTED_BRANCHES.has(latestBranch.toLowerCase()) ||
    isTemporaryT3Branch(latestBranch)
  ) {
    return currentRef;
  }

  let latestRef: string;
  try {
    latestRef = toBranchDeploymentRef(latestBranch);
  } catch {
    return currentRef;
  }

  if (latestRef === currentRef || latestRef === source) {
    return currentRef;
  }

  const localDep = parseEnvLocalConvexDeployment(envLocalPath);
  if (!localDep || localDep.type !== "dev") {
    return currentRef;
  }

  try {
    const deployment = await getDeployment(localDep.name, accessToken);
    if (
      !deployment ||
      deployment.isDefault ||
      deployment.deploymentType !== "dev" ||
      deployment.reference === latestRef
    ) {
      return currentRef;
    }

    if (deployment.projectId !== undefined) {
      const existing = await listDeployments(deployment.projectId, accessToken, {
        isDefault: false,
      });
      if (existing.some((dep) => dep.reference === latestRef)) {
        console.warn(
          `Warning: branch renamed to "${latestBranch}" during setup, but "${latestRef}" already exists. Keeping "${deployment.reference}".`,
        );
        return currentRef;
      }
    }

    console.log(
      `Branch renamed to "${latestBranch}" during setup; updating Convex deployment "${deployment.name}" reference from "${deployment.reference}" to "${latestRef}"...`,
    );
    await updateDeployment(deployment.name, accessToken, {
      reference: latestRef,
    });
    return latestRef;
  } catch (error) {
    console.warn(
      `Warning: failed to update Convex deployment reference after branch rename: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return currentRef;
  }
}

function createOrSelectDeployment(
  ref: string,
  expiration: string,
  region?: string,
): { created: boolean } {
  console.log(
    `Creating Convex deployment "${ref}" (expiration: ${expiration}${region ? `, region: ${region}` : ""})...`,
  );
  const createArgs = [
    "deployment",
    "create",
    ref,
    "--type",
    "dev",
    "--select",
    "--expiration",
    expiration,
  ];
  if (region) {
    createArgs.push("--region", region);
  }

  const createRes = runConvexCapture(createArgs);

  if (createRes.status === 0) {
    if (createRes.stdout.trim()) process.stdout.write(createRes.stdout);
    return { created: true };
  }

  const combined = `${createRes.stdout}\n${createRes.stderr}`;
  if (/already exists/i.test(combined)) {
    console.log(`Deployment "${ref}" already exists; selecting it...`);
    runConvexInherit(["deployment", "select", ref]);
    return { created: false };
  }

  if (createRes.stdout.trim()) process.stdout.write(createRes.stdout);
  if (createRes.stderr.trim()) process.stderr.write(createRes.stderr);
  throw new Error(`Failed to create deployment "${ref}".`);
}

function copyConvexEnvVars(source: string, target: string, tmpDir: string) {
  console.log(`Copying Convex env vars from "${source}" to "${target}"...`);
  const listRes = runConvexCapture(["env", "list", "--deployment", source]);
  if (listRes.status !== 0) {
    if (listRes.stderr.trim()) process.stderr.write(listRes.stderr);
    throw new Error(`Failed to list env vars from "${source}".`);
  }

  const envBody = listRes.stdout.trim();
  if (!envBody) {
    console.log(`No Convex env vars found on "${source}".`);
    return;
  }

  const envFile = path.join(tmpDir, "source.convex.env");
  writeFileSync(envFile, `${envBody}\n`, { mode: 0o600 });

  runConvexInherit([
    "env",
    "set",
    "--deployment",
    target,
    "--force",
    "--from-file",
    envFile,
  ]);
}

function cloneSnapshotData(
  source: string,
  target: string,
  includeFileStorage: boolean,
  tmpDir: string,
) {
  const snapshotPath = path.join(tmpDir, "snapshot.zip");
  const exportArgs = ["export", "--deployment", source];
  if (includeFileStorage) {
    exportArgs.push("--include-file-storage");
  }
  exportArgs.push("--path", snapshotPath);

  console.log(
    `Exporting snapshot from "${source}"${includeFileStorage ? " (with file storage)" : ""}...`,
  );
  runConvexInherit(exportArgs);

  // Convex aborts an import when someone pushes a schema meanwhile, so try again.
  for (let attempt = 1; ; attempt++) {
    console.log(`Importing snapshot into "${target}"...`);
    try {
      runConvexInherit([
        "import",
        snapshotPath,
        "--deployment",
        target,
        "--replace-all",
        "-y",
      ]);
      return;
    } catch (error) {
      if (attempt === IMPORT_ATTEMPTS) {
        throw new Error(
          `Could not import data into "${target}". Run \`bun run convex:branch --reseed\` to try again.`,
          { cause: error },
        );
      }
      console.warn("Import failed; trying again...");
    }
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const git = getGitRepoContext();
  if (options.worktreeOnly && !git.isWorktree) {
    console.log(
      "Skipping Convex branch setup: current directory is the main checkout, not a worktree.",
    );
    return;
  }

  bootstrapWorktree(git.mainRepoRoot, options.skipInstall);

  const branchName = options.name
    ? options.name
    : await resolveBranchName(options.waitRenameMs);
  const targetRef = toBranchDeploymentRef(branchName);

  if (targetRef === options.source) {
    throw new Error(
      `Target deployment "${targetRef}" matches source "${options.source}". Pass --name <slug> to choose a different name.`,
    );
  }

  const envLocalPath = path.resolve(".env.local");
  const accessToken = readLocalConvexAccessToken();

  await maybeRenameExistingTemporaryDeployment(
    envLocalPath,
    targetRef,
    accessToken,
  );

  const region =
    options.region ??
    (await detectSourceRegion(git.mainRepoRoot, options.source, accessToken));

  const { created } = createOrSelectDeployment(
    targetRef,
    options.expiration,
    region,
  );
  const { convexUrl, convexSiteUrl } = syncConvexSiteUrl(envLocalPath);

  const shouldSeed = created || options.reseed;
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "convex-branch-"));

  try {
    if (shouldSeed) {
      copyConvexEnvVars(options.source, targetRef, tmpDir);
    }

    if (shouldSeed && !options.skipData) {
      cloneSnapshotData(
        options.source,
        targetRef,
        options.includeFileStorage,
        tmpDir,
      );
    } else if (!created && !options.reseed) {
      console.log(
        `Kept existing data on "${targetRef}" (pass --reseed to overwrite from "${options.source}").`,
      );
    }

    if (!options.skipPush) {
      console.log(`Pushing Convex schema and functions to "${targetRef}"...`);
      runConvexInherit(["dev", "--once", "--env-file", ".env.local"]);
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }

  const finalRef = options.name
    ? targetRef
    : await maybeSyncReferenceAfterLateRename(
        envLocalPath,
        targetRef,
        options.source,
        accessToken,
      );

  console.log("");
  console.log(`Convex branch ready: ${finalRef}`);
  if (convexUrl) console.log(`  NEXT_PUBLIC_CONVEX_URL:      ${convexUrl}`);
  if (convexSiteUrl)
    console.log(`  NEXT_PUBLIC_CONVEX_SITE_URL: ${convexSiteUrl}`);
  console.log("  Next: run `bunx convex dev` and `bun dev`");
}

main().catch((error) => {
  console.error(
    error instanceof Error ? `Error: ${error.message}` : String(error),
  );
  process.exit(1);
});
