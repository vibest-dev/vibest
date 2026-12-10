import { assert, describe, it } from "@effect/vitest"
import {
  Automation,
  AutomationEventStream,
  AutomationStore,
  followingSlot,
  nextCron,
  parseTime,
} from "@vibest/core/automation"
import { Bus, equalToReplay } from "@vibest/core/bus"
import { Database } from "@vibest/core/database/database"
import { open } from "@vibest/core/database/migration"
import {
  AUTOMATION_MIGRATION_ID,
  CORE_PROJECTION_SCHEMA,
  inspectSchema,
  LOG_SCHEMA,
  OPENCODE_IDS_MIGRATION_ID,
  TASK_ATTENTION_MIGRATION_ID,
  PROJECT_ID_MIGRATION_ID,
  PROJECT_ARCHIVE_MIGRATION_ID,
  ISSUE_MIGRATION_ID,
  INBOX_STEER_MIGRATION_ID,
  SESSION_CHOICE_MIGRATION_ID,
  EVENT_LOG_MIGRATION_ID,
  AUTOMATION_FOLDER_MIGRATION_ID,
  ONE_MACHINE_MIGRATION_ID,
  VOCABULARY_MIGRATION_ID,
  ACTOR_MIGRATION_ID,
  ACTOR_NAMES_MIGRATION_ID,
} from "@vibest/core/database/schema.sql"
import { Projectors } from "@vibest/core/reactor"
import { Automation as AutomationSchema } from "@vibest/schema/automation"
import { randomId } from "@vibest/schema/id"
import { Identifier } from "@vibest/schema/identifier"
import { Mcp as McpSchema } from "@vibest/schema/mcp"
import { ProjectEvent } from "@vibest/schema/project-event"
import { SessionEvent } from "@vibest/schema/session-event"
import { memorySqlite } from "@vibest/testkit/bun"
import { Clock, Cron, DateTime, Deferred, Duration, Effect, Exit, Fiber, Layer, Option, Queue, Result } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

import { makeHarness, PROJECT_ID, SESSION_ID } from "./automation-harness.ts"

