import type { Environment } from "@vibest/schema/environment"
import type { Actor } from "@vibest/schema/event"
import { SessionPrefix } from "@vibest/schema/id"
import type { Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { Effect } from "effect"
import type { SqlClient } from "effect/sql"

import type { Bus } from "../bus.ts"

export interface RunLinks {
  readonly from?: ReadonlyArray<string> | undefined
  readonly to?: ReadonlyArray<string> | undefined
  readonly with?: ReadonlyArray<string> | undefined
}

export type EdgeSpec<R = Session.Ref> =
  | { readonly type: "mutual"; readonly sessions: ReadonlyArray<R> }
  | { readonly type: "directed"; readonly from: ReadonlyArray<R>; readonly to: ReadonlyArray<R> }
  | { readonly type: "chain"; readonly sessions: ReadonlyArray<R> }

export const dedupePairs = <T>(
  items: ReadonlyArray<readonly [T, T]>,
  keyOf: (item: T) => string,
): ReadonlyArray<readonly [T, T]> => {
  const pairs: Array<readonly [T, T]> = []
  const seen = new Set<string>()

  for (const [from, to] of items) {
    const fk = keyOf(from)
    const tk = keyOf(to)

    if (fk === tk) continue
    const key = `${fk}\0${tk}`

    if (seen.has(key)) continue
    seen.add(key)
    pairs.push([from, to])
  }

  return pairs
}

export const expandEdgeSpec = <Ref, T, E1, E2, R>(
  spec: EdgeSpec<Ref>,
  resolve: (ref: Ref) => Effect.Effect<T, E1, R>,
  keyOf: (item: T) => string,
  fail: (message: string) => Effect.Effect<never, E2>,
): Effect.Effect<ReadonlyArray<readonly [T, T]>, E1 | E2, R> =>
  Effect.gen(function* () {
    const raw: Array<readonly [T, T]> = []

    if (spec.type === "mutual") {
      const resolved = yield* Effect.forEach(spec.sessions, resolve)
      const unique = new Map<string, T>()

      for (const item of resolved) if (!unique.has(keyOf(item))) unique.set(keyOf(item), item)
      const items = [...unique.values()]

      if (items.length < 2) return yield* fail("give at least two distinct sessions")

      for (const a of items) for (const b of items) raw.push([a, b])

      return dedupePairs(raw, keyOf)
    }

    if (spec.type === "directed") {
      const from = yield* Effect.forEach(spec.from, resolve)
      const to = yield* Effect.forEach(spec.to, resolve)

      if (from.length === 0 || to.length === 0) return yield* fail("give at least one source and one target session")

      if (from.length === 1 && to.length === 1 && keyOf(from[0]!) === keyOf(to[0]!))
        return yield* fail("a session cannot target itself")

      for (const a of from) for (const b of to) raw.push([a, b])

      const pairs = dedupePairs(raw, keyOf)

      if (pairs.length === 0) return yield* fail("a session cannot target itself")

      return pairs
    }

    const items = yield* Effect.forEach(spec.sessions, resolve)

    if (items.length < 2) return yield* fail("give at least two sessions for --chain")

    for (let i = 0; i + 1 < items.length; i++) {
      const a = items[i]!
      const b = items[i + 1]!

      if (keyOf(a) === keyOf(b)) return yield* fail("a session cannot target itself")
      raw.push([a, b])
    }

    return dedupePairs(raw, keyOf)
  })

export const queryRemoteEdges = (
  sql: SqlClient.SqlClient,
  local: Environment.Id,
  fromSessionId: string,
  target: string,
  remoteId: Environment.Id,
) => {
  if (!SessionPrefix.test(target) || remoteId === local)
    return Effect.succeed<ReadonlyArray<{ session: Session.Id }>>([])

  return sql<{ session: Session.Id }>`SELECT to_session_id AS session FROM session_edge
    WHERE from_environment_id = ${local} AND from_session_id=${fromSessionId} AND to_environment_id=${remoteId}
      AND to_session_id >= ${target} AND to_session_id < ${`${target}~`} ORDER BY to_session_id LIMIT 11`
}

export const sessionEdges = (sql: SqlClient.SqlClient, bus: Bus.Interface, local: Environment.Id) => {
  const { publish, transaction: tx } = bus

  const mutateEdges = (edges: ReadonlyArray<Session.Edge>, add: boolean, actor?: Actor) =>
    tx(
      Effect.gen(function* () {
        const out: Session.Edge[] = []

        for (const edge of edges) {
          const { from, to } = edge

          if (from.environmentId === to.environmentId && from.sessionId === to.sessionId) continue

          if (from.environmentId !== local && to.environmentId !== local)
            return yield* Effect.die(new Error("An edge must have a local endpoint"))

          const exists =
            (yield* sql`SELECT 1 FROM session_edge WHERE from_environment_id=${from.environmentId} AND from_session_id=${from.sessionId}
          AND to_environment_id=${to.environmentId} AND to_session_id=${to.sessionId}`).length > 0

          if (add !== exists)
            yield* publish(add ? SessionEvent.Linked : SessionEvent.Unlinked, {
              sessionId: from.environmentId === local ? from.sessionId : to.sessionId,
              from,
              to,
              ...(actor !== undefined && { actor }),
            })
          out.push(edge)
        }

        return out
      }),
    ).pipe(Effect.orDie)

  return {
    sessionParents: Effect.fn("SessionStore.sessionParents")((ids: ReadonlyArray<string>) =>
      (ids.length === 0
        ? Effect.succeed<ReadonlyArray<{ id: string; parentSessionId: string | null }>>([])
        : sql<{ id: string; parentSessionId: string | null }>`SELECT id, parent_session_id FROM session
            WHERE ${sql.in("id", ids)}`
      ).pipe(
        Effect.map((rows) => new Map(rows.map((row) => [row.id, row.parentSessionId]))),
        Effect.orDie,
      ),
    ),

    sessionEdges: Effect.fn("SessionStore.sessionEdges")(function* (ids: ReadonlyArray<string>) {
      const byFrom = new Map<string, Session.Ref[]>()

      if (ids.length === 0) return byFrom

      const rows = yield* sql<
        Session.Ref & { fromSessionId: string }
      >`SELECT from_session_id,to_environment_id AS environment_id,to_session_id AS session_id
        FROM session_edge WHERE from_environment_id=${local} AND ${sql.in("from_session_id", ids)} ORDER BY to_environment_id,to_session_id`.pipe(
        Effect.orDie,
      )

      for (const { fromSessionId, ...ref } of rows) {
        const list = byFrom.get(fromSessionId)

        if (list === undefined) byFrom.set(fromSessionId, [ref])
        else list.push(ref)
      }

      return byFrom
    }),

    linkedTargets: Effect.fn("SessionStore.linkedTargets")(
      (id: string, exclude?: { id: string; remote?: string | undefined }) =>
        sql<{
          id: string
          environmentId: Environment.Id
          title: string | null
        }>`SELECT e.to_session_id AS id, e.to_environment_id AS environment_id,s.title
        FROM session_edge e LEFT JOIN session s ON e.to_environment_id=${local} AND s.id=e.to_session_id
        WHERE e.from_environment_id=${local} AND e.from_session_id=${id}
          AND (e.to_environment_id!=${local} OR (s.id IS NOT NULL AND s.ended_at IS NULL))
          ${exclude === undefined ? sql`` : sql`AND NOT (e.to_environment_id=${exclude.remote ?? local} AND e.to_session_id=${exclude.id})`}
        ORDER BY e.to_environment_id!=${local},s.created_at,s.rowid,e.to_environment_id,e.to_session_id`.pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              id: row.id,
              label:
                row.environmentId === local ? (row.title ? `agent ${row.title}` : row.id) : `on ${row.environmentId}`,
              ...(row.environmentId !== local && { environmentId: row.environmentId }),
            })),
          ),
          Effect.orDie,
        ),
    ),

    linkSessions: Effect.fn("SessionStore.linkSessions")((edges: ReadonlyArray<Session.Edge>, actor?: Actor) =>
      mutateEdges(edges, true, actor),
    ),

    unlinkSessions: Effect.fn("SessionStore.unlinkSessions")((edges: ReadonlyArray<Session.Edge>, actor?: Actor) =>
      mutateEdges(edges, false, actor),
    ),
  }
}
