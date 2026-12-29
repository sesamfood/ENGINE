<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.

<!-- END:nextjs-agent-rules -->

# Project overview

This project is a backend system for multi-restaurant chains. It is an in-house product, not a white-label one: terminology, workflows, and defaults may follow how the chain that uses it works. It still supports multiple organizations by default, so every feature must work for more than one organization, with their data kept separate.

The system should support practical customization without becoming a general-purpose platform. Prioritize user and role management, especially clear control over which actions each role is allowed to perform.

# Product and interface principles

- Write all user-facing interface text in Danish, but DO NOT translate anything unless explicitly told to.
- Design primarily for tablets and desktop computers. It is important that touch works well in the interface.
- Keep the product usable on phones with responsive layouts and interactions.
- Make frequent and important actions prominent, direct, and easy to understand.
- Minimize the number of taps or clicks required to complete important actions.
- Put supplementary settings guidance in the existing question-mark help tooltip pattern when the field label is clear on its own.

## Visual checks

- Check every change that affects the UI visually in a browser before calling it done: phone, tablet, and desktop widths, with no horizontal page scroll. Typecheck and lint passing is not a visual check.
- Push to the dev Convex deployment (the one in `.env.local`) whenever a visual check needs your backend changes, with `npx convex dev --once`. You don't need to ask first. Production deploys still need explicit approval.
- Sign in with the test login in `~/.config/engine-test/email` and `~/.config/engine-test/password`. Read the files only inside commands (`$(cat ...)`) or a login form, so their contents stay out of chat, logs, and commits. Sign in from `localhost:3000` for ENGINE, `localhost:3001` for SESAM FAMILY, or `localhost:3002` for SESAM HQ; Better Auth rejects other origins.
- If those files are missing, ask the user for the login with a secure secret-request tool. Never ask for it in a chat message.

## App terminology

Use this vocabulary in every user-facing surface, including navigation, help text, validation errors, e-mails, exports, and dashboard metadata.

| Concept                 | Use                                               |
| ----------------------- | ------------------------------------------------- |
| Transfers               | `Transfer`                                        |
| Waste                   | `Waste`                                           |
| Counts                  | `Count`                                           |
| Staff food              | `Staff food`                                      |
| Food safety module      | `Food safety` (a single check is a `kontrol`)     |
| Organization management | `Administration`                                  |
| Bad deliveries          | `Dårlig levering` / `Dårlige leveringer`          |
| Product or item         | `Produkt`                                         |
| Organization person     | `Bruger`                                          |
| Built-in roles          | `Administrator`, `Manager`, `Medlem`              |
| Restaurant site         | `Lokation`                                        |
| Personal areas          | `Profil` and `Indstillinger` as separate siblings |
| Onboarding plans        | A plan has `Moduler`, and each has `Lektioner`. In code they are `stages` and `familyModules` |
| Staff platform          | `SESAM FAMILY`; its onboarding is `Onboarding`    |
| Head office site        | `SESAM HQ`                                        |

- Treat `Transfer`, `Waste`, `Count`, `Staff food`, and `Food safety` as fixed product terms inside Danish copy. Write `Transferhistorik`, `transferdato`, and `transferlinje`. Use a hyphen after the other product terms, for example `Waste-rapport`, `Count-vindue`, `Staff food-regel`, and `Food safety-indstillinger`. Use `transferen` and `transfers` when Danish grammar requires inflection.
- Write `produkt` in lowercase mid-sentence. Capitalize it at the start of a sentence and in a label that names a screen, such as `Produkter og områder`.
- Reserve `Medlem` for the built-in role name. Use `Bruger` for a person who belongs to an organization. `Medarbejder` still means a Workfeed employee, and in SESAM FAMILY the person whose staff file it is.
- Use `Lokation` for an app location. `Afdeling` still means a provider department.
- Describe dashboard selection with the concrete term involved, such as `lokationsvalg`, `marked`, or `operatør`. Do not show the implementation term `scope` to users.
- Add an acute accent to stressed Danish imperatives, for example `Acceptér`, `Aktivér`, `Annullér`, `Invitér`, `Opdatér`, `Reducér`, and `Redigér`.

