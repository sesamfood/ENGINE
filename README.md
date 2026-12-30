# Restaurant Operations

Next.js application with Convex as the backend and Better Auth for authentication, organizations, and roles.

## Sites

Each folder in `apps/` is a Next.js site with its own Vercel project. They share the code at the root and one Convex backend.

| Site | Folder | Local address |
| --- | --- | --- |
| ENGINE | `apps/engine` | http://localhost:3000 |
| SESAM FAMILY | `apps/family` | http://localhost:3001 |
| SESAM HQ | `apps/hq` | http://localhost:3002 |

Set the Vercel project's Root Directory to the site's folder and keep "Include files outside the root directory" on. ENGINE's build deploys Convex, and the other sites go live only after the backend of the same commit. In every project, turn on On-Demand Concurrent Builds with one build per branch: the sites must be able to build at the same time, and two commits of one branch must not.

The sites link to each other, so set `NEXT_PUBLIC_ENGINE_URL`, `NEXT_PUBLIC_FAMILY_URL` and `NEXT_PUBLIC_HQ_URL` for Production in every project. Previews find each other through `relatedProjects` in `vercel.json`. Set `FAMILY_SITE_URL` and `HQ_SITE_URL` on the Convex deployment, so people can sign in on those sites and links in e-mails open there.

## Local development

Copy `.env.example` to `.env.local`, start Convex, and then start Next.js:

```bash
bunx convex dev
bun dev
bun dev:family
bun dev:hq
```

Set the Better Auth backend variables on the relevant Convex deployment:

```bash
bunx convex env set BETTER_AUTH_SECRET "$(openssl rand -base64 32)"
bunx convex env set SITE_URL http://localhost:3000
bunx convex env set FAMILY_SITE_URL http://localhost:3001
bunx convex env set HQ_SITE_URL http://localhost:3002
bunx convex env set BETTER_AUTH_TRUSTED_ORIGINS "http://localhost:3000,https://admin.example.com"
bunx convex env set RESEND_API_KEY re_...
bunx convex env set RESEND_FROM_EMAIL "System <noreply@example.com>"
bunx convex env set FAMILY_DATA_KEY "$(openssl rand -base64 48)"
bunx web-push generate-vapid-keys
bunx convex env set FAMILY_PUSH_PUBLIC_KEY <public key>
bunx convex env set FAMILY_PUSH_PRIVATE_KEY <private key>
```

`FAMILY_DATA_KEY` encrypts staff data in SESAM FAMILY. Use a separate key for production and keep a backup of it in a password manager. Changing or losing the key makes stored staff data unreadable.

The `FAMILY_PUSH_*` pair sends push notifications from SESAM FAMILY. Without it, staff are not asked to turn them on. Use a separate pair for production. If you change it, everyone has to turn notifications on again.

Set `BETTER_AUTH_TRUSTED_ORIGINS` to a comma-separated list when the app should accept requests from more than one frontend URL. Keep `SITE_URL` set to the canonical URL used in generated links and emails.

Use a verified sender or verified domain in Resend. Set the same variables for production using `--prod` and the public `SITE_URL`.

### Branched Convex environments (worktrees / PRs)

To spin up an isolated Convex dev deployment seeded with a snapshot of your `dev` database and environment variables:

```bash
bun run convex:branch
```

By default, the deployment name is derived from the current git branch (as `dev/<branch>`), matches your `dev` deployment's region, expires in 5 days, updates `.env.local` (including `NEXT_PUBLIC_CONVEX_SITE_URL`), pushes the backend, and imports a snapshot from `dev`. When started in a newly created worktree on a temporary `t3/<id>` branch, it waits briefly for the branch rename (and updates the Convex deployment reference if the rename happens during setup) so local worktrees, Vercel previews, and cleanup all target the same `dev/<branch>` reference. Run `bun run convex:branch --help` for options (`--name`, `--region`, `--expiration`, `--no-files`, `--no-data`, `--reseed`).

Vercel builds run `bun run vercel:build <site>` (configured in `apps/<site>/vercel.json`):

- **ENGINE** runs `bunx convex deploy --typecheck=disable --cmd "bun run build:engine"`, then saves its commit in `DEPLOYED_COMMIT` on the Convex deployment. **The other sites** build meanwhile, and wait up to 10 minutes for their own commit to show up there. If ENGINE's build fails, theirs do too: fix or redeploy ENGINE first.
- **Production** uses your Production `CONVEX_DEPLOY_KEY` and `NEXT_PUBLIC_CONVEX_URL`.
- **Preview** targets the branch's isolated `dev/<branch>` deployment (reusing the worktree deployment if it already exists; otherwise ENGINE's build creates it and seeds it from `dev`) so concurrent PR preview deployments never collide on the shared `dev` deployment. To enable this, add `CONVEX_ACCESS_TOKEN` (Convex Team or Personal Access Token) and `CONVEX_PROJECT_ID` (numeric Convex project ID) to Vercel **Preview** environment variables.
- **`dev` branch** deploys to the default `dev` Convex deployment instead. `.github/workflows/sync-dev-branch.yml` force-resets `dev` to `main` on every push to `main`, so the `dev` preview always runs `main` against the shared dev database. Do not push to `dev` directly; the next sync discards it. Set a Preview `CONVEX_DEPLOY_KEY` scoped to the `dev` branch to a deploy key for the default dev deployment, and add the branch's Vercel URL to `BETTER_AUTH_TRUSTED_ORIGINS` on that deployment.

When a pull request is merged, `.github/workflows/cleanup-convex-branch.yml` automatically deletes the matching non-default `dev/<branch>` deployment (if one exists) and leaves default `dev` and `prod` deployments untouched. To enable it, configure `CONVEX_ACCESS_TOKEN` (Repository secret — Convex Team or Personal Access Token) and `CONVEX_PROJECT_ID` (Repository variable — numeric Convex project ID) in GitHub repository settings.

## Platform administration

Platform staff manage customer organizations at `/platform`. Owners manage platform access under Indstillinger > Adgang. Grant the first owner from the CLI:

```bash
bunx convex run platformMembers:grant '{"email":"staff@example.com","role":"owner"}'
bunx convex run platformMembers:revoke '{"email":"staff@example.com"}'
```

`owner` can create organizations, change entitlements, and suspend organizations. `support` can view organizations and start support access. Set `ALLOW_SELF_SERVE_ORGANIZATIONS=false` on the Convex deployment to stop users from creating organizations themselves; they can then only join through invitations.

## Google Places

Enable Places API (New) in a Google Cloud project with billing, restrict the API key to that API, and set `GOOGLE_PLACES_API_KEY` in the target Convex deployment's environment variables. The key stays on the backend.

Link each location to its Google business listing in its location details, then add **Gæstescore (Google Maps)** to a dashboard. Scores load when the dashboard opens and refresh every 24 hours while it stays open. Changing the date or chart reuses scores already loaded in the current view. Reopening the dashboard or selecting another location can trigger new lookups; this is not a shared daily cache. The widget shows each location's rating out of 5; it does not store rating history or provide public sharing.

Google names, addresses, and scores are held only in the mounted view. The database stores the place ID and its verification time. Existing forecast coordinates stay unchanged until the user switches the forecast to the Google listing; Google coordinates are then resolved when weather data needs refreshing.

## Documentation

- [Convex + Better Auth for Next.js](https://labs.convex.dev/better-auth/framework-guides/next)
- [Better Auth organization plugin](https://better-auth.com/docs/plugins/organization)
