import { assert, describe, it } from "@effect/vitest"
import type { Context } from "@vibest/plugin/builtin"
import { Project } from "@vibest/schema/project"
import { Session } from "@vibest/schema/session"
import { Effect, Stream } from "effect"

import reminder from "../src/index.ts"

const S = Session.Id.make("ses_333333333333SessionUnder01")
const E = Session.Id.make("ses_222222222222EntrySess00001")
const PROJECT = Project.Id.make("prj_111111111111ProjectUnder01")

const succeeded = (execution: number) => ({
  aggregate: S,
  seq: execution + 1,
  at: 0,
  sessionId: S,
  type: "session.execution.succeeded" as const,
  data: { executionId: execution },
})

const failed = (execution: number) => ({
  aggregate: S,
  seq: execution + 1,
  at: 0,
  sessionId: S,
  type: "session.execution.failed" as const,
  data: { executionId: execution, failure: { message: "failed" } },
})

describe("vibest.report-reminder", () => {
  it.live(
    "activated while execution 4 runs after it sent, then given the ends of 4, 6 and 8 with the session already at 8: reminds only for 6, which completed and sent nothing",
    () =>
      Effect.gen(function* () {
        const requests: Array<string> = []

        const stored = new Map([
          [4, 1],
          [6, 0],
          [8, 0],
        ])

        const registration = { dispose: Effect.void }

        const ctx: Context = {
          options: {},
          failed: () => undefined,
          agent: { hook: () => Effect.succeed(registration), transform: () => Effect.succeed(registration) },
          tool: { hook: () => Effect.succeed(registration) },
          machine: { hook: () => Effect.succeed(registration) },
          runtime: { transform: () => Effect.succeed(registration) },
          harness: { transform: () => Effect.succeed(registration) },
          subscription: { report: () => Effect.void },
          event: {
            subscribe: () => Stream.fromIterable([succeeded(4), succeeded(6), failed(8)]) as never,
          },
          session: {
            hook: () => Effect.succeed(registration),
            list: () => Effect.succeed([]),
            get: () =>
              Effect.succeed({
                sessionId: S,
                projectId: PROJECT,
                parentSessionId: E,
                title: "sub",
                agent: "general",
                harness: "pi",
                provider: null,
                model: null,
                runtime: "herdr",
                directory: "/r",
                terminal: null,
                to: [{ sessionId: E }],
                task: null,
                execution: { executionId: 8, outcome: "failed", summary: "", endedAt: 0 },
                state: "idle",
                createdAt: 0,
                activeAt: 0,
              } satisfies Session.Info),
            status: () => Effect.succeed(undefined),
            sentIn: (_, execution) => Effect.succeed(stored.get(execution) ?? 0),
            send: (_, input) => Effect.sync(() => void requests.push(input.requestId ?? "")),
            stop: () => Effect.succeed(false),
          },
        }

        yield* reminder.effect(ctx)
        yield* Effect.sleep("50 millis")

        assert.deepStrictEqual(requests, [`vibest.report-reminder:${S}:6`])
      }).pipe(Effect.scoped),
  )
})