# Sites

Each folder in `apps/` is its own Next.js site and Vercel project. All sites share one Convex backend.

- `apps/<site>/` holds only what belongs to that site: `app/`, `proxy.ts`, config, and `public/`.
- `components/`, `lib/`, `hooks/`, `integrations/`, `convex/`, and `styles/` are shared at the root. `@/` always points to the root, so use relative imports inside `apps/<site>/`.
- Dependencies go in the root `package.json`. A site's own `package.json` lists only `next`, which Vercel needs to detect the framework.
- ENGINE's Vercel build deploys Convex. The builds of the other sites wait until the backend of the same commit is live. Keep backend changes compatible with the sites already running.
- Link between sites with `siteUrls` from `lib/sites.ts`. What the sites have in common in `next.config.ts` lives in `lib/site-config.ts`.
- Sites share accounts but not logins. A session cookie belongs to one site, and must never be set for the parent domain.

# Technology stack

- Use Next.js for the application and target deployment on Vercel.
- Use Better Auth for authentication, organization management, users, and roles. Treat Better Auth organizations as the tenant boundary.
- Use Convex for database storage and synchronization.
- Use shadcn/ui components wherever a suitable component exists. Prefer composing or adapting those components over creating replacements from scratch. Always use the shadcn skill when creating UI.

# Integrations

Integrations are built-in modules deployed with the app. Follow [integrations/README.md](integrations/README.md) when adding or changing a provider.

- Keep settings UI and help in `integrations/<provider>/`; keep backend functions, API clients, jobs, lifecycle behavior, and provider tables in `convex/integrations/<provider>/`.
- Register the provider in the shared registry, settings loader, and activation types/validators. Wire its tables, scheduled jobs, and HTTP handlers through the root Convex schema, crons, and router as needed.
- Keep business records and rules in the core application. Provider modules own external connections and mappings; writes must enforce organization, location, and permission boundaries.
- Use the shared organization activation state in `convex/integrations/state.ts`. Check it in provider operations, jobs, and callbacks, including before committing asynchronous results. Activation and account connection are separate steps.
- Keep the app usable with every integration disabled. Hide disabled providers outside the integration overview; stop new provider work without deleting credentials, mappings, or imported history. Preserve results needed to reconcile requests already sent.
- Let each organization supply its credentials. Follow [integrations/credentials.md](integrations/credentials.md); never return secrets in public settings queries.
- Preserve old Convex function addresses through re-exports while deployed clients or queued jobs still use them.

# Organization and data model

- One Better Auth organization represents an entire restaurant chain.
- Restaurant locations belong to and are managed beneath their organization.
- Scope every organization-owned record to its Better Auth organization.
- Never expose or allow access to data across organizations.
- Sales history is provider-agnostic (`salesOrders`, `salesLines`, `salesDaily`; money in integer minor units). OnlinePOS only fills it via `convex/onlinePosSync.ts`. Reads must not call a provider API — dashboard metrics read `salesDaily`, the integrations panel uses `convex/sales.ts`, and the count waste report reads `salesLines`.

# Authentication and authorization

- Enforce organization membership, roles, and permissions on the server in Convex queries, mutations, and actions.
- Treat client-side permission checks and hidden UI controls as usability features, not security boundaries.
- Grant users only the permissions required for their role.
- Keep permission checks centralized and consistent so the same action is governed by the same rules throughout the system.

# SESAM FAMILY

SESAM FAMILY (`apps/family/`, `components/family/`, `convex/family/`) is the staff platform, formerly SESAM MIND. It is a site of its own and shares accounts and organizations with ENGINE.

