---
name: verify-features
description: Assess the requested Vibest capabilities against docs/features. Report each as verified, failed or not verified, with evidence. Use when asked whether a change, feature or release works.
---

# Verify features

The capabilities are in `docs/features/<area>.md`: each `## <ID>. <name>` says what the capability is and when it counts
as working. That text is the authority. Scripts are your tools; you lead the verification and judge each capability
against its text.

## 1. Scope

Read every file in `docs/features/` (or the areas you were asked about). List each capability id with its "counts as
working" condition. That list is the report's skeleton; every id in scope ends up verified, failed or not verified.

## 2. Collect evidence

Follow the [testing rules](../../rules/testing.md) for scope and venue. Use results for the exact commit.
See the [verification guide](../../../tools/verify/README.md) for stages, selectors and install methods.
Each E2E leg prints its evidence directory, `e2e/evidence/<run>`, with `report.json` and the commands run.
Record failed, skipped and excluded checks and continue assessing the available evidence.
For release verification, `--no-cache` bypasses caches for the selected tasks and checks; it does not expand coverage.

## 3. Map script results to capabilities

`bun e2e/src/main.ts --list` prints every E2E check's id, area, tier and `covers`. A check is about the capability whose
id starts its name (`S10-launch` is about `S10`) and also about each id in its `covers`. For each capability:

- Read the checks about it (`e2e/src/scenarios/`) and compare what they assert with the capability's text. A
  passing check is evidence only for what it asserts; where the text says more, the rest is still open.
- Count unit evidence only where the [E2E plan](../../../docs/testing/e2e-plan.md) identifies a unit test for the capability and that test passed on this commit.
- A capability is verified by scripts only when every part of its text is covered by passing checks of this run. A
  `cached` outcome counts as a pass only when its inputs match this commit; its cache key hashes the built binary, the
  harness plugins, the E2E runner and checks, and the tool versions, so a key that matches means they do. A release
  verification runs `--no-cache` and has none.

## 4. Verify the rest by hand

For uncovered behavior, follow the capability text and record the actions and observations. Follow the
[isolation rules](../../rules/way-of-working.md): use a temporary `VIBEST_HOME`, a separate runtime session and
isolated harness configuration, never the user's. When targeting that session with bare `vibest`, pass
`--runtime-session` only from outside a runtime terminal.

Use a real model only where required. If evidence is unavailable, mark the capability not verified and say why.

## 5. Report

Write one report per run to `e2e/evidence/<run>/features.md` alongside the curl report when available.
Otherwise use `e2e/evidence/<ISO time>-features/features.md`. Include:

- the commit (`git rev-parse HEAD`), date, checks run, exit statuses and evidence folders;
- one line per capability id in scope, in the order of `docs/features`: `<ID> verified|failed|not verified`, then the
  evidence: the passing or failing check ids with their evidence folder, or the commands you ran and the output or pane
  text you saw, or why it was not verified;
- for each failure, what the text says and what happened instead.

A capability without evidence is not verified. Report the counts (verified, failed, not verified) and the failures
first when you hand the report back.
