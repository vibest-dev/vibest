import { assert, describe, it } from "@effect/vitest"
import {
  COMMIT,
  entryOn,
  inboxOf,
  Net,
  peerRow,
  REMOTE,
  REPOSITORY,
  repoStack,
  ssh,
} from "@vibest/cli/fakes/machines-fakes"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { cliHeaders, withHeaders } from "@vibest/client/client"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { newUuid } from "@vibest/core/fakes/ids"
import { until } from "@vibest/core/fakes/observe"
import { ProjectPage } from "@vibest/protocol/groups/project"
import { peerHeaders, sessionHeaders } from "@vibest/protocol/protocol"
import { Entry } from "@vibest/schema/entry"
import { Environment } from "@vibest/schema/environment"
import { AUTHORIZATION_HEADER, bearer, ENVIRONMENT_ID_HEADER, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { Project } from "@vibest/schema/project"
import { Session } from "@vibest/schema/session"
import { Transcript } from "@vibest/schema/transcript"
import * as TcpListener from "@vibest/server/tcp-listener"
import { Deferred, Effect, FileSystem, type Layer, Schema, type Scope } from "effect"
import { SqlClient } from "effect/sql"

import { httpRequest, servedWithTcp } from "./http-fixture.ts"

type Stack = Effect.Success<ReturnType<typeof repoStack>>

type Transport = "unix" | "tcp"

const fixture = (transport: Transport) =>
  Effect.gen(function* () {
    const net = new Net()
    const ready = yield* Deferred.make<TcpListener.Endpoint>()

    const a = yield* repoStack(
      net,
      {},
      undefined,
      transport === "unix" ? undefined : (options) => servedWithTcp(options, ready),
    )

    const tcp = transport === "tcp" ? yield* Deferred.await(ready) : undefined
    const api = a.raw["server.environment"]
    const list = a.cli(api["environment.list"]({}))

    const add = (host: string, label: string) =>
      Effect.gen(function* () {
        const peer = yield* repoStack(net)
        net.route(host, peer.layout.socket)

        const added = yield* a.cli(
          api["environment.add"]({ payload: { name: Environment.Name.make(label), target: ssh(host) } }),
        )

        assert.strictEqual(added.environment.environmentId, peer.id)
        yield* until(list, (page) => page.data.some((e) => e.environmentId === peer.id && e.status === "connected"))

        return peer
      })

    const b = yield* add("b-host", a.id)

    const request = (
      path: string,
      target?: string | string[],
      body?: Schema.JsonObject,
      caller: Record<string, string> = cliHeaders(),
    ) =>
      httpRequest(
        tcp?.port ?? a.layout.socket,
        body === undefined ? "GET" : "POST",
        path,
        {
          ...(tcp !== undefined && { [AUTHORIZATION_HEADER]: bearer(tcp.token) }),
          ...caller,
          ...(target !== undefined && { [ENVIRONMENT_ID_HEADER]: target }),
        },
        JSON.stringify(body),
      ).pipe(
        Effect.map(({ status, body }) => ({
          status,
          body: Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(body),
        })),
      )

    const register = (
      stacks: Stack[],
      target?: string | string[],
      path = "/api/project/location",
      caller?: Record<string, string>,
    ) =>
      Effect.gen(function* () {
        const directory = yield* tempDirectory("routing-")

        for (const stack of stacks) yield* (yield* stack.run(FakeGit)).repository(directory, REPOSITORY)
        const response = yield* request(path, target, { directory }, caller)
        const owners = []

        for (const stack of stacks) {
          const row = yield* stack.db.project.projectAt(directory)

          if (row !== undefined) owners.push({ environmentId: stack.id, projectId: row.id })
        }

        return { ...response, owners }
      })

    return { a, b, net, add, api, list, request, register, tcp }
  })

type Fixture = Effect.Success<ReturnType<typeof fixture>>

const test = <E>(
  transport: Transport,
  title: string,
  run: (f: Fixture) => Effect.Effect<void, E, Scope.Scope | Layer.Success<typeof services>>,
) => it.live(title, () => fixture(transport).pipe(Effect.flatMap(run), Effect.scoped, Effect.provide(services)))

for (const transport of ["unix", "tcp"] as const)
  describe(transport, () => {
    for (const local of ["absent", "self"] as const)
      test(
        transport,
        `routes ${local} locally even when a peer label is the local UUID`,
        ({ a, b, register, request }) =>
          Effect.gen(function* () {
            const target = local === "self" ? a.id : undefined
            const read = yield* request("/api/project", target)
            const write = yield* register([a, b], target)
            assert.strictEqual(read.status, 200, JSON.stringify(read.body))
            assert.deepStrictEqual(
              Schema.decodeUnknownSync(ProjectPage)(read.body).data.map((p) => p.projectId),
              [a.project],
            )
            assert.strictEqual(write.status, 200, JSON.stringify(write.body))
            assert.deepStrictEqual(write.owners, [
              { environmentId: a.id, projectId: Schema.decodeUnknownSync(Project.Info)(write.body).projectId },
            ])
          }),
      )

    test(
      transport,
      "routes to each UUID independently of duplicate UUID-shaped labels",
      ({ a, b, add, register, request }) =>
        Effect.gen(function* () {
          const c = yield* add("c-host", a.id)

          for (const peer of [b, c]) {
            const read = yield* request("/api/project", peer.id)
            assert.strictEqual(read.status, 200, JSON.stringify(read.body))
            const [row] = Schema.decodeUnknownSync(ProjectPage)(read.body).data
            assert.strictEqual(row?.projectId, peer.project)
            assert.strictEqual(row?.environmentId, peer.id)
            const write = yield* register([a, b, c], peer.id)
            assert.strictEqual(write.status, 200, JSON.stringify(write.body))
            assert.deepStrictEqual(write.owners, [
              { environmentId: peer.id, projectId: Schema.decodeUnknownSync(Project.Info)(write.body).projectId },
            ])
          }
        }),
    )

    test(transport, "rejects malformed and repeated target headers before writing", ({ a, b, register }) =>
      Effect.gen(function* () {
        for (const target of ["test-host", "", [a.id, b.id], [b.id, b.id]]) {
          const result = yield* register([a, b], target)
          assert.deepStrictEqual(result.owners, [], String(target))
          assert.strictEqual(result.status, 403, JSON.stringify(result.body))
          assert.propertyVal(result.body, "_tag", "InvalidCaller")
        }
      }),
    )

    test(
      transport,
      "never writes through an unknown, disconnected, mismatched or removed UUID",
      ({ a, b, net, list, api, register }) =>
        Effect.gen(function* () {
          const c = yield* repoStack(net)

          const denied = (id: string, status: number, tag: string) =>
            Effect.gen(function* () {
              const result = yield* register([a, b, c], id)
              assert.deepStrictEqual(result.owners, [])
              assert.strictEqual(result.status, status, JSON.stringify(result.body))
              assert.include(result.body, { _tag: tag, environmentId: id })
            })

          yield* denied(c.id, 404, "EnvironmentNotFound")
          net.fail("b-host", 255, "connection refused")
          yield* net.cutAll("b-host")
          yield* until(list, (page) => page.data[0]?.status === "unreachable")
          yield* denied(b.id, 503, "EnvironmentUnavailable")
          net.route("b-host", c.layout.socket)
          const changed = yield* a.cli(api["environment.connect"]({ params: { environmentId: b.id } }))
          assert.strictEqual(changed.status, "unreachable")
          assert.include(changed.why ?? "", c.id.slice(0, 8))
          yield* denied(b.id, 503, "EnvironmentUnavailable")
          yield* a.cli(api["environment.remove"]({ params: { environmentId: b.id } }))
          yield* denied(b.id, 404, "EnvironmentNotFound")
        }),
    )

    test(
      transport,
      "uses the matched project.add route for forwarding and counts, and rejects unknown paths",
      ({ a, b, register }) =>
        Effect.gen(function* () {
          const count = (route: string, status: number) =>
            a
              .cli(a.raw["server.server"]["experimental.server.requests"]({}))
              .pipe(
                Effect.map(
                  (page) =>
                    page.data.find((row) => row.method === "POST" && row.route === route && row.status === status)
                      ?.count ?? 0,
                ),
              )

          const added = count("/api/project/location", 200)
          const before = yield* added
          const paths = ["/api/project/location/", "/api//PROJECT/location", "/api/project/%6cocation"]

          for (const path of paths) {
            const result = yield* register([a, b], b.id, path)
            assert.strictEqual(result.status, 200, JSON.stringify(result.body))
            assert.deepStrictEqual(
              result.owners.map((o) => o.environmentId),
              [b.id],
              path,
            )
          }

          assert.strictEqual((yield* added) - before, paths.length * 2)
          const missing = count("(unmatched)", 404)
          const prior = yield* missing
          const result = yield* register([a, b], b.id, "/api/project/no-such-route")
          assert.strictEqual(result.status, 404)
          assert.propertyVal(result.body, "_tag", "EndpointNotFound")
          assert.deepStrictEqual(result.owners, [])
          assert.strictEqual((yield* missing) - prior, 1)
        }),
    )

    test(transport, "rejects an invalid protocol before writing locally or forwarding", ({ a, b, register }) =>
      Effect.gen(function* () {
        for (const target of [a.id, b.id]) {
          const result = yield* register([a, b], target, undefined, { [PROTOCOL_HEADER]: "0" })
          assert.strictEqual(result.status, 409)
          assert.propertyVal(result.body, "_tag", "ProtocolRejected")
          assert.deepStrictEqual(result.owners, [])
        }
      }),
    )

    test(transport, "session.launch uses only the HTTP target and rejects placement in the body", ({ a, b, request }) =>
      Effect.gen(function* () {
        const launch = { harness: "pi", runtime: "herdr" }

        for (const dest of [a, b]) {
          const response = yield* request(
            "/api/session/launch",
            dest.id,
            { ...launch, environmentId: dest === b ? a.id : b.id },
            cliHeaders(dest.project),
          )

          assert.strictEqual(response.status, 400, JSON.stringify(response.body))
          assert.propertyVal(response.body, "_tag", "InvalidRequest")
          assert.isUndefined(yield* dest.db.session.lastOpenedRoot(dest.project))
        }

        const accepted = yield* request("/api/session/launch", b.id, launch, cliHeaders(b.project))
        assert.strictEqual(accepted.status, 200, JSON.stringify(accepted.body))
        const { sessionId } = Schema.decodeUnknownSync(Entry.Launched)(accepted.body)
        assert.isDefined(yield* b.db.session.getSession(sessionId))
        assert.isUndefined(yield* a.db.session.getSession(sessionId))
      }),
    )

    for (const owner of ["local", "self", "peer"] as const)
      test(transport, `reads and sends to the ${owner} session despite equal bare IDs`, ({ a, b, request }) =>
        Effect.gen(function* () {
          const { entryId } = yield* entryOn(a)
          yield* b.db.session.insertSession(peerRow(entryId), b.project, {
            origin: { environmentId: a.id, projectId: a.project, sessionId: entryId },
          })
          const dest = owner === "peer" ? b : a
          const target = owner === "local" ? undefined : dest.id
          const path = "/api/session/" + entryId
          const read = yield* request(path, target)
          const sent = yield* request(path + "/send", target, { text: "only here" })
          assert.strictEqual(read.status, 200, JSON.stringify(read.body))
          const { session } = Schema.decodeUnknownSync(Session.Result)(read.body)
          assert.strictEqual(session.environmentId, dest.id)
          assert.strictEqual(session.projectId, dest.project)
          assert.deepStrictEqual(
            session.remoteParent,
            owner === "peer" ? { environmentId: a.id, sessionId: entryId } : undefined,
          )
          assert.strictEqual(sent.status, 200, JSON.stringify(sent.body))
          assert.include(sent.body, { environmentId: dest.id, sessionId: entryId })

          for (const stack of [a, b]) assert.lengthOf(yield* stack.run(inboxOf(entryId)), stack === dest ? 1 : 0)
        }),
      )
  })

test("tcp", "fs.read on a peer keeps the bytes, ranges and validators, stored values included", ({ b, tcp }) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const folder = b.layout.project(b.project)
    yield* fs.makeDirectory(folder, { recursive: true })
    yield* fs.writeFileString(`${folder}/notes.md`, "one\r\ntwo")
    yield* fs.writeFileString(`${folder}/.env`, "KEY=peer-value-12345")
    yield* b.cli(
      b.raw["server.secret"]["secret.set"]({ params: { secret: "peer-key" }, payload: { value: "peer-value-12345" } }),
    )
    const path = `/api/fs/read?path=notes.md&location%5Bfolder%5D=${b.project}`

    const read = (headers: Record<string, string>) =>
      httpRequest(tcp!.port, "GET", path, {
        [AUTHORIZATION_HEADER]: bearer(tcp!.token),
        ...cliHeaders(),
        [ENVIRONMENT_ID_HEADER]: b.id,
        ...headers,
      })

    const whole = yield* read({})
    assert.strictEqual(whole.status, 200, whole.body)
    assert.strictEqual(whole.body, "one\r\ntwo")
    const etag = String(whole.headers.etag)
    assert.match(etag, /^W\//)
    assert.isDefined(whole.headers["last-modified"])

    const range = yield* read({ range: "bytes=5-7" })
    assert.strictEqual(range.status, 206, range.body)
    assert.strictEqual(range.body, "two")
    assert.strictEqual(range.headers["content-range"], "bytes 5-7/8")
    assert.strictEqual(range.headers["accept-ranges"], "bytes")

    assert.strictEqual((yield* read({ "if-none-match": etag })).status, 304)

    const env = yield* httpRequest(tcp!.port, "GET", `/api/fs/read?path=.env&location%5Bfolder%5D=${b.project}`, {
      [AUTHORIZATION_HEADER]: bearer(tcp!.token),
      ...cliHeaders(),
      [ENVIRONMENT_ID_HEADER]: b.id,
    })

    assert.strictEqual(env.body, "KEY=peer-value-12345")
  }),
)

