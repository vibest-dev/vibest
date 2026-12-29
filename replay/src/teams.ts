import fs from "node:fs"
import path from "node:path"

import type { Check } from "@vibest/e2e/check"
import { startsNoQuiet } from "@vibest/e2e/fake-model"
import { isolatedCore } from "@vibest/e2e/scenarios/hc"
import { project } from "@vibest/e2e/scenarios/inbox"
import { binary, checkout, entryIdInLs, expect, needs, row, rows, SESSIONS, until, type World } from "@vibest/e2e/world"
import { claudeShadow } from "@vibest/e2e/world/shadow"

import { recordedModel, recordedPi } from "./recorded-model.ts"
import type { ExpectedExit } from "./terminal-notice.ts"

const completed = (w: World, id: string) =>
  row<{ n: number }>(w, "SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome = 'completed'", id)?.n ??
  0

const working = (w: World) => row<{ n: number }>(w, "SELECT count(*) AS n FROM execution WHERE outcome IS NULL")?.n ?? 0

const childrenOf = (w: World, id: string) =>
  rows<{ id: string; agent: string; harness: string | null }>(
    w,
    `SELECT id, agent_type AS agent, harness FROM ${SESSIONS} WHERE parent_session_id = ? ORDER BY created_at`,
    id,
  )

const deliveredFrom = (w: World, sender: string, recipient: string) =>
  row<{ execution: string | null }>(
    w,
    "SELECT recipient_execution_id AS execution FROM inbox WHERE sender_session_id = ? AND recipient_session_id = ? AND recipient_execution_id IS NOT NULL",
    sender,
    recipient,
  )?.execution ?? undefined

const teamState = (w: World, held: ReadonlySet<string>) => {
  const sessions = rows<{ id: string; ended: number; open: number; pending: number }>(
    w,
    `SELECT s.id, s.ended_at IS NOT NULL AS ended,
       (SELECT count(*) FROM execution e WHERE e.session_id = s.id AND e.outcome IS NULL) AS open,
       (SELECT count(*) FROM inbox i WHERE i.recipient_session_id = s.id AND i.status IN ('pending', 'delivering')) AS pending
     FROM session s`,
  )

  const busy = sessions
    .filter((s) => !s.ended && (s.open > 0 ? !held.has(s.id) : s.pending > 0))
    .map((s) => `${s.id} (${s.open > 0 ? "an open execution and no request held" : "a message waiting in its inbox"})`)

  return { atRest: busy.length === 0, busy, ended: new Set(sessions.filter((s) => s.ended).map((s) => s.id)) }
}

const childOf = async (w: World, entry: string) => {
  await until("the root session started a child", () => childrenOf(w, entry).length > 0, MODEL_WAIT)

  return childrenOf(w, entry)[0]!
}

const executionCompleted = (w: World, session: string, id: string) =>
  row<{ n: number }>(
    w,
    "SELECT count(*) AS n FROM execution WHERE session_id = ? AND id = ? AND outcome = 'completed'",
    session,
    id,
  )?.n === 1

const takenAndCompleted = async (w: World, entry: string, what: string, taken: () => string | undefined) => {
  await until(`${what} delivered into the root session`, () => taken() !== undefined, MODEL_WAIT)
  const execution = taken()!
  await until(
    `the entry execution that took ${what} completed`,
    () => executionCompleted(w, entry, execution),
    MODEL_WAIT,
  )
}

const directoryOf = (w: World, id: string) =>
  row<{ directory: string }>(w, `SELECT directory FROM ${SESSIONS} WHERE id = ?`, id)!.directory

const MODEL_WAIT = process.env.CI ? 300_000 : 1_800_000

const FIXED_GIT = {
  GIT_AUTHOR_NAME: "vibest e2e",
  GIT_AUTHOR_EMAIL: "e2e@vibest.invalid",
  GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z",
  GIT_COMMITTER_NAME: "vibest e2e",
  GIT_COMMITTER_EMAIL: "e2e@vibest.invalid",
  GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z",
}

const harnessPath = (w: World) => [process.env.VIBEST_E2E_HARNESS_PATH, w.env().PATH].filter(Boolean).join(":")

