---
name: go-engineering
description: >
  Go gates, tests, errors, context and module hygiene that agents get wrong in Go repositories:
  a clean gofmt, go vet, race tests with -count=1, table tests with t.TempDir and t.Setenv,
  database tests that skip count as not run, error wrapping with %w and errors.Is/As, no
  panics across packages, context and goroutine leaks, handlers that do not leak internal
  errors, GOWORK=off for pinned modules, CGO_ENABLED=0 builds, and keeping go.mod out of a fix.
  Activate when writing, reviewing or fixing Go code, a Go test, a go.mod or go.sum change, or
  a CI job that runs Go, even when the task does not say "Go". Not for the conventions shared
  by the owner's product family (pinned versions, API shape, auth, kit code:
  product-family-stack), or for general test strategy (testing-strategy).
---

# Go engineering

Write ordinary, idiomatic Go for the version on the `go` line of `go.mod`. The repository's own
gates (its AGENTS.md or CI) win: run those exactly. The commands below are what most Go repos
gate on; use them where the repo names none, and never invent repo-specific ones.

## Gates

- `gofmt -l .` must print nothing. It exits 0 either way: read the output. Format
  only the files you touched (`gofmt -w <files>`), never the whole tree.
- `go vet ./...` must be clean.
- `go test -race -count=1 ./...`. `-count=1` defeats the test cache, so a cached pass is never
  reported as a run. `-race` needs cgo: never combine it with `CGO_ENABLED=0`.
- `CGO_ENABLED=0 go build ./...` (or the repo's `./cmd/...` target) when the repo ships static
  binaries: a cgo-only import fails here and nowhere else.
- When `go.mod` pins a module that a `go.work` above the repo would replace with a local
  checkout, run every gate with `GOWORK=off`, as CI does. Otherwise you test code CI never sees.

## Skipped is not passed

Tests that need a database or service usually `t.Skip` when an env var is unset, and the
package still prints `ok`. Run with `-v` (or `-json`) and count `--- SKIP` lines. Report each
skipped suite as `not run: <reason>` with the variable that would run it. A repo that says its
database tests must not skip means the gate failed, not passed, when they did.

## Tests

- Table tests: a slice of cases with a `name`, each run in `t.Run(tc.name, …)`. Add a case
  rather than a new test function for a new input.
- No global state: `t.TempDir()` for files, `t.Setenv` for environment (it restores the value;
  it panics under `t.Parallel`, so a test that sets env is not parallel), `t.Cleanup` for
  teardown, `t.Context()` (Go 1.24+) for a context cancelled at test end.
- `t.Helper()` in assertion helpers. `t.Fatalf` only from the test goroutine; from other
  goroutines send the error back on a channel.
- No `time.Sleep` to wait for something: use a channel, a `sync.WaitGroup`, or
  `testing/synctest` (Go 1.25+) for timers.
- Use the assertion library the repo already has; do not add `testify` or `go-cmp` to a repo
  that compares with plain `if` and `reflect.DeepEqual`.

## Errors

- Wrap with context and `%w`: `fmt.Errorf("load config %s: %w", path, err)`. `%v` breaks
  `errors.Is` and `errors.As` for every caller above.
- Compare with `errors.Is(err, ErrX)`, never `==` or string matching. `errors.As` takes a
  pointer to the target type (`var pe *fs.PathError; errors.As(err, &pe)`).
- Handle an error once: return it or log it, not both.
- Do not panic across a package boundary. Return an error; panic only for programmer errors
  that cannot happen (an invariant), and `recover` only at a goroutine or request boundary.
  `net/http` recovers handler panics, but a panic in a goroutine you started kills the process.

## HTTP handlers

- Never write `err.Error()`, a stack, a SQL message or a file path to the response. Log the
  detail with `slog` (request id, the error) and answer with a stable code and a generic message
  in the repo's error shape.
- `return` after writing an error: a second `WriteHeader` is a bug `go vet` does not catch.
- Use `r.Context()` for everything the request does downstream.

## Context and goroutines

- `ctx context.Context` is the first parameter of anything that does I/O or blocks. Pass the
  caller's; do not store it in a struct or start from `context.Background()` mid-call.
- Every goroutine needs a way to stop: a cancelled context, a closed channel or a done signal,
  and someone who waits for it. A send on an unbuffered channel nobody reads leaks forever.
- `defer cancel()` right after `context.WithTimeout` or `WithCancel`; `go vet` flags a lost one.

## Things not to "fix"

- Loop-variable capture: since Go 1.22 each iteration has its own variable (when `go.mod` says
  1.22 or later). Do not add `tc := tc` or `i := i`, and remove none from code you are not
  changing.
- Newer language and library features (`min`/`max`, range over int, `slices`, `maps`, iterators)
  are fine only up to the `go` version in `go.mod`.

## go.mod

Keep `go.mod` and `go.sum` out of a fix unless the task is a dependency change or the fix truly
needs a new module. No `go get -u`, no bump of the `go` or `toolchain` line, and no repo-wide
`go mod tidy` as a side effect: each one changes what every package builds against. When you do
add a module, prefer the standard library first, pin it, and name it in the PR.