test("tcp", "an invalid bearer token prevents local and peer writes", ({ a, b, register }) =>
  Effect.gen(function* () {
    for (const target of [a.id, b.id]) {
      const result = yield* register([a, b], target, undefined, {
        ...cliHeaders(),
        [AUTHORIZATION_HEADER]: bearer("0".repeat(64)),
      })

      assert.strictEqual(result.status, 401)
      assert.deepStrictEqual(result.owners, [])
    }
  }),
)

test("unix", "the session transcript of a peer's session is read on that peer", ({ b, request }) =>
  Effect.gen(function* () {
    const { entryId } = yield* entryOn(b)
    const path = `/api/experimental/session/${entryId}/transcript`

    const here = yield* request(path)
    assert.strictEqual(here.status, 404, JSON.stringify(here.body))

    const there = yield* request(path, b.id)
    assert.strictEqual(there.status, 200, JSON.stringify(there.body))
    assert.deepStrictEqual(Schema.decodeUnknownSync(Transcript.Page)(there.body).messages[0]!.parts, [
      Transcript.notice("unsupported", "Vibest cannot read pi transcripts yet"),
    ])
  }),
)

test("unix", "a remote target cannot execute a process-only endpoint or a route outside the API", ({ a, b, request }) =>
  Effect.gen(function* () {
    const local = yield* request("/api/server/ping", a.id, undefined, {})
    assert.strictEqual(local.status, 200)
    const ping = yield* request("/api/server/ping", b.id)
    assert.strictEqual(ping.status, 403)
    assert.propertyVal(ping.body, "_tag", "Forbidden")
    const schema = yield* request("/openapi.json", b.id)
    assert.strictEqual(schema.status, 404)
    assert.propertyVal(schema.body, "_tag", "EndpointNotFound")
  }),
)

