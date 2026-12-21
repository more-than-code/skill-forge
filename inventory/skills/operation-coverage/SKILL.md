---
name: operation-coverage
description: >
  Make sure every operation of a product can be done in its console, through its MCP tools and,
  if it has one, by its in-app agent, so neither a person nor an agent gets stuck. One operation
  list, three parts: Console (a page or form that shows every value the next step needs), MCP (a
  tool, a read-back, a console link only where a person must act) and in-app agent (the same
  operations as MCP, or a written reason), plus one approval gate per write that needs one.
  Design mode ships every path in the same PR or files the gap; Review mode rebuilds the lists
  from code. Activate when a feature, route, page, form, setup flow, MCP tool or in-app agent
  tool adds or changes an operation, when reviewing one, when a person or agent had to use
  another path or a browser to finish a job, or when asked if a product is agent-ready or
  console-complete. Not for which features users expect (product-completeness), mirrored
  clients (product-parity), MCP auth plumbing (product-family-stack) or contract changes
  (contract-change).
---

# Operation coverage

**The rule.** Every operation of the product can be finished on every path the product has:

- **Console**: a person can do it on a page or form, and the page shows every value the next
  step needs.
- **MCP**: an agent can do it with tools, and read back the result. A person acts only on
  the steps only a person takes (the list below), through a deep link a tool returns, and a tool
  then reads what the person did; or approves a write the product says needs it. No browser
  automation stands in for a missing tool.
- **In-app agent**, only if the product has one: the assistant inside the product can do what an
  outside agent can do over MCP, and the reverse, or the list says why not.

An operation missing from a path is a gap, filed in that product's tracker.

Why it exists: products grow one path faster than the other, and the gap is found only when
someone gets stuck halfway through a real job. One dated observation, one product (check your
own): 2026-12-14, an ops product could create routes over MCP, but adding the domain under them
and reading its pending DNS verification record were console only, so an agent drove a browser
through the console and the DNS provider. The reverse happens too: values and actions that only
a tool exposes leave the person with no page to use. The two agent paths drift apart as well:
2026-12-21, an audit of one product found five gaps, each something an outside agent could do over
MCP and the product's own chat agent could not. A list filled in at design time shows all of these
before anyone ships them.

| You are | Use | Run |
|---|---|---|
| Specifying or building a feature, route, page, form, flow or tool | **Design mode** | every part |
| Reviewing a PR, or checking a whole product once | **Review mode** | every part |

A task that touches only one path still runs every part: that is how the missing side shows up.

## The operation list

One row per operation: an object and a verb (create a domain, verify a domain, rotate a token,
invite a member). **Waiting states are rows too**: a pending verification, a request nobody has
answered, a job still running. They are where people and agents get stuck, because the next
step needs a value only the waiting state holds.

| Operation | Console: do | Console: shows | MCP: do | MCP: read back | In-app agent: do | In-app agent: read back | Human step | Approval | Outside step | Gap |
|---|---|---|---|---|---|---|---|---|---|---|
| object + verb, or "waiting: ..." | page or form | the result and in-between values | tool, or "human step" | tool and the values it returns | tool, "human step", or "left out: reason" | tool and the values it returns | reason, request tool, outcome tool | "none", or the gate on each agent path | values to set, check on each path | tracker id(s), or none |

**No in-app agent?** Write `In-app agent: none` once above the table, drop its two columns and
skip that part. An in-app agent is an assistant inside the product that acts on the product's
data through tools; a chat or a "write this for me" button with no tools is not one.

Keep the list in the spec or PR while you work, and the product's full list in the repo's docs
next to the tool list and the route table, so the next change edits rows instead of rebuilding.

## Console part

For each row:

- **Do**: a page, form or button that performs it, reachable from the navigation, not only by
  a URL a tool returns.
- **Shows**: the page shows the result and every in-between value the next step needs (the
  pending record to publish, a request's status, a job's progress), and its state changes
  without the person guessing when.
- **Outside step**: the page shows the exact values to set elsewhere and whether they took
  effect.
- An operation only a tool can do, or a value only a tool returns, is a console gap.

## MCP part

For each row:

- **Do**: the tool that performs it. "Human step" only for a reason from the list below.
- **Read back**: the tool that returns the result *and every value the next step needs*. A
  create tool with no way to read the thing back is half a row.
