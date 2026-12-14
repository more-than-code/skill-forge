---
name: product-family-stack
description: The conventions that must match across the owner's family of SaaS products (SKF Cloud, Deploybot, Defect Drainer; Go back ends with SvelteKit consoles), so people, code and agents move between them without relearning anything, and the kit-first rule - shared shell, UI and auth code is built in the shared product-kit and adopted by tag, never written inside a product. Pinned stack versions, the organization → project → repo model and roles, sign-in and sessions, machine and MCP tokens, API shape, the console's build, the per-brand theme contract, the shared-or-product split test, the sibling survey before new code, and how to file, adopt and evaluate kit code. Activate when adding a feature, when building or reviewing auth, members and roles, a new API route or error, a token type, the console shell or theme, a dialog, sheet, confirm, nav, table, filter or search bar or other reusable component, a dependency upgrade, or a new product in that family, even if the task does not mention the kit or the other products. Not for public landing pages (landing-page), token values and contrast (ui-design-tokens), or general Svelte and SvelteKit practice (frontend-engineering).
---

# Product family stack

The owner runs several SaaS products on one stack. Write ordinary, idiomatic Go, Svelte 5 and
SvelteKit from your own knowledge: that is faster and better than copying from a sibling repo.
This skill lists only the few things that **must be the same** in every product, because a
person signs in to all of them, an agent works across all of them, and they share code through
one kit. Everything not listed here is the product's own choice, except one hard rule:

**Kit first.** Shared code (the shell, UI primitives, auth, tokens, MCP plumbing: the list is in
section 8) is never written inside a product repo. It is built in `more-than-code/product-kit`
and adopted by tag. Before you write a dialog, a sheet, a nav bar or a session check, read
section 8.

**Your repo's own docs win on its existing contracts.** A frozen API contract, a shipped cookie
name or a migration is not changed to match this skill without a spec: report the difference
(see "Drift" at the end) and change it only when the owner asks, through `contract-change`.
Code that is new (a new product, a new route, a new API version) follows this skill.

## The family

| Product | Back end and console repo | Console shape | Sign-in |
|---|---|---|---|
| SKF Cloud | `skill-forge-platform` (`api/`, `console/`) | SPA embedded in the Go binary | GitHub OAuth |
| Deploybot | `bot-control-plane` (`api/`, `mcp/`, `console/`) | SvelteKit Node server, a BFF in front of the API | Google OIDC |
| Defect Drainer | `defect-drainer-control-plane` (`internal/`, `console/`) | SPA embedded in the Go binary | Google OIDC |

Each product's public landing Site is a separate static repo; Sites follow `landing-page`, not this skill.

## 1. Stack baseline

Pin exact versions (no `^` or `~`) in `package.json`, and move every product together: an
upgrade lands in this table first, then in each product. Upgrading one product past the table is
drift.

| Layer | Pinned (2026-12-01) |
|---|---|
| Go | 1.27.x (`go` line in `go.mod`), `CGO_ENABLED=0` builds |
| Postgres driver | `github.com/jackc/pgx/v5` v5.11.0 |
| OIDC and OAuth clients | `github.com/coreos/go-oidc/v3` v3.21.0, `golang.org/x/oauth2` v0.36.0 |
| MCP server | `github.com/modelcontextprotocol/go-sdk` v1.8.0 |
| WebSocket | `github.com/coder/websocket` v1.8.15 |
| Node (build only, except Deploybot's console) | 22 or newer (`engines.node` `>=22`), pnpm |
| SvelteKit | `@sveltejs/kit` 2.70.3 (SvelteKit 2, not 3), `@sveltejs/vite-plugin-svelte` 6.2.4, `vite` 7.3.7 |
| Svelte | `svelte` 5.57.2, runes mode forced for every project component (`compilerOptions.runes`, `node_modules` exempt), `svelte-check` 4.7.6 with `--fail-on-warnings` |
| Styling | `tailwindcss` and `@tailwindcss/vite` 4.3.2, `tw-animate-css` 1.4.0, `tailwind-merge` 3.6.0, `tailwind-variants` 3.3.1, `clsx` 2.1.1 |
| Components | `shadcn-svelte` 1.3.0 (copied into `src/lib/components/ui/`), `bits-ui` 2.18.1, `@lucide/svelte` 1.23.0, `svelte-sonner` 1.2.1 for toasts, `@internationalized/date` 3.12.2 |
| TypeScript | 5.9.3 |

Standard library first in Go: `net/http` with method patterns (`mux.HandleFunc("GET /x", …)`),
`log/slog`, `crypto/rand`. Add a Go or npm dependency only when the standard library or the
table above has nothing for the job, and name it in the PR.

## 2. Organizations, projects and repos

- **Organization** is the tenant and the billing and ownership boundary. It has exactly one
  owner. A user may belong to several organizations; any signed-in user may create one they own.
- **Project** belongs to one organization and is the unit of work (a product, a business
  scenario). It holds the repos and everything product-specific (defects, deploy entries,
  skill usage). Everything else reaches its organization through its project.
- **Repo** is linked to a project by its GitHub `owner/name` slug. Products link to each other's
  projects by id and repo slug; they never mirror each other's data.
- **Organization roles:** `owner` > `admin` > `member`. Owner: transfer ownership, delete the
  organization, move a project between organizations they own. Admin: projects, members,
  invites, tokens, settings. Member: the day-to-day work in every project of the organization.
- **Project-only access:** a person can be invited to one project instead of the whole
  organization. They see only that project and nothing of the organization's settings.
- **Not a member → 404, member with too low a role → 403.** Never reveal that another
  organization's resource exists.
- Org slugs are global and permanent; names are display text and can change. Refer to
  everything by id.
- Invites are to the organization (with a role) or to one project, by email or by a share link
  with a use limit and an expiry. Store only a hash of the invite secret.

## 3. Sign-in and sessions

- One identity provider per product is fine (GitHub for developer products, Google otherwise),
  through the authorization code flow with PKCE S256 (and a nonce for OIDC). Key the user by the
  provider's stable id (`issuer` + `subject`, or GitHub's numeric user id), never by email or
  login; require `email_verified` from Google; never link accounts by email.