test("unix", "a peer cannot forward a write through another registered peer", ({ a, b, register }) =>
  Effect.gen(function* () {
    const origin = newUuid()
    yield* a.as(origin, a.project, "user")
    const result = yield* register([a, b], b.id, undefined, peerHeaders(origin))
    assert.deepStrictEqual(result.owners, [])
    assert.strictEqual(result.status, 403)
    assert.propertyVal(result.body, "_tag", "Forbidden")
  }),
)

test("unix", "remote.run consumes a peer launch without accepting another placement", ({ a, b, request }) =>
  Effect.gen(function* () {
    yield* a.as(b.id, b.project, "user")
    const peer = peerHeaders(b.id, { projectId: b.project })

    const payload = {
      agent: "general",
      title: "test",
      start: { repository: REMOTE, commit: COMMIT },
      prompt: "go",
      requestId: newUuid(),
    }

    const rejected = yield* request("/api/remote/run", undefined, { ...payload, environmentId: b.id }, peer)
    assert.strictEqual(rejected.status, 400, JSON.stringify(rejected.body))
    assert.propertyVal(rejected.body, "_tag", "InvalidRequest")
    assert.deepStrictEqual([a.runs.length, b.runs.length], [0, 0])
    const accepted = yield* request("/api/remote/run", undefined, payload, peer)
    assert.strictEqual(accepted.status, 200, JSON.stringify(accepted.body))
    assert.deepStrictEqual([a.runs.length, b.runs.length], [1, 0])
  }),
)

