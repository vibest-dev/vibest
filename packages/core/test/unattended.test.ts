import { assert, describe, it } from "@effect/vitest"
import { automationSql } from "@vibest/core/automation/sql"
import { databaseWithBusAndSql, session } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { InboxStore } from "@vibest/core/inbox/store"
import { SessionStore } from "@vibest/core/session/store"
import { SessionId } from "@vibest/schema/id"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

const S = SessionId.make("ses_aaaaaaaaaaaa0000000000000A")
const RUN = "aut:auto_1:1"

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
      const [task] = yield* inbox.pendingInbox(S)
      yield* inbox.setInboxStatus(S, [task!.id], "delivered", "pending", first)
      assert.isTrue(yield* store.unattended(S))
      assert.isTrue(yield* automations.hasUnfinishedRun(project, RUN))

      yield* store.closeExecution(S, first, "completed")
      assert.isFalse(yield* automations.hasUnfinishedRun(project, RUN))

      yield* store.startExecution(S, 20)
      assert.isFalse(yield* store.unattended(S))
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )
})
