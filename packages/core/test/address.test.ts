import { assert, describe, it } from "@effect/vitest"
import { Address } from "@vibest/core/machine/address"
import { Automation } from "@vibest/schema/automation"
import { Machine } from "@vibest/schema/machine"
import { Project } from "@vibest/schema/project"
import { Session } from "@vibest/schema/session"
import { Effect, Schema } from "effect"

const ID = "ses_0123456789abABCDEFGHIJ0123"
const OTHER = "ses_0123456789abABCDEFGHIJ0124"
const QUALIFIED = `kept/${ID}`

const LOCAL = "ses_0123456789abABCDEFGHIJ0125"
const PROJECT = Project.Id.make("prj_0123456789ab00000000000001")
const EVENT = "evt_00000000000a00000000000001"
const EVENT2 = "evt_00000000000b00000000000002"
const EVENT3 = "evt_00000000000c00000000000003"

const parents = (local: ReadonlyArray<string> = []) => ({
  sessionParents: (ids: ReadonlyArray<string>) => {
    const rows: Array<[string, null]> = []

    for (const id of ids) {
      if (local.includes(id)) rows.push([id, null])
    }

    return Effect.succeed(new Map(rows))
  },
})

const local = parents()

const at = (machine: string, id: string) => `${machine}/${id}`

const info = (
  partial: Partial<Session.Info> & Pick<Session.Info, "sessionId" | "parentSessionId" | "to">,
): Session.Info => ({
  projectId: PROJECT,
  title: partial.title ?? partial.sessionId,
  agent: "agent",
  harness: "harness",
  provider: null,
  model: null,
  runtime: "runtime",
  directory: "/tmp",
  terminal: null,
  task: partial.task ?? null,
  execution: null,
  state: "idle",
  createdAt: 1,
  activeAt: 1,
  ...partial,
})