describe("Automation core", () => {
  it("parses relative, ISO offset, and zoned wall-clock times, coalesces missed every slots, and guards DST fallback", () => {
    const utc = DateTime.zoneMakeNamedUnsafe("UTC")
    const base = Date.parse("2026-11-01T00:00:00Z")

    const rel = parseTime("in 10 minutes", utc, base)
    assert.isTrue(Option.isSome(rel))

    if (Option.isSome(rel)) assert.strictEqual(rel.value, base + 10 * 60_000)

    const iso = parseTime("2026-11-01T05:30:00Z", utc, base)
    assert.isTrue(Option.isSome(iso))

    if (Option.isSome(iso)) assert.strictEqual(iso.value, Date.parse("2026-11-01T05:30:00Z"))

    const ny = DateTime.zoneMakeNamedUnsafe("America/New_York")
    const zoned = parseTime("2026-11-02T09:00", ny, base)
    assert.isTrue(Option.isSome(zoned))

    if (Option.isSome(zoned)) assert.strictEqual(zoned.value, Date.parse("2026-11-02T14:00:00Z"))

    const coalesced = followingSlot({ type: "every", every: "5 minutes" }, "UTC", base, base + 27 * 60_000)
    assert.strictEqual(coalesced, base + 30 * 60_000)

    const dstCron = Cron.parseUnsafe("30 1 * * *", "America/New_York")
    const duringFallback = Date.parse("2026-11-01T05:30:00Z")
    const afterDst = nextCron(dstCron, duringFallback)
    assert.isDefined(afterDst)
    assert.isAbove(afterDst!, duringFallback)
  })

  it.effect(
    "runs 0-token CodeMode gate for 2 quiet ticks then delivers on tick 3, writes zero event rows, and physically deletes on remove",
    () =>
      Effect.gen(function* () {
        const harness = makeHarness({
          executeCode: (request) => {
            const input = request.bindings?.input as { readonly state: { seen?: number } | null; readonly runs: number }
            const seen = (input.state?.seen ?? 0) + 1

            if (seen < 3) {
              return Effect.succeed({
                ok: true,
                value: { state: { seen } },
                logs: [`quiet check ${seen}`],
                calls: [],
                storeWrites: { set: {}, delete: [] },
              })
            }

            return Effect.succeed({
              ok: true,
              value: { state: { seen }, done: true, send: { prompt: "Alert! Threshold reached." } },
              logs: [`triggering on ${seen}`],
              calls: [],
              storeWrites: { set: {}, delete: [] },
            })
          },
        })

        yield* Effect.gen(function* () {
          const automation = yield* Automation.Service
          const { sql } = yield* Database.Service

          const created = yield* automation.create({
            name: "watcher",
            projectId: PROJECT_ID,
            sessionId: SESSION_ID,
            trigger: { type: "every", every: "1 minute" },
            action: { type: "code", code: "return null" },
          })

          assert.strictEqual(created.status, "active")
          assert.strictEqual(created.runCount, 0)

          yield* TestClock.adjust(Duration.minutes(1))
          const after1 = yield* automation.get(created.automationId)
          assert.strictEqual(after1.runCount, 1)
          assert.deepStrictEqual(after1.state, { seen: 1 })
          assert.strictEqual(harness.sent.length, 0)
          assert.strictEqual(harness.ran.length, 0)

          yield* TestClock.adjust(Duration.minutes(1))
          const after2 = yield* automation.get(created.automationId)
          assert.strictEqual(after2.runCount, 2)
          assert.deepStrictEqual(after2.state, { seen: 2 })
          assert.strictEqual(harness.sent.length, 0)

          yield* TestClock.adjust(Duration.minutes(1))
          const after3 = yield* automation.get(created.automationId)
          assert.strictEqual(after3.runCount, 3)
          assert.strictEqual(after3.status, "done")
          assert.deepStrictEqual(after3.state, { seen: 3 })
          assert.strictEqual(harness.sent.length, 1)
          assert.strictEqual(harness.sent[0]?.id, SESSION_ID)
          assert.strictEqual(harness.sent[0]?.message, "Alert! Threshold reached.")
          assert.strictEqual(harness.sent[0]?.request, `aut:${created.automationId}:3:send`)

          const logged = yield* sql<{ type: string }>`SELECT type FROM event`
          assert.isFalse(logged.some((e) => e.type.startsWith("automation.")))

          yield* automation.remove(created.automationId)
          const remaining = yield* sql<{ id: string }>`SELECT id FROM automation WHERE id = ${created.automationId}`
          assert.strictEqual(remaining.length, 0)
        }).pipe(Effect.provide(harness.layer))
      }),
  )

  it.effect(
    "coalesces 5 missed intervals during downtime into 1 run and does not commit state on failed delivery",
    () =>
      Effect.gen(function* () {
        const harness = makeHarness({
          failSend: true,
          executeCode: () =>
            Effect.succeed({
              ok: true,
              value: { state: { mutated: true }, done: true, send: { prompt: "Should fail delivery" } },
              logs: [],
              calls: [],
              storeWrites: { set: {}, delete: [] },
            }),
        })

        yield* Effect.gen(function* () {
          const automation = yield* Automation.Service
          const store = yield* AutomationStore.Service

          const created = yield* automation.create({
            name: "downtime-test",
            projectId: PROJECT_ID,
            sessionId: SESSION_ID,
            trigger: { type: "every", every: "5 minutes" },
            action: { type: "code", code: "return null" },
          })

          yield* TestClock.setTime((yield* Clock.currentTimeMillis) + 27 * 60_000)
          yield* automation.tick

          const after = yield* store.get(created.automationId)
          assert.strictEqual(after.status, "paused")
          assert.strictEqual(after.runCount, 0)
          assert.isUndefined(after.state)
          assert.include(after.lastOutput ?? "", "missing session")
        }).pipe(Effect.provide(harness.layer))
      }),
  )

  it.effect("auto-pauses scheduled CodeMode automation after MAX_CODE_FAILURES = 3 consecutive transient errors", () =>
    Effect.gen(function* () {
      const harness = makeHarness({
        executeCode: () =>
          Effect.succeed({
            ok: false,
            error: { kind: "script_error", message: "transient upstream error" },
            logs: [],
            calls: [],
          }),
      })

      yield* Effect.gen(function* () {
        const automation = yield* Automation.Service

        const created = yield* automation.create({
          name: "flaky-gate",
          projectId: PROJECT_ID,
          sessionId: SESSION_ID,
          trigger: { type: "every", every: "5 minutes" },
          action: { type: "code", code: "return null" },
        })

        yield* TestClock.adjust(Duration.minutes(5))
        const after1 = yield* automation.get(created.automationId)
        assert.strictEqual(after1.status, "active")
        assert.strictEqual(after1.failures, 1)

        yield* TestClock.adjust(Duration.minutes(1))
        const after2 = yield* automation.get(created.automationId)
        assert.strictEqual(after2.status, "active")
        assert.strictEqual(after2.failures, 2)

        yield* TestClock.adjust(Duration.minutes(1))
        const after3 = yield* automation.get(created.automationId)
        assert.strictEqual(after3.status, "paused")
        assert.strictEqual(after3.failures, 3)
        assert.include(after3.lastOutput ?? "", "Paused after 3 failed runs")
      }).pipe(Effect.provide(harness.layer))
    }),
  )

  it.effect("rejects past at time and freezes relative at trigger to an ISO instant across pause/resume", () =>
    Effect.gen(function* () {
      const harness = makeHarness()

      yield* Effect.gen(function* () {
        const automation = yield* Automation.Service
        const base = Date.parse("2026-11-25T12:00:00Z")
        yield* TestClock.setTime(base)

        const pastExit = yield* automation
          .create({
            name: "past-at",
            projectId: PROJECT_ID,
            sessionId: SESSION_ID,
            trigger: { type: "at", at: "2026-11-25T11:59:00Z" },
            action: { type: "code", code: "return null" },
          })
          .pipe(Effect.exit)

        assert.isTrue(Exit.isFailure(pastExit))

        const created = yield* automation.create({
          name: "frozen-at",
          projectId: PROJECT_ID,
          sessionId: SESSION_ID,
          trigger: { type: "at", at: "in 10 minutes", tz: "UTC" },
          action: { type: "code", code: "return null" },
        })

        assert.strictEqual(created.trigger.type, "at")

        if (created.trigger.type === "at") {
          assert.strictEqual(created.trigger.at, "2026-11-25T12:10:00.000Z")
        }

        yield* automation.pause(created.automationId)
        yield* TestClock.adjust(Duration.minutes(5))
        const resumed = yield* automation.resume(created.automationId)
        assert.strictEqual(resumed.nextDueAt, Date.parse("2026-11-25T12:10:00.000Z"))
      }).pipe(Effect.provide(harness.layer))
    }),
  )

  it.effect(
    "settle optimistic CAS preserves concurrent pause during in-flight CodeMode run and prevents double-increment on stale run_count",
    () =>
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()

        const harness = makeHarness({
          executeCode: () =>
            Effect.gen(function* () {
              yield* Deferred.succeed(started, undefined)
              yield* Deferred.await(release)

              return {
                ok: true,
                value: { state: { completed: true } },
                logs: ["finished"],
                calls: [],
                storeWrites: { set: {}, delete: [] },
              }
            }),
        })

        yield* Effect.gen(function* () {
          const automation = yield* Automation.Service
          const store = yield* AutomationStore.Service

          const created = yield* automation.create({
            name: "cas-pause-race",
            projectId: PROJECT_ID,
            sessionId: SESSION_ID,
            trigger: { type: "every", every: "5 minutes" },
            action: { type: "code", code: "return null" },
          })

          const inFlight = yield* Effect.forkChild(automation.runNow(created.automationId))
          yield* Deferred.await(started)

          const paused = yield* automation.pause(created.automationId)
          assert.strictEqual(paused.status, "paused")

          yield* Deferred.succeed(release, undefined)
          const afterRun = yield* Fiber.join(inFlight)

          assert.strictEqual(afterRun.status, "paused")
          assert.strictEqual(afterRun.runCount, 1)
          assert.deepStrictEqual(afterRun.state, { completed: true })

          const staleRow = { id: created.automationId, runCount: 0 }
          yield* store.settle(
            staleRow,
            { runCount: 99, state: { clobbered: true }, timeUpdated: 999 },
            { evenIfPaused: true },
          )

          const afterStale = yield* automation.get(created.automationId)
          assert.strictEqual(afterStale.runCount, 1)
          assert.deepStrictEqual(afterStale.state, { completed: true })
        }).pipe(Effect.provide(harness.layer))
      }),
  )

  it.effect("an update during a run waits for it and keeps every field the run and the other updates wrote", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()

      const harness = makeHarness({
        executeCode: () =>
          Effect.gen(function* () {
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(release)

            return {
              ok: true,
              value: { state: { ran: true } },
              logs: [],
              calls: [],
              storeWrites: { set: {}, delete: [] },
            }
          }),
      })

      yield* Effect.gen(function* () {
        const automation = yield* Automation.Service

        const created = yield* automation.create({
          name: "edit-during-run",
          projectId: PROJECT_ID,
          sessionId: SESSION_ID,
          trigger: { type: "every", every: "1 hour" },
          action: { type: "code", code: "return null" },
        })

        const run = yield* Effect.forkChild(automation.runNow(created.automationId))
        yield* Deferred.await(started)

        const retimed = yield* Effect.forkChild(
          automation.update(created.automationId, { trigger: { type: "every", every: "3 hours" } }),
        )

        const retargeted = yield* Effect.forkChild(
          automation.update(created.automationId, { to: { agent: "general" } }),
        )

        yield* Effect.repeat(Effect.yieldNow, { times: 20 })
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(run)
        yield* Fiber.join(retimed)
        yield* Fiber.join(retargeted)

        const after = yield* automation.get(created.automationId)

        assert.deepStrictEqual(after.trigger, { type: "every", every: "3 hours" })
        assert.deepStrictEqual(after.action.to, { agent: "general" })
        assert.strictEqual(after.runCount, 1)
        assert.deepStrictEqual(after.state, { ran: true })
      }).pipe(Effect.provide(harness.layer))
    }),
  )

  it.effect("coalesces unread timer prompt deliveries using last_message_id against pending inbox rows", () =>
    Effect.gen(function* () {
      const harness = makeHarness()

      yield* Effect.gen(function* () {
        const automation = yield* Automation.Service
        const { sql } = yield* Database.Service

        const created = yield* automation.create({
          name: "unread-coalesce",
          projectId: PROJECT_ID,
          sessionId: SESSION_ID,
          trigger: { type: "every", every: "1 minute" },
          action: { type: "prompt", prompt: "Check build status" },
        })

        yield* TestClock.adjust(Duration.minutes(1))
        const after1 = yield* automation.get(created.automationId)
        assert.strictEqual(after1.runCount, 1)
        assert.strictEqual(after1.lastOutcome, "fired")
        assert.strictEqual(harness.sent.length, 1)
        const firstRequestId = harness.sent[0]?.request
        assert.strictEqual(firstRequestId, `aut:${created.automationId}:1`)

        yield* sql`INSERT INTO inbox (
          recipient_session_id, id, sender_type, sender_key, content, request_id, status
        ) VALUES (${SESSION_ID}, 1, 'vibest', 'vibest', 'Check build status', ${firstRequestId!}, 'pending')`

        yield* TestClock.adjust(Duration.minutes(1))
        const after2 = yield* automation.get(created.automationId)
        assert.strictEqual(after2.runCount, 1)
        assert.strictEqual(after2.lastOutcome, "skipped")
        assert.strictEqual(harness.sent.length, 1)

        yield* sql`UPDATE inbox SET status = 'delivered' WHERE recipient_session_id = ${SESSION_ID} AND id = 1`

        yield* TestClock.adjust(Duration.minutes(1))
        const after3 = yield* automation.get(created.automationId)
        assert.strictEqual(after3.runCount, 2)
        assert.strictEqual(after3.lastOutcome, "fired")
        assert.strictEqual(harness.sent.length, 2)
        assert.strictEqual(harness.sent[1]?.request, `aut:${created.automationId}:2`)
      }).pipe(Effect.provide(harness.layer))
    }),
  )

  it.effect("forbids empty code and runtime forbidden tools", () =>
    Effect.gen(function* () {
      const harness = makeHarness({
        executeCode: (request, executeOptions) =>
          Effect.sync(() => {
            if (request.code.includes("automation.create")) {
              const allowed = executeOptions?.allowTool?.("automation.create")

              if (allowed !== undefined && Result.isFailure(allowed)) {
                return {
                  ok: false,
                  error: { kind: "tool_denied", message: allowed.failure },
                  logs: [],
                  calls: [],
                }
              }
            }

            return {
              ok: true,
              value: null,
              logs: [],
              calls: [],
              storeWrites: { set: {}, delete: [] },
            }
          }),
      })

      yield* Effect.gen(function* () {
        const automation = yield* Automation.Service

        const emptyExit = yield* automation
          .create({
            name: "empty-code",
            projectId: PROJECT_ID,
            trigger: { type: "every", every: "5 minutes" },
            action: { type: "code", code: "   " },
          })
          .pipe(Effect.exit)

        assert.isTrue(Exit.isFailure(emptyExit))

        const badAuto = yield* automation.create({
          name: "bad",
          projectId: PROJECT_ID,
          trigger: { type: "every", every: "5 minutes" },
          action: { type: "code", code: "await tools.automation.create({})" },
        })

        const afterBadRun = yield* automation.runNow(badAuto.automationId)
        assert.strictEqual(afterBadRun.status, "paused")
        assert.include(afterBadRun.lastOutput ?? "", "cannot be used inside an automation")
      }).pipe(Effect.provide(harness.layer))
    }),
  )

  it.effect(
    "streams MCP SEP-3415 push events, updates event_position with zero event writes, skips duplicate eventId, and pauses on truncated:true",
    () =>
      Effect.gen(function* () {
        const formatValidator = AutomationEventStream.compileSchemaValidator({ type: "string", format: "email" })
        assert.isUndefined(formatValidator)

        const constValidator = AutomationEventStream.compileSchemaValidator({
          const: { a: 1, b: { c: 2, d: 3 } },
        })

        assert.isDefined(constValidator)
        assert.isTrue(constValidator!({ b: { d: 3, c: 2 }, a: 1 }))

        const eventQueue = yield* Queue.unbounded<McpSchema.EventMessage>()

        const harness = makeHarness({
          eventTypes: [
            {
              name: "deploy.failed",
              delivery: ["push"],
              payloadSchema: {
                type: "object",
                properties: { service: { type: "string" } },
                required: ["service"],
                additionalProperties: false,
              },
            },
            {
              name: "email.sent",
              delivery: ["push"],
              payloadSchema: {
                type: "object",
                properties: { to: { type: "string", format: "email" } },
              },
            },
          ],
          eventQueue,
          executeCode: (request) => {
            const input = request.bindings?.input as { readonly event?: { readonly data?: { service?: string } } }

            return Effect.succeed({
              ok: true,
              value: { send: { prompt: `Deploy failed: ${input.event?.data?.service}` } },
              logs: [],
              calls: [],
              storeWrites: { set: {}, delete: [] },
            })
          },
        })

        yield* Effect.gen(function* () {
          const automation = yield* Automation.Service
          const { sql } = yield* Database.Service

          const formatExit = yield* automation
            .create({
              name: "unsupported-format",
              projectId: PROJECT_ID,
              sessionId: SESSION_ID,
              trigger: { type: "event", server: "ci", event: "email.sent" },
              action: { type: "code", code: "return null" },
            })
            .pipe(Effect.exit)

          assert.isTrue(Exit.isFailure(formatExit))

          const created = yield* automation.create({
            name: "deploy-watch",
            projectId: PROJECT_ID,
            sessionId: SESSION_ID,
            trigger: { type: "event", server: "ci", event: "deploy.failed" },
            action: { type: "code", code: "return null" },
          })

          assert.deepStrictEqual(created.eventPosition, {})

          yield* Effect.yieldNow
          yield* Effect.yieldNow
          yield* TestClock.adjust(Duration.millis(10))

          const afterOpen = yield* automation.get(created.automationId)
          assert.deepStrictEqual(afterOpen.eventPosition, { cursor: null })

          yield* Queue.offer(eventQueue, { type: "active", cursor: "cur_1", truncated: false })
          yield* Effect.yieldNow
          yield* Effect.yieldNow
          yield* TestClock.adjust(Duration.millis(10))

          const afterHeartbeat = yield* automation.get(created.automationId)
          assert.deepStrictEqual(afterHeartbeat.eventPosition, { cursor: "cur_1" })

          yield* Queue.offer(eventQueue, {
            type: "event",
            eventId: "ev_1",
            name: "deploy.failed",
            timestamp: "2026-11-25T10:00:00Z",
            data: { service: "billing" },
            cursor: "cur_2",
          })

          yield* Queue.offer(eventQueue, {
            type: "event",
            eventId: "ev_1",
            name: "deploy.failed",
            timestamp: "2026-11-25T10:00:00Z",
            data: { service: "billing" },
            cursor: "cur_2",
          })

          yield* Effect.yieldNow
          yield* Effect.yieldNow
          yield* TestClock.adjust(Duration.millis(10))

          const afterEvent = yield* automation.get(created.automationId)
          assert.strictEqual(afterEvent.runCount, 1)
          assert.deepStrictEqual(afterEvent.eventPosition, { cursor: "cur_2", id: "ev_1" })
          assert.strictEqual(harness.sent.length, 1)
          assert.strictEqual(harness.sent[0]?.message, "Deploy failed: billing")

          const logged = yield* sql<{ type: string }>`SELECT type FROM event`
          assert.strictEqual(logged.length, 0)

          yield* Queue.offer(eventQueue, { type: "active", cursor: "cur_3", truncated: true })
          yield* Effect.yieldNow
          yield* TestClock.adjust(Duration.millis(10))

          const afterTrunc = yield* automation.get(created.automationId)
          assert.strictEqual(afterTrunc.status, "paused")
          assert.include(afterTrunc.lastOutput ?? "", "could not replay")

          const diff = yield* equalToReplay(sql).pipe(
            Effect.provide(Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))),
          )

          assert.isUndefined(diff)
        }).pipe(Effect.provide(harness.layer))
      }),
  )

  it.effect(
    "upgrades a pre-automation SQLite database cleanly via open() and preserves automation rows across Bus.rebuild",
    () =>
      Effect.gen(function* () {
        const preAutomationLayer = Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

        yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          const bus = yield* Bus.Service

          for (const statement of [...LOG_SCHEMA, ...CORE_PROJECTION_SCHEMA]) {
            yield* sql.unsafe(statement)
          }

          yield* sql`DROP INDEX session_waiting`

          for (const column of ["harness", "provider", "model", "runtime"])
            yield* sql.unsafe(`ALTER TABLE session DROP COLUMN ${column}`)
          yield* sql`ALTER TABLE remote DROP COLUMN calls_me`
          yield* sql`ALTER TABLE inbox DROP COLUMN enqueued_at`
          yield* sql`ALTER TABLE session RENAME COLUMN title TO name`
          yield* sql`ALTER TABLE execution RENAME COLUMN allocated_at TO booked_at`

          for (const [table, from, to] of [
            ["session", "origin_remote_id", "origin_remote"],
            ["session", "origin_project_id", "origin_project"],
            ["session", "origin_session_id", "origin_session"],
            ["outbox", "actor_session_id", "from_session"],
            ["outbox", "actor_agent", "from_agent"],
            ["outbox", "actor_title", "from_title"],
            ["outbox", "actor_machine", "from_machine"],
          ])
            yield* sql.unsafe(`ALTER TABLE ${table} RENAME COLUMN ${from} TO ${to}`)

          yield* sql`INSERT INTO kv (key, value) VALUES ('ledger', ${randomId()})`
          yield* bus.transaction(
            bus.publish(ProjectEvent.Created, { projectId: PROJECT_ID, directory: "/tmp/legacy", repositories: [] }),
          )

          assert.strictEqual(yield* inspectSchema(), "ready")

          yield* open()

          const applied = yield* sql<{ id: string }>`SELECT id FROM migration`
          assert.deepStrictEqual(
            applied.map((row) => row.id),
            [
              AUTOMATION_MIGRATION_ID,
              OPENCODE_IDS_MIGRATION_ID,
              TASK_ATTENTION_MIGRATION_ID,
              PROJECT_ID_MIGRATION_ID,
              PROJECT_ARCHIVE_MIGRATION_ID,
              ISSUE_MIGRATION_ID,
              INBOX_STEER_MIGRATION_ID,
              SESSION_CHOICE_MIGRATION_ID,
              EVENT_LOG_MIGRATION_ID,
              AUTOMATION_FOLDER_MIGRATION_ID,
              ONE_MACHINE_MIGRATION_ID,
              VOCABULARY_MIGRATION_ID,
              ACTOR_MIGRATION_ID,
              ACTOR_NAMES_MIGRATION_ID,
            ],
          )
          assert.deepStrictEqual(
            (yield* sql<{ key: string }>`SELECT key FROM kv`).map((row) => row.key),
            ["event_log"],
          )

          const automationId = AutomationSchema.ID.make(`aut_${Identifier.make().ascending(1_700_000_000_000)}`)
          yield* sql`INSERT INTO automation (
            id, project_id, session_id, name, trigger, tz, action,
            status, next_due_at, expires_at, run_count, failures, time_created, time_updated
          ) VALUES (
            ${automationId}, ${PROJECT_ID}, ${SESSION_ID}, 'survives-rebuild',
            '{"type":"every","every":"5 minutes"}', 'UTC', '{"type":"code","code":"return null"}',
            'active', 1700000300000, NULL, 0, 0, 1700000000000, 1700000000000
          )`

          yield* bus.rebuild

          const preserved = yield* sql<{ id: string; name: string }>`SELECT id, name FROM automation`
          assert.deepStrictEqual(preserved, [{ id: automationId, name: "survives-rebuild" }])

          const projects = yield* sql<{ id: string }>`SELECT id FROM project`
          assert.deepStrictEqual(
            projects.map((row) => row.id),
            [PROJECT_ID],
          )

          assert.strictEqual(yield* inspectSchema(), "ready")
        }).pipe(Effect.provide(preAutomationLayer))
      }),
  )

  it.effect(
    "serializes in-flight tick against concurrent armNext from unrelated create so slow-a executes only once",
    () =>
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()

        const harness = makeHarness({
          onSend: () =>
            Effect.gen(function* () {
              yield* Deferred.succeed(started, undefined)
              yield* Deferred.await(release)
            }),
        })

        yield* Effect.gen(function* () {
          const automation = yield* Automation.Service

          const slowA = yield* automation.create({
            name: "slow-a",
            projectId: PROJECT_ID,
            sessionId: SESSION_ID,
            trigger: { type: "every", every: "1 minute" },
            action: { type: "prompt", prompt: "Slow ping" },
          })

          yield* TestClock.setTime((yield* Clock.currentTimeMillis) + 60_000)
          const ticking = yield* Effect.forkChild(automation.tick)
          yield* Deferred.await(started)

          yield* automation.create({
            name: "unrelated-b",
            projectId: PROJECT_ID,
            sessionId: SESSION_ID,
            trigger: { type: "every", every: "10 minutes" },
            action: { type: "prompt", prompt: "Other ping" },
          })

          yield* Effect.yieldNow
          yield* TestClock.adjust(Duration.millis(10))
          assert.strictEqual(harness.sent.length, 1)

          yield* Deferred.succeed(release, undefined)
          yield* Fiber.join(ticking)

          const after = yield* automation.get(slowA.automationId)
          assert.strictEqual(after.runCount, 1)
          assert.strictEqual(harness.sent.length, 1)
        }).pipe(Effect.provide(harness.layer))
      }),
  )

  it.effect(
    "a manual run whose code returns done ends the automation; an earlier run that does not leaves it active",
    () =>
      Effect.gen(function* () {
        let runs = 0

        const harness = makeHarness({
          executeCode: () =>
            Effect.sync(() => ({
              ok: true,
              value: { state: { seen: ++runs }, done: runs === 2 },
              logs: [],
              calls: [],
              storeWrites: { set: {}, delete: [] },
            })),
        })

        yield* Effect.gen(function* () {
          const automation = yield* Automation.Service

          const created = yield* automation.create({
            name: "gate",
            projectId: PROJECT_ID,
            trigger: { type: "every", every: "5 minutes" },
            action: { type: "code", code: "return { done: true }" },
          })

          const first = yield* automation.runNow(created.automationId)
          assert.strictEqual(first.status, "active")
          assert.deepStrictEqual(first.state, { seen: 1 })
          const second = yield* automation.runNow(created.automationId)
          assert.strictEqual(second.status, "done")
          assert.deepStrictEqual(second.state, { seen: 2 })
        }).pipe(Effect.provide(harness.layer))
      }),
  )

  it.effect("rejects runNow on a done automation with InvalidAutomation and sends zero additional prompts", () =>
    Effect.gen(function* () {
      const harness = makeHarness()

      yield* Effect.gen(function* () {
        const automation = yield* Automation.Service

        const created = yield* automation.create({
          name: "one-shot-done",
          projectId: PROJECT_ID,
          sessionId: SESSION_ID,
          trigger: { type: "at", at: "in 1 minute" },
          action: { type: "prompt", prompt: "Fire once" },
        })

        yield* TestClock.adjust(Duration.minutes(1))
        const done = yield* automation.get(created.automationId)
        assert.strictEqual(done.status, "done")
        assert.strictEqual(harness.sent.length, 1)

        const exit = yield* automation.runNow(created.automationId).pipe(Effect.exit)
        assert.isTrue(Exit.isFailure(exit))

        if (Exit.isFailure(exit)) {
          assert.include(String(exit.cause), "InvalidAutomation")
        }

        assert.strictEqual(harness.sent.length, 1)
      }).pipe(Effect.provide(harness.layer))
    }),
  )

  it.effect("records transient code failure on runNow of a paused automation without scheduling retryAt", () =>
    Effect.gen(function* () {
      const harness = makeHarness({
        executeCode: () =>
          Effect.succeed({
            ok: false,
            error: { kind: "script_error", message: "boom" },
            logs: [],
            calls: [],
          }),
      })

      yield* Effect.gen(function* () {
        const automation = yield* Automation.Service

        const created = yield* automation.create({
          name: "paused-code-failure",
          projectId: PROJECT_ID,
          sessionId: SESSION_ID,
          trigger: { type: "every", every: "5 minutes" },
          action: { type: "code", code: 'throw new Error("boom")' },
        })

        yield* automation.pause(created.automationId)

        const after = yield* automation.runNow(created.automationId)
        assert.strictEqual(after.status, "paused")
        assert.strictEqual(after.failures, 1)
        assert.strictEqual(after.lastOutcome, "failed")
        assert.include(after.lastOutput ?? "", "boom")
        assert.isUndefined(after.retryAt)
      }).pipe(Effect.provide(harness.layer))
    }),
  )

  it("decodes Automation.CodeResult strictly with onExcessProperty error", () => {
    const ok = AutomationSchema.decodeCodeResult({ state: { a: 1 }, done: false })
    assert.isTrue(Result.isSuccess(ok))

    const nullOk = AutomationSchema.decodeCodeResult(null)
    assert.isTrue(Result.isSuccess(nullOk))

    const excess = AutomationSchema.decodeCodeResult({ state: 1, unexpected: true })
    assert.isTrue(Result.isFailure(excess))
  })

  it.effect(
    "a paused code automation tells its live creator only, and its target session when the creator is gone",
    () =>
      Effect.gen(function* () {
        const OTHER = "ses_000000000002SessionOtherAA"

        const pauseOnce = (missing: ReadonlyArray<string>, to: AutomationSchema.Target) =>
          Effect.gen(function* () {
            const harness = makeHarness({
              missing,
              executeCode: () =>
                Effect.succeed({ ok: true, value: 42, logs: [], calls: [], storeWrites: { set: {}, delete: [] } }),
            })

            return yield* Effect.gen(function* () {
              const automation = yield* Automation.Service

              const created = yield* automation.create({
                name: "gate",
                projectId: PROJECT_ID,
                sessionId: SESSION_ID,
                trigger: { type: "every", every: "1 hour" },
                action: { type: "code", code: "return 42", to },
              })

              const paused = yield* automation.runNow(created.automationId)

              assert.strictEqual(paused.status, "paused")

              return { id: created.automationId, sent: harness.sent, ran: harness.ran }
            }).pipe(Effect.provide(harness.layer))
          })

        const creatorLive = yield* pauseOnce([], { agent: "general" })
        assert.deepStrictEqual(
          creatorLive.sent.map((s) => s.id),
          [SESSION_ID],
        )
        assert.strictEqual(creatorLive.ran.length, 0)
        assert.include(creatorLive.sent[0]!.message, `vibest automation update ${creatorLive.id}`)

        const toSession = yield* pauseOnce([SESSION_ID], { sessionId: OTHER })
        assert.deepStrictEqual(
          toSession.sent.map((s) => s.id),
          [OTHER],
        )
        assert.include(toSession.sent[0]!.message, "its target repairs it")
      }),
  )
  it.effect(
    "an agent run starts in the creating session's worktree while it lives, otherwise in the project's directory",
    () =>
      Effect.gen(function* () {
        const harness = makeHarness()

        yield* Effect.gen(function* () {
          const automation = yield* Automation.Service
          const bus = yield* Bus.Service

          yield* bus.transaction(
            Effect.andThen(
              bus.publish(ProjectEvent.Created, { projectId: PROJECT_ID, directory: "/tmp/project", repositories: [] }),
              bus.publish(SessionEvent.Created, {
                sessionId: SESSION_ID,
                project: PROJECT_ID,
                agent: "lead",
                name: "lead",
                directory: "/tmp/worktree",
                harness: "claude",
                runtime: "herdr",
              }),
            ),
          )

          const action = { type: "prompt", prompt: "go", to: { agent: "general" } } as const
          const trigger = { type: "every", every: "1 hour" } as const

          const bySession = yield* automation.create({
            name: "s",
            projectId: PROJECT_ID,
            sessionId: SESSION_ID,
            trigger,
            action,
          })

          const byUser = yield* automation.create({ name: "u", projectId: PROJECT_ID, trigger, action })

          yield* automation.runNow(bySession.automationId)
          yield* automation.runNow(byUser.automationId)
          yield* bus.transaction(bus.publish(SessionEvent.Archived, { sessionId: SESSION_ID }))
          yield* automation.runNow(bySession.automationId)

          assert.deepStrictEqual(
            harness.ran.map((run) => run.root),
            ["/tmp/worktree", "/tmp/project", "/tmp/project"],
          )
        }).pipe(Effect.provide(harness.layer))
      }),
  )
})
