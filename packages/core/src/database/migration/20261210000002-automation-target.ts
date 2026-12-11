import { Effect, Schema } from "effect"

import type { Migration } from "../migration.ts"
import { AUTOMATION_SCHEMA, AUTOMATION_TARGET_MIGRATION_ID } from "../schema.sql.ts"

const rest = [Schema.Record(Schema.String, Schema.Json)] as const

const OldTrigger = Schema.StructWithRest(Schema.Struct({ tz: Schema.optional(Schema.String) }), rest)

const OldAction = Schema.StructWithRest(
  Schema.Struct({
    to: Schema.optional(
      Schema.Struct({ sessionId: Schema.optional(Schema.String), agent: Schema.optional(Schema.String) }),
    ),
    args: Schema.optional(Schema.Json),
  }),
  rest,
)

const OldPosition = Schema.StructWithRest(Schema.Struct({ id: Schema.optional(Schema.String) }), rest)

const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(schema))

const trigger = (raw: string) => {
  const { tz, ...kept } = decode(OldTrigger)(raw)

  return JSON.stringify(tz === undefined ? kept : { ...kept, timeZone: tz })
}

const action = (raw: string) => {
  const { to, args, ...kept } = decode(OldAction)(raw)

  const target =
    to?.sessionId !== undefined
      ? { type: "send", sessionId: to.sessionId }
      : to?.agent !== undefined
        ? { type: "run", agent: to.agent }
        : undefined

  return {
    action: JSON.stringify(args === undefined ? kept : { ...kept, codeArgs: args }),
    target: target === undefined ? null : JSON.stringify(target),
  }
}

const position = (raw: string) => {
  const { id, ...kept } = decode(OldPosition)(raw)

  return JSON.stringify(id === undefined ? kept : { ...kept, eventId: id })
}

export const automationTargetMigration: Migration = {
  id: AUTOMATION_TARGET_MIGRATION_ID,
  up: (tx) =>
    Effect.gen(function* () {
      const columns = yield* tx<{ name: string }>`SELECT name FROM pragma_table_info('automation')`

      if (columns.some((column) => column.name === "actor_type")) return

      const rows = yield* tx<{ id: string; trigger: string; action: string; eventPosition: string | null }>`
        SELECT id, trigger, action, event_position FROM automation`

      yield* tx`ALTER TABLE automation RENAME TO automation_previous`
      yield* tx`DROP INDEX IF EXISTS automation_project`
      yield* tx`DROP INDEX IF EXISTS automation_session`
      yield* tx`DROP INDEX IF EXISTS automation_active_due`

      for (const statement of AUTOMATION_SCHEMA) yield* tx.unsafe(statement)

      yield* tx`INSERT INTO automation (
          id, project_id, actor_type, actor_session_id, name, trigger, time_zone, action, status, next_due_at,
          expires_at, run_count, failures, last_run_at, last_message_id, last_outcome, last_output, retry_at, state,
          event_position, time_created, time_updated
        ) SELECT id, project_id, CASE WHEN session_id IS NULL THEN 'user' ELSE 'session' END, session_id, name,
          trigger, tz, action, status, next_due_at, expires_at, run_count, failures, last_run_at, last_message_id,
          last_outcome, last_output, retry_at, state, event_position, time_created, time_updated
        FROM automation_previous`
      yield* tx`DROP TABLE automation_previous`

      for (const row of rows) {
        const next = action(row.action)

        yield* tx`UPDATE automation SET trigger = ${trigger(row.trigger)}, action = ${next.action},
            target = ${next.target},
            event_position = ${row.eventPosition === null ? null : position(row.eventPosition)}
          WHERE id = ${row.id}`
      }
    }),
}