const runInput = { agent: "general", prompt: "run here", callerEnv: {} }

for (const placement of ["absent", "self", "peer"] as const)
  test("unix", `session.run orchestrates ${placement} placement locally using the body`, ({ a, b, request }) =>
    Effect.gen(function* () {
      const { entryId, asEntry } = yield* entryOn(a)
      const dest = placement === "peer" ? b : a

      const result = yield* request(
        "/api/session/run",
        undefined,
        { ...runInput, ...(placement !== "absent" && { environmentId: dest.id }) },
        sessionHeaders({ sessionId: entryId, projectId: a.project }),
      )

      assert.strictEqual(result.status, 200, JSON.stringify(result.body))
      const { sessionId, environmentId } = Schema.decodeUnknownSync(Session.Ack)(result.body)
      assert.strictEqual(environmentId, dest.id)

      for (const stack of [a, b])
        assert.strictEqual((yield* stack.db.session.getSession(sessionId)) !== undefined, stack === dest)

      if (dest === b) {
        assert.deepStrictEqual(yield* b.db.session.creatorOf(sessionId), { remote: a.id, session: entryId })
        const api = a.raw["server.session"]
        const parent = yield* asEntry(api["session.get"]({ params: { sessionId: entryId } }))
        assert.deepInclude(parent.session.to, { environmentId: b.id, sessionId })
      }
    }),
  )