- **Human step**: a `request_*` style tool that changes nothing, returns a deep link to the exact
  console form with its fields filled in, and an id; and a tool that reads the outcome by that id
  (pending, done, declined, expired). A link with no read-back leaves the agent guessing.
- **Outside step** (DNS, a cloud provider, a code host, a payment provider): the tool returns the
  exact values to set (record type, name, value, TTL), and a tool checks that they took effect.
- An operation only the console can do, for a reason not on the list, is an MCP gap.

## In-app agent part

Skip it when the list says `In-app agent: none`. Otherwise, for each row:

- **Do**: the agent tool that performs it, matching the MCP tool on the same row. Match by what
  the operation does, not by tool name. An action tied to the open page ("rewrite the selected
  paragraph") belongs to the row of the operation it performs ("edit a document").
- **Read back**: the agent gets the result and every value the next step needs, as over MCP.
- **Human step**: the same steps as over MCP, for the same reasons. The agent sends the person to
  the form and reads the outcome; a secret never goes through its chat.
- **Left out on purpose**: a difference the product chose has its reason in the cell, such as
  "left out: this agent works only on the open document". "Not built yet" is a gap, not a reason.
  A reason excuses only the in-app agent's cell: a missing MCP tool is excused only by the
  human-step list below.
- An operation only this agent can do is an MCP gap. One only MCP can do, with no reason in the
  cell, is an in-app agent gap.

## Steps only a person takes

This is the one list; other skills point here. On either agent path a step is a human
step only when one of these is true, and the row names which:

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

Everything else is a tool, including settings, members, routes, domains and alerts.

## Writes a person approves

This is not a human step: the agent does the write, and it takes effect only once the person says
yes. **The product decides which writes need it**, and "none" is a valid answer; this skill
checks only that the decision holds:

- **Exactly one gate per write.** With none, a change lands that nobody saw. With two, the person
  is asked twice for one change and learns to tap through.
- **The same on both agent paths.** A write that needs approval from the in-app agent needs it
  over MCP too, and the reverse. Otherwise the ungated path is the way around the other. The two
  gates may look different.
- **The agent cannot pass it or turn it off.** An agent reporting "the user approved" is not
  approval, and neither is an exact name it typed itself: that guards against the wrong target.

How to build the gate is the product's choice; name it in the Approval column.

## Design mode

1. List every operation the change adds or changes (each form, button, route, tool and
   background job) and every waiting state between them.
2. Fill one row each, every part, and decide with the owner which new writes need approval.
3. Each empty cell: build that path in the same PR, or file the gap in the product's tracker and
   name its id in the row and the PR. Never ship an operation with a missing path unfiled.
4. Put the list in the spec or PR description, and update the repo's copy.
5. If the repo has a parity test (every console route maps to a tool or a written exception,
   and the test fails on an unmapped one), extend it with the new routes and tools, the
   in-app agent's included. If it has none, propose one in the PR.

## Review mode

Rebuild the lists yourself, **from the code, not the PR text**: the console list from the
console's routes, pages and form actions; the MCP list from the tool list; the in-app agent list
from the tools its code registers (none registered confirms `In-app agent: none`); plus the API
routes and background jobs that change state. Then match them by operation. The PR's own list is a
claim to check against yours.

**CHANGES NEEDED** when a row has:

- **Any path:** an operation missing from the console, MCP or an existing in-app agent, with no
  filed gap and, for the in-app agent, no written reason.
- **Console:** no reachable page; a waiting state whose values the page does not show; an
  outside step with no values or check on screen.
- **MCP:** a create with no read-back of what the next step needs; a human step for a reason not
  on the list, or with no outcome tool; an outside step whose tool returns no exact values or
  has no check; a tool or link that returns a secret.
- **In-app agent:** no read-back of what the next step needs; a secret asked for in its chat; a
  "left out" reason that only says it is not built.
- **Approval:** a write the product says needs approval that has no gate or two on an agent path,
  or a gate the agent can pass or turn off. A filed gap excuses this only for a write that
  already ran that way before the change.

For a whole product (an audit, not a PR): build all the lists, file each gap in the product's
tracker with its row, and build nothing in the same pass.

## Output

The list, then the findings, each as `row → path → what is missing → what to build or the item
to file`, then one verdict line: `Operation coverage: PASS` or `Operation coverage: CHANGES
NEEDED (console <n>, MCP <n>, in-app agent <n or none>, approval <n>)`. In a review, these findings
join the review's own verdict at the severity the review rubric gives.
