import { assert, describe, it } from "@effect/vitest"

import { check, type Contract, type Operation, report, type Schema } from "../script/compat.ts"
import { CAPABILITIES } from "../src/protocol.ts"

const object = (
  properties: Readonly<Record<string, Schema>>,
  required: ReadonlyArray<string> = Object.keys(properties),
) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
})

const text: Schema = { type: "string" }
const json = (schema: Schema) => ({ content: { "application/json": { schema } } })

interface Stub {
  readonly id?: string
  readonly route?: string
  readonly input?: Schema | null
  readonly parameters?: Operation["parameters"]
  readonly components?: Readonly<Record<string, Schema>>
  readonly output?: Schema
  readonly errors?: ReadonlyArray<string>
  readonly errorCodes?: Readonly<Record<string, ReadonlyArray<string>>>
  readonly errorMessage?: Readonly<Record<string, Schema>>
  readonly cli?: Operation["x-cli"]
  readonly access?: string | ReadonlyArray<string>
  readonly protocol?: number
  readonly generation?: number
}

const errorBody = (tags: ReadonlyArray<string>, message: Schema = text) =>
  json({
    anyOf: tags.map((tag) => object({ _tag: { type: "string", enum: [tag] }, message })),
  })

const contract = (stub: Stub, ...more: ReadonlyArray<Stub>): Contract => {
  const all = [stub, ...more]

  const operation = (each: Stub): Operation => ({
    operationId: each.id ?? "session.run",
    parameters: each.parameters,
    requestBody: each.input === null ? undefined : json(each.input ?? object({ prompt: text })),
    responses: {
      "200": json(each.output ?? object({ id: text })),
      ...Object.fromEntries(
        Object.entries(each.errorCodes ?? { "409": each.errors ?? ["Busy"] }).map(([code, tags]) => [
          code,
          errorBody(tags, each.errorMessage?.[code]),
        ]),
      ),
    },
    "x-cli": each.cli,
  })

  return {
    protocol: stub.protocol ?? 1,
    ...(stub.generation !== undefined && { generation: stub.generation }),
    access: Object.fromEntries(all.map((each) => [each.id ?? "session.run", each.access ?? "agent"])),
    openapi: {
      paths: Object.fromEntries(
        all.map((each) => [
          each.route ?? `/api/${(each.id ?? "session.run").replace(".", "/")}`,
          { post: operation(each) },
        ]),
      ),
      components: { schemas: stub.components ?? {} },
    },
  }
}

const breaking = (old: Contract, next: Contract) =>
  check(old, next)
    .findings.filter((finding) => finding.breaking)
    .map((finding) => `${finding.endpoint} ${finding.where}: ${finding.change}`)

const additive = (old: Contract, next: Contract) =>
  check(old, next)
    .findings.filter((finding) => !finding.breaking)
    .map((finding) => `${finding.endpoint} ${finding.where}: ${finding.change}`)

const choice = (...values: ReadonlyArray<string>): Schema => ({ type: "string", enum: values })
const nullable = (schema: Schema): Schema => ({ anyOf: [schema, { type: "null" }] })
const base = contract({})

