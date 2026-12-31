import { assert, describe, it } from "@effect/vitest"
import type { Context } from "@vibest/plugin/builtin"
import { Environment } from "@vibest/schema/environment"
import type { Issue } from "@vibest/schema/issue"
import { Project } from "@vibest/schema/project"
import { Session } from "@vibest/schema/session"
import type { Workflow } from "@vibest/schema/workflow"
import { Effect, Stream } from "effect"
import { TestClock } from "effect/testing"

import idleStop from "../src/index.ts"

const LEAD = Session.Id.make("ses_222222222222EntrySess00001")
const PLAIN = Session.Id.make("ses_333333333333SessionUnder01")
const WORKING = Session.Id.make("ses_333333333333SessionUnder02")
const DONE = Session.Id.make("ses_333333333333SessionUnder03")
const environmentId = Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")

const steps = new Map<string, Workflow.Status>([
  [WORKING, "running"],
  [DONE, "completed"],
])

const DAY = 86_400_000

const idle = (sessionId: Session.Id): Session.Info => ({
  environmentId,
  sessionId,
  projectId: Project.Id.make("prj_111111111111ProjectUnder01"),
  parentSessionId: LEAD,
  title: "sub",
  agent: "general",
  harness: "pi",
  provider: null,
  model: null,
  runtime: "herdr",
  directory: "/r",
  terminal: null,
  to: [{ environmentId, sessionId: LEAD }],
  task: null,
  execution: null,
  state: "open",
  createdAt: -2 * DAY,
  activeAt: -2 * DAY,
})

const observe = Effect.fnUntraced(function* (
  sessions: ReadonlyArray<Session.Info>,
  options: Context["options"],
  issues: ReadonlyMap<string, ReadonlyArray<Pick<Issue.Info, "status" | "updatedAt">>> = new Map(),
  kept: ReadonlySet<string> = new Set(),
) {
  const stopped: Array<string> = []
  const archived: Array<[string, number]> = []
  const told: Array<string> = []
  const registration = { dispose: Effect.void }

  const ctx: Context = {
    options,
    failed: () => undefined,
    agent: { hook: () => Effect.succeed(registration), transform: () => Effect.succeed(registration) },
    tool: { hook: () => Effect.succeed(registration) },
    environment: { hook: () => Effect.succeed(registration) },
    runtime: { transform: () => Effect.succeed(registration) },
    harness: { transform: () => Effect.succeed(registration) },
    subscription: { report: () => Effect.void },
    event: { subscribe: () => Stream.empty },
    generate: { decisions: () => Effect.die("unused") },
    session: {
      hook: () => Effect.succeed(registration),
      list: (filter) => Effect.succeed(sessions.filter((s) => filter?.stopped || s.state !== "stopped")),
      get: () => Effect.succeed(undefined),
      status: () => Effect.succeed(undefined),
      sentIn: () => Effect.succeed(0),
      workflowStatus: (id) => Effect.succeed(steps.get(id)),
      issuesOf: () => Effect.succeed(issues),
      keptByAutomation: () => Effect.succeed(kept),
      send: (id) => Effect.sync(() => void told.push(id)),
      stop: (id) => Effect.sync(() => stopped.push(id) > 0),
      archive: (id, { idleSinceAt }) => Effect.sync(() => void archived.push([id, idleSinceAt])),
    },
  }

  yield* idleStop.effect(ctx)
  yield* Effect.yieldNow

  return { stopped, archived, told }
})

const closed = { status: "done", updatedAt: -2 * DAY } as const
const enabled = { archiveHours: 24 }

describe("vibest.idle-stop", () => {
  it.effect("without archiveHours stops idle agents silently except during a workflow step", () =>
    Effect.gen(function* () {
      const result = yield* observe([PLAIN, WORKING, DONE].map(idle), {}, new Map([[PLAIN, [closed]]]))
      assert.deepStrictEqual(result, { stopped: [PLAIN, DONE], archived: [], told: [] })
    }),
  )

  it.effect("archives a stopped agent only 24 hours after its last issue closed, even if idle longer", () =>
    Effect.gen(function* () {
      const session = { ...idle(PLAIN), state: "stopped" } as const
      const last = { status: "canceled", updatedAt: -DAY + 300_000 } as const
      const result = yield* observe([session], enabled, new Map([[PLAIN, [closed, last]]]))
      assert.deepStrictEqual(result.archived, [])
      yield* TestClock.adjust("5 minutes")
      assert.deepStrictEqual(result, { stopped: [], archived: [[PLAIN, session.activeAt]], told: [] })
    }),
  )

  it.effect("waits for 24 hours of inactivity after work on a closed issue", () =>
    Effect.gen(function* () {
      const session = { ...idle(DONE), activeAt: -DAY + 300_000 }
      const result = yield* observe([session], { ...enabled, idleMinutes: 1500 }, new Map([[DONE, [closed]]]))
      assert.deepStrictEqual(result.archived, [])
      yield* TestClock.adjust("5 minutes")
      assert.deepStrictEqual(result.archived, [[DONE, session.activeAt]])
    }),
  )

  it.effect("archives an agent without an issue once it has been idle for the hours", () =>
    Effect.gen(function* () {
      const session = { ...idle(PLAIN), state: "stopped", activeAt: -DAY + 300_000 } as const
      const result = yield* observe([session], enabled)
      assert.deepStrictEqual(result.archived, [])
      yield* TestClock.adjust("5 minutes")
      assert.deepStrictEqual(result, { stopped: [], archived: [[PLAIN, session.activeAt]], told: [] })
    }),
  )

  it.effect("stops an agent started from another computer and never archives it", () =>
    Effect.gen(function* () {
      const remoteParent = {
        environmentId: Environment.Id.make("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
        sessionId: LEAD,
      }

      const session = { ...idle(PLAIN), parentSessionId: null, remoteParent }
      const result = yield* observe([session], enabled)
      assert.deepStrictEqual(result, { stopped: [PLAIN], archived: [], told: [] })
    }),
  )

  it.effect("does not archive with an open issue or during a workflow step", () =>
    Effect.gen(function* () {
      const open = { status: "in_review", updatedAt: -2 * DAY } as const

      const result = yield* observe(
        [PLAIN, WORKING, DONE].map(idle),
        enabled,
        new Map([
          [PLAIN, [open]],
          [WORKING, [closed]],
          [DONE, [closed, open]],
        ]),
      )

      assert.deepStrictEqual(result, { stopped: [PLAIN, DONE], archived: [], told: [] })
    }),
  )

  it.effect(
    "leaves a stopped agent with a question, a session a person opened, and busy or queued agents untouched",
    () =>
      Effect.gen(function* () {
        const sessions: Array<Session.Info> = [
          { ...idle(PLAIN), state: "stopped", needs: "answer" },
          { ...idle(LEAD), parentSessionId: null },
          { ...idle(DONE), state: "running" },
          { ...idle(Session.Id.make("ses_333333333333SessionUnder04")), state: "queued" },
        ]

        const result = yield* observe(sessions, enabled, new Map(sessions.map((s) => [s.sessionId, [closed]])))
        assert.deepStrictEqual(result, { stopped: [], archived: [], told: [] })
      }),
  )

  it.effect("stops an automation's lasting session when idle and never archives it while kept", () =>
    Effect.gen(function* () {
      const open = idle(PLAIN)
      const stopped = { ...idle(DONE), state: "stopped" } as const
      const result = yield* observe([open, stopped], enabled, new Map(), new Set([PLAIN, DONE]))
      assert.deepStrictEqual(result, { stopped: [PLAIN], archived: [], told: [] })
    }),
  )
})
