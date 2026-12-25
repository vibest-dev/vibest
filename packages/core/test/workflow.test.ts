import { assert, describe, it } from "@effect/vitest"
import { Config } from "@vibest/core/config"
import { Database } from "@vibest/core/database/database"
import { PlatformNode } from "@vibest/core/effect/platform"
import { session, testIdentity, testIdentityLayer } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { fakeRandom } from "@vibest/core/fakes/secure-random"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Identity } from "@vibest/core/identity"
import { InboxStore } from "@vibest/core/inbox/store"
import { ProjectStore } from "@vibest/core/project/store"
import { SessionStore } from "@vibest/core/session/store"
import { Workflow, WorkflowStore } from "@vibest/core/workflow"
import { Session } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Effect, Layer } from "effect"

const LEAD = Session.Id.make("ses_ffffffffffff0aaaaaaaaaaaaa")
const AGENT = Session.Id.make("ses_ffffffffffff0bbbbbbbbbbbbb")
const HELPER = Session.Id.make("ses_ffffffffffff0ccccccccccccc")
const by = (sessionId: Session.Id) => ({ type: "session", environmentId: testIdentity.id, sessionId }) as const

const REVIEW = {
  type: "object",
  required: ["verdict", "problems"],
  properties: {
    verdict: { enum: ["merge", "fix first"] },
    problems: { type: "array", items: { type: "string" } },
  },
}

const memory = () =>
  LayerNode.compile(
    LayerNode.group([
      Workflow.node,
      WorkflowStore.node,
      ProjectStore.node,
      SessionStore.node,
      InboxStore.node,
      Database.node,
    ]),
    {
      replacements: [
        Config.node.replace(Config.testLayer()),
        Identity.node.replace(testIdentityLayer),
        PlatformNode.sqlClientLayer.replace(Layer.succeed(PlatformNode.SqlClientLayer, Layer.fresh(memorySqlOnly))),
        PlatformNode.secureRandom.replace(fakeRandom),
      ],
    },
  )

const setup = Effect.gen(function* () {
  const { sql } = yield* Database.Service
  const sessions = yield* SessionStore.Service
  const inbox = yield* InboxStore.Service
  const project = yield* projectOf("/r")
  yield* sessions.insertSession(session(LEAD), project)
  yield* sessions.insertSession(session(AGENT), project, { parentSessionId: LEAD })
  yield* sessions.insertSession(session(HELPER), project, { parentSessionId: LEAD })

  const send = (step: string, schema?: typeof REVIEW) =>
    Effect.gen(function* () {
      yield* sql`INSERT INTO workflow_step
          (id, workflow_run_id, key, session_id, output_schema, status, time_created, time_updated)
        VALUES (${step}, 'wfr_1', ${step}, ${AGENT}, ${schema === undefined ? null : JSON.stringify(schema)}, 'running', 1, 1)`

      return (yield* inbox.sendOnce(AGENT, "Review it", by(LEAD), step))!.row!
    })

  const take = (message: number, at: number) =>
    Effect.gen(function* () {
      const { execution } = yield* sessions.startExecution(AGENT, at)
      yield* sessions.acceptExecution(AGENT, execution)
      yield* inbox.setInboxStatus(AGENT, [message], "delivered", "pending", execution)
    })

  const endTurn = (at: number) =>
    sessions
      .endObserved(AGENT, {
        harness: "pi",
        at,
        status: "completed",
        reply: "Waiting for the build",
        failure: undefined,
        limited: false,
        conversation: undefined,
        needsReady: false,
      })
      .pipe(Effect.andThen(Effect.sleep("20 millis")))

  return {
    inbox,
    workflow: yield* Workflow.Service,
    store: yield* WorkflowStore.Service,
    send,
    take,
    endTurn,
    startTurn: (at: number) => sessions.startObserved(AGENT, "go on", at),
    steps: sql`SELECT id, status, output FROM workflow_step ORDER BY id`,
    fromVibest: sql`SELECT recipient_session_id AS to_session, text FROM inbox WHERE sender_type = 'vibest'`,
  }
})

