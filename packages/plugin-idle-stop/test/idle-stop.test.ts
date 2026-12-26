import { assert, describe, it } from "@effect/vitest"
import type { Context } from "@vibest/plugin/builtin"
import { Environment } from "@vibest/schema/environment"
import { Project } from "@vibest/schema/project"
import { Session } from "@vibest/schema/session"
import type { Workflow } from "@vibest/schema/workflow"
import { Effect, Stream } from "effect"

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
  createdAt: -3_600_000,
  activeAt: -3_600_000,
})

describe("vibest.idle-stop", () => {
  it.effect(
    "leaves an agent alone while its workflow step is open, and stops one whose step has ended unannounced",
    () =>
      Effect.gen(function* () {
        const stopped: Array<string> = []
        const told: Array<string> = []
        const registration = { dispose: Effect.void }

        const ctx: Context = {
          options: {},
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
            list: () => Effect.succeed([PLAIN, WORKING, DONE].map(idle)),
            get: () => Effect.succeed(undefined),
            status: () => Effect.succeed(undefined),
            sentIn: () => Effect.succeed(0),
            workflowStatus: (id) => Effect.succeed(steps.get(id)),
            send: (_, input) => Effect.sync(() => void told.push(input.requestId ?? "")),
            stop: (id) => Effect.sync(() => stopped.push(id) > 0),
          },
        }

        yield* idleStop.effect(ctx)
        yield* Effect.yieldNow
        assert.deepStrictEqual(stopped, [PLAIN, DONE])
        assert.deepStrictEqual(told, [`vibest.idle-stop:${PLAIN}:-3600000`])
      }).pipe(Effect.scoped),
  )
})
