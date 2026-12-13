import { assert, describe, it } from "@effect/vitest"
import { cliHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { Identity } from "@vibest/core/identity"
import { type InboxStore } from "@vibest/core/inbox/store"
import type { Session } from "@vibest/core/session"
import { unwrapped } from "@vibest/core/session/replies"
import { GENERATION, sessionHeaders } from "@vibest/protocol/protocol"
import { GENERATION_HEADER, MACHINE_HEADER, VIA_HEADER } from "@vibest/schema/headers"
import { randomId } from "@vibest/schema/id"
import { PROMPT_MAX } from "@vibest/schema/machine"
import {
  callerPlugin,
  FakeGit,
  newSessionId,
  tempDirectory,
  until,
  untilVirtual,
  yieldToIo,
} from "@vibest/testkit/fakes"
import {
  COMMIT,
  entryOn,
  inboxOf,
  Net,
  onB,
  outboxRows,
  peerSession,
  REPOSITORY,
  repoStack,
  sendersTo,
  twoMachines,
  ssh,
} from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { Clock, Effect, Fiber, Predicate } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const peerB = repoStack()

const projectActors = (kind: "issue" | "attention") =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{ data: string }>`SELECT data FROM event WHERE type LIKE ${`project.${kind}.%`} ORDER BY position`.pipe(
      Effect.map((rows) => rows.map((row) => JSON.parse(row.data).actor)),
    ),
  )

const finish = (db: { readonly inbox: InboxStore.Interface }, session: string, message: string) =>
  db.inbox.insertInbox({ sessionId: session, text: message })

