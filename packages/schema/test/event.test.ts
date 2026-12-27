import { assert, describe, it } from "@effect/vitest"
import { Effect, Exit, Schema, SchemaAST } from "effect"

import {
  AllDurableDefinitions,
  decodeRow,
  DurableEvents,
  encodeJson,
  PublicEvents,
  toPublic,
} from "../src/durable-event-manifest.ts"
import { EnvironmentEvent } from "../src/environment-event.ts"
import { Environment } from "../src/environment.ts"
import { EventStream } from "../src/event-stream.ts"
import { Event, Actor } from "../src/event.ts"
import { SessionId } from "../src/id.ts"
import { Identifier } from "../src/identifier.ts"
import { ProcessEvent } from "../src/process-event.ts"
import { SessionEvent } from "../src/session-event.ts"

describe("event primitives and manifest", () => {
  it("who did the action is named actor in every event, never by or a verb ending in By", () => {
    const fields = AllDurableDefinitions.flatMap((definition) =>
      Object.entries(definition.data.fields).map(([name, schema]) => ({
        at: `${definition.type}.${name}`,
        name,
        schema,
      })),
    )

    const actors: ReadonlyArray<unknown> = [Actor, ...Actor.members]

    const senders = fields.filter(
      ({ schema }) => actors.includes(schema) || ("schema" in schema && actors.includes(schema.schema)),
    )

    assert.isNotEmpty(senders)
    assert.include(
      senders.map(({ at }) => at),
      "remote.outbox.queued.actor",
    )
    assert.deepStrictEqual(
      senders.filter(({ at, name }) => name !== "actor" && at !== "session.inbox.enqueued.sender").map(({ at }) => at),
      [],
    )
    assert.deepStrictEqual(
      fields
        .filter(
          ({ at, name }) => /^by$|By$/.test(name) || (name === "sender" && at !== "session.inbox.enqueued.sender"),
        )
        .map(({ at }) => at),
      [],
    )
  })

  it("stored keys follow the naming rules: no remote for a machine, entity references end in Id, instants in At, durations in Ms", () => {
    const keysOf = (
      ast: SchemaAST.AST,
      at: string,
    ): ReadonlyArray<{ readonly at: string; readonly name: string; readonly ast: SchemaAST.AST }> => {
      if (SchemaAST.isObjects(ast))
        return ast.propertySignatures.flatMap((property) => [
          { at: `${at}.${String(property.name)}`, name: String(property.name), ast: property.type },
          ...keysOf(property.type, `${at}.${String(property.name)}`),
        ])

      if (SchemaAST.isArrays(ast))
        return [...ast.elements, ...ast.rest].flatMap((element) => keysOf(element, `${at}[]`))

      if (SchemaAST.isUnion(ast)) return ast.types.flatMap((member) => keysOf(member, at))

      return []
    }

    const entities = [
      "id",
      "ids",
      "session",
      "project",
      "process",
      "execution",
      "parent",
      "recipient",
      "issue",
      "attention",
    ]

    const keys = AllDurableDefinitions.flatMap((definition) =>
      keysOf(SchemaAST.toType(definition.data.ast), definition.type),
    )

    assert.deepStrictEqual(
      keys
        .filter(
          ({ name, ast }) =>
            /remote/i.test(name) ||
            entities.includes(name) ||
            (SchemaAST.isNumber(ast) &&
              (name === "ms" || /Time$|^(timeout|duration)$|(created|updated|started|ended|seen)$/i.test(name))),
        )
        .map(({ at }) => at),
      [],
    )
  })

  it("R11: every durable event type is lowercase words separated by dots", () => {
    assert.deepStrictEqual(
      AllDurableDefinitions.map((definition) => definition.type).filter((type) => !/^[a-z]+(\.[a-z]+)+$/.test(type)),
      [],
    )
  })

  for (const ms of [Number.NaN, Number.POSITIVE_INFINITY])
    it.effect(`encoding refuses data whose JSON does not read back (trace ms ${ms})`, () =>
      Effect.gen(function* () {
        const exit = yield* encodeJson(ProcessEvent.Started, {
          sessionId: "00000000-0000-4000-8000-000000000001",
          processId: 1,
          harness: "pi",
          runtime: "herdr",
          routing: { decisions: {}, trace: [{ plugin: "p", hook: "h", outcome: "ok", durationMs: ms, changes: [] }] },
        }).pipe(
          Effect.flatMap((json) =>
            Schema.decodeUnknownEffect(ProcessEvent.Started.data)(JSON.parse(json), { onExcessProperty: "error" }),
          ),
          Effect.exit,
        )

        assert.isTrue(Exit.isFailure(exit))
      }),
    )

  it("Event.durable and Event.ephemeral attach metadata and validate payloads", () => {
    const Ping = Event.ephemeral({
      type: "test.ping",
      schema: { value: Schema.String },
    })

    assert.strictEqual(Ping.type, "test.ping")
    assert.strictEqual(Ping.durability, "ephemeral")
    assert.strictEqual(Ping.durable, undefined)

    const id = `evt_${Identifier.encode(false, 1_700_000_000_000, 1, "00000000000000")}`
    assert.strictEqual(id.length, 30)

    const decoded = Schema.decodeUnknownSync(Ping)({
      id,
      type: "test.ping",
      created: 1_700_000_000_000,
      data: { value: "hi" },
    })

    assert.deepStrictEqual(decoded.data, { value: "hi" })

    assert.strictEqual(SessionEvent.Created.durability, "durable")
    assert.strictEqual(SessionEvent.Created.durable.aggregate, "sessionId")
    assert.strictEqual(SessionEvent.Created.durable.version, 4)
  })

  it("PublicEvents has 24 public events and zero process.*, automation.*, or internal events; DurableEvents has 100 versioned entries", () => {
    assert.strictEqual(PublicEvents.length, 24)
    assert.strictEqual(AllDurableDefinitions.length, 47)
    assert.strictEqual(DurableEvents.size, 100)

    const publicTypes = PublicEvents.map((definition) => definition.type)
    assert.isFalse(publicTypes.some((type) => type.startsWith("process.")))
    assert.isFalse(publicTypes.some((type) => type.startsWith("automation.")))
    assert.isFalse(publicTypes.includes("session.inbox.delivery.started" as never))
    assert.isFalse(publicTypes.includes("session.inbox.delivery.returned" as never))
    assert.isFalse(publicTypes.includes("environment.connected" as never))
    assert.isFalse(publicTypes.includes("remote.seen" as never))
    assert.isFalse(publicTypes.includes("remote.outbox.queued" as never))
    assert.isFalse(publicTypes.includes("remote.outbox.acked" as never))
    assert.isFalse(publicTypes.includes("session.execution.allocated" as never))
    assert.isFalse(publicTypes.includes("session.execution.input.typed" as never))

    assert.strictEqual(DurableEvents.get("session.created.1"), SessionEvent.HistoricalCreated)
    assert.strictEqual(DurableEvents.get("session.created.2"), SessionEvent.HistoricalCreated)
    assert.strictEqual(DurableEvents.get("session.created.3"), SessionEvent.HistoricalCreated)
    assert.strictEqual(DurableEvents.get("session.handoff.1"), SessionEvent.HistoricalHandedOff)
    assert.strictEqual(DurableEvents.get("session.handoff.done.3"), SessionEvent.HistoricalHandedOff)
    assert.strictEqual(DurableEvents.get("process.started.1"), ProcessEvent.Started)
    assert.strictEqual(DurableEvents.get("machine.added.1"), EnvironmentEvent.HistoricalAdded)
    assert.strictEqual(DurableEvents.get("machine.added.2"), EnvironmentEvent.HistoricalAdded)
    assert.strictEqual(DurableEvents.get("machine.added.3"), EnvironmentEvent.HistoricalAdded)

    const keys = (type: string) =>
      Object.keys(PublicEvents.find((definition) => definition.type === type)?.data.fields ?? {})

    assert.isFalse(keys("session.created").includes("routing"))
    assert.isFalse(keys("session.handoff.done").includes("routing"))
    assert.isFalse(keys("environment.added").includes("target"))
    assert.notStrictEqual(
      PublicEvents.find((definition) => definition.type === "environment.added"),
      EnvironmentEvent.Added,
    )
    assert.ok("target" in EnvironmentEvent.Added.data.fields)
    assert.ok("routing" in SessionEvent.Created.data.fields)
    assert.ok("routing" in SessionEvent.HandedOff.data.fields)
  })

  it("toPublic drops the fields the public event set leaves out", () => {
    const id = `evt_${Identifier.encode(false, 100, 1, "00000000000000")}`

    assert.deepStrictEqual(
      toPublic({
        id,
        type: "session.execution.started",
        created: 1,
        durable: { aggregateId: "ses_1", seq: 2, version: 1 },
        data: { sessionId: "ses_1", executionId: 1, processId: 7 },
      })?.data,
      { sessionId: "ses_1", executionId: 1 },
    )
    assert.isUndefined(
      toPublic({
        id,
        type: "session.execution.allocated",
        created: 1,
        durable: { aggregateId: "ses_1", seq: 1, version: 1 },
        data: { sessionId: "ses_1", executionId: 1 },
      }),
    )

    const routing = { decisions: { harness: "p" }, trace: [] }

    const environmentId = Environment.Id.make("00000000-0000-4000-8000-000000000001")
    const name = Environment.Name.make("mc")

    const created = toPublic({
      id,
      type: "session.created",
      created: 1,
      durable: { aggregateId: "ses_1", seq: 1, version: 4 },
      data: {
        sessionId: "ses_1",
        projectId: "prj_1",
        agent: "general",
        title: "alpha",
        directory: "/w",
        origin: {
          environmentId,
          projectId: "prj_2",
          sessionId: SessionId.make(`ses_${Identifier.encode(false, 101, 1, "00000000000000")}`),
        },
        messageId: 4,
        harness: "pi",
        runtime: "herdr",
        routing,
      },
    })

    assert.deepStrictEqual(created?.data, {
      sessionId: "ses_1",
      projectId: "prj_1",
      agent: "general",
      title: "alpha",
      directory: "/w",
      harness: "pi",
    })

    const handedOff = toPublic({
      id,
      type: "session.handoff.done",
      created: 1,
      durable: { aggregateId: "ses_1", seq: 2, version: 4 },
      data: {
        sessionId: "ses_1",
        harness: "pi",
        runtime: "herdr",
        routing,
        processId: 2,
        actor: { type: "user" },
      },
    })

    assert.deepStrictEqual(handedOff?.data, {
      sessionId: "ses_1",
      harness: "pi",
      actor: { type: "user" },
    })

    const added = toPublic({
      id,
      type: "environment.added",
      created: 1,
      durable: { aggregateId: environmentId, seq: 1, version: 1 },
      data: { name, environmentId, target: { type: "ssh", destination: "mc" } },
    })

    assert.deepStrictEqual(added?.data, { name, environmentId })

    const source = Environment.Id.make("00000000-0000-4000-8000-000000000002")
    const encode = Schema.encodeUnknownSync(Schema.toCodecJson(EventStream.Item))

    for (const item of [created, handedOff, added]) {
      assert.strictEqual(item?.createdAt, 1)
      assert.match(item?.eventId ?? "", /^evt_/)
      assert.isFalse(item !== undefined && ("id" in item || "created" in item))
      assert.ok(item)
      assert.notProperty(item, "environmentId")
      const wire = encode(EventStream.fact(item, source))
      assert.deepInclude(wire, { environmentId: source })
      const json = JSON.stringify(wire)

      assert.isTrue(json.includes('"eventId"') && json.includes('"createdAt"'))
      assert.isFalse(
        json.includes('"id"') ||
          json.includes('"created"') ||
          json.includes('"routing"') ||
          json.includes('"target"') ||
          json.includes('"runtime"'),
      )
    }
  })

  it.effect("decodeRow decodes versioned types and refuses unknown types", () =>
    Effect.gen(function* () {
      const id = `evt_${Identifier.encode(false, 100, 1, "00000000000000")}`

      const decoded = yield* decodeRow({
        id,
        aggregateId: "s1",
        seq: 1,
        created: 100,
        type: "session.renamed.1",
        data: JSON.stringify({ sessionId: "s1", name: "alpha" }),
      })

      assert.strictEqual(decoded.id, id)
      assert.strictEqual(decoded.type, "session.renamed")
      assert.deepStrictEqual(decoded.durable, { aggregateId: "s1", seq: 1, version: 2 })
      assert.deepStrictEqual(decoded.data, { sessionId: "s1", title: "alpha" })

      const bad = yield* decodeRow({
        id,
        aggregateId: "s1",
        seq: 2,
        created: 100,
        type: "session.renamed",
        data: JSON.stringify({ sessionId: "s1", name: "alpha" }),
      }).pipe(Effect.exit)

      assert.isTrue(Exit.isFailure(bad))
    }),
  )

  it.effect("decodeRow reads earlier versions and earlier type strings in the current shape", () =>
    Effect.gen(function* () {
      const row = (type: string, data: string) => ({
        id: `evt_${Identifier.encode(false, 100, 1, "00000000000000")}`,
        aggregateId: "s1",
        seq: 1,
        created: 100,
        type,
        data,
      })

      const enqueued = yield* decodeRow(
        row(
          "session.inbox.enqueued.1",
          JSON.stringify({
            sessionId: "s1",
            messageId: 1,
            sender: { type: "agent", session: "s2", agent: "lead", machine: "mb" },
            content: "hi",
          }),
        ),
      )

      const created = yield* decodeRow(
        row(
          "session.created.1",
          JSON.stringify({
            sessionId: "s1",
            project: "prj_1",
            agent: "general",
            name: "alpha",
            directory: "/w",
            origin: { remote: "r1", project: "prj_2", session: "s9" },
            harness: "pi",
            runtime: "herdr",
          }),
        ),
      )

      const queued = yield* decodeRow(
        row(
          "remote.outbox.queued.1",
          JSON.stringify({
            remoteId: "r1",
            id: "o1",
            session: "s1",
            content: "x",
            from: { session: "s1", title: "Alpha" },
          }),
        ),
      )

      const handedOff = yield* decodeRow(
        row(
          "session.handoff.2",
          JSON.stringify({
            sessionId: "s1",
            harness: "pi",
            runtime: "herdr",
            process: 2,
            routing: {
              decidedBy: { harness: "p" },
              trace: [{ plugin: "p", hook: "h", outcome: "ok", ms: 3, changes: [] }],
            },
            actor: { type: "user" },
          }),
        ),
      )

      const ended = yield* decodeRow(
        row(
          "process.ended.1",
          JSON.stringify({ sessionId: "s1", processId: 1, reason: "exited", actor: { type: "user" } }),
        ),
      )

      const longRequest = "opaque:".repeat(50)

      const older = yield* decodeRow(
        row(
          "session.inbox.enqueued.1",
          JSON.stringify({
            sessionId: "s1",
            messageId: 2,
            sender: { type: "user" },
            content: "hi",
            requestId: longRequest,
          }),
        ),
      )

      assert.deepInclude(older.data, { requestId: longRequest })
      assert.deepStrictEqual(enqueued.durable.version, 3)
      assert.deepInclude(enqueued.data, {
        sender: { type: "session", sessionId: "s2", agent: "lead", machine: "mb" },
        text: "hi",
        delivery: "queue",
      })
      assert.notProperty(enqueued.data, "content")
      assert.deepInclude(created.data, {
        projectId: "prj_1",
        title: "alpha",
        origin: { machineId: "r1", projectId: "prj_2", sessionId: "s9" },
      })
      assert.deepInclude(queued.data, {
        machineId: "r1",
        sessionId: "s1",
        actor: { type: "session", sessionId: "s1", title: "Alpha" },
      })
      assert.notProperty(queued.data, "from")
      assert.deepInclude(ended.data, { actor: { type: "user" } })
      assert.strictEqual(handedOff.type, "session.handoff.done")
      assert.deepInclude(handedOff.data, {
        processId: 2,
        routing: {
          decisions: { harness: "p" },
          trace: [{ plugin: "p", hook: "h", outcome: "ok", durationMs: 3, changes: [] }],
        },
      })
      assert.isUndefined(toPublic(handedOff))
    }),
  )

  it.effect("decodeRow keeps legacy and current machine.added rows, and the public view drops target", () =>
    Effect.gen(function* () {
      const row = (type: string, data: string) => ({
        id: `evt_${Identifier.encode(false, 100, 1, "00000000000000")}`,
        aggregateId: "mc",
        seq: 1,
        created: 100,
        type,
        data,
      })

      const current = { name: "mc", machineId: "m1", target: { type: "ssh" as const, destination: "mc" } }

      for (const [type, data] of [
        ["machine.added.1", { name: "mc", target: "mc", remote: "m1" }],
        ["machine.added.2", { name: "mc", target: "mc", machineId: "m1" }],
        ["machine.added.3", current],
      ] as const) {
        const decoded = yield* decodeRow(row(type, JSON.stringify(data)))

        assert.strictEqual(decoded.type, "machine.added")
        assert.deepStrictEqual(decoded.data, current)
        assert.isUndefined(toPublic(decoded))
      }

      const created = yield* decodeRow(
        row(
          "session.created.3",
          JSON.stringify({
            sessionId: "s1",
            projectId: "prj_1",
            agent: "general",
            title: "alpha",
            directory: "/w",
            harness: "pi",
            runtime: "herdr",
            routing: { decisions: { harness: "p" }, trace: [] },
          }),
        ),
      )

      assert.deepInclude(created.data, { runtime: "herdr", routing: { decisions: { harness: "p" }, trace: [] } })
      assert.isUndefined(toPublic(created))
    }),
  )
})
