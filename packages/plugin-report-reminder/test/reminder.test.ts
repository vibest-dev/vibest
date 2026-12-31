import { assert, describe, it } from "@effect/vitest"
import type { Context } from "@vibest/plugin/builtin"
import type { PublicEventOf, PublicEventType } from "@vibest/schema"
import { Environment } from "@vibest/schema/environment"
import { Project } from "@vibest/schema/project"
import { Session } from "@vibest/schema/session"
import type { Workflow } from "@vibest/schema/workflow"
import { Effect, Stream } from "effect"

import reminder from "../src/index.ts"

const S = Session.Id.make("ses_333333333333SessionUnder01")
const E = Session.Id.make("ses_222222222222EntrySess00001")
const environmentId = Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
const PROJECT = Project.Id.make("prj_111111111111ProjectUnder01")

const end = (executionId: number) => ({
  eventId: `evt_00000000000a0000000000000${executionId}`,
  createdAt: 0,
  durable: { aggregateId: S, seq: executionId + 1, version: 1 },
  data: { sessionId: S, executionId },
})

const events: Array<PublicEventOf<PublicEventType>> = [
  { ...end(4), type: "session.execution.completed" },
  { ...end(6), type: "session.execution.completed" },
  { ...end(8), type: "session.execution.failed", data: { ...end(8).data, failure: { message: "failed" } } },
]

const subscribe = <T extends PublicEventType>(input?: { readonly types?: ReadonlyArray<T> }) =>
  Stream.fromIterable(
    events.filter(
      (event): event is PublicEventOf<T> =>
        input?.types === undefined || input.types.some((type) => type === event.type),
    ),
  )

const remindersWith = (workflow?: Workflow.Status) =>
  Effect.gen(function* () {
    const requests: Array<readonly [string, string]> = []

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
      environment: { hook: () => Effect.succeed(registration) },
      runtime: { transform: () => Effect.succeed(registration) },
      harness: { transform: () => Effect.succeed(registration) },
      subscription: { report: () => Effect.void },
      event: { subscribe },
      generate: { decisions: () => Effect.die("unused") },
      session: {
        hook: () => Effect.succeed(registration),
        list: () => Effect.succeed([]),
        get: (id) =>
          id !== S
            ? Effect.succeed(undefined)
            : Effect.succeed({
                environmentId,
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
                to: [{ environmentId, sessionId: E }],
                task: null,
                execution: { executionId: 8, outcome: "failed", summary: "", endedAt: 0 },
                state: "open",
                createdAt: 0,
                activeAt: 0,
              } satisfies Session.Info),
        status: () => Effect.succeed(undefined),
        sentIn: (_, execution) => Effect.succeed(stored.get(execution) ?? 0),
        workflowStatus: () => Effect.succeed(workflow),
        issuesOf: () => Effect.succeed(new Map()),
        keptByAutomation: () => Effect.succeed(new Set()),
        archive: () => Effect.void,
        send: (id, input) => Effect.sync(() => void requests.push([id, input.requestId ?? ""])),
        stop: () => Effect.succeed(false),
      },
    }

    yield* reminder.effect(ctx)
    yield* Effect.sleep("50 millis")

    return requests
  }).pipe(Effect.scoped)

describe("vibest.report-reminder", () => {
  it.live(
    "activated while execution 4 runs after it sent, then given the ends of 4, 6 and 8 with the session already at 8: reminds only for 6, which completed and sent nothing",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* remindersWith(), [[E, `vibest.report-reminder:${S}:6`]])
      }),
  )

  it.live("an agent of a workflow is not reminded about", () =>
    Effect.gen(function* () {
      assert.isEmpty(yield* remindersWith("completed"))
    }),
  )
})
