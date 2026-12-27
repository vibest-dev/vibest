# Client state fixtures

The web client and herdr-app read vibestd through `@vibest/state`; the desktop client reads it through its Rust port,
`packages/desktop/crates/state`. Shared fixtures in `packages/state/fixtures/*.json` keep both computing the same
thing.

- **What a fixture holds.** A `description`, a sequence of wire `steps` (an `environment.list` inventory, an
  `event.subscribe` event with the `now` it arrives at, or a list read for the environment whose `server.connected`
  asked for it), each project's `issues` and `attention` reads by environment id, and `expect`: what a client shows
  for the state the steps leave. Steps apply as `LiveStore` applies them: events in `ListOrder` order, held while a
  list read is out and applied after it. The desktop client also applies them when they arrive, which leaves the same
  state. `expect` holds the sidebar groups (key, label, mark, each member's status and status label, tops, sessions),
  each project's agent cards and Overview focus (composed as the web's `useProjectData`), the open attention in order
  across projects and machines, each environment's harness list, the turn replies and the connection note.
- **Where scenarios live.** `packages/state/script/scenarios.ts` builds every step from schema-checked wire values
  (excess properties refused, as the Rust types refuse them) and computes `expect` with the TypeScript code.
  `pnpm --filter @vibest/state fixtures` rewrites the files.
- **What a logic fixture holds.** `packages/state/fixtures/logic/<module>.json` is a list of cases for the functions of
  one module: the `rule` a person sees, the function it asks (`call`), its `input` and the `answer` the TypeScript code
  gives. An input that needs sessions or project groups names a scenario above (`scenario`) and means the state its
  steps leave, with the terminal of every session that runs in hc open (`placed`); an answer names a session by its
  key. The cases are in `packages/state/script/logic/<module>.ts`, written and checked by the same script and test.
  Add a case when a rule a person sees has none, not for every branch.
- **What fails.** `packages/state/test/fixtures.test.ts` fails when a committed fixture differs from what the TypeScript
  code computes, so a behaviour change rewrites the fixture in the same change. `cargo test` in `packages/desktop` (the
  `desktop` job of `ci.yml`) fails when the Rust port computes anything else, so the port changes in the same
  change too. A logic module's cases are played by `crates/state/tests/logic/<module>.rs`. What only herdr-app does is
  left out there: its spaces, and `issues`, since the desktop client has a page of its own, with
  `crates/state/tests/issues.rs`.
- **What stays in vitest.** Fixtures cover projections a person sees. Tests of single functions (`groupKey`,
  `mainSession`, `agentTree`, `extraLinks`, `mergeIssues`), of herdr-app's published view and of properties
  checked over many inputs stay in `packages/state/test`.