describe("vibest run --machine and remote sessions", () => {
  it.effect("List has every machine with its state; an unreachable one shows no sessions and says why", () =>
    Effect.gen(function* () {
      const { net, a, b, asEntry } = yield* twoMachines()
      const c = yield* repoStack(net)
      net.route("c-host", c.layout.socket)
      yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mc", target: ssh("c-host") } }))

      const ran = yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
        }),
      )

      yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", machine: "mc", prompt: "y", callerEnv: {} },
        }),
      )

      net.fail("c-host", 255, "ssh: connect to host c-host port 22: Connection refused")
      yield* net.cutAll("c-host")
      yield* until(
        a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows[1]?.status === "unreachable",
      )
      const listed = yield* asEntry(a.raw["server.session"]["session.list"]({ headers: {}, query: {} }))
      assert.sameDeepMembers(
        listed.data.filter((row) => row.machine !== undefined).map((row) => [row.sessionId, row.machine]),
        [[ran.sessionId, "mb"]],
      )
      assert.deepStrictEqual(
        listed.machines.map((m) => [m.name, m.status]),
        [
          ["mb", "connected"],
          ["mc", "unreachable"],
        ],
      )
      assert.isUndefined(listed.machines[0]!.why)
      assert.match(listed.machines[1]!.why ?? "", /closed|refused/)
      assert.deepStrictEqual(listed.machines[1]!.target, ssh("c-host"))
      assert.lengthOf(b.runs, 1)
      assert.lengthOf(c.runs, 1)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("List gives each machine 3 s: a silent one holds nothing up and keeps its line state", () =>
    Effect.gen(function* () {
      const { net, a, asEntry } = yield* twoMachines()
      yield* Effect.forEach(net.routes.get("b-host")!.pipes, (p) => p.hold, { discard: true })

      const listing = yield* Effect.forkChild(
        asEntry(a.raw["server.session"]["session.list"]({ headers: {}, query: {} })),
      )

      yield* TestClock.adjust("2999 millis")
      yield* yieldToIo
      assert.isUndefined(listing.pollUnsafe(), "waits up to 3 s")
      yield* TestClock.adjust("1 millis")
      const listed = yield* Fiber.join(listing)
      assert.deepStrictEqual(
        listed.machines.map((m) => [m.name, m.status]),
        [["mb", "connected"]],
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "B finds a checkout cloned with another URL form; A resolves its own ssh alias; B's refusal names the URL",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* repoStack(net, { sshHosts: { "gh-me": "GitHub.com" } }, "git@gh-me:o/r.git")
        const b = yield* repoStack(net, {}, "https://github.com/o/r")
        const other = yield* repoStack(net, {}, "https://github.com/o/other.git")
        net.route("b-host", b.layout.socket)
        net.route("o-host", other.layout.socket)
        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: ssh("b-host") } }))
        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mo", target: ssh("o-host") } }))
        yield* until(a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))), (rows) =>
          rows.every((row) => row.status === "connected"),
        )
        const { asEntry: here } = yield* entryOn(a)
        yield* here(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        )
        assert.lengthOf(b.runs, 1)
        assert.strictEqual(b.runs[0]!.root, b.directory)

        const missing = yield* Effect.flip(
          here(
            a.raw["server.session"]["session.run"]({
              payload: { agent: "general", machine: "mo", prompt: "x", callerEnv: {} },
            }),
          ),
        )

        assert.strictEqual(missing._tag, "NoProject")
        assert.include(missing.message, "has no checkout of git@gh-me:o/r.git")
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("B with two checkouts of one repository takes the exact URL; identity is only the fallback", () =>
    Effect.gen(function* () {
      const net = new Net()
      const a = yield* repoStack(net, {}, "git@github.com:o/r.git")
      const b = yield* repoStack(net, {}, "git@github.com:o/r.git")
      const second = yield* tempDirectory("vibest-b-second-")
      yield* (yield* b.run(FakeGit)).repository(second, { ...REPOSITORY, origin: "https://github.com/o/r" })
      yield* b.db.project.createProject(second, [{ path: second, url: "https://github.com/o/r" }])
      net.route("b-host", b.layout.socket)
      yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: ssh("b-host") } }))
      yield* until(
        a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows[0]?.status === "connected",
      )
      const { asEntry: here } = yield* entryOn(a)
      yield* here(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
        }),
      )
      assert.deepStrictEqual(
        b.runs.map((r) => r.root),
        [b.directory],
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("run --machine with no calling session is refused here without contacting B", () =>
    Effect.gen(function* () {
      const { a, b } = yield* twoMachines()

      const refused = yield* Effect.flip(
        a.cli(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        ),
      )

      assert.strictEqual(refused._tag, "NoCallingSession")
      assert.lengthOf(b.runs, 0)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("run --machine by a session that is not the root session reports to that session", () =>
    Effect.gen(function* () {
      const { a, b, asEntry } = yield* twoMachines()

      const local = yield* asEntry(
        a.raw["server.session"]["session.run"]({ payload: { agent: "general", prompt: "x", callerEnv: {} } }),
      )

      const asSession = <A, E>(effect: Effect.Effect<A, E>) =>
        withHeaders(effect, sessionHeaders({ sessionId: local.sessionId, projectId: a.project }))

      const ran = yield* asSession(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", machine: "mb", prompt: "y", callerEnv: {} },
        }),
      )

      assert.deepStrictEqual(yield* b.db.session.creatorOf(onB(ran.sessionId)), {
        remote: a.id,
        session: local.sessionId,
      })
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a session another machine started starts agents like any session and is their creator", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const call = yield* b.as(randomId(), "aproj")
      const { sessionId: session } = yield* b.start(call)
      yield* withHeaders(
        b.raw["server.session"]["session.run"]({ payload: { agent: "general", prompt: "more", callerEnv: {} } }),
        sessionHeaders({ sessionId: session, projectId: b.project }),
      )
      assert.lengthOf(b.runs, 2)
      assert.strictEqual(b.runs[1]!.parentSessionId, session)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a forwarded run makes B's session with B's id, A answers mb/<id> and keeps no row; its result arrives once as a notice; B's outbox row is then deleted",
    () =>
      Effect.gen(function* () {
        const { a, b, entryId, asEntry } = yield* twoMachines()

        const ran = yield* asEntry(
          a.raw["server.session"]["session.run"]({ payload: { machine: "mb", prompt: "do it there", callerEnv: {} } }),
        )

        assert.match(ran.sessionId, /^mb\/ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/, "the address on mb")
        assert.strictEqual(ran.machine, "mb", "remote machine name")
        assert.isUndefined(yield* a.db.session.getSession(onB(ran.sessionId)), "A keeps no row")
        assert.isDefined(yield* b.db.session.getSession(onB(ran.sessionId)), "B has the session")
        assert.strictEqual(b.runs[0]!.commit, COMMIT)
        assert.strictEqual(
          b.runs[0]!.agent,
          "general",
          "A's session.agent.choose hooks choose the agent of a session another session starts",
        )
        yield* finish(b.db, onB(ran.sessionId), "General Agent completed")
        const [notice] = yield* until(a.run(inboxOf(entryId)), (rows) => rows.length === 1)
        assert.strictEqual(notice!.senderType, "vibest")
        assert.strictEqual(unwrapped(notice!.content), `${ran.sessionId}: General Agent completed`)
        yield* until(b.run(outboxRows), (rows) => rows.length === 0)
        const prefix = ran.sessionId.slice(0, 20)

        const got = yield* asEntry(a.raw["server.session"]["session.get"]({ params: { sessionId: prefix } }))

        assert.strictEqual(got.session.sessionId, ran.sessionId)
        assert.strictEqual(got.session.machine, "mb")
        assert.strictEqual(got.reply, null, "the forwarded get keeps B's reply field")
        assert.deepStrictEqual(
          yield* asEntry(
            a.raw["server.session"]["session.send"]({
              params: { sessionId: prefix },
              payload: { text: "more" },
            }),
          ),
          { sessionId: ran.sessionId },
        )
        const entry = (yield* a.db.session.getSession(entryId))!
        assert.deepStrictEqual(yield* b.run(sendersTo(onB(ran.sessionId))), [
          {
            type: "session",
            sessionId: entryId,
            agent: entry.agent,
            title: entry.title,
            machine: (yield* b.db.remote.nameForRemote(a.id))!,
          },
        ])
        const listed = yield* asEntry(a.raw["server.session"]["session.list"]({ headers: {}, query: {} }))
        assert.deepInclude(
          listed.data.map((row) => [row.sessionId, row.machine]),
          [ran.sessionId, "mb"],
        )
        assert.lengthOf(yield* a.run(inboxOf(entryId)), 1, "one notice")
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a send from B's session to its creator arrives on A with its <session-id> and <machine>", () =>
    Effect.gen(function* () {
      const { a, b, entryId, asEntry } = yield* twoMachines()

      const ran = yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", machine: "mb", prompt: "ask", callerEnv: {} },
        }),
      )

      const sentResult = yield* b.db.remote.sendToLinkedRemote(onB(ran.sessionId), entryId, "which branch?")
      assert.deepStrictEqual(sentResult, { sent: entryId })
      const [sent] = yield* until(a.run(inboxOf(entryId)), (rows) => rows.length === 1)
      assert.notStrictEqual(sent!.senderType, "vibest")
      assert.include(sent!.content, `<session-id>${ran.sessionId}</session-id>\n<machine>mb</machine>`)
      assert.include(sent!.content, "which branch?")
      const asker = (yield* b.db.session.getSession(onB(ran.sessionId)))!
      assert.deepStrictEqual(yield* a.run(sendersTo(entryId)), [
        { type: "session", sessionId: onB(ran.sessionId), agent: "general", title: asker.title, machine: "mb" },
      ])
      const longText = `${"é".repeat(2 * 1024 * 1024)}end`
      yield* b.db.remote.sendToLinkedRemote(onB(ran.sessionId), entryId, longText)
      const [, long] = yield* until(a.run(inboxOf(entryId)), (rows) => rows.length === 2)
      assert.include(long!.content, longText, "a long item arrives whole")
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "without --runtime A sends the caller's terminal runtime, else none and B chooses; --runtime wins; B lacking it fails clearly",
    () =>
      Effect.gen(function* () {
        const term = callerPlugin("term", { env: ["TERM_PANE"], terminal: () => Effect.succeed({ id: "p1" }) })
        const { net, a, b, asEntry } = yield* twoMachines({ a: { plugins: [term] } })
        yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        )
        yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: { TERM_PANE: "p1" } },
          }),
        )
        yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: { TERM_PANE: "p1" }, runtime: "rex" },
          }),
        )
        assert.deepStrictEqual(
          b.runs.map((r) => r.runtime),
          [undefined, "term", "rex"],
        )
        const c = yield* repoStack(net, { sessions: (s) => s })
        net.route("c-host", c.layout.socket)
        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mc", target: ssh("c-host") } }))
        yield* until(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (rows) => rows[1]?.status === "connected",
        )

        const failed = yield* Effect.flip(
          asEntry(
            a.raw["server.session"]["session.run"]({
              payload: {
                agent: "general",
                machine: "mc",
                prompt: "x",
                harness: "pi",
                callerEnv: { TERM_PANE: "p1" },
              },
            }),
          ),
        )

        assert.strictEqual(failed._tag, "NoRuntime")
        assert.include(failed.message, 'the runtime "term" is not loaded; loaded: herdr')
        assert.include(failed.message, (yield* c.run(Identity.Service)).name)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("the refused flags, an unknown machine and a machine that is not connected fail at once", () =>
    Effect.gen(function* () {
      const { net, a, asEntry } = yield* twoMachines()

      const there = yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
        }),
      )

      const run = (more: Partial<Parameters<(typeof a.raw)["server.session"]["session.run"]>[0]["payload"]>) =>
        Effect.flip(
          asEntry(
            a.raw["server.session"]["session.run"]({
              payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {}, ...more },
            }),
          ),
        )

      assert.include((yield* run({ env: { A: "1" } })).message, "--env is not sent to another machine")
      assert.include(
        (yield* run({ runtimeSessionId: "s1" })).message,
        "--runtime-session is not sent to another machine",
      )
      assert.include(
        (yield* run({ worktreeSessionId: "ses_1" })).message,
        "--worktree does not go with --machine: the directory is on this machine",
      )
      assert.include(
        (yield* run({ splitSessionId: "ses_1" })).message,
        "--split does not go with --machine: its pane is on this machine",
      )
      assert.include((yield* run({ prompt: "x".repeat(PROMPT_MAX + 1) })).message, "at most 1048576 bytes (1 MiB)")
      const big = yield* run({ prompt: "x".repeat(PROMPT_MAX + 1) })
      assert.strictEqual(big._tag, "PromptTooLarge", "A refuses it before it records anything")

      const nosuch = yield* Effect.flip(
        asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "nosuch", prompt: "x", callerEnv: {} },
          }),
        ),
      )

      assert.strictEqual(nosuch._tag, "MachineNotFound")
      assert.strictEqual(nosuch.message, 'unknown machine "nosuch"; machines: mb')

      const missing = yield* Effect.flip(
        asEntry(a.raw["server.session"]["session.get"]({ params: { sessionId: "deadbeef" } })),
      )

      assert.strictEqual(missing._tag, "SessionNotFound")
      assert.strictEqual(missing.message, "no session deadbeef")
      net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* net.cutAll("b-host")
      yield* until(
        a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows[0]?.status === "unreachable",
      )

      const down = yield* Effect.flip(
        asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        ),
      )

      assert.strictEqual(down._tag, "MachineUnavailable")
      assert.include(down.message, "mb is unreachable")

      const forwarded = yield* Effect.flip(
        asEntry(a.raw["server.session"]["session.get"]({ params: { sessionId: there.sessionId } })),
      )

      assert.strictEqual(forwarded._tag, "MachineUnavailable")
      assert.include(forwarded.message, "mb is unreachable")
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a pipe cut after A's commit and before B got the ack gives one notice after reconnect", () =>
    Effect.gen(function* () {
      const cutOnce = { net: undefined as Net | undefined, done: false }

      const { net, a, b, entryId, asEntry } = yield* twoMachines({
        a: {
          remoteStore: (remoteStore) => ({
            ...remoteStore,
            receiveRemoteItem: (item) =>
              remoteStore
                .receiveRemoteItem(item)
                .pipe(
                  Effect.tap(() =>
                    cutOnce.done || cutOnce.net === undefined
                      ? Effect.void
                      : Effect.sync(() => (cutOnce.done = true)).pipe(Effect.andThen(cutOnce.net.cutAll("b-host"))),
                  ),
                ),
          }),
        },
      })

      cutOnce.net = net

      const ran = yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
        }),
      )

      yield* finish(b.db, onB(ran.sessionId), "once")
      yield* untilVirtual(b.run(outboxRows), (rows) => rows.length === 0)
      assert.isTrue(cutOnce.done)
      assert.lengthOf(yield* a.run(inboxOf(entryId)), 1)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a send whose answer A lost may have happened; sent again with its request after reconnect, B admits it once",
    () =>
      Effect.gen(function* () {
        const cutOnce = { net: undefined as Net | undefined, done: false }

        const { net, a, b, asEntry } = yield* twoMachines({
          b: {
            inboxStore: (inboxStore) => ({
              ...inboxStore,
              sendOnce: (...args) =>
                inboxStore
                  .sendOnce(...args)
                  .pipe(
                    Effect.tap(() =>
                      cutOnce.done || cutOnce.net === undefined
                        ? Effect.void
                        : Effect.sync(() => (cutOnce.done = true)).pipe(Effect.andThen(cutOnce.net.cutAll("b-host"))),
                    ),
                  ),
            }),
          },
        })

        const ran = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        )

        const onBoth = Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql`SELECT id FROM session WHERE id = ${onB(ran.sessionId)}`,
        )

        yield* until(b.run(onBoth), (rows) => rows.length === 1)
        cutOnce.net = net
        const request = randomId()

        const send = asEntry(
          a.raw["server.session"]["session.send"]({
            params: { sessionId: ran.sessionId },
            payload: { text: "again", requestId: request },
          }),
        )

        const lost = yield* Effect.flip(send)
        assert.isTrue(cutOnce.done, "the line was cut after B admitted the send")
        assert.strictEqual(lost._tag, "MachineUnavailable")
        assert.include(lost.message, "it may have happened there")

        if (Predicate.isTagged(lost, "MachineUnavailable")) {
          assert.equal(lost.status, "connecting")
          assert.notInclude(lost.action, "nothing was sent")
          assert.match(lost.action, /before retrying a write/)
        }

        yield* untilVirtual(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (rows) => rows[0]?.status === "connected",
        )
        yield* send
        const again = (yield* b.run(inboxOf(onB(ran.sessionId)))).filter((row) => row.content.includes("again"))
        assert.lengthOf(again, 1, "B admitted the resent send once")
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a remote run admitted before the line fails is not safe to repeat blindly", () =>
    Effect.gen(function* () {
      const cutOnce = { net: undefined as Net | undefined, done: false }

      const { net, a, b, asEntry } = yield* twoMachines({
        b: {
          sessionStore: (store) => ({
            ...store,
            insertSession: (...args) =>
              store
                .insertSession(...args)
                .pipe(
                  Effect.tap(() =>
                    cutOnce.done || cutOnce.net === undefined
                      ? Effect.void
                      : Effect.sync(() => (cutOnce.done = true)).pipe(Effect.andThen(cutOnce.net.cutAll("b-host"))),
                  ),
                ),
          }),
        },
      })

      cutOnce.net = net

      const lost = yield* Effect.flip(
        asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        ),
      )

      assert.isTrue(cutOnce.done, "the line was cut after B admitted the run")
      assert.strictEqual(lost._tag, "MachineUnavailable")

      if (Predicate.isTagged(lost, "MachineUnavailable")) {
        assert.equal(lost.status, "connecting")
        assert.notInclude(lost.action, "nothing was sent")
        assert.match(lost.action, /before retrying a write/)
      }

      const admitted = yield* b.run(Effect.flatMap(SqlClient.SqlClient, (sql) => sql`SELECT id FROM session`))

      assert.isAtLeast(admitted.length, 1, "B kept the run it had admitted")
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("results written while A is away, or after machine rm, arrive once when A connects again", () =>
    Effect.gen(function* () {
      const { net, a, b, entryId, asEntry } = yield* twoMachines()

      const first = yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", machine: "mb", prompt: "one", callerEnv: {} },
        }),
      )

      const second = yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", machine: "mb", prompt: "two", callerEnv: {} },
        }),
      )

      net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* net.cutAll("b-host")
      yield* until(
        a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows[0]?.status === "unreachable",
      )
      yield* finish(b.db, onB(first.sessionId), "while away")
      net.route("b-host", b.layout.socket)
      yield* untilVirtual(a.run(inboxOf(entryId)), (rows) => rows.length === 1)
      yield* a.cli(a.raw["server.machine"]["machine.remove"]({ params: { machine: "mb" } }))
      yield* finish(b.db, onB(second.sessionId), "after rm")
      assert.lengthOf(yield* b.run(outboxRows), 1, "it waits on B")
      yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb2", target: ssh("b-host") } }))
      const rows = yield* until(a.run(inboxOf(entryId)), (r) => r.length === 2)
      assert.strictEqual(unwrapped(rows[1]!.content), `mb2/${onB(second.sessionId)}: after rm`)
      yield* until(b.run(outboxRows), (r) => r.length === 0)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a silent line is given up after 45 s without a byte (a ping goes out every 15 s), then dialed again at once",
    () =>
      Effect.gen(function* () {
        const { net, a } = yield* twoMachines()
        yield* Effect.forEach(net.routes.get("b-host")!.pipes, (p) => p.hold, { discard: true })
        net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection timed out")
        const held = yield* Clock.currentTimeMillis
        const dials = net.argv.length
        yield* TestClock.adjust("44 seconds")
        yield* yieldToIo
        assert.strictEqual(
          (yield* a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))))[0]?.status,
          "connected",
          "not given up before 45 s",
        )

        const [down] = yield* untilVirtual(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (rows) => rows[0]?.status === "unreachable",
        )

        assert.include(down!.why ?? "", "Connection timed out", "dialed again at once")
        assert.strictEqual(net.argv.length, dials + 1)
        const after = (yield* Clock.currentTimeMillis) - held
        assert.isAtLeast(after, 45_000)
        assert.isBelow(after, 60_000)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "an issue and an attention item record the calling session with its agent and title, as a session action does (I-176)",
    () =>
      Effect.gen(function* () {
        const { a, entryId, asEntry } = yield* twoMachines()
        const entry = (yield* a.db.session.getSession(entryId))!

        yield* asEntry(a.raw["server.issue"]["issue.create"]({ headers: {}, payload: { title: "Ship it" } }))
        yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "do it", callerEnv: {}, issueId: "I-1" },
          }),
        )
        yield* asEntry(a.raw["server.attention"]["attention.open"]({ headers: {}, payload: { summary: "pick one" } }))
        const here = { type: "session", sessionId: entryId, agent: entry.agent, title: entry.title }

        assert.deepStrictEqual(yield* a.run(projectActors("issue")), [here, here], "created, then bound by --machine")
        assert.deepStrictEqual(yield* a.run(projectActors("attention")), [here])
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "an issue a session on another machine creates records that machine, as a session action does (I-176)",
    () =>
      Effect.gen(function* () {
        const { a, b, entryId } = yield* twoMachines()

        yield* withHeaders(b.raw["server.issue"]["issue.create"]({ headers: {}, payload: { title: "From A" } }), {
          ...sessionHeaders({ sessionId: entryId, projectId: b.project }),
          [VIA_HEADER]: `1.1 ${a.id}`,
          [GENERATION_HEADER]: String(GENERATION),
        })

        assert.deepStrictEqual(yield* b.run(projectActors("issue")), [
          { type: "session", machine: (yield* b.db.remote.nameForRemote(a.id))!, sessionId: entryId },
        ])
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a session another machine runs lists the same state, issues and machine with and without --issue and on its issue, behind more than a page of that machine's sessions",
    () =>
      Effect.gen(function* () {
        const real = { sessions: (s: Session.Interface) => s, hooked: ["pi"] }
        const { a, b, asEntry } = yield* twoMachines({ a: real, b: real })
        yield* asEntry(a.raw["server.issue"]["issue.create"]({ headers: {}, payload: { title: "Ship it" } }))
        const now = yield* Clock.currentTimeMillis

        for (let i = 0; i < 60; i++)
          yield* b.db.session.insertSession(
            { ...peerSession, id: newSessionId(), name: `filler ${i}`, createdAt: now - 1000 + i, lastActiveAt: now },
            b.project,
            { origin: { machineId: a.id, projectId: a.project } },
          )

        const { sessionId: id } = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: {
              agent: "general",
              runtime: "herdr",
              harness: "pi",
              prompt: "do it",
              callerEnv: {},
              machine: "mb",
              issueId: "I-1",
            },
          }),
        )

        yield* until(b.db.session.getSession(onB(id)), (row) => (row?.process?.placedAt ?? null) !== null)

        const listed = (query: { readonly issueId?: string; readonly limit?: number }) =>
          Effect.map(asEntry(a.raw["server.session"]["session.list"]({ headers: {}, query })), ({ data: sessions }) => {
            const row = sessions.find((session) => session.sessionId === id)

            return { outcome: row?.execution?.outcome, machine: row?.machine }
          })

        const unfiltered = yield* listed({ limit: 100 })
        assert.deepStrictEqual(unfiltered, { outcome: null, machine: "mb" })
        assert.deepStrictEqual(yield* listed({ issueId: "I-1" }), unfiltered)

        const onIssue = (yield* asEntry(
          a.raw["server.issue"]["issue.get"]({ headers: {}, params: { issueId: "I-1" } }),
        )).sessions.find((session) => session.sessionId === id)

        assert.deepStrictEqual({ outcome: onIssue?.execution?.outcome, machine: onIssue?.machine }, unfiltered)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("limit 1 does not repeat mb/ses_X, and an issue page does not take that remote row again", () =>
    Effect.gen(function* () {
      const { net, a, b, asEntry, entryId } = yield* twoMachines()
      const remoteId = newSessionId()
      const localId = newSessionId()
      const qualified = `mb/${remoteId}`

      const inserted = (id: string, createdAt = 1) => ({
        ...peerSession,
        id,
        name: id,
        createdAt,
        lastActiveAt: createdAt,
      })

      const byDisplayed = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0)

      yield* b.db.session.insertSession(inserted(remoteId), b.project, {
        origin: { machineId: a.id, projectId: a.project, sessionId: entryId },
      })
      yield* a.db.session.insertSession(inserted(localId), a.project)

      const pages = (limit: number, query: { readonly issueId?: string } = {}) =>
        Effect.gen(function* () {
          const seen: Array<string> = []
          let cursor: string | undefined

          for (let i = 0; i < 8 && seen.length < 8; i++) {
            const listed = yield* asEntry(
              a.raw["server.session"]["session.list"]({
                headers: {},
                query: { limit, ...query, ...(cursor !== undefined && { cursor }) },
              }),
            )

            seen.push(...listed.data.map((session) => session.sessionId))
            cursor = listed.cursor.next

            if (cursor === undefined) break
          }

          return seen
        })

      const ordered = [localId, qualified].sort(byDisplayed)
      const listed = yield* pages(1)
      const ours = listed.filter((id) => id === localId || id === qualified)

      assert.strictEqual(new Set(listed).size, listed.length)
      assert.deepStrictEqual(ours, ordered)
      assert.deepStrictEqual(
        (yield* pages(2)).filter((id) => id === localId || id === qualified),
        ordered,
      )

      const c = yield* repoStack(net)
      net.route("c-host", c.layout.socket)
      yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mc", target: ssh("c-host") } }))
      yield* Effect.forEach(net.routes.get("c-host")!.pipes, (pipe) => pipe.hold, { discard: true })

      for (let i = 0; i < 501; i++)
        yield* b.db.session.insertSession(inserted(newSessionId(), 0), b.project, {
          origin: { machineId: a.id, projectId: a.project, sessionId: entryId },
        })

      yield* asEntry(
        a.raw["server.issue"]["issue.create"]({
          headers: {},
          payload: { title: "Ship it", sessions: [localId, qualified] },
        }),
      )

      const onIssue = yield* pages(1, { issueId: "I-1" })

      assert.deepStrictEqual(onIssue, ordered)

      const got = yield* asEntry(a.raw["server.issue"]["issue.get"]({ headers: {}, params: { issueId: "I-1" } }))

      assert.deepStrictEqual(
        got.sessions.map((session) => session.sessionId),
        ordered,
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("two sessions of one project each see only the remote sessions they started", () =>
    Effect.gen(function* () {
      const { a, b, entryId } = yield* twoMachines()
      const other = newSessionId()
      const own = newSessionId()
      const theirs = newSessionId()
      const row = (id: string) => ({ ...peerSession, id, name: id, createdAt: 1, lastActiveAt: 1 })

      yield* a.db.session.insertSession(row(other), a.project)
      yield* b.db.session.insertSession(row(own), b.project, {
        origin: { machineId: a.id, projectId: a.project, sessionId: entryId },
      })
      yield* b.db.session.insertSession(row(theirs), b.project, {
        origin: { machineId: a.id, projectId: a.project, sessionId: other },
      })

      const ids = (sessionId: string, allProjects?: boolean) =>
        Effect.map(
          withHeaders(
            a.raw["server.session"]["session.list"]({ headers: {}, query: { ...(allProjects && { allProjects }) } }),
            sessionHeaders({ sessionId, projectId: a.project }),
          ),
          (page) => page.data.map((session) => session.sessionId),
        )

      const entry = yield* ids(entryId)

      assert.include(entry, `mb/${own}`)
      assert.notInclude(entry, `mb/${theirs}`)

      const widened = yield* ids(other, true)

      assert.include(widened, `mb/${theirs}`)
      assert.notInclude(widened, `mb/${own}`)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "project archive with vibest-machine mb archives B's project for the user on A; an A session's archive is refused there",
    () =>
      Effect.gen(function* () {
        const { a, b, entryId } = yield* twoMachines()
        const onMb = { [MACHINE_HEADER]: "mb" }

        const refused = yield* Effect.flip(
          withHeaders(a.raw["server.project"]["project.archive"]({ params: { projectId: b.project }, payload: {} }), {
            ...sessionHeaders({ sessionId: entryId, projectId: a.project }),
            ...onMb,
          }),
        )

        assert.strictEqual(refused._tag, "Forbidden")

        const archived = yield* withHeaders(
          a.raw["server.project"]["project.archive"]({ params: { projectId: b.project }, payload: {} }),
          { ...cliHeaders(), ...onMb },
        )

        assert.strictEqual(archived.projectId, b.project)

        const [row] = yield* b.run(
          Effect.flatMap(
            SqlClient.SqlClient,
            (sql) => sql<{ archivedAt: number | null }>`SELECT archived_at FROM project WHERE id = ${b.project}`,
          ),
        )

        assert.isNotNull(row!.archivedAt)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a forwarded unscoped issue stays on that machine, and a local user still reaches the next one", () =>
    Effect.gen(function* () {
      const { net, a, b } = yield* twoMachines()
      const c = yield* repoStack(net)

      net.route("c-host", c.layout.socket)
      yield* b.cli(b.raw["server.machine"]["machine.add"]({ payload: { name: "mc", target: ssh("c-host") } }))

      const localId = newSessionId()
      const onC = newSessionId()
      const row = (id: string) => ({ ...peerSession, id, name: id, createdAt: 1, lastActiveAt: 1 })

      yield* b.db.session.insertSession(row(localId), b.project)
      yield* c.db.session.insertSession(row(onC), c.project, {
        origin: { machineId: b.id, projectId: b.project },
      })

      const onB = cliHeaders(b.project)

      const issue = yield* withHeaders(
        b.raw["server.issue"]["issue.create"]({
          headers: {},
          payload: { title: "Ship it", sessions: [localId, `mc/${onC}`] },
        }),
        onB,
      )

      const here = yield* withHeaders(
        b.raw["server.session"]["session.list"]({ headers: {}, query: { issueId: issue.issueId } }),
        onB,
      )

      assert.include(
        here.data.map((session) => session.sessionId),
        localId,
      )
      assert.include(
        here.data.map((session) => session.sessionId),
        `mc/${onC}`,
      )

      yield* Effect.forEach(net.routes.get("c-host")!.pipes, (pipe) => pipe.hold, { discard: true })

      const forwarded = { ...cliHeaders(), [MACHINE_HEADER]: "mb" }

      const listed = yield* withHeaders(
        a.raw["server.session"]["session.list"]({ headers: {}, query: { issueId: issue.issueId } }),
        forwarded,
      )

      const got = yield* withHeaders(
        a.raw["server.issue"]["issue.get"]({ headers: {}, params: { issueId: issue.issueId } }),
        forwarded,
      )

      const ids = [
        ...listed.data.map((session) => session.sessionId),
        ...got.sessions.map((session) => session.sessionId),
      ]

      assert.include(ids, `mb/${localId}`)
      assert.notInclude(ids, `mc/${onC}`)
      assert.notInclude(ids, onC)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