describe("contract diff: additive (Appendix A, additive 1-7)", () => {
  it("1: a new endpoint and a new CLI command", () => {
    const next = contract({}, { id: "issue.list", cli: { command: "issue ls" } })

    assert.deepStrictEqual(breaking(base, next), [])
    assert.deepStrictEqual(additive(base, next), ["issue.list POST /api/issue/list: new endpoint"])
    assert.isFalse(check(base, next).fails)
  })

  it("2: a new optional input field, and an input enum widened", () => {
    const old = contract({ input: object({ prompt: text, mode: choice("a") }) })
    const next = contract({ input: object({ prompt: text, mode: choice("a", "b"), split: text }, ["prompt", "mode"]) })

    assert.deepStrictEqual(breaking(old, next), [])
    assert.deepStrictEqual(additive(old, next), [
      "session.run input.mode: accepts new values b",
      "session.run input.split: new optional field",
    ])
  })

  it("3: a new output field", () => {
    const next = contract({ output: object({ id: text, notes: text }, ["id"]) })

    assert.deepStrictEqual(breaking(base, next), [])
    assert.deepStrictEqual(additive(base, next), ["session.run output.notes: new optional field"])
  })

  it("3: a new event type and a new transcript part, which readers skip", () => {
    const tagged = (...tags: ReadonlyArray<string>) => ({
      anyOf: tags.map((tag) => object({ type: { type: "string", enum: [tag] } })),
    })

    const event = (...tags: ReadonlyArray<string>) =>
      contract({
        id: "event.subscribe",
        access: "remote",
        output: object({ data: { type: "string", contentSchema: tagged(...tags) } }),
      })

    const transcript = (...tags: ReadonlyArray<string>) =>
      contract({
        access: "remote",
        output: object({ parts: { type: "array", items: { $ref: "#/components/schemas/SessionMessagePart" } } }),
        components: { SessionMessagePart: tagged(...tags) },
      })

    for (const [old, next, where] of [
      [event("a", "b"), event("a", "b", "c"), "event.subscribe output.data"],
      [transcript("a", "b"), transcript("a", "b", "c"), "session.run output.parts[]"],
    ] as const) {
      assert.isFalse(check(old, next).fails)
      assert.deepStrictEqual(additive(old, next), [
        `${where} (type c): new variant, which a reader that does not know it skips`,
      ])
    }
  })

  it("4: an input made optional, and an input type widened", () => {
    const old = contract({ input: object({ prompt: text, lines: { type: "number" } }) })

    const next = contract({
      input: object({ prompt: text, lines: { anyOf: [{ type: "number" }, { type: "string" }] } }, ["lines"]),
    })

    assert.deepStrictEqual(breaking(old, next), [])
    assert.deepStrictEqual(additive(old, next), [
      "session.run input.prompt: made optional",
      "session.run input.lines (string): new variant accepted",
    ])
  })

  it("5: server.ping keeps the eleven capability flags 0.0.2-beta.17 reads, all true, and gains none", () => {
    assert.deepStrictEqual(CAPABILITIES, {
      http: true,
      requests: true,
      watch: true,
      events: true,
      projects: true,
      stop: true,
      mcp: true,
      codemode: true,
      automation: true,
      harnessSetup: true,
      heapDump: true,
    })
  })

  it("6: a new error tag is additive", () => {
    const next = contract({ errors: ["Busy", "Stopping"] })

    assert.deepStrictEqual(breaking(base, next), [])
    assert.deepStrictEqual(additive(base, next), ["session.run error 409 Stopping: new error"])
  })

  it("7: description and property order are no difference; an opaque id format is additive", () => {
    const reworded: Contract = JSON.parse(
      JSON.stringify(contract({ input: object({ prompt: text, wait: text }) })).replace(
        '"post":{',
        '"post":{"description":"new words",',
      ),
    )

    const reordered = contract({ input: object({ wait: text, prompt: text }, ["prompt", "wait"]) })
    const old = contract({ output: object({ id: { type: "string", pattern: "^tsk_" } }) })
    const next = contract({ output: object({ id: { type: "string", pattern: "^iss_" } }) })

    assert.deepStrictEqual(check(reworded, reordered).findings, [])
    assert.deepStrictEqual(breaking(old, next), [])
    assert.deepStrictEqual(additive(old, next), ["session.run output.id: format of an opaque id changed"])
  })

  it("7: an input pattern removed is additive", () => {
    const old = contract({ input: object({ id: { type: "string", pattern: "^tsk_" } }) })
    const next = contract({ input: object({ id: text }) })

    assert.deepStrictEqual(breaking(old, next), [])
    assert.deepStrictEqual(additive(old, next), ["session.run input.id: pattern removed"])
  })
})