const registerBack = (net: Net, a: Stack, b: Stack) =>
  Effect.gen(function* () {
    net.route("a-host", a.layout.socket)
    const peer = b.raw["server.environment"]
    yield* b.cli(peer["environment.add"]({ payload: { name: Environment.Name.make("a"), target: ssh("a-host") } }))
    yield* until(b.cli(peer["environment.list"]({})), (page) =>
      page.data.some((row) => row.environmentId === a.id && row.status === "connected"),
    )
  })

test("unix", "retrying a linked sibling send after reciprocal registration delivers it only once", ({ a, b, net }) =>
  Effect.gen(function* () {
    const { asEntry } = yield* entryOn(a)
    const run = a.raw["server.session"]["session.run"]
    const sibling = yield* asEntry(run({ payload: runInput }))

    const remote = yield* asEntry(
      run({
        payload: { ...runInput, environmentId: b.id, with: [{ environmentId: a.id, sessionId: sibling.sessionId }] },
      }),
    )

    const requestId = newUuid()
    const text = "to linked sibling"

    const send = withHeaders(
      b.raw["server.session"]["session.send"]({
        headers: { [ENVIRONMENT_ID_HEADER]: a.id },
        params: { sessionId: sibling.sessionId },
        payload: { text, requestId },
      }),
      sessionHeaders({ sessionId: remote.sessionId, projectId: b.project }),
    )

    const outbox = b.run(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql<{
          ackedAt: number | null
        }>`SELECT acked_at FROM outbox WHERE session_id=${remote.sessionId} AND request_id=${requestId}
            AND environment_id=${a.id} AND recipient_session_id=${sibling.sessionId}`,
      ),
    )

    const counts = Effect.gen(function* () {
      const inbox = yield* a.run(inboxOf(sibling.sessionId))

      return { inbox: inbox.filter((row) => row.content.includes(text)).length, outbox: (yield* outbox).length }
    })

    assert.deepStrictEqual(yield* send, sibling)
    yield* until(outbox, (rows) => rows.some((row) => row.ackedAt !== null))
    assert.deepStrictEqual(yield* counts, { inbox: 1, outbox: 1 })
    yield* registerBack(net, a, b)
    assert.deepStrictEqual(yield* send, sibling)
    assert.deepStrictEqual(yield* counts, { inbox: 1, outbox: 1 })
  }),
)