describe("submitting the output of a workflow step", () => {
  it.live("an output that fits is stored and closes the step", () =>
    Effect.gen(function* () {
      const { workflow, store, send, take, steps } = yield* setup
      assert.isUndefined(yield* store.newestStatus(AGENT))

      yield* take((yield* send("wfs_1", REVIEW)).id, 10)
      assert.strictEqual(yield* store.newestStatus(AGENT), "running")
      yield* workflow.submit(AGENT, '{ "verdict": "merge", "problems": [], "note": "small" }')
      assert.strictEqual(yield* store.newestStatus(AGENT), "completed")

      const again = yield* workflow.submit(AGENT, '{ "verdict": "fix first", "problems": [] }').pipe(Effect.flip)
      assert.strictEqual(again._tag, "NoOpenWorkflowStep")

      yield* take((yield* send("wfs_2")).id, 20)
      yield* workflow.submit(AGENT, 'Nothing to "fix"')
      assert.deepStrictEqual(yield* steps, [
        { id: "wfs_1", status: "completed", output: '{"verdict":"merge","problems":[],"note":"small"}' },
        { id: "wfs_2", status: "completed", output: JSON.stringify('Nothing to "fix"') },
      ])
    }).pipe(Effect.provide(memory())),
  )

  it.live("an output that does not fit is refused with every problem, and the step stays open", () =>
    Effect.gen(function* () {
      const { workflow, send, take, steps } = yield* setup
      yield* take((yield* send("wfs_1", REVIEW)).id, 10)

      const unfit = yield* workflow.submit(AGENT, '{"verdict":"approve"}').pipe(Effect.flip)
      assert.strictEqual(unfit._tag, "InvalidWorkflowOutput")
      assert.strictEqual(
        unfit.message,
        'The output does not fit:\n- verdict: Expected "merge" | "fix first"\n- problems: Missing key',
      )
      const text = yield* workflow.submit(AGENT, "Looks good").pipe(Effect.flip)
      assert.match(text.message, /^The output is not JSON: /)
      assert.deepStrictEqual(yield* steps, [{ id: "wfs_1", status: "running", output: null }])

      yield* workflow.submit(AGENT, '{"verdict":"merge","problems":[]}')
    }).pipe(Effect.provide(memory())),
  )

  it.live("another agent cannot submit for the step", () =>
    Effect.gen(function* () {
      const { workflow, send, take, steps } = yield* setup
      yield* take((yield* send("wfs_1")).id, 10)
      assert.strictEqual((yield* workflow.submit(HELPER, "Not mine").pipe(Effect.flip))._tag, "NoOpenWorkflowStep")
      assert.deepStrictEqual(yield* steps, [{ id: "wfs_1", status: "running", output: null }])
    }).pipe(Effect.provide(memory())),
  )

  it.live("a step whose task still waits behind a turn takes no output", () =>
    Effect.gen(function* () {
      const { workflow, send } = yield* setup
      yield* send("wfs_1")
      assert.strictEqual((yield* workflow.submit(AGENT, "too early").pipe(Effect.flip))._tag, "NoOpenWorkflowStep")
    }).pipe(Effect.provide(memory())),
  )
})

describe("what vibest says about an agent of a workflow", () => {
  it.live("the agent is reminded once when its turn ends without an output", () =>
    Effect.gen(function* () {
      const { workflow, send, take, startTurn, endTurn, fromVibest } = yield* setup
      yield* take((yield* send("wfs_1", REVIEW)).id, 10)
      yield* endTurn(20)
      const [reminder, ...more] = yield* fromVibest
      assert.isEmpty(more)
      assert.strictEqual(reminder?.toSession, AGENT)
      assert.include(String(reminder?.text), "vibest workflow submit '<json>'")

      yield* startTurn(30)
      yield* endTurn(40)
      assert.lengthOf(yield* fromVibest, 1)

      yield* workflow.submit(AGENT, '{"verdict":"merge","problems":[]}')
      yield* take((yield* send("wfs_2")).id, 50)
      yield* workflow.submit(AGENT, "Done")
      yield* endTurn(60)
      assert.lengthOf(yield* fromVibest, 1)
    }).pipe(Effect.provide(memory())),
  )

  it.live("the starting session hears nothing about it, and another sender still hears about its own message", () =>
    Effect.gen(function* () {
      const { inbox, send, fromVibest } = yield* setup
      const task = yield* send("wfs_1")
      assert.isUndefined(yield* inbox.insertInbox({ sessionId: AGENT, text: "the agent exited" }))
      yield* inbox.tellSenders(AGENT, [task], "not delivered")
      assert.isEmpty(yield* fromVibest)

      const question = (yield* inbox.sendOnce(AGENT, "Which branch?", by(HELPER)))!.row!
      yield* inbox.tellSenders(AGENT, [task, question], "not delivered")
      yield* inbox.insertInbox({ sessionId: HELPER, text: "the helper exited" })
      assert.deepStrictEqual(
        (yield* fromVibest).map((row) => row.toSession),
        [HELPER, LEAD],
      )
    }).pipe(Effect.provide(memory())),
  )
})
