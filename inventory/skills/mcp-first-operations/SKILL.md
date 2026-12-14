---
name: mcp-first-operations
description: >
  Make sure an agent can do every operation of a product through its MCP tools, with a person
  acting only where a person must approve, through a link a tool returns. Both modes fill one
  operation table: per operation and waiting state, the tool that does it, the tool that reads
  it back, the human step, the outside step and its check, the filed gap. Design mode: ship the
  tool in the same PR or file the gap. Review mode: rebuild the table from routes and tools; a
  row with no tool and no filed item is CHANGES NEEDED. Activate when a feature, route, console
  page, form or setup flow adds or changes an operation in a product with an MCP server, when
  reviewing one, when an agent had to fall back to a browser or console, or when asked if a
  product is agent-ready, even if nobody says MCP. Not for which features users expect
  (product-completeness), MCP auth plumbing (product-family-stack) or contract changes
  (contract-change).
---

# MCP-first operations

**The rule.** An agent can finish every operation of the product through its MCP tools. A person
acts only where a person must approve (the list below), through a deep link that a tool returns,
and a tool then reads what the person did. An operation the tools cannot finish is a gap, filed
in that product's tracker, never left for a browser to fill.

Why it exists: gaps are found after the fact, when an agent gets stuck halfway through a real
job. One dated observation, one product (check your own): 2026-12-14, an ops product could create
routes over MCP, but adding the domain under them and reading its pending DNS verification record
were console only, so an agent finished the job by driving a browser through the console and the
DNS provider. A table filled in at design time shows that gap before anyone ships it.

| You are | Use |
|---|---|
| Specifying or building a feature, route, page, form or flow | **Design mode** |
| Reviewing a PR, or checking a whole product once | **Review mode** |

## The operation table

Both modes produce the same table. One row per operation: an object and a verb (create a
domain, verify a domain, rotate a token, invite a member). **Waiting states are rows too**: a
pending verification, a request the person has not answered, a job still running. They are where
an agent gets stuck, because the next step needs a value only the waiting state holds.

| Operation | Do | Read back | Human step | Outside step | Gap |
|---|---|---|---|---|---|
| object + verb, or "waiting: ..." | the tool, or "human step" | the tool, and the in-between values it returns | why a person, the request tool, the tool that reads the outcome | the values the tool returns, the tool that checks them | tracker id, or none |

- **Do**: the MCP tool that performs it. "Human step" only for a reason from the list below.
- **Read back**: the tool that returns the result *and every value the next step needs*: the
  pending record to publish, a request's status, a job's progress, the id the next call takes. A
  create tool with no way to read the thing back is half a row.
- **Human step**: a `request_*` style tool that changes nothing, returns a deep link to the exact
  console form with its fields filled in, and an id; and a tool that reads the outcome by that id
  (pending, done, declined, expired). A link with no read-back leaves the agent guessing.
- **Outside step** (DNS, a cloud provider, a code host, a payment provider): the tool returns the
  exact values to set (record type, name, value, TTL), and a tool checks that they took effect.
  The agent may then set them with that provider's own tools, or hand them to the person.
- **Gap**: the id of the item filed in this product's tracker, or `none`. A gap row may ship; an
  unfiled one may not.

Keep the table in the spec or PR while you work, and keep the product's full table in the repo's
MCP doc, next to its tool list, so the next change edits rows instead of rebuilding it.

## Steps only a person takes

This is the one list; other skills point here. A step is a human step only when one of these is
true, and the product names which one in the row:

1. **Secret.** A value would pass through the chat or the agent's context: a password, an API
   key, a secret env value, a private key, a registry or provider login. The person enters it on
   the linked page; no tool ever returns it.
2. **Access for a machine or the agent itself.** The step widens what the agent's own grant can
   reach, or lets a new machine or outside account in: approving a host, creating a token,
   connecting a registry or code host, raising the caller's own role. Inviting a person is not
   this: it can be a tool, because it takes effect only when that person accepts, signed in, and
   no role can exceed the caller's own.
3. **Money.** A plan, a purchase, a paid resource, a payment method.
4. **Cannot be undone, beyond what a typed confirmation covers.** Most deletes are tools that
   take the exact name to confirm, after the person's word in the chat. A link is for the few
   where that is not enough, such as deleting a whole organization or data with no backup.

Everything else is a tool, including settings, members, routes, domains and alerts. A step that
needs a person for a reason not on this list is a gap in the design, not a human step.

## Design mode

1. List every operation the change adds or changes, from the user's side (each form, button,
   route and background job), and every waiting state between them.
2. Fill one row each. Name the tool by what it does, in the product's tool naming.
3. Each row with no tool: build the tool in the same PR as the UI and API, or file the gap in the
   product's tracker and name its id in the row and in the PR. Never ship a console-only step
   unfiled.
4. Put the table in the spec or PR description, and update the repo's MCP doc.
5. If the repo has a parity test (every console route maps to a tool or a written exception, and
   the test fails on an unmapped route), extend it with the new routes. If it has none, propose
   one in the PR.

## Review mode

Rebuild the table yourself, **from the code, not from the PR text**: the route table (API and
console routes, form actions, background jobs that change state) and the MCP tool list. The PR's
own table is a claim to check against yours.

Per row, it is **CHANGES NEEDED** when there is no tool and no filed gap; a create with no read
back of the values the next step needs; a human step for a reason not on the list; a human step
with no read-back tool; an outside step whose tool does not return the exact values or has no
check; or a tool or link that returns a secret.

For a whole product (an audit, not a PR): build the full table, file each gap in the product's
tracker with the row, and build nothing in the same pass.

## Output

The table, then the findings, each as `row → what is missing → the tool to add or the item to
file`, then one verdict line: `MCP-first: PASS` or `MCP-first: CHANGES NEEDED (<n> rows)`. In a
review, these findings join the review's own verdict at the severity the review rubric gives.