for (const topology of ["one-way", "reciprocal"] as const)
  test(
    "unix",
    `a child replies exactly once through its creator's outbox link with ${topology} registration`,
    ({ a, b, net, list, api: environments }) =>
      Effect.gen(function* () {
        const { entryId, asEntry } = yield* entryOn(a)
        const api = a.raw["server.session"]

        const { sessionId } = yield* asEntry(api["session.run"]({ payload: { ...runInput, environmentId: b.id } }))

        if (topology === "reciprocal") yield* registerBack(net, a, b)

        const headers = {
          ...sessionHeaders({ sessionId: entryId, projectId: a.project }),
          [ENVIRONMENT_ID_HEADER]: b.id,
        }

        const got = yield* withHeaders(api["session.get"]({ params: { sessionId } }), headers)
        assert.strictEqual(got.session.environmentId, b.id)
        yield* withHeaders(
          api["session.send"]({ headers: {}, params: { sessionId }, payload: { text: "to child" } }),
          headers,
        )
        const inbox = yield* b.run(inboxOf(sessionId))
        assert.lengthOf(inbox, 2)
        assert.strictEqual(inbox[0]?.content, runInput.prompt)
        assert.include(inbox[1]?.content ?? "", "to child")
        assert.include(inbox[1]?.content ?? "", a.id)

        net.fail("b-host", 255, "offline")
        yield* net.cutAll("b-host")
        yield* until(list, (page) => page.data[0]?.status === "unreachable")
        const requestId = newUuid()

        const reply = (delivery: "queue" | "steer", projectId = b.project, key = requestId) =>
          withHeaders(
            b.raw["server.session"]["session.send"]({
              headers: {},
              params: { sessionId: entryId },
              payload: { text: "to parent", requestId: key, delivery },
            }),
            { ...sessionHeaders({ sessionId, projectId }), [ENVIRONMENT_ID_HEADER]: a.id },
          )

        assert.strictEqual((yield* Effect.flip(reply("queue", a.project)))._tag, "InvalidCaller")
        const pending = b.db.remote.outboxOf(a.id)
        assert.isEmpty(yield* pending)

        for (let attempt = 0; attempt < 2; attempt++)
          assert.deepStrictEqual(yield* reply("queue"), { sessionId: entryId, environmentId: a.id })

        const rows = yield* pending
        assert.lengthOf(rows, 1)
        assert.include(rows[0], { sessionId, recipientSessionId: entryId, text: "to parent" })
        assert.isEmpty(yield* a.run(inboxOf(entryId)))
        const execution = yield* a.db.session.openExecution(entryId)
        const denied = yield* Effect.flip(reply("steer", b.project, newUuid()))

        assert.strictEqual(denied._tag, topology === "one-way" ? "EnvironmentNotFound" : "SessionNotFound")

        if (topology === "one-way") assert.propertyVal(denied, "environmentId", a.id)
        else assert.propertyVal(denied, "sessionId", entryId)
        assert.strictEqual(yield* a.db.session.openExecution(entryId), execution)
        assert.deepStrictEqual(yield* pending, rows)
        assert.isEmpty(yield* a.run(inboxOf(entryId)))
        net.route("b-host", b.layout.socket)
        yield* a.cli(environments["environment.connect"]({ params: { environmentId: b.id } }))
        yield* until(pending, (items) => items.length === 0)
        yield* reply("queue")
        assert.isEmpty(yield* pending)
        const messages = yield* a.run(inboxOf(entryId))
        assert.lengthOf(messages, 1)
        assert.include(messages[0]!.content, "to parent")

        yield* b.db.session.unlinkSessions([
          { from: { environmentId: b.id, sessionId }, to: { environmentId: a.id, sessionId: entryId } },
        ])
        assert.strictEqual((yield* Effect.flip(reply("queue", b.project, newUuid())))._tag, "SessionNotFound")
        assert.isEmpty(yield* pending)
        assert.lengthOf(yield* a.run(inboxOf(entryId)), 1)
      }),
  )

