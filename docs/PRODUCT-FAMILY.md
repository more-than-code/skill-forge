# Product family: one stack, shared code later

Status: stage 1 built (the `product-family-stack` skill); stages 2 and 3 started in `more-than-code/product-kit` (web UI package and Go module, first adopted by SKF Cloud on 2026-12-06). Kit first since 2026-12-06 (below). Licence and roles decided (below).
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

## Kit first (Joe, 2026-12-06)

Shared code is built in the kit before any product needs a second copy, not extracted after two
products converge:

- A product never writes shared shell, UI or auth code itself (the list is in the skill's
  section 8). It files the piece in the **Product Kit** Defect Drainer project, the kit builds it,
  and the product adopts the tag (`web/vX.Y.Z` release tarball, `server/vX.Y.Z` Go module).
- Code a sibling product already has is lifted into the kit from there, never copied or rebuilt.
- Code a product has adopted from the kit is frozen in that product; each product's `AGENTS.md`
  lists it. Fixes go to the kit.
- Until the tag ships, the product's change waits as a draft PR naming the kit item, or ships
  without the piece. A temporary local copy needs the owner's word for that piece.
- Each product owns its styling: token values, theme and how it composes kit pieces.

The rule is in `product-family-stack` (the how), in each product repo's `AGENTS.md` (always
loaded there) and in the core workflow rules (always loaded everywhere, for any repo whose
instructions name a shared kit).

The "Trigger" lines in stages 2 and 3 below are the 2026-12-01 plan, superseded by kit first.

## Stage 2: shared UI package (proposed; public, Apache-2.0)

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

## Decided: licence and visibility (Joe, 2026-12-01)

Deploybot (`bot-control-plane`) is public and AGPL-3.0-only, and Defect Drainer is
AGPL-3.0-only too, so a private shared package would break Deploybot's public builds and its
source offer to network users. Both shared packages will be **public, under Apache-2.0**, in a
`more-than-code` repo when stage 2 starts. Apache-2.0 code can be used from AGPL code (not the
other way round), so every product stays compatible. Secrets, internal host names and product
logic never go into the shared packages.

## Decided: organization roles (Joe, 2026-12-01)

All three products use organization roles `owner` > `admin` > `member`, plus project-only
access, as the skill's section 2 says. SKF Cloud aligns to this in skill-forge-platform PR #13
(it first proposed owner/member plus maintainer/viewer).

## Adoption

Each product's own Project declares the skill and works through the differences its steward
or agent reports; this Project never edits those repos. The first adoption notes, with the
differences found on 2026-12-01, are in skill-forge PR "Add the product-family-stack skill".