- A user whose only permission is `family.use` sees nothing of ENGINE. Keep every ENGINE query behind an ENGINE permission, and start every FAMILY function with a helper from `convex/family/access.ts`, which also keeps out API keys, assistants, kiosks, and support.
- Staff data is personal data under GDPR. Store payroll, CPR, and contact details encrypted through `convex/family/crypto.ts`, return them only from `convex/family/records.ts`, and log each view with the person who saw it.
- When you add a personal field, also add it to the privacy notice (`lib/family/privacy.ts`), the data export, and the retention job in `convex/family/lifecycle.ts`.
- Only errors are reported from the site (`lib/analytics-privacy.ts`). Keep it that way.

# SESAM HQ

SESAM HQ (`apps/hq/`, `components/hq/`, `convex/hq.ts`) is the site for head office. It has no content yet. Start every HQ function with `requireHq`. Only `Administrator` has `hq.use` by default, and a user with no ENGINE permission is sent from ENGINE to HQ or FAMILY.

# Organization customization

- Organizations can customize their name, logo, colors, and enabled features. Extend this only when asked.
- Keep customization within defined options rather than introducing organization-specific code paths.
- Read company names, branding, organization IDs, and location IDs from organization data; do not hardcode them.

# User experience and accessibility

- Give users immediate and clear feedback after important actions.
- Require confirmation before destructive or difficult-to-reverse actions.
- Support keyboard navigation and visible focus states.
- Maintain readable color contrast and touch targets suitable for tablet use.

# Implementation principles

- Do not introduce alternatives to Better Auth, Convex, or shadcn/ui without explicit approval.
- Prefer simple, direct implementations over speculative abstractions.
- Reuse existing components and patterns before adding new ones.
- Avoid adding dependencies when the existing stack or platform can solve the problem clearly.

## App development skills

Before changing an area below, read and use its skill. Load only the skills relevant to the task; combine them when a change crosses areas.

| Work | Skill |
| ---- | ----- |
| Add or change a provider, connection, sync, webhook, or integration setting | [app-integrations](.agents/skills/app-integrations/SKILL.md) |
| Write or update help guides, instructions, troubleshooting, or screenshots | [app-help-pages](.agents/skills/app-help-pages/SKILL.md) |
| Change the help landing page, navigation, search, routes, visibility, or rendering | [app-help-system](.agents/skills/app-help-system/SKILL.md) |
| Create or change screens, forms, controls, layout, or interaction | [app-ui](.agents/skills/app-ui/SKILL.md) |
| Add or extend a product feature across data, permissions, navigation, and UI | [app-features](.agents/skills/app-features/SKILL.md) |

These skills add repository workflows to the existing framework skills. Use `shadcn` for UI work and `convex-expert` for Convex code; use the relevant Better Auth skill when changing authentication or organization access. Use `writing-for-agents` when editing these skills or agent instructions.

Paths in the app skills are relative to the repository root unless written as Markdown links. Use existing checks appropriate to the change. Add tests only when explicitly requested.

# Model use

DISREGARD THIS SECTION

Always follow this section when orchestrating work or delegating to subagents. The pattern is: **write the code with the cheap model, then debug and review it with the expensive ones.**

Scores are 1–10, higher is better. Cost is value for money (higher = cheaper), intelligence is capability.

