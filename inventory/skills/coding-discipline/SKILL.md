---
name: coding-discipline
description: >
  Load before the first edit of any code change, and again when a bug survives its first
  explanation. Adds what the workflow rules leave out: surfacing assumptions and
  interpretations before coding, turning a vague ask into a check you can run, verifying
  step by step, and diagnosing a runtime failure by making it report itself instead of
  re-reading the source. Worked before/after examples in EXAMPLES.md. Derived from Andrej
  Karpathy's observations on LLM coding failure modes. Git, commit and docs-with-code
  procedure live in the workflow rules, not here.
---

# Coding Discipline

Guardrails for the ways an agent's code goes wrong while still compiling: it assumes too
much, changes more than asked, or explains a failure it never observed. The workflow rules
already require tracing every changed line to the request, matching conventions, cleaning
up only your own orphans, docs with code, and the git and commit procedure; this skill does
not repeat them. Worked examples for every pattern below are in `EXAMPLES.md` beside this
file.

**Tradeoff:** this biases toward caution over speed. For a typo or an obvious one-liner, use
judgment.

## Before writing code

- [ ] Assumptions stated: anything you would otherwise guess (scope, format, fields,
      volume, who calls it) is written down or asked.
- [ ] More than one reading of the request? Present the readings and ask; don't pick silently.
- [ ] Simplest approach named; say so if a simpler way than the one asked for exists.
- [ ] Success is a check you can run, not "make it work" (see Goal transformation).

## Patterns

### Assumption surfacing

```
Before implementing, I need to clarify:

1. **Scope**: [what's unclear about scope]
2. **Format**: [what's unclear about approach]
3. **Constraints**: [what's unclear about boundaries]

Simplest approach: [your recommendation]
```

Only when no one can answer in time (an unattended run, or instructions that say to proceed),
act on the likeliest reading and state it where the owner will see it.

### Goal transformation

| Instead of... | Transform to... |
|--------------|-----------------|
| "Add validation" | "Write tests for invalid inputs, then make them pass" |
| "Fix the bug" | "Write a test that reproduces it, then make it pass" |
| "Refactor X" | "Ensure tests pass before and after" |
| "Make it faster" | "Measure current perf, set target, verify after change" |

### Incremental verification

```
1. [Step] -> verify: [check]
2. [Step] -> verify: [check]
3. [Step] -> verify: [check]
```

Each step is independently verifiable. Don't batch all verification to the end.

### Diagnosis from evidence

A failure you cannot observe is not diagnosed by reading the code again. The first
explanation drawn from source is a hypothesis. The second, drawn from the same source, is
usually another hypothesis rather than a correction: source reading pattern-matches into a
plausible story, and it will produce a fresh story every pass.

**The trigger is one wrong explanation, not four.** When a runtime symptom outlives your
first theory, stop reading and make the failure describe itself:

```
1. Name every branch that could produce the symptom
2. Make each one say so - log which test rejected the input, and the values it computed
3. Run it; read which branch actually fired
4. Fix that cause, and delete the instrumentation in the same change
```

Passing types and passing unit tests are not evidence that a wired path works: a transport
can hold its own green tests while the path through it is broken end to end. Ask what was
actually observed, not what compiles.

When the behavior is only reachable somewhere you cannot run it (behind a login, on another
machine, in someone else's browser), say so on the **first** failure and ask for the
observation. Turns spent theorizing about state you cannot reach are turns spent producing
confident wrong answers.

Observed 2026-09-02: four successive rounds of source reading produced four confident and
incorrect causes for one UI defect; roughly twenty lines of branch logging identified it on
the next round.

## Anti-patterns

- **Speculative diagnosis:** explaining a runtime failure from source, repeatedly, without
  observing it. Instrument after the first wrong answer.
- **Hidden assumptions:** "add a feature to export user data" → JSON and CSV to local files
  with hardcoded fields. Ask about scope, format, fields and volume first.
- **Drive-by changes:** while fixing an empty-email crash, also adding username validation,
  docstrings and new comments. Fix the empty-email lines; mention the rest separately.
- **Style drift:** while adding logging, also switching quote style and adding type hints.
  Add only the logging, in the surrounding style.

Artifact-level anti-patterns (over-abstraction, speculative features, over-parameterization)
are owned by `code-quality`.

## Verification

- [ ] Each assumption you acted on is stated in the reply or the PR.
- [ ] Each owning doc re-read against the final behaviour before claiming done, not only the
      ones edited early on.
- [ ] Complexity check: would a senior engineer call this overcomplicated?
- [ ] Runtime claims rest on something observed (a log, a run, a report), not on source
      reading.