test("unix", "a session can steer its child running back on the originating environment", ({ a, b, net }) =>
  Effect.gen(function* () {
    const { asEntry } = yield* entryOn(a)

    const parent = yield* asEntry(
      a.raw["server.session"]["session.run"]({ payload: { ...runInput, environmentId: b.id } }),
    )

    yield* registerBack(net, a, b)
    const api = b.raw["server.session"]
    const caller = sessionHeaders({ sessionId: parent.sessionId, projectId: b.project })
    const child = yield* withHeaders(api["session.run"]({ payload: { ...runInput, environmentId: a.id } }), caller)
    assert.deepStrictEqual(yield* a.db.session.creatorOf(child.sessionId), { remote: b.id, session: parent.sessionId })
    const inbox = a.run(inboxOf(child.sessionId))
    assert.lengthOf(yield* inbox, 1)
    const requestId = newUuid()

    const sent = yield* withHeaders(
      api["session.send"]({
        headers: { [ENVIRONMENT_ID_HEADER]: a.id },
        params: { sessionId: child.sessionId },
        payload: { text: "steer child now", delivery: "steer", requestId },
      }),
      caller,
    )

    assert.deepStrictEqual(sent, child)
    const messages = yield* inbox
    assert.lengthOf(messages, 2)
    assert.include(messages[1]!.content, "steer child now")
    assert.include(messages[1]!.content, b.id)
    const sql = yield* b.run(SqlClient.SqlClient)
    assert.isEmpty(yield* sql`SELECT id FROM outbox WHERE request_id=${requestId}`)
  }),
)

test("unix", "the generated session.run client sends the placement and cannot fall back to local", ({ a, b }) =>
  Effect.gen(function* () {
    const { asEntry } = yield* entryOn(a)

    const run = (environmentId: Environment.Id) =>
      asEntry(a.raw["server.session"]["session.run"]({ payload: { ...runInput, environmentId } }))

    const missing = yield* Effect.flip(run(Environment.Id.make(newUuid())))
    assert.strictEqual(missing._tag, "EnvironmentNotFound")
    const ack = yield* run(b.id)
    assert.strictEqual(ack.environmentId, b.id)
    assert.deepStrictEqual([a.runs.length, b.runs.length], [0, 1])
    assert.notProperty(b.runs[0], "environmentId")
  }),
)

test("unix", "session.run refuses a non-UUID placement without starting locally", ({ a, b, request }) =>
  Effect.gen(function* () {
    const { entryId } = yield* entryOn(a)

    const result = yield* request(
      "/api/session/run",
      undefined,
      { ...runInput, environmentId: "b-host" },
      sessionHeaders({ sessionId: entryId, projectId: a.project }),
    )

    assert.strictEqual(result.status, 400)
    assert.propertyVal(result.body, "_tag", "InvalidRequest")
    assert.deepStrictEqual([a.runs.length, b.runs.length], [0, 0])
  }),
)

for (const mode of ["header-only", "conflicting", "self"] as const)
  test("unix", `session.run rejects ${mode} routing without starting on either owner`, ({ a, b, request }) =>
    Effect.gen(function* () {
      const { entryId } = yield* entryOn(a)

      const result = yield* request(
        "/api/session/run",
        mode === "self" ? a.id : b.id,
        { ...runInput, ...(mode === "conflicting" && { environmentId: a.id }) },
        sessionHeaders({ sessionId: entryId, projectId: a.project }),
      )

      assert.deepStrictEqual([a.runs.length, b.runs.length], [0, 0], JSON.stringify(result.body))
      assert.strictEqual(result.status, 403)
      assert.propertyVal(result.body, "_tag", "InvalidCaller")
    }),
  )
