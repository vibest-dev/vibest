import { assert, describe, it } from "@effect/vitest"
import { PeerEvent } from "@vibest/core/environment/peer-event"
import { Automation } from "@vibest/schema/automation"
import { Environment } from "@vibest/schema/environment"
import { Event } from "@vibest/schema/event"
import { EventStream } from "@vibest/schema/event-stream"
import { Project } from "@vibest/schema/project"
import { Session } from "@vibest/schema/session"
import { Effect, Schema } from "effect"

const ID = Session.Id.make("ses_0123456789abABCDEFGHIJ0123")
const OTHER = Session.Id.make("ses_0123456789abABCDEFGHIJ0124")
const LOCAL = Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
const PEER = Environment.Id.make("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
const THIRD = Environment.Id.make("cccccccc-cccc-4ccc-8ccc-cccccccccccc")
const stamp = { eventId: "evt_00000000000a00000000000001", createdAt: 1, environmentId: PEER }
const noViews = { viewSessions: () => Effect.die("only a session update needs a terminal view") }

const completed = {
  ...stamp,
  type: "session.execution.completed",
  durable: { aggregateId: ID, seq: 1, version: 1 },
  data: { sessionId: ID, executionId: 1, reply: ID },
} satisfies EventStream.Item

describe("session references across environments", () => {
  it.effect("a relayed fact carries its owner beside the bare aggregate, session id and reply", () =>
    Effect.gen(function* () {
      const [shown] = yield* PeerEvent.project(noViews, PEER, [completed])
      assert.deepStrictEqual(shown, { ...completed, environmentId: PEER })
    }),
  )

  it.effect("a link keeps both owners and the actor even when all three session ids coincide", () =>
    Effect.gen(function* () {
      const linked = {
        ...stamp,
        type: "session.linked",
        durable: { aggregateId: ID, seq: 2, version: 4 },
        data: {
          sessionId: ID,
          from: { environmentId: PEER, sessionId: ID },
          to: { environmentId: LOCAL, sessionId: ID },
          actor: { type: "session", environmentId: THIRD, sessionId: ID, title: ID },
        },
      } satisfies EventStream.Item

      const item = Schema.decodeUnknownSync(Schema.toCodecJson(EventStream.Item))(linked)
      const [shown] = yield* PeerEvent.project(noViews, PEER, [item])
      assert.deepStrictEqual(shown, { ...linked, environmentId: PEER })
    }),
  )

  it.effect("a status takes the peer owner without changing its session id or the status map key", () =>
    Effect.gen(function* () {
      const status = {
        environmentId: LOCAL,
        sessionId: ID,
        status: "idle",
        git: null,
      } satisfies Session.Status

      const [shown] = yield* PeerEvent.project(noViews, PEER, [{ ...stamp, type: "session.status", data: { status } }])
      assert.ok(shown?.type === "session.status")
      assert.strictEqual(shown.environmentId, PEER)
      assert.deepStrictEqual(Schema.decodeUnknownSync(Session.Statuses)({ [ID]: shown.data.status }), {
        [ID]: { ...status, environmentId: PEER },
      })
    }),
  )

  it.effect(
    "session updates that wait together look up their terminals once and preserve the order, the parent, explicit edges and free-form data",
    () =>
      Effect.gen(function* () {
        const session: Session.Info = {
          environmentId: PEER,
          sessionId: ID,
          parentSessionId: OTHER,
          projectId: Project.Id.make("prj_0123456789ab00000000000001"),
          title: ID,
          agent: "agent",
          harness: "harness",
          provider: null,
          model: null,
          runtime: "runtime",
          directory: "/tmp",
          terminal: { runtime: "runtime", target: { id: ID } },
          to: [
            { environmentId: LOCAL, sessionId: OTHER },
            { environmentId: THIRD, sessionId: OTHER },
          ],
          task: ID,
          routing: {
            decisions: {},
            trace: [
              {
                plugin: "p",
                hook: "start.before",
                outcome: "ok",
                durationMs: 1,
                changes: [{ field: "model", to: { sessionId: ID, text: ID } }],
              },
            ],
          },
          execution: null,
          state: "open",
          createdAt: 1,
          activeAt: 1,
        }

        const calls: Array<Environment.Id> = []
        const terminal = { runtime: "runtime", target: { id: "mirrored" } }
        const item = { ...stamp, type: "session.updated", data: { session } } satisfies EventStream.Item
        const renamed = { ...item, data: { session: { ...session, sessionId: OTHER, title: OTHER } } }

        const shown = yield* PeerEvent.project(
          {
            viewSessions: (owner, rows) => {
              calls.push(owner)
              assert.deepStrictEqual(rows, [session, renamed.data.session])

              return Effect.succeed(rows.map((row) => ({ ...row, terminal })))
            },
          },
          PEER,
          [item, completed, renamed],
        )

        assert.deepStrictEqual(calls, [PEER])
        assert.deepStrictEqual(shown, [
          { ...item, environmentId: PEER, data: { session: { ...session, terminal } } },
          { ...completed, environmentId: PEER },
          { ...renamed, environmentId: PEER, data: { session: { ...renamed.data.session, terminal } } },
        ])
      }),
  )

  it("stored log pages preserve unknown versions, metadata and tool JSON that resembles a session reference", () => {
    const { eventId, createdAt, type, durable, data } = completed
    const row = { eventId, createdAt, type, durable, data: { ...data, tool: { sessionId: ID, text: ID } } }

    const unknown = {
      ...row,
      eventId: "evt_00000000000b00000000000002",
      durable: { ...row.durable, seq: 2, version: 99 },
      data: { metadata: { type: "session.linked", durable: { aggregateId: ID }, data: { sessionId: ID } } },
    }

    const page = [row, unknown]
    assert.deepStrictEqual(Schema.decodeUnknownSync(Schema.Array(Event.Stored))(page), page)
  })

  it("ambiguous selectors retain bare matches, the original message and the typed recovery action on the wire", () => {
    const codec = Schema.toCodecJson(Session.AmbiguousSession)
    const original = new Session.AmbiguousSession({ prefix: "ses_0123", matches: [ID, OTHER] })
    const error = Schema.decodeSync(codec)(Schema.encodeSync(codec)(original))
    assert.deepStrictEqual(error.matches, [ID, OTHER])
    assert.strictEqual(error.message, `ses_0123 matches ${ID}, ${OTHER}`)
    assert.strictEqual(error.action, "Retry with more characters of the session id.")
    assert.ok(error instanceof Session.AmbiguousSession)
    assert.ok(error instanceof Error)
  })

  it("a local automation accepts a prefix but a cross-environment edge requires exact ids for both owners", () => {
    const target = { type: "send", sessionId: "ses_0123" }
    assert.deepStrictEqual(Schema.decodeUnknownSync(Automation.SendTarget)(target), target)
    const from = { environmentId: PEER, sessionId: ID }
    const to = { environmentId: LOCAL, sessionId: ID }
    assert.deepStrictEqual(Schema.decodeUnknownSync(Session.Edge)({ from, to }), { from, to })

    for (const invalid of [
      { sessionId: ID },
      { environmentId: LOCAL, sessionId: target.sessionId },
      { environmentId: "host", sessionId: ID },
    ]) {
      assert.isFalse(Schema.is(Session.Edge)({ from, to: invalid }))
      assert.isFalse(Schema.is(Session.Edge)({ from: invalid, to }))
    }
  })
})