- The round-trip state (state, PKCE verifier, nonce, `next`) lives in a short-lived signed or
  server-checked cookie, `__Host-<product>_oauth`, 10 minutes, so a restart does not break a
  sign-in in progress.
- **Session:** an opaque token of 32 random bytes in `__Host-<product>_session` (HttpOnly,
  Secure, SameSite=Lax, Path=/). Store only its SHA-256. 7 days absolute, 24 hours idle, with
  `last_seen_at` written at most once a minute. Sign-out deletes the row; "sign out everywhere"
  deletes all of the user's rows. No JWT sessions.
- **CSRF on cookie writes:** a non-GET request must carry `Origin` equal to the product's public
  origin and a custom header (`X-<Product>-CSRF: 1` or the product's existing name), which a
  cross-site form cannot send. Bearer requests are exempt.
- `next` after sign-in accepts only a same-origin path: starts with `/`, not `//`, no backslash.
- A platform admin is a flag on the user, bootstrapped from one configured email on that
  verified account's first sign-in, never an organization role.
- A Node console (Deploybot) keeps the API's session token in its own `__Host-` cookie and calls
  the API server-side; the browser never calls the API directly.

## 4. Machine tokens and MCP

- A token is a product prefix plus base64url of 32 random bytes (`dd_ing_…`, `skfi_…`). The
  prefix says the product and the kind, so secret scanners can find a leaked one. Store the
  SHA-256 and a short display hint only; show the token once, at creation. Every token has a
  scope, an owner (`created_by`), `last_used_at`, an optional expiry and `revoked_at`. Allow two
  live tokens per binding so callers can rotate without downtime.
- A request with `Authorization: Bearer` is judged on the token alone, never on a cookie.
- **MCP:** the product is its own OAuth 2.1 authorization server for its MCP host: dynamic client
  registration (public clients, fixed redirect URI allowlist), code flow with PKCE S256 and
  `resource` bound to the MCP URL, consent on the console with the user's session (choose an
  organization, then scopes), short access tokens and rotating refresh tokens where reusing a
  spent refresh token revokes the family. An MCP token works only on the MCP endpoint.
- **Console and MCP each cover every operation** (`operation-coverage`). The API refuses to MCP
  sessions only the steps that skill's "Steps only a person takes" lists (a secret, access for
  a machine or the agent itself, money, a delete a typed confirmation cannot cover): there a
  tool returns a console link for the person and another tool reads the outcome. Members and
  settings are tools.

## 5. API shape

- Every route is registered from one table with its auth kind (`public`, `session`, bearer
  kinds, `platform`) and the capability it needs, so a route cannot exist without a policy.
  Tests fail when a write route is `public` or a `session` route has no capability.
- Every handler that takes an `{id}` loads it through one scoped loader that resolves its
  project, then its organization, then checks membership (404 otherwise). No raw store reads in
  handlers.
- JSON in and out, RFC 3339 UTC times, UUID or prefixed string ids. Lists return
  `{"items": […], "next_cursor": …}` with `limit` and `cursor`.
- Errors for new APIs: the HTTP status plus `{"error": "<snake_case_code>"}`, with optional
  extra fields (a `message` for people, the field name for a 400). Clients branch on the code,
  never on the message. An existing contract keeps its own error shape (Deploybot's api-v1
  envelope `{code, msg, payload}` is frozen).