describe("contract diff: breaking (Appendix A, breaking 1-5)", () => {
  it("1: an endpoint removed or renamed, a route moved, a CLI command renamed", () => {
    const old = contract({}, { id: "task.list" })
    const renamed = contract({}, { id: "issue.list" })
    const moved = contract({ route: "/api/session/spawn" })
    const command = contract({ cli: { command: "run", aliases: ["spawn"] } })
    const experimental = contract({}, { id: "experimental.task.list" })

    assert.deepStrictEqual(breaking(old, renamed), ["task.list POST /api/task/list: endpoint removed or renamed"])
    assert.isFalse(check(experimental, contract({})).fails, "an experimental operation may go in any release")
    assert.deepStrictEqual(breaking(base, moved), [
      "session.run POST /api/session/run: moved to POST /api/session/spawn",
    ])
    assert.deepStrictEqual(breaking(command, contract({ cli: { command: "start" } })), [
      "session.run cli: command vibest run removed or renamed",
      "session.run cli: command vibest spawn removed or renamed",
    ])
  })

  it("2: an input field or CLI flag removed or renamed, an input made required, an input narrowed", () => {
    const old = contract({
      input: object({ prompt: text, share: text, mode: choice("a", "b"), name: text }, ["prompt"]),
      cli: { command: "run", fields: { name: { name: "title", short: "t" } } },
    })

    const next = contract({
      input: object({ prompt: text, mode: choice("a"), name: { type: "string", minLength: 1 }, wait: text }, [
        "prompt",
        "name",
        "wait",
      ]),
      cli: { command: "run", fields: { name: { name: "label" } } },
    })

    assert.deepStrictEqual(breaking(old, next), [
      "session.run input.share: field removed or renamed",
      "session.run input.mode: no longer accepts b",
      "session.run input.name: made required",
      "session.run input.name: minLength raised to 1",
      "session.run input.wait: new required field",
      "session.run cli: flag --share removed or renamed",
      "session.run cli: flag --title removed or renamed",
      "session.run cli: flag -t removed or renamed",
    ])
  })

  it("3: an output field removed, made optional or nullable, or its type changed", () => {
    const old = contract({ output: object({ id: text, execution: text, state: text, reply: text, count: text }) })

    const next = contract({
      output: object({ id: text, state: text, reply: nullable(text), count: { type: "number" } }, [
        "id",
        "reply",
        "count",
      ]),
    })

    assert.deepStrictEqual(breaking(old, next), [
      "session.run output.execution: field removed or renamed",
      "session.run output.state: made optional",
      "session.run output.reply: made nullable",
      "session.run output.count: type changed from string to number",
    ])
  })

  it("3: a closed output enum or union widened is breaking until step 2 opens output enums", () => {
    const old = contract({ output: object({ state: choice("running") }) })
    const next = contract({ output: object({ state: choice("running", "waiting for machine") }) })

    const tagged = (...tags: ReadonlyArray<string>) =>
      contract({ output: { anyOf: tags.map((tag) => object({ _tag: { type: "string", enum: [tag] } })) } })

    assert.deepStrictEqual(breaking(old, next), ["session.run output.state: new values waiting for machine"])
    assert.deepStrictEqual(breaking(tagged("Snapshot", "Session"), tagged("Snapshot", "Session", "ProjectRemoved")), [
      "session.run output (_tag ProjectRemoved): new variant",
    ])
    assert.deepStrictEqual(breaking(next, old), [])
  })

  it("4: an access level narrowed is breaking; a level that admits more is additive", () => {
    assert.deepStrictEqual(breaking(contract({ access: "agent" }), contract({ access: "user" })), [
      "session.run access: narrowed from agent to user",
    ])
    assert.deepStrictEqual(breaking(contract({ access: ["owner", "remote"] }), contract({ access: "owner" })), [
      "session.run access: narrowed from owner, remote to owner",
    ])
    assert.deepStrictEqual(breaking(contract({ access: "cli" }), contract({ access: "user" })), [])
    assert.deepStrictEqual(additive(contract({ access: "cli" }), contract({ access: "user" })), [
      "session.run access: widened from cli to user",
    ])
  })

  it("4: the server.ping fields and server.stop parts an older release decides on take only a new optional field, even with a bump", () => {
    const ping = (output: Schema, protocol = 1) => contract({ id: "server.ping", output, protocol })
    const latest = (fields: Readonly<Record<string, Schema>>) => object({ latest: text, ...fields })
    const old = ping(object({ protocol: { type: "number" }, kind: text, update: latest({}) }, ["protocol"]))

    assert.isFalse(
      check(old, ping(object({ protocol: { type: "number" }, update: latest({}) }, ["protocol"]), 2)).fails,
    )
    assert.isTrue(check(old, ping(object({ protocol: { type: "number" }, update: latest({}) }, ["protocol"]))).fails)
    assert.isFalse(
      check(
        old,
        ping(object({ protocol: { type: "number" }, kind: text, update: latest({ checked: text }) }, ["protocol"]), 2),
      ).fails,
    )
    assert.isTrue(check(old, ping(object({ version: text, kind: text, update: latest({}) }, []), 2)).fails)
    assert.isTrue(
      check(
        old,
        ping(object({ protocol: { type: "number" }, kind: text, update: object({ checked: text }) }, ["protocol"]), 2),
      ).fails,
    )
    assert.isTrue(check(old, ping(object({ protocol: { type: "number" }, kind: text }, ["protocol"]), 2)).fails)
    assert.isTrue(
      check(contract({ id: "server.stop" }), contract({ id: "server.stop", errors: ["Busy", "Gone"], protocol: 2 }))
        .fails,
    )
    assert.isFalse(
      check(contract({ id: "server.stop" }), contract({ id: "server.stop", output: object({}), protocol: 2 })).fails,
    )
    assert.isFalse(check(contract({ id: "session.run" }), ping(object({ protocol: { type: "number" } }), 2)).fails)
  })

  it("4: a frozen server.ping field with two variants keeps both", () => {
    const ping = (pid: Schema, protocol = 1) => contract({ id: "server.ping", output: object({ pid }), protocol })
    const old = ping({ anyOf: [{ type: "number" }, { type: "string" }] })

    assert.isTrue(check(old, ping({ anyOf: [{ type: "number" }, { type: "boolean" }] }, 2)).fails)
  })

  it("2, 4: a breaking change to a non-frozen field of a remote-callable server.ping needs a GENERATION raise", () => {
    const ping = (fields: Readonly<Record<string, Schema>>, protocol: number, generation: number) =>
      contract({ id: "server.ping", output: object(fields), protocol, generation, access: ["open", "remote"] })

    const old = ping({ version: text, kind: text, generation: { type: "number" } }, 1, 1)

    assert.isTrue(
      check(old, ping({ version: text, kind: { type: "number" }, generation: { type: "number" } }, 2, 1)).fails,
    )
    assert.isFalse(
      check(old, ping({ version: text, kind: { type: "number" }, generation: { type: "number" } }, 2, 2)).fails,
    )
    assert.isTrue(check(old, ping({ version: text, kind: text, generation: text }, 2, 2)).fails)
  })
})

