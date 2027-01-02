import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"

const features = path.join(path.dirname(require.resolve("@vibest/docs/package.json")), "features")
const main = path.join(import.meta.dirname, "../src/main.ts")

const definitions = async () =>
  (
    await Promise.all(
      (await fs.readdir(features)).map(async (file) =>
        [...(await fs.readFile(path.join(features, file), "utf8")).matchAll(/^#{2,} ([A-Z]+\d+)\. /gm)].map((m) => ({
          id: m[1]!,
          file,
        })),
      ),
    )
  ).flat()

test("every capability id in docs/features is defined once", async () => {
  const all = await definitions()
  const repeated = all.filter((d) => all.filter((other) => other.id === d.id).length > 1)

  expect(repeated).toEqual([])
})

test("every E2E check names a capability that docs/features defines", async () => {
  const defined = new Set((await definitions()).map((d) => d.id))

  const listed = JSON.parse(Bun.spawnSync(["bun", main, "--list"]).stdout.toString()) as Array<{
    id: string
    covers: ReadonlyArray<string>
  }>

  const named = listed.flatMap((check) => [check.id, ...check.covers])

  expect(named.filter((id) => !defined.has(id.split("-")[0]!))).toEqual([])
})

const rootOf = (id: string) => id.split("-")[0]!

const skippedOnGate = new Set([
  "H16",
  "H18",
  "H19-hc",
  "H19-rex",
  "H20",
  "H22",
  "U18-npm",
  "U18-npm-prefix",
  "U18-pnpm",
  "U18-bun",
  "U20",
  "M21-bun",
])

