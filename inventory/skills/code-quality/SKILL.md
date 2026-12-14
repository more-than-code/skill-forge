---
name: code-quality
description: >
  Load while writing more than a few lines of code, and in the code-quality and refactoring
  review lenses. Measurable checks the workflow rules leave out: function size, nesting,
  parameter count and boolean flags, when to extract a helper (the third occurrence),
  naming, comments that say why, error handling with no silent failure, and deterministic
  output (content-derived ids, merges in source order). Owns artifact-level simplicity
  (premature abstraction, speculative features); change scope belongs to coding-discipline.
---

# Code Quality & Refactoring

Optimize for code a human can read, trace and change safely without reconstructing hidden
context. The workflow rules already ask for plain control flow, the minimum code that solves
the request and nothing speculative; this skill turns that into checks.

## Checklist

### Design
- [ ] Single responsibility: each function or type does one thing
- [ ] Clear interfaces: the public API is obvious, internals hidden
- [ ] No circular dependencies
- [ ] Error handling complete: no swallowed errors, no silent failures, and no handling for
      cases that cannot happen
- [ ] Names say what, not how

### Size and shape (guidelines)
- [ ] Functions under about 30 lines; at most 3 levels of nesting
- [ ] At most 4 parameters; no boolean flag that switches behaviour (split the function)
- [ ] Cyclomatic complexity under about 10
- [ ] Abstractions justified by a repeated need, not by possible future use: no class
      hierarchies, factories or config options for a single case

### Duplication
- [ ] The same logic does not appear in 3 or more places
- [ ] No copy-paste with small variations

### Readability
- [ ] Comments explain *why*, never *what*
- [ ] No magic numbers or strings: named constants
- [ ] Control flow traceable end to end; indirection limited and justified

## Gotchas

- Extracting a helper after seeing it twice is premature: wait for the third occurrence,
  which shows the real abstraction.
- Boolean parameters (`process(data, verbose=True)`) almost always mean the function does
  two things.
- "Self-documenting code" doesn't excuse a missing *why* on business rules: `if balance < 0`
  is clear; *why* a negative balance is allowed is not.
- Work run in parallel and merged in completion order gives non-deterministic output.

## Patterns

### Output determinism
When the same inputs must give the same outputs:
- Content-derived identifiers over random ids
- Preserve source order; don't sort for convenience
- Parallelize work, but merge results in source order, not completion order

## Anti-patterns

- **Premature abstraction**: extracting before the third occurrence.
- **Over-parameterization**: `merge`, `validate`, `notify` flags on a function when only the
  core operation was asked for.
- **Speculative features**: caching, event systems or plugin points for single-use code.
- **Clever code**: if it needs a comment to say *what* it does, rewrite it.
- **Spaghetti wiring**: logic spread across too many helpers, flags, callbacks or layers to
  follow safely.
- **Non-deterministic output**: random ids, completion-order merges or unstable sorts that
  make runs impossible to diff.

Change-scope anti-patterns (drive-by refactoring, style drift) are owned by
`coding-discipline`.