describe("contract diff: breaking beyond Appendix A's list (as implemented)", () => {
  it("an error tag no longer returned, or renamed, is breaking", () => {
    assert.deepStrictEqual(breaking(contract({ errors: ["Busy", "Stopping"] }), base), [
      "session.run error 409 Stopping: no longer returned",
    ])
    assert.deepStrictEqual(breaking(base, contract({ errors: ["ServerBusy"] })), [
      "session.run error 409 Busy: no longer returned",
    ])
  })

  it("an error is its HTTP status plus its tag, so the same tag under two codes is two errors", () => {
    const at = (codes: Readonly<Record<string, ReadonlyArray<string>>>) => contract({ errorCodes: codes })

    const atMessage = (
      codes: Readonly<Record<string, ReadonlyArray<string>>>,
      message: Readonly<Record<string, Schema>>,
    ) => contract({ errorCodes: codes, errorMessage: message })

    const both = { "409": ["Busy"], "503": ["Busy"] }
    const number: Schema = { type: "number" }

    assert.deepStrictEqual(breaking(at({ "409": ["Busy"] }), at({ "503": ["Busy"] })), [
      "session.run error 409 Busy: no longer returned",
    ])
    assert.deepStrictEqual(additive(at({ "409": ["Busy"] }), at({ "503": ["Busy"] })), [
      "session.run error 503 Busy: new error",
    ])
    assert.deepStrictEqual(breaking(at(both), at({ "503": ["Busy"] })), [
      "session.run error 409 Busy: no longer returned",
    ])
    assert.deepStrictEqual(additive(at(both), at({ "503": ["Busy"] })), [])
    assert.deepStrictEqual(breaking(at(both), atMessage(both, { "503": number })), [
      "session.run error 503 Busy.message: type changed from string to number",
    ])
    assert.deepStrictEqual(additive(at(both), atMessage(both, { "503": number })), [])
  })

  it("an input pattern added or changed is breaking", () => {
    const loose = contract({ input: object({ id: text }) })
    const old = contract({ input: object({ id: { type: "string", pattern: "^tsk_" } }) })
    const next = contract({ input: object({ id: { type: "string", pattern: "^iss_" } }) })

    assert.deepStrictEqual(breaking(old, next), ["session.run input.id: pattern changed to ^iss_"])
    assert.deepStrictEqual(breaking(loose, old), ["session.run input.id: pattern changed to ^tsk_"])
  })
})