| Model                  | Cost | Intelligence | Use for                                                                                                                                              |
| ---------------------- | ---- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gpt-5.6-sol` (high)   | 1    | 9            | Last resort. Hard debugging, subtle correctness or security problems, and tasks the other models have already failed at.                             |
| Claude Opus 5 (high)   | 2    | 8            | Orchestration, task breakdown, planning, and architecture. Reviews the finished work and owns changes touching auth, permissions, or the data model. |
| `gpt-5.6-sol` (medium) | 4    | 7            | First escalation. Reviewing and debugging luna's output, and bug fixes luna could not land.                                                          |
| `gpt-5.6-luna` (max)   | 7    | 5            | **Default workhorse.** All delegated implementation: features, refactors, tests, boilerplate, Danish text, docs.                                     |

Rules:

- Delegate implementation to luna by default. Only write the code yourself or with a stronger model when luna has already failed at it, or when it touches auth, permissions, or the data model.
- Every delegated change gets a review pass from a stronger model afterwards. This is the normal flow, not an exception — cheap generation is only safe because review follows it.
- Escalate one step at a time on failure: luna → terra → Opus 5 → sol. Escalate on an actual failure, not in anticipation of one.
- Orchestration, task decomposition, and the final review stay with Opus 5 even though the implementation runs on luna.
- Never delegate a task that the orchestrator has not fully specified. luna does exactly what it is told, so the quality of the output is the quality of the task definition.
- Run independent subtasks in parallel instead of chaining them through one expensive model.
- State the chosen model and the reason when delegating, so the choice can be corrected.

## Breaking down tasks before delegating

Before sending anything to a subagent, split the work into tasks that are independently verifiable, and write each one out with:

1. **Goal** — what must be true when the task is done.
2. **Scope** — the files or modules to change, and what is explicitly out of scope.
3. **Context** — the relevant rules from this file (Danish UI text, organization scoping, server-side permission checks, shadcn/ui, Convex guidelines) and any existing pattern to copy.
4. **Constraints** — APIs, contracts, or schemas that must not change.
5. **Verification** — the command, test, or observable behaviour that proves it works.

If a task cannot be described this way, it is not ready to delegate: investigate it first, or split it further.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->

# External API documentation

- Workfeed: https://docs.workfeed.io/
- OnlinePOS: https://speca.io/SimonOnlinePOS/external-api-v2?key=41502b8375f30e56b210877ef797b7e4

# Dashboard widgets

A dashboard widget is a metric, a compatible visualization, and a fixed size. To add a metric:

1. Add its id and Danish metadata to `lib/dashboard/registry.ts`.
2. Add its Convex implementation to the exhaustive `dashboardMetricComputers` record in `convex/lib/dashboardMetrics.ts`.
3. Do not add widget-specific UI. The add-widget dialog reads the registry automatically.

Every metric returns this contract:

```ts
type MetricResult = {
  unit: "count" | "currency" | "percent" | "quantity" | "hours";
  series: Array<{
    key: string;
    label: string;
    points: Array<{ t: number; value: number }>;
    total: number;
    previousTotal: number | null;
  }>;
  breakdown?: Array<{ key: string; label: string; value: number }>;
  target?: number;
  truncated?: boolean;
};
```

# Settings MCP

The Settings MCP server at `/api/mcp` exposes every organization, location, and integration setting so assistants can guide users through setup and apply changes safely.

It also exposes day-to-day business data (orders, transfers, Waste, Count, Food safety, and more) through `read_data`. Operations for that data are read-only and live in the "Daily operations" section of `lib/mcp/operations.ts`. Before adding one, check that its Convex query limits API key callers to their permissions and locations.

Whenever a setting is added, removed, renamed, or has its schema, defaults, permissions, feature gate, or integration requirement changed, update the Settings MCP in the same change:

1. Update the section definition, fields, constraints, defaults, and user-facing decision guidance in `lib/mcp/settings-catalog.ts`.
2. Update the live read, partial-update merge, and availability checks in `lib/mcp/settings-service.ts`.
3. Keep graceful failure behavior intact: unavailable settings (missing entitlement, disabled or disconnected integration, missing API key permission, or missing location scope) must return structured unavailability reasons and actionable hints instead of raw errors.
4. Add every new Administration operation (queries, mutations, or actions used under `apps/engine/app/administration`, `components/catalog`, `components/organization`, or `integrations/*/components`) to `lib/mcp/operations.ts` (or `EXCLUDED_OPERATIONS` with a page path and Danish instruction if it involves secrets or is human-only).
5. Keep `lib/mcp/server.test.ts` passing with coverage for every section in `SETTINGS_SECTION_IDS` and Administration operation parity.