const expectPinnedHarnesses = (w: World) => {
  const action = fs.readFileSync(path.join(checkout, ".github/actions/e2e-tools/action.yml"), "utf8")

  for (const [bin, pin] of [
    ["pi", "PI_VERSION"],
    ["claude", "CLAUDE_VERSION"],
    ["opencode", "OPENCODE_VERSION"],
  ] as const) {
    const pinned = new RegExp(`${pin}: (\\S+)`).exec(action)?.[1] ?? ""

    const running = Bun.spawnSync([bin, "--version"], { env: { ...w.env(), PATH: harnessPath(w) } })
      .stdout.toString()
      .trim()

    expect(
      running.includes(pinned),
      `a recording is made with the harnesses CI replays with: ${bin} is ${running}, .github/actions/e2e-tools pins ${pinned} (VIBEST_E2E_HARNESS_PATH puts a folder of pinned harnesses first)`,
    )
  }
}

const team = async (
  w: World,
  name: string,
  task: string,
  body: (entry: string, expectExit: (expected: ExpectedExit) => void) => Promise<void>,
  prepare: (repo: string) => Promise<void> = async () => undefined,
) => {
  needs("pi", "hc")
  w.ownRuntimes.add("hc")
  await w.stopServer()
  const repo = await project(w, "app")

  const fixed = await w.run(
    repo,
    [
      "git",
      "commit",
      "-q",
      "--amend",
      "--allow-empty",
      "--no-edit",
      "--author=vibest e2e <e2e@vibest.invalid>",
      "--date=2026-01-01T00:00:00Z",
    ],
    { env: FIXED_GIT },
  )

  expect(fixed.code === 0, `the first commit with a fixed author and date: ${fixed.stderr}`)
  await prepare(repo)
  const pi = fs.realpathSync(Bun.which("pi")!).replace(/\/dist\/.*$/, "")

  const model = await recordedModel(
    name,
    () => ({
      environment: [w.environmentId],
      home: [path.join(w.root, "home"), path.join(fs.realpathSync(w.root), "home")],
      root: [w.root, fs.realpathSync(w.root)],
      dashed: [w.root, fs.realpathSync(w.root)].map((p) => p.replace(/[/.]/g, "-")),
      checkout: [checkout],
      vibest: [binary],
      pi: [pi],
      scratch: [`vibest-${process.getuid!()}`],
    }),
    (held) => teamState(w, held),
  )

  await recordedPi(w.config.pi, model.url)
  const home = path.join(w.root, "home")
  fs.mkdirSync(home)
  const claude = await claudeShadow(path.join(w.root, "claude-team"), "first-run")
  const claudeSettings = path.join(claude, "settings.json")
  const firstRun = JSON.parse(fs.readFileSync(claudeSettings, "utf8"))

  fs.writeFileSync(
    claudeSettings,
    JSON.stringify({
      ...firstRun,
      apiKeyHelper: 'printf %s "$VIBEST_SESSION_ID"',
      permissions: {
        ...firstRun.permissions,
        defaultMode: "acceptEdits",
        allow: ["Bash", "Read", "Edit", "Write", "Glob", "Grep"],
      },
    }),
  )
  const opencode = path.join(w.root, "opencode-team.json")

  fs.writeFileSync(
    opencode,
    JSON.stringify({
      providers: {
        glm: {
          name: "GLM",
          package: "@opencode/ai/providers/anthropic-compatible",
          settings: { baseURL: `${model.url}/v1`, apiKey: "{env:VIBEST_SESSION_ID}" },
          models: { "glm-5.4": { name: "GLM 5.4" } },
        },
      },
      model: "glm/glm-5.4",
    }),
  )

  const core = await isolatedCore(w, w.config.pi, "team", {
    HOME: home,
    PATH: harnessPath(w),
    PI_OFFLINE: "1",
    SHELL: "/bin/bash",
    ...FIXED_GIT,
    CLAUDE_CONFIG_DIR: claude,
    ANTHROPIC_BASE_URL: model.url,
    ANTHROPIC_MODEL: "glm-5.4",
    ANTHROPIC_SMALL_FAST_MODEL: "glm-5.4",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    OPENCODE_CONFIG: opencode,
  })

  try {
    if (model.mode === "record") expectPinnedHarnesses(w)
    await w.startEntry({
      harness: "pi",
      runtime: "hc",
      cwd: repo,
      env: { PI_CODING_AGENT_DIR: w.config.pi },
      hc: { run: core.hc },
      name: "entry",
      timeoutMs: 90_000,
    })
    const entry = await entryIdInLs(w, repo, 90_000)
    await w.ok(["send", entry, "--", task], { cwd: repo })
    await Promise.race([body(entry, model.expectExit), model.missed])
    await Promise.race([until("every execution of the team ended", () => working(w) === 0, MODEL_WAIT), model.missed])
    await model.finish()
  } catch (e) {
    throw new Error(`${e instanceof Error ? e.message : String(e)}\nterminals:\n${await core.screens()}`)
  } finally {
    model.stop()
    await w.stopServer()
    await core.stop()
  }
}