describe("contract diff: review round 1 pairs", () => {
  it("with a here table, every endpoint it does not name admits a remote vibestd: dropping the declared remote is no narrowing", () => {
    const old = contract({ access: ["agent", "remote"] })
    const next = { ...contract({ access: "agent" }), here: { "server.stop": "process" } }

    assert.deepStrictEqual(breaking(old, next), [])
    assert.deepStrictEqual(breaking(next, { ...contract({ access: "agent" }), here: { "session.run": "link" } }), [
      "session.run access: narrowed from agent, remote to agent",
    ])
  })

  it("open does not admit a remote vibestd: dropping remote is a narrowing", () => {
    assert.deepStrictEqual(breaking(contract({ access: ["open", "remote"] }), contract({ access: "open" })), [
      "session.run access: narrowed from open, remote to open",
    ])
    assert.deepStrictEqual(breaking(contract({ access: ["agent", "remote"] }), contract({ access: "open" })), [
      "session.run access: narrowed from agent, remote to open",
    ])
  })

  it("an endpoint without a body that gains one is compared as an empty body; dropping the body is additive", () => {
    const bare = contract({ id: "session.stop", input: null })

    assert.deepStrictEqual(breaking(bare, contract({ id: "session.stop", input: object({ reason: text }) })), [
      "session.stop input.reason: new required field",
    ])
    assert.deepStrictEqual(additive(bare, contract({ id: "session.stop", input: object({ reason: text }, []) })), [
      "session.stop input.reason: new optional field",
    ])
    assert.deepStrictEqual(breaking(contract({ id: "session.stop" }), bare), [])
    assert.deepStrictEqual(additive(contract({ id: "session.stop" }), bare), [
      "session.stop input: no longer reads a request body",
    ])
  })

  it("a change to a shared schema is reported under every endpoint that uses it", () => {
    const shared = (fields: ReadonlyArray<string>) =>
      contract(
        {
          output: { $ref: "#/components/schemas/Info" },
          components: { Info: object({ id: text, version: text }, fields) },
        },
        { id: "server.ping", output: { $ref: "#/components/schemas/Info" } },
      )

    assert.deepStrictEqual(breaking(shared(["id", "version"]), shared(["id"])), [
      "session.run output.version: made optional",
      "server.ping output.version: made optional",
    ])
    assert.isTrue(check(shared(["id", "version"]), { ...shared(["id"]), protocol: 2 }).fails)
  })

  it("union members without a discriminator are matched by their fields, not their position", () => {
    const union = (...members: ReadonlyArray<string>) => ({ anyOf: members.map((name) => object({ [name]: text })) })

    assert.deepStrictEqual(
      check(contract({ input: union("a", "b") }), contract({ input: union("b", "a") })).findings,
      [],
    )
    assert.deepStrictEqual(
      breaking(contract({ input: union("a", "b") }), contract({ input: union("c", "a", "b") })),
      [],
    )
    assert.deepStrictEqual(
      breaking(contract({ output: union("a", "b", "c") }), contract({ output: union("b", "c") })),
      [],
    )
  })

  it("a union member without a discriminator that gains a field is the same member", () => {
    const union = (page: ReadonlyArray<string>) => ({
      anyOf: [object(Object.fromEntries(page.map((name) => [name, text])), ["messages"]), object({ part: text })],
    })

    const old = contract({ output: union(["messages"]) })
    const next = contract({ output: union(["messages", "turns"]) })

    assert.deepStrictEqual(breaking(old, next), [])
    assert.deepStrictEqual(additive(old, next), ["session.run output (object {messages}).turns: new optional field"])
  })

  it("a parameter moved between query and header is a removed and a new field", () => {
    const at = (place: string) => contract({ parameters: [{ name: "all", in: place, required: true, schema: text }] })

    assert.deepStrictEqual(breaking(at("query"), at("header")), [
      "session.run input.query all: field removed or renamed",
      "session.run input.header all: new required field",
    ])
  })
})

