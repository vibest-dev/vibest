# Way of Working

1. Main path only. Assume users never hit edge cases. Design, tests and reviews cover the ordinary path; nobody hunts, reports, tests or fixes extreme cases (a crash or kill mid-step, races, renamed or deleted files, odd or hand-edited data, a slow hook). A reviewer blocks only on a bug in ordinary use or on real data loss in ordinary use. Edge cases a change happens to notice go in one line under the PR's known limits, not into code or tests, unless the owner asks.
2. Prove behaviour with E2E in a World (`e2e/src/world.ts`: temp `VIBEST_HOME`, its own herdr session), never against the user's real vibest home or herdr session. A check whose pane shell must not read the user's zshrc passes an empty `ZDOTDIR`. How to run the gates: [testing.md](testing.md).
3. Behaviour choices are put to the owner before they are built.

Status: in force. `e2e/src/scenarios/integration.ts` passes `ZDOTDIR` per command.
