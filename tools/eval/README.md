# `@vibest/eval` — Real User-Story Evaluation Suite

`@vibest/eval` benchmarks Vibest agent sessions on **authentic, zero-hint developer user stories** against real off-the-shelf MCP servers (`@modelcontextprotocol/server-filesystem`, `@modelcontextprotocol/server-memory`, and remote `https://mcp.context7.com/mcp`), the Psychoscript CodeMode sandbox, `ToolOutput` oversized spills, and 0-token Automations.

## Design Principles

1. **Zero Command Hints**: No user-story prompt may mention `vibest`, `mcp`, `codemode`, `exec`, `tool-output`, `skill://`, `automation`, or `run-now`. Prompts state only the developer's real engineering goal; `test/eval.test.ts` enforces this invariant statically.
2. **Host inputs**: Each story uses a temporary `VIBEST_HOME`, hc socket, Git repository, fixtures, memory file and Pi directory. The [sandbox](src/sandbox.ts) inherits a filtered host environment, copies available Pi authentication and model files, and reads the user's Pi settings to select installed provider packages. This is not a hermetic environment.
3. **Objective Ground-Truth Graders**: Every story is scored by deterministic checks (running unit tests on modified code, verifying exact cent-level financial reconciliation files, inspecting knowledge-graph JSONL persistence, and injecting live faults into background monitors).
4. **Quantitative Telemetry & Visual Traces**: Parses harness `.jsonl` transcripts and the request counts vibestd keeps (`/api/experimental/server/requests`, shown by `vibest doctor --verbose`) to report turns, input/cached/output tokens, wall-clock duration, autonomous tool/CodeMode adoption, and renders `eval-report.{json,md,html}`.

## Usage

```sh
pnpm build
pnpm eval                                           # Run all 5 stories on pi (agent=general, tcpa/glm-5.4)
pnpm eval --story S1,S3 --concurrency 2             # Run selected stories in parallel
pnpm eval --agent coordinator --story S5            # Benchmark multi-agent coordinator delegation
pnpm eval --calibrate                               # Grade the pinned trees. No model
pnpm eval --out /path/to/output-dir --timeout 420   # Write JSON/MD/HTML reports to custom directory
```

## Stories

| ID   | Story                                                     | Real MCPs                          | Primary Capability Under Test                                                                                                                          |
| ---- | --------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `S1` | Hono v4 `hono/jwt` Bearer Auth Upgrade                    | `context7` (remote HTTP)           | Autonomous live-doc lookup (`alg: "HS256"` requirement) + passing `bun test`                                                                           |
| `S2` | Production 504 Gateway Triage & Incident Archival         | `filesystem`, `memory`             | External >100 KiB log CodeMode / `ToolOutput` handling + root-cause synthesis + graph writeback                                                        |
| `S3` | 8-Region Settlement & SLA Breach Reconciliation           | `billing_records` (HTTP), `sla_kb` | Multi-region remote MCP + graph aggregation via CodeMode without context bloat; cent-exact JSON output                                                 |
| `S4` | Silent Standing Probe Monitor with Live Fault Injection   | `probe_fs` (`filesystem`)          | 0-token CodeMode gate (`5m` schedule): stays silent when healthy, delivers alert when live fault injected                                              |
| `S5` | Projects of a machine that disappeared stay on the client | none                               | Held-out watch behavior on a copy of the tree. The run waits until every session has finished, so it can be `--agent general` or `--agent coordinator` |

S5 seeds the repository at `1ca159813d45a5612076f0d8ad727ef504a36c75` with no git history. The grader runs on what the team committed: every branch head in the entry repository, which remains after a worktree is removed, plus the entry checkout and uncommitted files in worktrees that are still there. It runs under the same seatbelt and without the host environment; the profile limits reads, not writes. A commit that was never put on a branch disappears with its worktree. Any passing tree is a pass; a wrong answer is reported only when every tree ran and failed an assertion. A run that times out is not a pass, even if that tree already satisfies the grader. A child whose launch was refused (`not_started`) does not hold the run open.

For S5 only, macOS is required. The world's `hc` server and `vibestd` are started under one `sandbox-exec` profile, so every pane and harness they start is inside it, not only the entry CLI. The profile denies reads of `~/.vibest`, the main checkout and its git objects, the project folder and the scratchpad, then allows `packages/cli/dist`. Seatbelt cannot name `github.com` (only `*` or `localhost`). Git URL rewrites to `127.0.0.1:9` are on the server environment; a child harness is given a fresh environment, so that rewrite is not guaranteed there, and any HTTP client can still fetch a public pull request. `--calibrate` runs the same grader on that seed (it must fail because `ProjectRemoved` is missing) and on `aac69c0233cca5136a92a1e7dad8ebd5d4c41c0e` (it must pass) before any model run.