const CALC = `#!/bin/sh
# Prints the average of the numbers given as arguments.
total=0
for n in "$@"; do total=$((total + n)); done
echo $((total / 2))
`

const REVIEWER = `---
description: reviews code for real bugs and reports each with how to reproduce it; changes no code
---

You are a reviewer. Read the code you are asked about, find real bugs, and report each one with the input that shows it.
Change no file.
`

const reviewerFile = (w: World) => async (_repo: string) => {
  fs.mkdirSync(path.join(w.vibestHome, "agents"), { recursive: true })
  fs.writeFileSync(path.join(w.vibestHome, "agents", "reviewer.md"), REVIEWER)
}

const checks: ReadonlyArray<Check> = [
  {
    id: "S1-team",
    covers: ["S45"],
    title:
      "recorded team (Pi root, Pi child, herdr-core): the root session dispatches one agent with vibest run; the child does the task, its result is delivered into an execution of the root session, and that execution completes",
    run: (w) =>
      team(
        w,
        "S1-team",
        "Start one Pi agent with vibest run to create the file result.txt in this repository containing the single word ORANGE. Wait for its report, then tell me in one line what it reported.",
        async (entry) => {
          const child = await childOf(w, entry)
          await until("the child's execution completed", () => completed(w, child.id) > 0, MODEL_WAIT)
          await takenAndCompleted(w, entry, "the child's result", () => deliveredFrom(w, child.id, entry))
          const written = fs.readFileSync(path.join(directoryOf(w, child.id), "result.txt"), "utf8").trim()
          expect(written === "ORANGE", `result.txt holds ${JSON.stringify(written)}`)
        },
      ),
  },
  {
    id: "S1-fanout",
    covers: ["S45", "S39"],
    title:
      "recorded team (Pi root, two Pi children, herdr-core): the root session dispatches two agents at once; both results reach the root session, each taken into an execution that completes, in the recorded order however they race",
    run: (w) =>
      team(
        w,
        "S1-fanout",
        "Start two Pi agents with vibest run, both at once: one to create the file result.txt in its own worktree containing the single word ORANGE, the other the same with the word LEMON. When both have reported, tell me in one line what they reported.",
        async (entry) => {
          await until("the root session started two children", () => childrenOf(w, entry).length === 2, MODEL_WAIT)

          for (const child of childrenOf(w, entry))
            await takenAndCompleted(w, entry, `the result of ${child.id}`, () => deliveredFrom(w, child.id, entry))
        },
      ),
  },
  {
    id: "S62-pipeline",
    covers: ["S45", "S60"],
    title:
      "recorded team (Pi root; Claude Code planner, OpenCode builder, Pi reviewer; herdr-core): the root session runs plan, build and review one after another on three harnesses; each member's report is taken into an execution of the root session that completes",
    run: (w) =>
      team(
        w,
        "S62-pipeline",
        startsNoQuiet(
          "Add a shell function add to math.sh in this repository that prints the sum of its two arguments, as a pipeline: first ask a Claude Code agent (vibest run --harness claude) for a short plan, then have an OpenCode agent (vibest run --harness opencode) build it and commit, then ask a reviewer agent (vibest run --agent reviewer) to review what was built. Each reports back to you. When the review is in, tell me in two lines what was built and what the reviewer found.",
        ),
        async (entry) => {
          await until("three members started", () => childrenOf(w, entry).length === 3, MODEL_WAIT)
          const members = childrenOf(w, entry)
          expect(
            members.map((m) => `${m.harness}:${m.agent}`).join(" ") === "claude:general opencode:general pi:reviewer",
            `the members: ${JSON.stringify(members)}`,
          )

          for (const m of members)
            await takenAndCompleted(w, entry, `the report of the ${m.harness} member`, () =>
              deliveredFrom(w, m.id, entry),
            )
        },
        reviewerFile(w),
      ),
  },
  {
    id: "S42-team",
    covers: ["S45", "S60"],
    title:
      "recorded team (Pi root, Pi reviewer, herdr-core): the root session asks a reviewer agent (defined in an agent file) to review a file; the reviewer's findings are delivered into an execution of the root session, and that execution completes",
    run: (w) =>
      team(
        w,
        "S42-team",
        "Ask a reviewer agent (vibest run --agent reviewer) to review calc.sh in this repository for bugs. Wait for its findings, then tell me them in two lines at most.",
        async (entry) => {
          const reviewer = await childOf(w, entry)
          expect(reviewer.agent === "reviewer", `the root session started a ${reviewer.agent} agent, not a reviewer`)
          await takenAndCompleted(w, entry, "the reviewer's findings", () => deliveredFrom(w, reviewer.id, entry))
        },
        async (repo) => {
          await reviewerFile(w)(repo)
          fs.writeFileSync(path.join(repo, "calc.sh"), CALC)

          for (const argv of [
            ["git", "add", "calc.sh"],
            ["git", "commit", "-q", "-m", "calc"],
          ]) {
            const r = await w.run(repo, argv, { env: FIXED_GIT })
            expect(r.code === 0, `${argv.join(" ")}: ${r.stderr}`)
          }
        },
      ),
  },
  {
    id: "S22-team",
    title:
      "recorded team (Pi root, Pi child, herdr-core): the child's harness is killed mid-execution; the root session takes the notice into an execution, and that execution completes",
    run: (w) =>
      team(
        w,
        "S22-team",
        startsNoQuiet(
          "Start one Pi agent with vibest run to run exactly this shell command and report its output: touch started && sleep 600. If you are told it stopped or failed, look at it with vibest read and tell me in one line what you saw.",
        ),
        async (entry, expectExit) => {
          const child = await childOf(w, entry)
          await until(
            "the child ran its command",
            () => fs.existsSync(path.join(directoryOf(w, child.id), "started")),
            MODEL_WAIT,
          )

          const pid = row<{ pid: number | null }>(
            w,
            "SELECT pid FROM process WHERE session_id = ? ORDER BY id DESC LIMIT 1",
            child.id,
          )?.pid

          expect(pid !== null && pid !== undefined, "the child's harness pid is recorded")

          const ps = Bun.spawnSync(["ps", "-p", String(pid), "-o", "pid="])
            .stdout.toString()
            .trim()

          expect(ps === String(pid), `the child's harness ${pid} is running`)
          const local = w.environmentId

          const notice = () =>
            row<{ execution: string | null; text: string; projectId: string; title: string }>(
              w,
              `SELECT CASE WHEN i.status = 'delivered' THEN i.recipient_execution_id END AS execution,
                      i.text, s.project_id AS projectId, s.title
               FROM inbox i JOIN session s ON s.id = i.about_session_id
               WHERE i.about_session_id = ? AND i.recipient_session_id = ? AND i.sender_type = 'vibest'
                 AND i.source_environment_id = ? AND i.status IN ('delivering', 'delivered')`,
              child.id,
              entry,
              local,
            )

          expectExit({ root: w.root, owner: child.id, recipient: entry, notice })
          process.kill(pid!, "SIGTERM")
          await takenAndCompleted(w, entry, "the notice about the child", () => notice()?.execution ?? undefined)
        },
      ),
  },
]

export default checks
