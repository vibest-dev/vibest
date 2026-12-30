# Way of Working

1. Main path only. Assume users never hit edge cases. Design, tests and reviews cover the ordinary path; nobody hunts, reports, tests or fixes extreme cases (a crash or kill mid-step, races, renamed or deleted files, odd or hand-edited data, a slow hook). A reviewer blocks only on a bug in ordinary use or on real data loss in ordinary use. Edge cases a change happens to notice go in one line under the PR's known limits, not into code or tests, unless the owner asks.
2. Prove behaviour with E2E in a World (`e2e/src/world.ts`: temp `VIBEST_HOME`, its own herdr session), never against the user's real vibest home or herdr session. A check whose pane shell must not read the user's zshrc passes an empty `ZDOTDIR`. How to run the gates: [testing.md](testing.md).
3. Behaviour choices are put to the owner before they are built.
4. The title of a pull request is one sentence that a user of Vibest understands: it becomes a line of the release notes. A prefix such as `feat(core): ` may stand in front; the [`release`](../skills/release/SKILL.md) skill drops it.
5. A pull request that repairs a fault carries the label `bug`; CI runs its changed tests against the base without the fix and requires at least one to fail, or a `Prove: N/A: <why>` line in the description when no test can prove it.

## Design and review

Trace the failing input to the owner of the invariant it breaks and fix it there. Show database changes and their
migration before building them. Use these checks when planning or reviewing a change:

1. **Who decides?** Core records facts and enforces invariants. Agents choose strategy; sessions are peers. Transport resolves callers and maps results. Call down the dependency graph; react across domains through events.
2. **What can go?** Reuse services, schemas and native tools. Follow OpenCode's implementation where constraints match, not its features or version pins. Reject abstractions that leave callers repeating decisions.
3. **What is validated?** Validate at creation, lookup or an untrusted boundary and keep the type downstream. A `ses_` prefix, a full session id and a `{ environmentId, sessionId }` reference are different inputs; never convert between them with a cast or by parsing text.
4. **What crosses the boundary?** Derive the smallest public projection from the domain schema. Trace a real caller through the generated client, handler and store to the response or event. Preserve historical reads and name who migrates.
5. **Who cleans up?** Resolve dependencies in layers. Scope fibers and subscriptions to their owner. A Promise adapter keeps the Effect contract's failures and cleanup.
6. **What proves it?** Show a consumer check fail before the fix and pass after it. For tooling, change one input against a warm cache and confirm the right task reruns while the rest stays cached. Automate repeatable checks. Report what was not exercised.

Review the integrated change and its real consumers, not only the diff; block only as rule 1 says.

Status: in force. `e2e/src/scenarios/integration.ts` passes `ZDOTDIR` per command.
