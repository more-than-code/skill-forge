# Product family: one stack, shared code later

Status: stage 1 built (the `product-family-stack` skill); stages 2 and 3 proposed, not started.
Owner decision 2026-12-01: standardize SKF Cloud, Deploybot and Defect Drainer in stages.

## Why

The three products already run the same stack: Go back ends, SvelteKit 2 and Svelte 5 consoles
with Tailwind 4, shadcn-svelte on bits-ui, lucide and svelte-sonner. An agent writes standard
code faster from its own knowledge than by reading a sibling repo, so the family needs only a
short list of what must match (stage 1), and shared code only where code is already the same
(stages 2 and 3).

## Stage 1: the conventions skill (built)

`inventory/skills/product-family-stack/` holds the rules that must match: pinned versions,
organization → project → repo and roles, sign-in and sessions, machine and MCP tokens, API
shape, console build and the per-brand theme contract. Each product repo declares it in its
`skill-forge.json`. Where a product differs today, the skill says to report the difference
rather than change a shipped contract; each product's own Project decides what to align.

## Stage 2: shared UI package (proposed)

- **What:** the shadcn-svelte components as the family uses them, one Tailwind preset per brand
  (the role variables from the skill's section 7), the shell components that are already the
  same in Deploybot and Defect Drainer (`PageHeader`, `DataTable`, `SearchField`, `StatusBadge`,
  `RowAction`, `RowMenu`, `ConfirmAction`, `NotificationsBell`), the theme switch, and the
  sign-in, invite and OAuth consent pages.
- **How it is consumed (recommended):** as a shadcn-svelte registry, so the CLI copies
  components into each console like upstream shadcn components and an update is a reviewable
  diff; the brand presets and the theme script as a small versioned package.
- **Trigger:** a component moves in only once it is identical, or one prop away, in two or more
  consoles. Deploybot's console is a Node server and the others are SPAs, so server loads and
  form actions stay out of the package: components take data and callbacks as props.

## Stage 3: shared Go module (proposed)

- **What:** auth (OAuth and OIDC code flow with PKCE, the signed state cookie, the `next`
  guard), sessions (opaque token, hashed, absolute and idle expiry), organization membership and
  the role checks with their 404 or 403 rule, token minting and hashing, the route policy table,
  per-IP limits with trusted proxies, security headers and `/health`.
- **Trigger:** the same: only code that is already identical in two or more products, after
  stage 1 has made them converge. Each product keeps its own store: the module takes
  interfaces, not a schema.
- **Order:** sessions and tokens first (smallest, most alike), then the route table and
  membership checks, then the sign-in flows.

## Open question for the owner: licence and visibility

Deploybot (`bot-control-plane`) is public and AGPL-3.0-only, and Defect Drainer is
AGPL-3.0-only too. A private shared package would break Deploybot's public builds and its
source offer to network users. Recommendation: publish both shared packages publicly under
Apache-2.0 in one `more-than-code` repo, which every product can use whatever its own licence.
Until that is decided, stages 2 and 3 do not start.

## Adoption

Each product's own Project declares the skill and works through the differences its steward
or agent reports; this Project never edits those repos. The first adoption notes, with the
differences found on 2026-12-01, are in skill-forge PR "Add the product-family-stack skill".
