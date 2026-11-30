import { Task } from "@vibest/schema/task"
import { Effect, Schema } from "effect"
import type { SqlClient } from "effect/sql"

type TaskRow = {
  readonly id: string
  readonly projectId: string
  readonly number: number
  readonly title: string
  readonly status: string
  readonly sessions: string
  readonly artifacts: string
  readonly createdAt: number
  readonly updatedAt: number
}

const NUMBER_REF = /^(?:[Tt]-)?([1-9]\d*)$/

const ID_REF = /^tsk_[0-9A-Za-z]{1,26}$/

const decodeInfo = Schema.decodeUnknownEffect(Task.Info)

const toInfo = (row: TaskRow) =>
  decodeInfo({ ...row, sessions: JSON.parse(row.sessions), artifacts: JSON.parse(row.artifacts) }).pipe(Effect.orDie)

export const taskSql = (sql: SqlClient.SqlClient) => {
  const select = sql`SELECT id, project_id, number, title, status, sessions, artifacts, created_at, updated_at FROM task`

  const resolve = (ref: string, projectId: string | undefined) =>
    Effect.gen(function* () {
      const number = NUMBER_REF.exec(ref)?.[1]

      if (number !== undefined) {
        if (projectId === undefined)
          return yield* new Task.InvalidTask({ message: `${ref} names a task by number; run it in a project` })

        const [row] =
          yield* sql<TaskRow>`${select} WHERE project_id = ${projectId} AND number = ${Number(number)}`.pipe(
            Effect.orDie,
          )

        return row === undefined ? yield* new Task.NoSuchTask({ ref }) : row
      }

      if (!ID_REF.test(ref)) return yield* new Task.NoSuchTask({ ref })

      const rows = yield* sql<TaskRow>`${select} WHERE id >= ${ref} AND id < ${`${ref}~`}
        ${projectId === undefined ? sql`` : sql`AND project_id = ${projectId}`} ORDER BY id LIMIT 11`.pipe(Effect.orDie)

      if (rows.length === 0) return yield* new Task.NoSuchTask({ ref })

      if (rows.length > 1) return yield* new Task.AmbiguousTask({ prefix: ref, matches: rows.map((row) => row.id) })

      return rows[0]!
    })

  return {
    resolve: (ref: string, projectId?: string) => resolve(ref, projectId).pipe(Effect.flatMap(toInfo)),

    nextNumber: (projectId: string) =>
      sql<{
        number: number
      }>`SELECT coalesce(max(number), 0) + 1 AS number FROM task WHERE project_id = ${projectId}`.pipe(
        Effect.map((rows) => rows[0]!.number),
        Effect.orDie,
      ),

    byId: (id: string) =>
      sql<TaskRow>`${select} WHERE id = ${id}`.pipe(
        Effect.orDie,
        Effect.flatMap((rows) => toInfo(rows[0]!)),
      ),

    list: (projectId: string, status?: Task.Status) =>
      sql<TaskRow>`${select} WHERE project_id = ${projectId}
        ${status === undefined ? sql`` : sql`AND status = ${status}`} ORDER BY number`.pipe(
        Effect.orDie,
        Effect.flatMap((rows) => Effect.forEach(rows, toInfo)),
      ),
  }
}
