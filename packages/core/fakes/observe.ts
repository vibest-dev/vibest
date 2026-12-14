import { DurableEvents } from "@vibest/schema/durable-event-manifest"
import type { SessionId } from "@vibest/schema/id"
import { Clock, Duration, Effect, Fiber, Path, Predicate, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

import { Integration } from "../src/harness/integration.ts"
import { Harnesses } from "../src/harness/registry.ts"
import { Session } from "../src/session.ts"
import { executionEndFrom } from "../src/session/replies.ts"
import { SessionStore } from "../src/session/store.ts"
import { systemPromptRoot } from "../src/session/system-prompt.ts"

export class GaveUp extends Schema.TaggedError<GaveUp>()("GaveUp", { helper: Schema.String }) {}

const isTestClock = (clock: Clock.Clock): clock is TestClock.TestClock => "withLive" in clock

const ioPause = Effect.sleep("10 millis")

export const yieldToIo = Clock.clockWith((clock) => (isTestClock(clock) ? clock.withLive(ioPause) : ioPause))

const UNTIL_ATTEMPTS = 2000

const poll = <A, E, R, R2>(
  f: Effect.Effect<A, E, R>,
  done: Predicate.Predicate<A>,
  step: Effect.Effect<void, never, R2>,
  attempts: number,
  helper: string,
) =>
  f.pipe(
    Effect.tap((a) => (done(a) ? Effect.void : step)),
    Effect.repeat({ until: done, times: attempts }),
    Effect.filterOrFail(done, () => new GaveUp({ helper })),
  )

export function until<A, B extends A, E, R>(
  f: Effect.Effect<A, E, R>,
  done: Predicate.Refinement<A, B>,
): Effect.Effect<B, E | GaveUp, R>
export function until<A, E, R>(f: Effect.Effect<A, E, R>, done: Predicate.Predicate<A>): Effect.Effect<A, E | GaveUp, R>
export function until<A, E, R>(f: Effect.Effect<A, E, R>, done: Predicate.Predicate<A>) {
  return poll(f, done, yieldToIo, UNTIL_ATTEMPTS, "until")
}

export const settled = Effect.gen(function* () {
  const sessions = yield* Session.Service
  yield* yieldToIo
  yield* until(sessions.inMemory, (m) => m.locks === 0)
})

export const untilVirtual = <A, E, R>(
  f: Effect.Effect<A, E, R>,
  done: Predicate.Predicate<A>,
  step: Duration.Input = "100 millis",
) => poll(f, done, yieldToIo.pipe(Effect.andThen(TestClock.adjust(step))), 1000, "untilVirtual")

export const joinVirtual = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(effect)
    yield* untilVirtual(
      Effect.sync(() => fiber.pollUnsafe()),
      (exit) => exit !== undefined,
    )

    return yield* Fiber.join(fiber)
  })

export const settleEntry = (sessions: Session.Interface, entryId: SessionId) => sessions.check(entryId)

export const atMostEntryTracked = (m: { readonly tracked: number; readonly locks: number }) =>
  m.tracked <= 1 && m.locks === 0

export const writeEnd = (id: SessionId, harness: string, payload: Schema.JsonObject, offsetMs = 1000) =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const adapter = yield* (yield* Harnesses.Service).get(harness)
    const at = (yield* Clock.currentTimeMillis) + offsetMs
    const named = payload.executionId

    const bound = Predicate.isNumber(named) || harness !== "pi" ? named : yield* sessionStore.openExecution(id)

    const grokStop = () => {
      const event = { hook_event_name: "Stop", reason: "end_turn", ...payload }

      return "lastAssistantMessage" in payload || !Predicate.isString(payload.text)
        ? event
        : { ...event, lastAssistantMessage: payload.text }
    }

    const withHook =
      harness === "agy" && payload.hookEventName === undefined
        ? { hookEventName: "Stop", ...payload }
        : harness === "grok" && payload.hook_event_name === undefined
          ? grokStop()
          : (harness === "pi" || harness.endsWith("-pi")) && payload.type === undefined
            ? { type: "execution.end", ...payload }
            : payload

    const body = Predicate.isNumber(bound) ? { ...withHook, executionId: bound } : withHook
    const observed = adapter.executionEnd === undefined ? undefined : yield* adapter.executionEnd(body)

    if (observed === undefined) return
    yield* (yield* Integration.Service).observedEnd({ id, harness }, executionEndFrom(adapter, observed, at))
  })

const decodeEventData = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)))

export const eventsOf = (sessionId: string, type?: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const versioned =
      type === undefined
        ? undefined
        : /\.\d+$/.test(type)
          ? [type]
          : [...DurableEvents].flatMap(([key, definition]) => (definition.type === type ? [key] : []))

    const rows = yield* sql<{
      seq: number
      type: string
      created: number
      data: string
    }>`SELECT seq, type, created, data
      FROM event WHERE aggregate_id = ${sessionId} ${versioned === undefined ? sql`` : sql`AND ${sql.in("type", versioned)}`} ORDER BY seq`

    return rows.map((r) => ({
      id: r.seq,
      type: r.type.replace(/\.\d+$/, ""),
      at: r.created,
      data: decodeEventData(r.data),
    }))
  }).pipe(Effect.orDie)

export const replyText = (id: string) => replyOf(id).pipe(Effect.map((reply) => reply ?? ""))

export const replyOf = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const [row] = yield* sql<{ reply: string | null }>`SELECT reply FROM execution
      WHERE session_id = ${id} AND outcome IS NOT NULL ORDER BY id DESC LIMIT 1`.pipe(Effect.orDie)

    return row?.reply ?? undefined
  })

export const EXECUTIONS = `(SELECT t.id, t.session_id, t.started_at, t.ended_at,
    (SELECT max(i.id) FROM inbox i WHERE i.recipient_session_id = t.session_id AND i.recipient_execution_id = t.id) AS inbox_id,
    coalesce(t.typed, (SELECT group_concat(c, char(10) || char(10)) FROM (SELECT i.text AS c
      FROM inbox i WHERE i.recipient_session_id = t.session_id AND i.recipient_execution_id = t.id ORDER BY i.id)), '') AS input,
    coalesce(t.outcome, 'working') AS status,
    t.reply AS output
  FROM execution t)`

export const processEnds = (sessionId: string) =>
  eventsOf(sessionId, "process.ended").pipe(
    Effect.map((rows) => rows.map((r) => r.data.reason).filter((reason) => reason !== "superseded")),
  )

export const systemPromptFile = (id: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path

    return path.join(yield* systemPromptRoot, id, "system-prompt.md")
  })