describe("contract diff: the verdict", () => {
  const old = contract({ input: object({ prompt: text, share: text }) })
  const next = contract({ input: object({ prompt: text }) })

  it("a breaking difference fails without a bump and passes with one", () => {
    assert.isTrue(check(old, next).fails)
    assert.isFalse(check(old, contract({ input: object({ prompt: text }), protocol: 2 })).fails)
  })

  it("a breaking difference on a remote-callable endpoint both offer fails without a generation raise", () => {
    const old = contract({ access: "remote", generation: 1 })

    const narrowed = (generation: number) =>
      contract({ access: "remote", generation, protocol: 2, input: object({ prompt: text, model: text }) })

    const removed = contract({ id: "session.other", access: "remote", generation: 1, protocol: 2 })

    assert.isTrue(check(old, narrowed(1)).fails)
    assert.isFalse(check(old, narrowed(2)).fails)
    assert.isFalse(check(old, removed).fails)
    assert.isFalse(
      check(
        contract({ generation: 1 }),
        contract({ generation: 1, protocol: 2, input: object({ prompt: text, model: text }) }),
      ).fails,
    )
  })

  it("a new answer field of a remote-callable endpoint is optional, or the generation goes up", () => {
    const at = (output: Schema, access: string, generation = 1) => contract({ access, output, generation })
    const required = object({ id: text, notes: text })

    assert.isTrue(check(at(object({ id: text }), "remote"), at(required, "remote")).fails)
    assert.isFalse(check(at(object({ id: text }), "remote"), at(required, "remote", 2)).fails)
    assert.isFalse(check(at(object({ id: text }), "remote"), at(object(required.properties, ["id"]), "remote")).fails)
    assert.isTrue(check(at(object(required.properties, ["id"]), "remote"), at(required, "remote")).fails)
    assert.isFalse(check(at(object({ id: text }), "cli"), at(required, "cli")).fails)
  })

  it("an identical contract and an additive one pass without a bump", () => {
    assert.isFalse(check(base, base).fails)
    assert.deepStrictEqual(check(base, base).findings, [])
    assert.isFalse(check(base, contract({}, { id: "issue.list" })).fails)
  })

  it("adding optional session on RunTarget and agentSessionId on AutomationInfo passes with PROTOCOL and GENERATION unchanged", () => {
    const targetUnion = (run: Schema): Schema => ({
      anyOf: [object({ type: choice("send"), sessionId: text }), run],
    })

    const old = contract({
      id: "automation.create",
      access: ["agent", "remote"],
      protocol: 71,
      generation: 1,
      input: object({ target: targetUnion(object({ type: choice("run"), agent: text })) }, []),
      output: object({ automationId: text, target: targetUnion(object({ type: choice("run"), agent: text })) }, [
        "automationId",
      ]),
    })

    const nextRun = object({ type: choice("run"), agent: text, session: choice("same", "new") }, ["type", "agent"])

    const next = contract({
      id: "automation.create",
      access: ["agent", "remote"],
      protocol: 71,
      generation: 1,
      input: object({ target: targetUnion(nextRun) }, []),
      output: object({ automationId: text, target: targetUnion(nextRun), agentSessionId: text }, ["automationId"]),
    })

    assert.isFalse(check(old, next).fails)
    assert.deepStrictEqual(breaking(old, next), [])
  })

  it("the report names the endpoint, the field, the change and why, remote-callable endpoints apart", () => {
    const remote = contract({ access: ["agent", "remote"], input: object({ prompt: text, share: text }) })

    const out = report(
      remote,
      contract({ access: ["agent", "remote"] }),
      check(remote, contract({ access: ["agent", "remote"] })),
    )

    assert.include(out, "1 breaking (1 on remote-callable endpoints)")
    assert.include(
      out,
      "BREAKING [remote] session.run input.share: field removed or renamed; a caller that sends it is refused",
    )
    assert.include(out, "FAIL: breaking differences without a PROTOCOL bump.")
  })

  it("a bump with no breaking difference passes and asks the pull request to name the change of meaning", () => {
    const out = report(base, contract({ protocol: 2 }), check(base, contract({ protocol: 2 })))

    assert.include(out, "the pull request must name the change of meaning")
  })
})