- Version in the path (`/v1`, `/console/v1`); changes within a version are additive only.
- `GET /health` (public, unversioned) answers `{"status": "ok"}` and nothing else.
- Responses on API and auth routes carry `Cache-Control: no-store` (`private, no-store` where a
  CDN sits in front), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
  `X-Frame-Options: DENY`.
- Append-only audit log for sign-in, membership, token, invite and delete actions, including
  refusals. A failed audit write is logged and never fails the request.
- Per-IP rate limits on sign-in, invite accept and token endpoints; trust `X-Forwarded-For`
  only from configured proxy CIDRs.
- Postgres through pgx, numbered migrations, one database role per application at run time (no
  superuser, no DDL from the serving process). Never log secrets, tokens, query strings or bodies.

## 6. Console build

- **SPA in Go** (the default for a new product): `@sveltejs/adapter-static` with
  `fallback: 'index.html'` and `strict: true`, `ssr = false` in the root layout, embedded with
  `//go:embed all:dist`. The Go handler serves `index.html` for route paths only, 404s misses
  under `_app/`, caches `_app/immutable/` for a year and revalidates the rest, and sends
  `frame-ancestors 'none'` as a header. CSP through SvelteKit `kit.csp` in hash mode. The
  mechanics and their traps are in `frontend-engineering` (`sveltekit.md`, "SPA Build Served by
  Another Backend"); read it rather than re-deriving them.
- **Node BFF** (Deploybot only, existing): `@sveltejs/adapter-node`, server loads and form
  actions call the API, private env through `$env/dynamic/private`.
- Gates in every console: `pnpm check` (svelte-check, `--fail-on-warnings`), `pnpm test`
  (`node --test`), `pnpm build`.

## 7. UI and brand theming

The products look like one family and differ only in brand colour and name.

- **The contract between components and brands is the shadcn-svelte role variables**
  (`--background`, `--foreground`, `--card`, `--primary`, `--primary-foreground`, `--secondary`,
  `--muted`, `--accent`, `--destructive`, `--border`, `--input`, `--ring`, `--radius`, `--chart-1`
  to `--chart-5`, `--sidebar-*`), plus the status tones `--success`, `--info`, `--warning` and
  `--destructive`, which carry meaning, never decoration. A component reads only these names,
  through Tailwind (`bg-primary`, `text-muted-foreground`). A brand sets only their values.
- Values live in one place per product (`src/app.css`, or a `tokens.css` it imports). No colour
  literal or inline colour style in a route or a non-`ui/` component; a test greps for them.
  Define, change and contrast-check values with `ui-design-tokens`; every tone passes WCAG AA as
  text on the card and the page background, in both modes.
- **Dark mode:** a three-state switch (system, light, dark; system by default), shown in the
  account menu. It sets `class="dark"` on `<html>` for dark and `color-scheme` to match, so both
  shadcn's `@custom-variant dark (&:is(.dark *))` and `light-dark()` token values follow it.
  Apply the saved choice before first paint (a static script file, not inline, so the CSP needs no
  hash).
- bits-ui 2 marks state as `data-state="open"` and `data-orientation="horizontal"`; declare the
  `data-active`, `data-open`, `data-closed`, `data-horizontal` and `data-vertical` custom variants
  in `app.css` so shadcn's state styles apply.
- UI primitives come from the kit (section 8): do not add one with the shadcn-svelte CLI or edit
  one in the product. A `ui/` primitive still local from before the kit took it gets bug fixes
  only. Icons are `@lucide/svelte` only; toasts are `svelte-sonner` only.
- Build pages from the kit's components, not repeated markup. Deploybot and Defect Drainer
  already have the same set under `src/lib/components/` (`PageHeader`, `DataTable`,
  `SearchField`, `StatusBadge`, `RowAction`, `RowMenu`, `ConfirmAction`, `NotificationsBell`):
  these are lifted into the kit (section 8), never rebuilt in another product.

## 8. Kit first: shared code lives in product-kit

`more-than-code/product-kit` (public, Apache-2.0) holds the code the family shares: the web UI
package, released as `web/vX.Y.Z`, and the Go module, released as `server/vX.Y.Z`. Its work is
tracked in the **Product Kit** Defect Drainer project, not in the products' own projects.

**Shared code**, which a product never writes itself:

- UI primitives and their `cn()` helper (button, input, label, card, badge, alert, table, select
  and the rest of the shadcn set).
- The shell: dialogs, bottom sheets and confirm steps, nav bars and the phone tab bar, the page
  header, data tables with stacked phone rows, search and filter bars, row menus, toasts, empty
  states, the account menu and theme switch, notifications.
- Sign-in, sessions, invites, members and roles, OAuth and the MCP authorization server, machine
  tokens, the route policy table, rate limits, security headers and `/health`.

**Product code**, which stays in the product: its domain pages and API logic, its data and
schema, its copy, and its styling (token values, brand theme, how it composes kit pieces). The
kit ships behaviour and structure; each product owns how it looks.

**The split test.** The lists above are examples; one question decides every other piece: **is
it used, or likely to be used, by more than one product?** Yes: it belongs in the kit. It stays
local only when it belongs to this product alone: its business logic and business-specific
code, and project-only code that is not business logic, such as a non-functional helper or a
call to a service only this product uses. "Likely" means another product has the same feature
or the same-shaped need today, or the code is about the platform rather than the product's
domain (sign-in, HTTP and error plumbing, paging, logging, UI pieces). When unsure, treat it as
shared: file it (step 2 below) and let the kit decide. Product threads and the kit apply this
same test, so they decide the same way.

**Survey before new code.** Before writing new code for a feature (a bug fix inside existing
product code needs no survey):

1. List the pieces the feature needs beyond its business logic.
2. Check the kit's latest release for each.
3. Search the sibling products for each: the products that consume the kit (its README names
   them), with the code host's search across the owner's organization, such as
   `gh api -X GET search/code -f q='<terms> org:<owner>'`, plus any sibling repo you can read.
4. Put the answer in the PR, one line per piece: `piece → kit has it (tag) | sibling has it
   (repo and path) | none → shared or local, and why`.

Then use the kit, file the piece (step 2 below), or write it locally when the split test says
it is this product's own.

**Local copies.** When you work in a product, check it for local copies of kit pieces: run the
kit's guard where the product has one (`checkKitGuard`), and otherwise compare its UI
components and helpers with the kit's exports by name and purpose. Each copy found is drift
(see "Drift"): list it and file a Product Kit item to adopt the kit piece.

When a task needs a shared piece:

1. **Use the kit.** Check its README and latest release. If it has the piece, adopt that tag (a
   console installs the release tarball, `pnpm add https://github.com/more-than-code/product-kit/releases/download/web/vX.Y.Z/more-than-code-product-kit-web-X.Y.Z.tgz`;
   a Go back end requires the `server/vX.Y.Z` module version).
2. **Kit lacks it: file it.** File an item in the Product Kit DD project: what the piece must
   do, which product needs it and for which page, and where it already exists. If a sibling
   product already has it (Deploybot's console, Defect Drainer), the item says "lift it from
   there", with the path; never copy that code into your product, and never write a new one.
3. **Wait or go without.** The product change that needs the piece waits as a draft PR naming
   the kit item, or ships without that piece. No local stand-in, even a temporary one, unless
   the owner says so in their own words for that piece; then mark it with the kit item's id and
   remove it when the tag lands.
4. **Adopt.** When the kit tags the piece, bump the product's kit version and switch to it in
   one PR.

**Frozen code.** Everything the product has adopted from the kit is frozen in the product: never
edit it there, even a one-line fix. A bug or a missing prop is a Product Kit item, and the fix
arrives in a new tag. Each product's `AGENTS.md` lists what it has adopted, so a session knows
what is frozen without reading the kit.

**When you are the kit: evaluating a proposal.** A Product Kit session that picks up a filed
piece decides it in the item's notes, before building:

1. Apply the split test: name the products that use or will likely use the piece, and how.
2. Check the kit for an overlapping piece: extending one beats adding a second.
3. Where a sibling already has it, lift that code and make it general: no product names, brand
   or copy inside; product differences become props or options.
4. Decide: **accept** (build it, tag it, and name the products that should adopt the tag) or
   **product code** (the split test says one product only: say why, and the product writes it
   locally). A product PR waiting on the item learns the answer from the item.

**Reviewing.** A product PR that adds a component, helper or handler from the shared list is
CHANGES NEEDED, whatever its quality, unless the PR quotes the owner's word for that stand-in
and names the kit item: point to the kit item to file. A PR that adds new feature code
without the survey lines is CHANGES NEEDED for the survey only. Product code that only
composes kit pieces is fine.

## Drift

When you find this product different from the rules above, do not align it silently. In your
reply or PR, list each difference as `rule → this product → the change it would take`, say
whether the change touches a public contract (then it is Tier 3 and needs the owner's approval
first), and propose it as a follow-up. Fix it in the same change only when the task is already
touching that code and the fix is local.

Shared code a product wrote before the kit covered it (a local sheet, a token helper) is drift
too: list it, and file a Product Kit item to lift it into the kit rather than polishing the
local copy.
