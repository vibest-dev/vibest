import { assert, describe, it } from "@effect/vitest"
import { withHeaders } from "@vibest/client/unix-http"
import { Identity } from "@vibest/core/identity"
import { type InboxStore } from "@vibest/core/inbox/store"
import type { Session } from "@vibest/core/session"
import { unwrapped } from "@vibest/core/session/replies"
import type { SessionStore } from "@vibest/core/session/store"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { randomId } from "@vibest/schema/id"
import { PROMPT_MAX } from "@vibest/schema/machine"
import { AmbiguousSession, NoSuchSession } from "@vibest/schema/session"
import { callerPlugin, FakeGit, tempDirectory, until, untilVirtual, yieldToIo } from "@vibest/testkit/fakes"
import {
  COMMIT,
  entryOn,
  inboxOf,
  Net,
  onB,
  outboxRows,
  REPOSITORY,
  repoStack,
  sendersTo,
  twoMachines,
} from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { Clock, Deferred, Effect, Fiber } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const peerB = repoStack()

const finish = (db: { readonly inbox: InboxStore.Interface }, session: string, message: string) =>
  db.inbox.insertInbox({ sessionId: session, message })

describe("vibest run --machine and remote sessions", () => {
  it.effect("List has every machine with its state; an unreachable one gives no sessions and says why", () =>
    Effect.gen(function* () {
      const { net, a, b, asEntry } = yield* twoMachines()
      const c = yield* repoStack(net)
      net.route("c-host", c.layout.socket)
      yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mc", target: "c-host" } }))

      const ran = yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
        }),
      )

      const onC = yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", machine: "mc", prompt: "y", callerEnv: {} },
        }),
      )

      net.fail("c-host", 255, "ssh: connect to host c-host port 22: Connection refused")
      yield* net.cutAll("c-host")
      yield* until(a.cli(a.raw["server.machine"]["machine.list"]({})), (rows) => rows[1]?.state === "unreachable")
      const listed = yield* asEntry(a.raw["server.session"]["session.list"]({ query: {} }))
      assert.sameDeepMembers(
        listed.sessions.filter((row) => row.machine !== undefined).map((row) => [row.id, row.machine]),
        [
          [ran.id, "mb"],
          [onC.id, "mc"],
        ],
      )
      assert.strictEqual(listed.sessions.find((row) => row.id === onC.id)?.state, "waiting for machine")
      assert.deepStrictEqual(
        listed.machines.map((m) => [m.name, m.state]),
        [
          ["mb", "connected"],
          ["mc", "unreachable"],
        ],
      )
      assert.isUndefined(listed.machines[0]!.reason)
      assert.match(listed.machines[1]!.reason ?? "", /closed|refused/)
      assert.isNumber(listed.machines[1]!.since)
      assert.lengthOf(b.runs, 1)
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
        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: "b-host" } }))
        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mo", target: "o-host" } }))
        yield* until(a.cli(a.raw["server.machine"]["machine.list"]({})), (rows) =>
          rows.every((row) => row.state === "connected"),
        )
        const { asEntry: here } = yield* entryOn(a)
        yield* here(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        )
        assert.lengthOf(b.runs, 1)
        assert.strictEqual(b.runs[0]!.root, b.directory)

        const missing = yield* here(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mo", prompt: "x", callerEnv: {} },
          }),
        )

        assert.include(missing.notes?.[0]?.message, "mo refused it: ")
        assert.include(missing.notes?.[0]?.message, "has no checkout of git@gh-me:o/r.git")
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("B with two checkouts of one repository takes the exact URL; identity is only the fallback", () =>
    Effect.gen(function* () {
      const net = new Net()
      const a = yield* repoStack(net, {}, "git@github.com:o/r.git")
      const b = yield* repoStack(net, {}, "git@github.com:o/r.git")
      const second = yield* tempDirectory("vibest-b-second-")
      yield* (yield* b.run(FakeGit)).repository(second, { ...REPOSITORY, origin: "https://github.com/o/r" })
      yield* b.db.project.createProject(second, [{ path: second, remote: "https://github.com/o/r" }])
      net.route("b-host", b.layout.socket)
      yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: "b-host" } }))
      yield* until(a.cli(a.raw["server.machine"]["machine.list"]({})), (rows) => rows[0]?.state === "connected")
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

  it.effect("run --machine by a session that is not the entry session reports to that session", () =>
    Effect.gen(function* () {
      const { a, b, asEntry } = yield* twoMachines()

      const local = yield* asEntry(
        a.raw["server.session"]["session.run"]({ payload: { agent: "general", prompt: "x", callerEnv: {} } }),
      )

      const asSession = <A, E>(effect: Effect.Effect<A, E>) =>
        withHeaders(effect, sessionHeaders({ sessionId: local.id, projectId: a.project }))

      const ran = yield* asSession(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", machine: "mb", prompt: "y", callerEnv: {} },
        }),
      )

      assert.deepStrictEqual(yield* b.db.session.creatorOf(onB(ran.id)), {
        remote: a.id,
        session: local.id,
      })
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a handoff of a session B has archived fails on A and leaves A's choice as it was", () =>
    Effect.gen(function* () {
      const { a, b, asEntry } = yield* twoMachines()

      const ran = yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
        }),
      )

      const before = (yield* a.db.session.getSession(ran.id))!.choice
      assert.strictEqual(
        before.harness,
        (yield* b.db.session.getSession(onB(ran.id)))!.choice.harness,
        "A records B's choice",
      )
      yield* b.db.session.archive(onB(ran.id))

      const handed = yield* asEntry(
        a.raw["server.session"]["session.handoff"]({ params: { id: ran.id }, payload: { harness: "claude" } }),
      ).pipe(Effect.flip)

      assert.include(String(handed.message), "was archived on mb")
      assert.deepStrictEqual((yield* a.db.session.getSession(ran.id))!.choice, before)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a session another machine started starts agents like any session and is their creator", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const call = yield* b.as(randomId(), "aproj")
      const { session } = yield* b.sync(call)
      yield* withHeaders(
        b.raw["server.session"]["session.run"]({ payload: { agent: "general", prompt: "more", callerEnv: {} } }),
        sessionHeaders({ sessionId: session, projectId: b.project }),
      )
      assert.lengthOf(b.runs, 2)
      assert.strictEqual(b.runs[1]!.parentSessionId, session)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a forwarded run records A's row on mb and B's replica under the same id; its result arrives once as a notice; B's outbox row is then deleted",
    () =>
      Effect.gen(function* () {
        const { a, b, entryId, asEntry } = yield* twoMachines()

        const ran = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { machine: "mb", prompt: "do it there", callerEnv: {} },
          }),
        )

        assert.match(ran.id, /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/, "bare session id")
        assert.strictEqual(ran.machine, "mb", "remote machine name")
        assert.strictEqual((yield* a.db.session.getSession(ran.id))?.choice.machine, "mb", "A's row is on mb")
        assert.isDefined(yield* b.db.session.getSession(ran.id), "B's replica has the same id")
        assert.strictEqual(b.runs[0]!.commit, COMMIT)
        assert.strictEqual(b.runs[0]!.agent, "general", "A chose the agent and sent its name")
        assert.strictEqual((yield* a.db.session.getSession(ran.id))?.agent, "general", "A's row has its agent")
        yield* finish(b.db, onB(ran.id), "General Agent completed")
        const [notice] = yield* until(a.run(inboxOf(entryId)), (rows) => rows.length === 1)
        assert.strictEqual(notice!.senderType, "vibest")
        assert.strictEqual(unwrapped(notice!.content), `${ran.id} (on mb): General Agent completed`)
        yield* until(b.run(outboxRows), (rows) => rows.length === 0)
        const prefix = ran.id.slice(0, 20)

        const got = yield* asEntry(a.raw["server.session"]["session.get"]({ params: { id: prefix } }))

        assert.strictEqual(got.id, ran.id)
        assert.strictEqual(got.machine, "mb")
        assert.deepStrictEqual(
          yield* asEntry(
            a.raw["server.session"]["session.send"]({
              params: { id: prefix },
              payload: { message: "more" },
            }),
          ),
          {
            id: ran.id,
            machine: "mb",
          },
        )
        const entry = (yield* a.db.session.getSession(entryId))!
        assert.deepStrictEqual(yield* b.run(sendersTo(onB(ran.id))), [
          {
            type: "agent",
            session: entryId,
            agent: entry.agent,
            title: entry.name,
            machine: (yield* b.db.remote.nameForRemote(a.id))!,
          },
        ])
        const listed = yield* asEntry(a.raw["server.session"]["session.list"]({ query: {} }))
        assert.deepInclude(
          listed.sessions.map((row) => [row.id, row.machine]),
          [ran.id, "mb"],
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

      const sentResult = yield* b.db.remote.sendToLinkedRemote(onB(ran.id), entryId, "which branch?")
      assert.deepStrictEqual(sentResult, { sent: entryId })
      const [sent] = yield* until(a.run(inboxOf(entryId)), (rows) => rows.length === 1)
      assert.notStrictEqual(sent!.senderType, "vibest")
      assert.include(sent!.content, `<session-id>${ran.id}</session-id>\n<machine>mb</machine>`)
      assert.include(sent!.content, "which branch?")
      const asker = (yield* b.db.session.getSession(onB(ran.id)))!
      assert.deepStrictEqual(yield* a.run(sendersTo(entryId)), [
        { type: "agent", session: onB(ran.id), agent: "general", title: asker.name, machine: "mb" },
      ])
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
        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mc", target: "c-host" } }))
        yield* until(a.cli(a.raw["server.machine"]["machine.list"]({})), (rows) => rows[1]?.state === "connected")

        const failed = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: {
              agent: "general",
              machine: "mc",
              prompt: "x",
              harness: "pi",
              callerEnv: { TERM_PANE: "p1" },
            },
          }),
        )

        const refusal = failed.notes?.[0]?.message
        assert.include(refusal, "mc refused it: ")
        assert.include(refusal, 'the runtime "term" is not loaded; loaded: herdr')
        assert.include(refusal, (yield* c.run(Identity.Service)).name)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "the refused flags and an unknown machine fail at once; a run to a machine that is not connected waits",
    () =>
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
        assert.include((yield* run({ runtimeSession: "s1" })).message, "--session is not sent to another machine")
        assert.include(
          (yield* run({ worktree: "ses_1" })).message,
          "--worktree does not go with --machine: the directory is on this machine",
        )
        assert.include(
          (yield* run({ split: "ses_1" })).message,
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

        assert.strictEqual(nosuch._tag, "UnknownMachine")
        assert.strictEqual(nosuch.message, 'unknown machine "nosuch"; machines: mb')

        const missing = yield* Effect.flip(
          asEntry(a.raw["server.session"]["session.get"]({ params: { id: "deadbeef" } })),
        )

        assert.strictEqual(missing._tag, "NoSuchSession")
        assert.strictEqual(missing.message, "no session deadbeef")
        net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
        yield* net.cutAll("b-host")
        yield* until(a.cli(a.raw["server.machine"]["machine.list"]({})), (rows) => rows[0]?.state === "unreachable")

        const down = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        )

        assert.strictEqual(down.machine, "mb")
        assert.include(down.notes?.[0]?.message, "mb did not take it yet (mb is unreachable: ")

        const forwarded = yield* Effect.flip(
          asEntry(a.raw["server.session"]["session.get"]({ params: { id: there.id } })),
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

      yield* finish(b.db, onB(ran.id), "once")
      yield* untilVirtual(b.run(outboxRows), (rows) => rows.length === 0)
      assert.isTrue(cutOnce.done)
      assert.lengthOf(yield* a.run(inboxOf(entryId)), 1)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a send B admitted whose answer A lost is admitted once when A sends it again after reconnect", () =>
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

      const onBoth = Effect.flatMap(SqlClient.SqlClient, (sql) => sql`SELECT id FROM session WHERE id = ${onB(ran.id)}`)

      yield* until(b.run(onBoth), (rows) => rows.length === 1)
      cutOnce.net = net
      yield* asEntry(a.raw["server.session"]["session.send"]({ params: { id: ran.id }, payload: { message: "again" } }))

      const held = Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`SELECT id FROM outbox WHERE session_id = recipient AND acked_at IS NULL`,
      )

      yield* untilVirtual(a.run(held), (rows) => rows.length === 0)
      assert.isTrue(cutOnce.done, "the line was cut after B admitted the send")
      const again = (yield* b.run(inboxOf(onB(ran.id)))).filter((row) => row.content.includes("again"))
      assert.lengthOf(again, 1, "B admitted the resent send once")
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
      yield* until(a.cli(a.raw["server.machine"]["machine.list"]({})), (rows) => rows[0]?.state === "unreachable")
      yield* finish(b.db, onB(first.id), "while away")
      net.route("b-host", b.layout.socket)
      yield* untilVirtual(a.run(inboxOf(entryId)), (rows) => rows.length === 1)
      yield* a.cli(a.raw["server.machine"]["machine.remove"]({ params: { name: "mb" } }))
      yield* finish(b.db, onB(second.id), "after rm")
      assert.lengthOf(yield* b.run(outboxRows), 1, "it waits on B")
      yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb2", target: "b-host" } }))
      const rows = yield* until(a.run(inboxOf(entryId)), (r) => r.length === 2)
      assert.strictEqual(unwrapped(rows[1]!.content), `${onB(second.id)} (on mb2): after rm`)
      yield* until(b.run(outboxRows), (r) => r.length === 0)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a silent connection is dropped by keepalive: pings go out every 5 s and 10 s without a frame ends it",
    () =>
      Effect.gen(function* () {
        const { net, a } = yield* twoMachines()
        net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection timed out")
        yield* Effect.forEach(net.routes.get("b-host")!.pipes, (p) => p.hold, { discard: true })
        const held = yield* Clock.currentTimeMillis
        yield* TestClock.adjust("14 seconds")
        yield* yieldToIo
        assert.strictEqual(
          (yield* a.cli(a.raw["server.machine"]["machine.list"]({})))[0]?.state,
          "connected",
          "not dropped before 15 s",
        )

        const [down] = yield* untilVirtual(
          a.cli(a.raw["server.machine"]["machine.list"]({})),
          (rows) => rows[0]?.state === "unreachable",
        )

        assert.include(down!.reason ?? "", "stopped answering")
        const after = (yield* Clock.currentTimeMillis) - held
        assert.isAtLeast(after, 15_000)
        assert.isBelow(after, 17_000)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a session another machine runs lists the same state, issues and machine with and without --issue and on its issue",
    () =>
      Effect.gen(function* () {
        const real = { sessions: (s: Session.Interface) => s, hooked: ["pi"] }
        const { a, b, asEntry } = yield* twoMachines({ a: real, b: real })
        yield* asEntry(a.raw["server.issue"]["issue.create"]({ payload: { title: "Ship it" } }))

        const { id } = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: {
              agent: "general",
              runtime: "herdr",
              harness: "pi",
              prompt: "do it",
              callerEnv: {},
              machine: "mb",
              issue: "I-1",
            },
          }),
        )

        yield* until(b.db.session.getSession(id), (row) => (row?.process?.placedAt ?? null) !== null)

        const listed = (query: { readonly issue?: string }) =>
          Effect.map(asEntry(a.raw["server.session"]["session.list"]({ query })), ({ sessions }) => {
            const row = sessions.find((session) => session.id === id)

            return { state: row?.state, issues: row?.issues, machine: row?.machine }
          })

        const unfiltered = yield* listed({})
        assert.deepStrictEqual(unfiltered, { state: "running", issues: ["I-1"], machine: "mb" })
        assert.deepStrictEqual(yield* listed({ issue: "I-1" }), unfiltered)

        const onIssue = (yield* asEntry(
          a.raw["server.issue"]["issue.get"]({ params: { ref: "I-1" }, query: {} }),
        )).sessions.find((session) => session.id === id)

        assert.deepStrictEqual(
          { state: onIssue?.state, issues: onIssue?.issues, machine: onIssue?.machine },
          unfiltered,
        )
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  describe("sends held for a machine that is away", () => {
    const away = (net: Net, a: Effect.Success<ReturnType<typeof twoMachines>>["a"]) =>
      Effect.gen(function* () {
        net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
        yield* net.cutAll("b-host")
        yield* until(a.cli(a.raw["server.machine"]["machine.list"]({})), (rows) => rows[0]?.state === "unreachable")
      })

    const gated = () => {
      const gate = { open: undefined as Deferred.Deferred<void> | undefined }

      return {
        gate,
        sessionStore: (store: SessionStore.Interface): SessionStore.Interface => ({
          ...store,
          awayOn: (machine) =>
            gate.open === undefined
              ? store.awayOn(machine)
              : Effect.andThen(Deferred.await(gate.open), store.awayOn(machine)),
        }),
      }
    }

    const sendsOn = (b: Effect.Success<ReturnType<typeof twoMachines>>["b"], id: string) =>
      Effect.map(b.run(inboxOf(onB(id))), (rows) => rows.flatMap((row) => row.content.match(/\bm\d\b/g) ?? []))

    it.effect("a send made while mb reconnects goes after the held ones: B gets them in the order they were sent", () =>
      Effect.gen(function* () {
        const { gate, sessionStore } = gated()
        const { net, a, b, asEntry } = yield* twoMachines({ a: { sessionStore } })

        const ran = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        )

        const send = (message: string) =>
          asEntry(a.raw["server.session"]["session.send"]({ params: { id: ran.id }, payload: { message } }))

        yield* until(b.run(inboxOf(onB(ran.id))), (rows) => rows.length === 1)
        yield* away(net, a)
        const first = yield* send("m1")
        assert.include(first.notes?.[0]?.message, "held for mb: mb is unreachable")
        yield* send("m2")
        gate.open = yield* Deferred.make<void>()
        net.route("b-host", b.layout.socket)
        yield* untilVirtual(
          a.cli(a.raw["server.machine"]["machine.list"]({})),
          (rows) => rows[0]?.state === "connected",
        )
        const third = yield* Effect.forkChild(send("m3"))
        yield* yieldToIo
        yield* Deferred.succeed(gate.open, undefined)
        yield* Fiber.join(third)
        assert.deepStrictEqual(yield* untilVirtual(sendsOn(b, ran.id), (sent) => sent.length === 3), ["m1", "m2", "m3"])
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    )

    it.effect("a session waiting for mb that mb cannot run is refused when mb is back: its sender is told once", () =>
      Effect.gen(function* () {
        const { net, a, b, entryId, asEntry } = yield* twoMachines({ b: { sessions: (s) => s } })
        yield* away(net, a)

        const ran = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        )

        const told = Effect.map(a.run(inboxOf(entryId)), (rows) =>
          rows.filter((row) => row.content.includes("mb refused it")),
        )

        for (const _ of [1, 2]) {
          net.route("b-host", b.layout.socket)
          yield* untilVirtual(
            a.cli(a.raw["server.machine"]["machine.list"]({})),
            (rows) => rows[0]?.state === "connected",
          )
          yield* untilVirtual(told, (rows) => rows.length >= 1)
          yield* away(net, a)
        }

        const rows = yield* told

        assert.lengthOf(rows, 1)
        assert.include(rows[0]!.content, "mb refused it: no harness to inherit")
        assert.lengthOf(yield* b.run(inboxOf(onB(ran.id))), 0)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    )

    it.effect(
      "a session mb fails on with a defect stays waiting with its sends held, and holds back nothing else on mb",
      () =>
        Effect.gen(function* () {
          const defect = { on: true }

          const { net, a, b, asEntry } = yield* twoMachines({
            b: {
              sessionStore: (store) => ({
                ...store,
                insertSession: (row, ...rest) =>
                  defect.on && row.name === "broken"
                    ? Effect.die("a store constraint")
                    : store.insertSession(row, ...rest),
              }),
            },
          })

          yield* away(net, a)

          const run = (name: string) =>
            asEntry(
              a.raw["server.session"]["session.run"]({
                payload: { agent: "general", machine: "mb", prompt: "x", name, callerEnv: {} },
              }),
            )

          const send = (id: string, message: string) =>
            asEntry(a.raw["server.session"]["session.send"]({ params: { id }, payload: { message } }))

          const broken = yield* run("broken")
          const fine = yield* run("fine")
          net.route("b-host", b.layout.socket)
          yield* untilVirtual(b.run(inboxOf(onB(fine.id))), (rows) => rows.length === 1)

          const toFine = yield* Effect.forkChild(send(fine.id, "m1"))

          assert.deepStrictEqual(yield* untilVirtual(sendsOn(b, fine.id), (sent) => sent.length === 1), ["m1"])
          assert.isUndefined((yield* Fiber.join(toFine)).notes?.find((note) => note.message.startsWith("held for mb")))

          const toBroken = yield* send(broken.id, "m2")

          assert.include(toBroken.notes?.[0]?.message, `held for mb: ${broken.id} is not on mb yet`)
          yield* send(fine.id, "m3")
          assert.deepStrictEqual(yield* untilVirtual(sendsOn(b, fine.id), (sent) => sent.length === 2), ["m1", "m3"])

          const listed = yield* asEntry(a.raw["server.session"]["session.list"]({ query: {} }))

          assert.strictEqual(listed.sessions.find((row) => row.id === broken.id)?.state, "waiting for machine")
          defect.on = false
          yield* away(net, a)
          net.route("b-host", b.layout.socket)
          assert.deepStrictEqual(yield* untilVirtual(sendsOn(b, broken.id), (sent) => sent.length === 1), ["m2"])
        }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    )

    it.effect("a send to a session that still waits for mb while mb reconnects is held, not refused", () =>
      Effect.gen(function* () {
        const { gate, sessionStore } = gated()
        const { net, a, b, asEntry } = yield* twoMachines({ a: { sessionStore } })
        yield* away(net, a)

        const ran = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        )

        gate.open = yield* Deferred.make<void>()
        net.route("b-host", b.layout.socket)
        yield* untilVirtual(
          a.cli(a.raw["server.machine"]["machine.list"]({})),
          (rows) => rows[0]?.state === "connected",
        )

        const sent = yield* Effect.forkChild(
          asEntry(a.raw["server.session"]["session.send"]({ params: { id: ran.id }, payload: { message: "m1" } })),
        )

        yield* yieldToIo
        yield* Deferred.succeed(gate.open, undefined)
        assert.strictEqual((yield* Fiber.join(sent)).id, ran.id)
        assert.deepStrictEqual(yield* untilVirtual(sendsOn(b, ran.id), (rows) => rows.length === 1), ["m1"])
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    )

    it.effect("ls counts held sends; machine remove drops them, names them and tells the sender", () =>
      Effect.gen(function* () {
        const { net, a, b, entryId, asEntry } = yield* twoMachines()

        const ran = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        )

        yield* until(b.run(inboxOf(onB(ran.id))), (rows) => rows.length === 1)
        yield* away(net, a)

        for (const message of ["m1", "m2"])
          yield* asEntry(a.raw["server.session"]["session.send"]({ params: { id: ran.id }, payload: { message } }))

        const { sessions } = yield* asEntry(a.raw["server.session"]["session.list"]({ query: {} }))
        assert.strictEqual(sessions.find((row) => row.id === ran.id)?.held, 2)

        const removed = yield* a.cli(a.raw["server.machine"]["machine.remove"]({ params: { name: "mb" } }))
        assert.include(removed.notes[0]?.message, `dropped 2 held messages to ${ran.id}`)
        const told = (yield* a.run(inboxOf(entryId))).filter((row) => row.content.includes("was not delivered"))
        assert.lengthOf(told, 2)
        assert.include(told[0]!.content, "mb was removed")
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    )

    it.effect(
      "a held send to a session archived on B meanwhile is dropped when mb is back and the sender is told",
      () =>
        Effect.gen(function* () {
          const { net, a, b, entryId, asEntry } = yield* twoMachines()

          const ran = yield* asEntry(
            a.raw["server.session"]["session.run"]({
              payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
            }),
          )

          yield* until(b.run(inboxOf(onB(ran.id))), (rows) => rows.length === 1)
          yield* away(net, a)
          yield* asEntry(
            a.raw["server.session"]["session.send"]({ params: { id: ran.id }, payload: { message: "m1" } }),
          )
          yield* b.db.session.archive(onB(ran.id))
          net.route("b-host", b.layout.socket)

          const [told] = yield* untilVirtual(
            Effect.map(a.run(inboxOf(entryId)), (rows) =>
              rows.filter((row) => row.content.includes("was not delivered")),
            ),
            (rows) => rows.length === 1,
          )

          assert.include(told!.content, `A message to ${ran.id} on mb was not delivered: ${ran.id} was archived`)
          assert.include(told!.content, "m1")
        }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    )

    it.effect("a held send that B refuses when it is back tells the sender", () =>
      Effect.gen(function* () {
        const refuse = { id: undefined as string | undefined }

        const { net, a, b, entryId, asEntry } = yield* twoMachines({
          b: {
            sessionStore: (store) => ({
              ...store,
              resolveSession: (input, ...rest) =>
                input === refuse.id
                  ? Effect.fail(new NoSuchSession({ id: input, message: `no session ${input}` }))
                  : store.resolveSession(input, ...rest),
            }),
          },
        })

        const ran = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        )

        yield* until(b.run(inboxOf(onB(ran.id))), (rows) => rows.length === 1)
        yield* away(net, a)
        yield* asEntry(a.raw["server.session"]["session.send"]({ params: { id: ran.id }, payload: { message: "m1" } }))
        refuse.id = onB(ran.id)
        net.route("b-host", b.layout.socket)

        const [told] = yield* untilVirtual(
          Effect.map(a.run(inboxOf(entryId)), (rows) =>
            rows.filter((row) => row.content.includes("was not delivered")),
          ),
          (rows) => rows.length === 1,
        )

        assert.include(told!.content, `A message to ${ran.id} on mb was not delivered: no session`)
        assert.lengthOf(yield* a.run(inboxOf(entryId)), 1)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    )

    it.effect(
      "a session whose push fails on reconnect does not stop the reconnect: the others are sent and a later send goes live",
      () =>
        Effect.gen(function* () {
          const poison = { id: undefined as string | undefined, seen: false }

          const { net, a, b, asEntry } = yield* twoMachines({
            a: {
              sessionStore: (store) => ({
                ...store,
                away: (id) =>
                  id === poison.id
                    ? Effect.suspend(() => {
                        poison.seen = !poison.seen

                        return poison.seen ? store.away(id) : Effect.succeed(undefined)
                      })
                    : store.away(id),
              }),
            },
          })

          const run = (prompt: string) =>
            asEntry(
              a.raw["server.session"]["session.run"]({
                payload: { agent: "general", machine: "mb", prompt, callerEnv: {} },
              }),
            )

          const one = yield* run("x")
          const two = yield* run("y")
          yield* until(b.run(inboxOf(onB(two.id))), (rows) => rows.length === 1)
          yield* away(net, a)
          poison.id = one.id
          net.route("b-host", b.layout.socket)

          yield* untilVirtual(
            a.cli(a.raw["server.machine"]["machine.list"]({})),
            (rows) => rows[0]?.state === "connected",
          )

          const sent = yield* asEntry(
            a.raw["server.session"]["session.send"]({ params: { id: two.id }, payload: { message: "m1" } }),
          )

          assert.isUndefined(sent.notes, "the send goes live, not held")
          assert.deepStrictEqual(yield* sendsOn(b, two.id), ["m1"])
        }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    )

    it.effect("a held send one session cannot take yet does not hold up the others and goes with the next send", () =>
      Effect.gen(function* () {
        const busy = { id: undefined as string | undefined, once: true }

        const { net, a, b, asEntry } = yield* twoMachines({
          b: {
            sessionStore: (store) => ({
              ...store,
              resolveSession: (input, ...rest) =>
                input === busy.id && busy.once
                  ? Effect.sync(() => (busy.once = false)).pipe(
                      Effect.andThen(Effect.fail(new AmbiguousSession({ prefix: input, matches: [input] }))),
                    )
                  : store.resolveSession(input, ...rest),
            }),
          },
        })

        const run = (prompt: string) =>
          asEntry(
            a.raw["server.session"]["session.run"]({
              payload: { agent: "general", machine: "mb", prompt, callerEnv: {} },
            }),
          )

        const one = yield* run("x")
        const two = yield* run("y")

        const send = (id: string, message: string) =>
          asEntry(a.raw["server.session"]["session.send"]({ params: { id }, payload: { message } }))

        yield* until(b.run(inboxOf(onB(two.id))), (rows) => rows.length === 1)
        yield* away(net, a)
        busy.id = onB(one.id)
        yield* send(one.id, "m1")
        yield* send(two.id, "m2")
        net.route("b-host", b.layout.socket)
        yield* untilVirtual(sendsOn(b, two.id), (sent) => sent.length === 1)
        assert.isFalse(busy.once)
        assert.deepStrictEqual(yield* sendsOn(b, one.id), [])
        yield* send(two.id, "m3")
        assert.deepStrictEqual(yield* sendsOn(b, one.id), ["m1"])
        assert.deepStrictEqual(yield* sendsOn(b, two.id), ["m2", "m3"])
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    )
  })
})
