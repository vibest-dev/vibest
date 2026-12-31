import { assert, describe, it } from "@effect/vitest"
import { automationSql } from "@vibest/core/automation/sql"
import { databaseWithBusAndSql, session, testIdentity } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { InboxStore } from "@vibest/core/inbox/store"
import { SessionStore } from "@vibest/core/session/store"
import { Automation } from "@vibest/schema/automation"
import { SessionId } from "@vibest/schema/id"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

const CREATOR = SessionId.make("ses_aaaaaaaaaaaa0000000000000C")
const S = SessionId.make("ses_aaaaaaaaaaaa0000000000000A")
const AUT = Automation.ID.make("aut_000000000001Unattended0001")
const OTHER_AUT = Automation.ID.make("aut_000000000002Unattended0002")
const RUN = `aut:${AUT}:1`
const LATER = `aut:${AUT}:2`
const FOREIGN = `aut:${OTHER_AUT}:1`

describe("an execution an automation started", () => {
  it.effect("is unattended and unfinished until it ends; the next one a person starts is not", () =>
    Effect.gen(function* () {
      const store = yield* SessionStore.Service
      const inbox = yield* InboxStore.Service
      const project = yield* projectOf("life")
      const automations = automationSql(yield* SqlClient.SqlClient)
      yield* store.insertSession(session(S), project, { task: "check", request: RUN })
      assert.isTrue(yield* automations.hasUnfinishedRun(project, RUN))

      const first = (yield* store.startExecution(S, 10)).execution
      yield* inbox.linkTask(S)
      assert.strictEqual((yield* store.unattended(S))?.request, RUN)
      assert.isTrue(yield* automations.hasUnfinishedRun(project, RUN))

      yield* store.closeExecution(S, first, "completed")
      assert.isFalse(yield* automations.hasUnfinishedRun(project, RUN))

      yield* store.startExecution(S, 20)
      assert.isUndefined(yield* store.unattended(S))
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect(
    "stays unattended on later rounds sent by the owning automation, not on another automation or a person",
    () =>
      Effect.gen(function* () {
        const store = yield* SessionStore.Service
        const inbox = yield* InboxStore.Service
        const project = yield* projectOf("life")
        const automations = automationSql(yield* SqlClient.SqlClient)
        const actor = { type: "session", environmentId: testIdentity.id, sessionId: CREATOR } as const

        yield* store.insertSession(session(CREATOR), project)
        yield* store.insertSession(session(S), project, { parentSessionId: CREATOR, task: "round 1", request: RUN })
        yield* automations.insert({
          id: AUT,
          projectId: project,
          actor,
          name: "nightly",
          trigger: { type: "every", every: "1h" },
          timeZone: "UTC",
          action: { type: "prompt", prompt: "check" },
          target: { type: "run", agent: "general", session: "same" },
          nextDueAt: 1000,
          expiresAt: null,
          eventPosition: null,
          timeCreated: 1,
          timeUpdated: 1,
        })
        yield* automations.settle({ id: AUT, runCount: 0 }, { runCount: 1, lastMessageId: RUN, agentSessionId: S })

        const first = (yield* store.startExecution(S, 10)).execution
        yield* inbox.linkTask(S)
        yield* store.closeExecution(S, first, "completed")

        yield* inbox.sendOnce(S, "round 2", actor, LATER)
        const batch = yield* inbox.takeInbox(S, undefined)

        const second = yield* store.acceptClaim(
          S,
          batch!.rows.map((row) => row.id),
        )

        assert.strictEqual((yield* store.unattended(S))?.request, LATER)
        assert.isTrue(yield* automations.isSessionBusy(S))
        yield* store.closeExecution(S, second!, "completed")
        assert.isFalse(yield* automations.isSessionBusy(S))

        yield* inbox.sendOnce(S, "from another automation", actor, FOREIGN)
        const foreignBatch = yield* inbox.takeInbox(S, undefined)

        const third = yield* store.acceptClaim(
          S,
          foreignBatch!.rows.map((row) => row.id),
        )

        assert.isUndefined(yield* store.unattended(S))
        yield* store.closeExecution(S, third!, "completed")

        yield* store.startExecution(S, 50)
        assert.isUndefined(yield* store.unattended(S))
      }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )
})
