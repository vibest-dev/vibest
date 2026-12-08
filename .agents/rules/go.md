# Go CLI and Boundary

1. **Layout**: one Go module at the repository root ([go.mod](../../go.mod), module `github.com/vibest-dev/vibest`), its toolchain pinned by go.mod's `toolchain` line and [mise.toml](../../mise.toml) (equal, checked by `e2e/test/turbo.test.ts`). The Go code lives in `go/`, a pnpm workspace package (`@vibest/go`) only so that turbo runs its `lint` and `test`; `skills/skills.go` embeds the skills.
2. **TypeScript vs. Go Boundary**: Core, the `vibestd` server (`libexec/vibestd` built from `packages/cli/src/main.ts`), protocol/schema definitions, and plugins stay in Effect TypeScript. `bin/vibest` (`go/cmd/vibest`) is the whole CLI in Go (commands, help, completions, `onboard`, `doctor`, `update`, `harness hook`, `connect`, and `server` lifecycle), talking to `vibestd` over `vibest.sock`, starting `libexec/vibestd` (no arguments) in the background, and `exec`ing it for the hidden `server --foreground` through which a vibest starts another install's vibestd ([protocol-versioning.md](protocol-versioning.md) 4).
3. **Package Discipline**:
   - Standard library only, except `github.com/spf13/cobra` (with `spf13/pflag`) for the command line in `go/cli`; another third-party module needs a reason no few lines of standard library answer.
   - `go/sock` is the one common package at the bottom. The feature packages (`go/api`, `go/connect`, `go/hook`, `go/update`) import only it and the standard library, never each other; only `go/cli` imports the feature packages, and `go/cmd/vibest` only `go/cli`. `go/internal/testkit` is imported by tests only.
   - The protocol client is generated from the contract: `packages/protocol/script/gen-go.ts` writes `go/api/types.gen.go` and `go/cli/endpoints.gen.go` (`pnpm --filter @vibest/protocol contract`; the contract test fails when they are stale). Never hand-edit them.
   - `go/sock/protocol.gen.go` is generated from `packages/schema/src/version.ts` by the same contract script. JSON the CLI prints is `encoding/json` with HTML escaping off; an object keeps the server's key order and a number its text. Express intent through clear names and small functions rather than code comments (see [no-comments.md](no-comments.md)).
   - Builds are static (`CGO_ENABLED=0`, `-trimpath`, no build id) through `packages/cli/script/build.ts`, so every host builds all six targets to the same bytes.
4. **Verification**: every Go change passes `pnpm exec turbo run lint test --filter=@vibest/go` (gofmt, go vet, go test); CI runs them in the `check` job with the rest of `pnpm lint` and `pnpm test`.

Status: in force.