describe("localization rewrites declared session references only", () => {
  it.effect("a relayed fact qualifies references and aggregate ids, and leaves the same id in text", () =>
    Effect.gen(function* () {
      const shown = yield* Address.localizedEvent(local, "box2", {
        eventId: EVENT,
        createdAt: 1,
        type: "session.execution.succeeded",
        durable: { aggregateId: ID, seq: 1, version: 1 },
        data: {
          sessionId: ID,
          executionId: 1,
          reply: ID,
        },
      })

      assert.strictEqual(shown.type, "session.execution.succeeded")

      if (shown.type !== "session.execution.succeeded") return
      assert.strictEqual(shown.data.sessionId, at("box2", ID))
      assert.strictEqual(shown.durable.aggregateId, at("box2", ID))
      assert.strictEqual(shown.data.reply, ID)
    }),
  )

  it.effect("nested actors, links and already-qualified ids are checked once", () =>
    Effect.gen(function* () {
      const shown = yield* Address.localizedEvent(local, "box2", {
        eventId: EVENT2,
        createdAt: 1,
        type: "session.linked",
        durable: { aggregateId: ID, seq: 1, version: 3 },
        data: {
          sessionId: ID,
          toSessionId: QUALIFIED,
          actor: { type: "session", sessionId: OTHER, title: OTHER },
        },
      })

      assert.strictEqual(shown.type, "session.linked")

      if (shown.type !== "session.linked") return
      assert.strictEqual(shown.data.sessionId, at("box2", ID))
      assert.strictEqual(shown.durable.aggregateId, at("box2", ID))
      assert.strictEqual(shown.data.toSessionId, QUALIFIED)
      assert.strictEqual(shown.data.actor?.type === "session" ? shown.data.actor.sessionId : "", at("box2", OTHER))
      assert.strictEqual(shown.data.actor?.type === "session" ? shown.data.actor.title : "", OTHER)

      const linked = yield* Address.localizedEvent(local, "box2", {
        eventId: EVENT3,
        createdAt: 1,
        type: "session.linked",
        durable: { aggregateId: ID, seq: 2, version: 3 },
        data: {
          sessionId: ID,
          toSessionId: OTHER,
          toMachineId: "mc-id",
          actor: { type: "session", sessionId: OTHER, machine: "mc", title: OTHER },
        },
      })

      if (linked.type !== "session.linked") return
      assert.strictEqual(linked.data.sessionId, at("box2", ID))
      assert.strictEqual(linked.data.toSessionId, OTHER)
      assert.strictEqual(linked.data.toMachineId, "mc-id")
      assert.strictEqual(linked.data.actor?.type === "session" ? linked.data.actor.sessionId : "", OTHER)
      assert.strictEqual(linked.data.actor?.type === "session" ? linked.data.actor.machine : "", "mc")
    }),
  )

  it.effect("status keys qualify, and tool JSON and metadata keep the same id", () =>
    Effect.gen(function* () {
      const Row = Schema.Struct({
        sessionId: Session.WireExact,
        title: Schema.String,
        metadata: Schema.Unknown,
        input: Schema.Json,
      })

      const statuses = yield* Address.localized(local, "box2", Session.Statuses, {
        [ID]: { sessionId: ID, status: "idle", finishedTurns: null, git: null },
        [QUALIFIED]: { sessionId: QUALIFIED, status: "working", finishedTurns: 1, git: null },
      })

      const row = yield* Address.localized(local, "box2", Row, {
        sessionId: ID,
        title: ID,
        metadata: { type: "session.linked", durable: { aggregateId: ID }, data: { sessionId: ID } },
        input: { sessionId: ID, text: ID },
      })

      assert.strictEqual(
        Object.entries(statuses).find(([key]) => key === at("box2", ID))?.[1].sessionId,
        at("box2", ID),
      )
      assert.strictEqual(Object.entries(statuses).find(([key]) => key === QUALIFIED)?.[1].sessionId, QUALIFIED)
      assert.strictEqual(row.sessionId, at("box2", ID))
      assert.strictEqual(row.title, ID)
      assert.deepStrictEqual(row.metadata, {
        type: "session.linked",
        durable: { aggregateId: ID },
        data: { sessionId: ID },
      })
      assert.deepStrictEqual(row.input, { sessionId: ID, text: ID })
    }),
  )

  it.effect("one lookup projects a page of known facts but not unknown versions or open JSON", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = []

      const store = {
        sessionParents: (ids: ReadonlyArray<string>) => {
          calls.push(ids)

          return Effect.succeed(new Map([[LOCAL, null]]))
        },
      }

      const row = {
        eventId: EVENT,
        type: "session.execution.succeeded",
        createdAt: 1,
        durable: { aggregateId: ID, seq: 1, version: 1 },
        data: { sessionId: ID, executionId: 1, reply: ID, tool: { sessionId: ID } },
      }

      const linked = {
        ...row,
        type: "session.linked",
        durable: { aggregateId: ID, seq: 2, version: 3 },
        data: {
          sessionId: ID,
          toSessionId: OTHER,
          toMachineId: "mc-id",
          actor: { type: "session", sessionId: LOCAL, title: ID },
        },
      }

      const unknown = { ...row, durable: { ...row.durable, version: 99 } }
      const [stored, edge, untouched] = yield* Address.localizedStored(store, "box2", [row, linked, unknown])

      assert.deepStrictEqual(calls, [[ID, LOCAL]])
      assert.deepStrictEqual(untouched, unknown)
      assert.deepStrictEqual(edge?.data, { ...linked.data, sessionId: at("box2", ID) })
      assert.strictEqual(stored?.durable.aggregateId, at("box2", ID))
      assert.deepStrictEqual(stored?.data, {
        sessionId: at("box2", ID),
        executionId: 1,
        reply: ID,
        tool: { sessionId: ID },
      })
    }),
  )

  it.effect("an error qualifies its session matches and leaves the same id in the message", () =>
    Effect.gen(function* () {
      const error = yield* Address.localized(
        local,
        "mb",
        Session.AmbiguousSession,
        new Session.AmbiguousSession({
          prefix: "ses_756c38b6",
          matches: [ID, OTHER],
        }),
      )

      assert.deepStrictEqual(error.matches, [at("mb", ID), at("mb", OTHER)])
      assert.strictEqual(error.message, `ses_756c38b6 matches ${ID}, ${OTHER}`)
      assert.strictEqual(error.action, "Retry with more characters of the session id.")
      assert.ok(error instanceof Session.AmbiguousSession)
      assert.ok(error instanceof Error)
    }),
  )

  it.effect("a local id stays bare while an automation's session reference is qualified", () =>
    Effect.gen(function* () {
      const row = yield* Address.localized(
        local,
        "box2",
        Schema.Struct({ id: Session.Id, target: Automation.SendTarget }),
        {
          id: Session.Id.make(ID),
          target: { type: "send", sessionId: Session.Reference.make("ses_ab12") },
        },
      )

      assert.strictEqual(row.id, ID)
      assert.strictEqual(row.target.sessionId, "box2/ses_ab12")
    }),
  )

  it.effect("default SessionEdit leaves declared ids unchanged", () =>
    Effect.gen(function* () {
      const decoded = yield* Schema.decodeUnknownEffect(Schema.toCodecJson(Session.WireExact))(ID)

      assert.strictEqual(decoded, ID)
    }),
  )

  it.effect("a remote child keeps its local parent and a third machine's bare id", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = []

      const store = {
        sessionParents: (ids: ReadonlyArray<string>) => {
          calls.push([...ids])
          const rows: Array<[string, null]> = []

          for (const id of ids) {
            if (id === LOCAL) rows.push([id, null])
          }

          return Effect.succeed(new Map(rows))
        },
      }

      const shown = yield* Address.localized(
        store,
        "mb",
        Session.Info,
        info({
          sessionId: ID,
          parentSessionId: LOCAL,
          title: ID,
          task: ID,
          to: [{ sessionId: OTHER, machine: Machine.Name.make("mc") }],
        }),
      )

      assert.strictEqual(shown.sessionId, at("mb", ID))
      assert.strictEqual(shown.parentSessionId, LOCAL)
      assert.strictEqual(shown.title, ID)
      assert.strictEqual(shown.task, ID)
      assert.deepStrictEqual(shown.to, [{ sessionId: OTHER, machine: Machine.Name.make("mc") }])
      assert.strictEqual(calls.length, 1)
    }),
  )

  it.effect("explicit self machineId on an edge is not requalified via sessionParents", () =>
    Effect.gen(function* () {
      const empty = {
        sessionParents: (_ids: ReadonlyArray<string>) => Effect.succeed(new Map()),
      }

      const shown = yield* Address.localized(
        empty,
        "box-b",
        Session.Info,
        info({
          sessionId: ID,
          parentSessionId: null,
          to: [{ sessionId: OTHER, machineId: "uuid-local-self" }],
        }),
      )

      assert.strictEqual(shown.sessionId, at("box-b", ID))
      assert.deepStrictEqual(shown.to, [{ sessionId: OTHER, machineId: "uuid-local-self" }])
    }),
  )
})
