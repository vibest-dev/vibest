import { assert, describe, it } from "@effect/vitest"
import { automationSql, toInfo } from "@vibest/core/automation/sql"
import { open } from "@vibest/core/database/migration"
import { installReleased } from "@vibest/core/fakes/released-schemas"
import { memorySqlite } from "@vibest/core/fakes/sqlite"
import { Environment } from "@vibest/schema/environment"
import { Effect } from "effect"

const L = Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")

describe("automation agent_session_id migration", () => {
  it.effect("migrates existing automations from 0.0.12 with null agent_session_id and keeps run targets readable", () =>
    Effect.gen(function* () {
      const sql = yield* installReleased("0.0.12", L)

      yield* sql`INSERT INTO automation (
        id, project_id, actor_type, actor_session_id, name, trigger, time_zone, action, target, status,
        next_due_at, run_count, failures, time_created, time_updated
      ) VALUES (
        'aut_000000000001Released000001',
        'prj_000000000001Released000001',
        'session',
        'ses_000000000001Released000001',
        'nightly',
        ${JSON.stringify({ type: "every", every: "1h" })},
        'UTC',
        ${JSON.stringify({ type: "prompt", prompt: "check" })},
        ${JSON.stringify({ type: "run", agent: "general" })},
        'active',
        1000,
        2,
        0,
        100,
        200
      )`

      yield* open(L)

      const columns = (yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('automation') ORDER BY cid`).map(
        ({ name }) => name,
      )

      assert.include(columns, "agent_session_id")
      const row = yield* automationSql(sql).get("aut_000000000001Released000001")
      assert.isDefined(row)
      assert.isNull(row!.agentSessionId)
      const info = toInfo(row!)
      assert.deepStrictEqual(info.target, { type: "run", agent: "general" })
      assert.isUndefined(info.agentSessionId)
    }).pipe(Effect.provide(memorySqlite)),
  )
})