const provenElsewhere: ReadonlyArray<readonly [string, string]> = [
  ["AUTO12", "packages/cli/test/integration/server/automation.test.ts"],
  ["AUTO14", "packages/core/test/unattended.test.ts and session-requests.test.ts"],
  ["CFG1", "packages/schema/test/config.test.ts, packages/core/test/config.test.ts and the plugin reload tests"],
  [
    "CFG2",
    "packages/core/test/worktree-location.test.ts, the worktree.directory tests in worktree-group.test.ts and the Pi trust test",
  ],
  [
    "CFG4",
    "packages/core/test/worktree-setup.test.ts, packages/schema/test/config.test.ts and packages/cli/test/integration/sessions/sessions-setup.test.ts",
  ],
  ["CFG3", "go/cli/config_test.go and the config cases of go/cli/testdata/argv_parity.jsonl"],
  ["D9", "the npm leg of pnpm verify (U18-npm)"],
  ["H9", "agent tier"],
  ["H30", "packages/harness-qwen/test/plugin.test.ts and packages/plugin-harnesses/test/adapters.test.ts"],
  [
    "S89",
    "packages/core/test/transcript.test.ts and transcript-turns.test.ts, packages/plugin-harnesses/test/transcript.test.ts and transcript-paging.test.ts, the cases of a session's messages in environment-routing.test.ts and event-stream.test.ts",
  ],
  [
    "S94",
    "Git.startCommit in packages/core/test/git.test.ts, worktree-group.test.ts, machines-remote.test.ts and go/cli/core_run_test.go",
  ],
  [
    "S100",
    "packages/core/test/quiet-while-talking.test.ts, packages/cli/test/integration/sessions/typed-pickup.test.ts and sessions-take.test.ts",
  ],
  ["H10", "agent tier"],
  ["H11", "agent tier"],
  ["H12", "agent tier"],
  ["H13", "agent tier"],
  ["H14", "agent tier"],
  ["H16", "needs grok installed"],
  ["H17", "agent tier"],
  ["H18", "needs opencode installed"],
  ["H19", "needs opencode installed"],
  ["H20", "needs opencode installed"],
  ["H22", "needs opencode installed"],
  ["H21", "agent tier"],
  [
    "H31",
    "packages/harness-kimi/test/plugin.test.ts, packages/plugin-harnesses/test/kimi.test.ts and recorded-transcripts.test.ts",
  ],
  [
    "H28",
    "packages/harness-codex/test/plugin.test.ts, packages/plugin-harnesses/test/adapters.test.ts and recorded-transcripts.test.ts",
  ],
  ["H33", "packages/plugin-harnesses/test/adapters.test.ts and recorded-transcripts.test.ts; a real run on GitHub"],
  [
    "S91",
    "packages/desktop/crates/terminal/tests/{hc,place,session}.rs and packages/desktop/features/terminal/tests/typing.rs",
  ],
  [
    "H26",
    "packages/harness-claude/test/plugin.test.ts, packages/plugin-harnesses/test/adapters.test.ts, packages/cli/test/integration/server/subscriptions.test.ts, sessions-limits.test.ts and apps/vibest-web/test/usage.test.tsx",
  ],
  [
    "S92",
    "packages/core/test/session-needs.test.ts, event-stream.test.ts, packages/state/test/inbox.test.ts, apps/vibest-web/test/agent.test.tsx and apps/vibest-mobile/test/screens.test.tsx",
  ],
  [
    "H25",
    "packages/core/test/harness-upgrade.test.ts, go/cli/harness_upgrade_test.go and isolated herdr-app acceptance; no check runs a real installer",
  ],
  [
    "S99",
    "apps/vibest-herdr-app-layout/src/shared/first-start.test.ts and the tests in src/mods/vibest-first-start and src/mods/vibest-sidebar/first-popup.test.ts",
  ],
  ["D18", "packages/cli/test/integration/server/web-login.test.ts"],
  ["G24", "packages/plugin/test/public.test.ts and packages/core/test/generate.test.ts"],
  ["H27", "packages/plugin-harnesses/test/omp.test.ts and recorded-transcripts.test.ts; no check installs omp"],
  ["I16", "agent tier (H17)"],
  ["M12", "packages/cli/test/integration/server/environment-releases.test.ts"],
  [
    "M25",
    "packages/cli/test/integration/server/environment-invite.test.ts, phone.test.ts, go/cli/environment_test.go and device_test.go, packages/app-api/test/pairing.test.ts, apps/vibest-mobile/test/connect.test.tsx and acceptance by hand over real iroh",
  ],
  ["M24", "go/cli/environment_test.go and packages/runtime-herdr-core/test/runtime-herdr-core-errors.test.ts"],
  [
    "M26",
    "packages/state/test/fixtures.test.ts, apps/vibest-web/test/machines.test.tsx and apps/vibest-herdr-app-layout/src/shared/hub-data.test.ts",
  ],
  ["P16", "packages/state/test/pulls.test.ts and isolated herdr-app acceptance"],
  ["PRV1", "packages/cli/test/integration/server/providers.test.ts"],
  ["PRV3", "packages/cli/test/integration/server/providers.test.ts"],
  ["PRV4", "packages/cli/test/integration/server/providers.test.ts"],
  ["RX3", "agent tier"],
  ["RX4", "agent tier"],
  ["U13", "packages/cli/test/install-sh.test.ts"],
  ["U18", "the npm leg of pnpm verify"],
  ["U20", "the npm leg of pnpm verify"],
  ["WF1", "packages/core/test/workflow.test.ts and the workflow cases of go/cli/testdata/argv_parity.jsonl"],
  [
    "WF2",
    "packages/core/test/workflow.test.ts, packages/plugin-report-reminder/test/reminder.test.ts and packages/plugin-idle-stop/test/idle-stop.test.ts",
  ],
  ["WF3", "packages/cli/test/integration/sessions/workflow.test.ts and packages/codemode/test/workflow.test.ts"],
  ["WF4", "packages/cli/test/integration/sessions/workflow.test.ts"],
  ["WF5", "packages/cli/test/integration/sessions/workflow.test.ts and packages/codemode/test/workflow.test.ts"],
  ["WF6", "packages/cli/test/integration/sessions/workflow.test.ts and packages/codemode/test/workflow.test.ts"],
  [
    "WF7",
    "packages/cli/test/integration/sessions/workflow.test.ts and the workflow cases of go/cli/testdata/argv_parity.jsonl",
  ],
  ["WF8", "packages/cli/test/integration/sessions/workflow.test.ts"],
  ["WF9", "packages/cli/test/integration/sessions/workflow.test.ts and packages/codemode/test/workflow.test.ts"],
  [
    "WF10",
    "packages/cli/test/integration/sessions/workflow.test.ts and the workflow cases of go/cli/testdata/argv_parity.jsonl",
  ],
  [
    "H32",
    "packages/plugin-harnesses/test/vibe.test.ts and recorded-transcripts.test.ts, over files recorded from Mistral Vibe",
  ],
  [
    "H29",
    "packages/plugin-harnesses/test/adapters.test.ts and recorded-transcripts.test.ts, over files recorded from Copilot CLI",
  ],
  [
    "U23",
    "go/cli/server_test.go and packages/core/test/update-restart.test.ts; the restart itself is the one U6 checks",
  ],
]

test("every capability id has a gate check that is not skipped, or is listed with where it is proven", async () => {
  const defined = new Set((await definitions()).map((d) => d.id))

  const listed = JSON.parse(Bun.spawnSync(["bun", main, "--list"]).stdout.toString()) as Array<{
    id: string
    tier?: string
    covers: ReadonlyArray<string>
  }>

  const covered = new Set<string>()

  for (const check of listed) {
    if ((check.tier ?? "gate") !== "gate" || skippedOnGate.has(check.id)) continue
    covered.add(rootOf(check.id))

    for (const id of check.covers) covered.add(rootOf(id))
  }

  const elsewhere = new Map(provenElsewhere)
  const missing = [...defined].filter((id) => !covered.has(id) && !elsewhere.has(id))
  const countedTwice = [...elsewhere.keys()].filter((id) => covered.has(id))
  const unknown = [...elsewhere.keys()].filter((id) => !defined.has(id))

  expect(missing).toEqual([])
  expect(countedTwice).toEqual([])
  expect(unknown).toEqual([])
  expect(new Set(provenElsewhere.map(([id]) => id)).size).toBe(provenElsewhere.length)
})
