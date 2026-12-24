import { assert, describe } from "@effect/vitest"
import { authed, VERSION } from "@vibest/cli/fakes/fakes"
import { test, client, asCli, asClaimedEntry, asEntry, asSession, failureTag } from "@vibest/cli/fakes/rpc-helpers"
import { latestSend } from "@vibest/cli/fakes/sessions-helpers"
import { cliHeaders, protocolHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { executionStateOf } from "@vibest/core/database/rows"
import { session as draftSession } from "@vibest/core/fakes/db"
import { projectOf, tempDirectory } from "@vibest/core/fakes/directory"
import { newSessionId } from "@vibest/core/fakes/ids"
import { until, writeEnd, joinVirtual } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Identity } from "@vibest/core/identity"
import { InboxStore } from "@vibest/core/inbox/store"
import { Session } from "@vibest/core/session"
import { PRESENT_TIMEOUT } from "@vibest/core/session/entry"
import { unwrapped } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { MISMATCH_ACTION, sessionHeaders } from "@vibest/protocol/protocol"
import { DIRECTORY_HEADER } from "@vibest/schema/headers"
import { SessionId } from "@vibest/schema/id"
import { PROTOCOL } from "@vibest/schema/version"
import { Cause, Effect, Exit, Fiber, FileSystem, Path, Ref } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

describe("vibest.sock", () => {
  test(
    "worktree.list gives a session caller with no project header only its own project; a user caller still chooses",
    Effect.gen(function* () {
      const raw = yield* client
      const a = yield* makeRepository
      const b = yield* makeRepository
      const [projectA, projectB] = [yield* projectOf(a), yield* projectOf(b)]

      const ids = (page: { readonly data: ReadonlyArray<{ readonly projectId: string }> }) =>
        page.data.map((p) => p.projectId).sort()

      const session = yield* asEntry(raw, a)

      assert.deepStrictEqual(ids(yield* session["server.worktree"]["worktree.list"]({ headers: {} })), [projectA])
      assert.deepStrictEqual(
        ids(yield* withHeaders(raw["server.worktree"]["worktree.list"]({ headers: {} }), cliHeaders())),
        [],
        "a user caller naming no project gets every project that has worktrees; neither has one here",
      )
      assert.deepStrictEqual(ids(yield* (yield* asCli(raw, b))["server.worktree"]["worktree.list"]({ headers: {} })), [
        projectB,
      ])
    }),
  )

  test(
    "session.status follows an explicit project header, stays global with none, and a session stays in its own project",
    Effect.gen(function* () {
      const raw = yield* client
      const store = yield* SessionStore.Service
      const a = yield* makeRepository
      const b = yield* makeRepository
      const [projectA, projectB] = [yield* projectOf(a), yield* projectOf(b)]
      const idA = newSessionId()
      const idB = newSessionId()

      yield* store.insertSession(draftSession(idA), projectA)
      yield* store.insertSession(draftSession(idB), projectB)

      const status = (headers: Readonly<Record<string, string>>) =>
        withHeaders(raw["server.session"]["session.status"]({ headers: {} }), headers)

      assert.deepStrictEqual(Object.keys(yield* status(cliHeaders(projectA))).sort(), [idA])
      assert.deepStrictEqual(Object.keys(yield* status(cliHeaders())).sort(), [idA, idB].sort())

      const session = yield* asEntry(raw, a)
      const own = Object.keys(yield* session["server.session"]["session.status"]({ headers: {} }))

      assert.include(own, idA)
      assert.notInclude(own, idB)

      const widened = (yield* session["server.session"]["session.list"]({
        headers: {},
        query: { allProjects: true },
      })).data.map((row) => row.sessionId)

      assert.include(widened, idA)
      assert.notInclude(widened, idB)
    }),
  )

  test(
    "a user's call is about the project of its folder unless it names one; no repository is global, an unregistered one is refused",
    Effect.gen(function* () {
      const raw = yield* client
      const store = yield* SessionStore.Service
      const a = yield* makeRepository
      const [projectA, projectB] = [yield* projectOf(a), yield* projectOf(yield* makeRepository)]
      const idA = newSessionId()
      const idB = newSessionId()

      yield* store.insertSession(draftSession(idA), projectA)
      yield* store.insertSession(draftSession(idB), projectB)

      const status = (directory: string, projectId?: string) =>
        withHeaders(raw["server.session"]["session.status"]({ headers: {} }), {
          ...cliHeaders(projectId),
          [DIRECTORY_HEADER]: directory,
        }).pipe(Effect.map((statuses) => Object.keys(statuses).sort()))

      assert.deepStrictEqual(yield* status(a), [idA])
      assert.deepStrictEqual(yield* status(a, projectB), [idB])
      assert.deepStrictEqual(yield* status(yield* tempDirectory("vibest-no-repository-")), [idA, idB].sort())
      assert.strictEqual(failureTag(yield* Effect.exit(status(yield* makeRepository))), "ProjectNotFound")
    }),
  )

  test(
    "a direct request succeeds without Hello; a call naming no session is the user's, a garbled session id is refused",
    Effect.gen(function* () {
      const raw = yield* client
      const repo = yield* makeRepository
      assert.strictEqual((yield* raw["server.server"]["server.ping"]({})).protocol, PROTOCOL)

      const newer = yield* Effect.exit(
        withHeaders(raw["server.session"]["session.list"]({ headers: {}, query: {} }), {
          "vibest-protocol": String(PROTOCOL + 1),
        }),
      )

      assert.include(
        String(Exit.isFailure(newer) && Cause.pretty(newer.cause)),
        `vibestd is older (${VERSION}); run ${MISMATCH_ACTION}`,
      )

      for (const headers of [{ ...cliHeaders(), "vibest-session-id": "ses_;;" }])
        assert.strictEqual(
          failureTag(
            yield* Effect.exit(withHeaders(raw["server.session"]["session.list"]({ headers: {}, query: {} }), headers)),
          ),
          "InvalidCaller",
        )
      assert.deepStrictEqual(
        yield* withHeaders(raw["server.session"]["session.list"]({ headers: {}, query: {} }), cliHeaders()),
        { data: [], cursor: {}, environments: [] },
      )
      assert.deepStrictEqual(
        yield* (yield* asCli(raw, repo))["server.session"]["session.list"]({ headers: {}, query: {} }),
        {
          data: [],
          cursor: {},
          environments: [],
        },
      )
    }),
  )

  test(
    "a session is named by its full id or a unique prefix of it; the answers name the full id",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const c = yield* asCli(yield* client, repo)
      const spawner = yield* asEntry(yield* client, repo)

      const ran = yield* spawner["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      const id = SessionId.make(ran.sessionId)

      yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
      )
      assert.strictEqual(
        (yield* Effect.flip(c["server.session"]["session.get"]({ params: { sessionId: newSessionId() } })))._tag,
        "SessionNotFound",
      )
      assert.deepStrictEqual(
        yield* c["server.session"]["session.send"]({
          headers: {},
          params: { sessionId: id.slice(0, 20) },
          payload: { text: "more" },
        }),
        { environmentId: (yield* Identity.Service).id, sessionId: id },
      )

      const joined = yield* spawner["server.session"]["session.run"]({
        payload: {
          agent: "general",
          callerEnv: {},
          harness: "pi",
          prompt: "beside it",
          worktreeSessionId: id.slice(0, 20),
        },
      })

      assert.strictEqual(
        yield* sessionStore.sessionDirectory(joined.sessionId),
        yield* sessionStore.sessionDirectory(id),
        "--worktree takes a prefix",
      )

      const based = yield* Effect.flip(
        spawner["server.session"]["session.run"]({
          payload: {
            agent: "general",
            callerEnv: {},
            harness: "pi",
            prompt: "beside it",
            worktreeSessionId: id,
            worktreeBase: "origin/main",
          },
        }),
      )

      assert.include(based.message, "so no new worktree starts")

      const refused = yield* Effect.flip(
        spawner["server.session"]["session.run"]({
          payload: {
            agent: "general",
            callerEnv: {},
            harness: "pi",
            prompt: "beside it",
            splitSessionId: id,
            runtimeSessionId: "other",
          },
        }),
      )

      assert.strictEqual(refused._tag, "Forbidden")
      assert.include(refused.message, "--split does not go with --runtime-session")
      const twinWithSameFirst20 = `${id.slice(0, 20)}${(id[20] === "0" ? "1" : "0").repeat(10)}`
      const row = (yield* sessionStore.getSession(id))!
      yield* sessionStore.insertSession(draftSession(twinWithSameFirst20), row.projectId)

      const ambiguous = yield* Effect.flip(
        c["server.session"]["session.get"]({ params: { sessionId: id.slice(0, 20) } }),
      )

      assert.strictEqual(ambiguous._tag, "AmbiguousSession")
      assert.include(ambiguous.message, id)
      assert.include(ambiguous.message, twinWithSameFirst20)
      assert.include("action" in ambiguous ? ambiguous.action : "", "Retry with more characters of the session id")
      assert.strictEqual(
        (yield* c["server.session"]["session.get"]({ params: { sessionId: id.slice(0, 21) } })).session.sessionId,
        id,
      )

      const slashRef = yield* Effect.flip(
        c["server.session"]["session.get"]({ params: { sessionId: `mb/${id.slice(0, 20)}` } }),
      )

      assert.strictEqual(slashRef._tag, "SchemaError")
    }),
  )

  test(
    "a send or run repeated with its request id queues nothing more and answers as the first; a Send repeat still answers once archived",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const sql = yield* SqlClient.SqlClient
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const c = yield* asCli(yield* client, repo)
      const spawner = yield* asEntry(yield* client, repo)

      const first = yield* spawner["server.session"]["session.run"]({
        payload: {
          agent: "general",
          callerEnv: {},
          harness: "pi",
          prompt: "do it",
          requestId: "run-1",
        },
      })

      assert.deepStrictEqual(
        yield* spawner["server.session"]["session.run"]({
          payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it", requestId: "run-1" },
        }),
        first,
      )
      assert.deepStrictEqual(
        (yield* sessionStore.listSessions()).filter((w) => w.parentSessionId !== null).map((w) => w.id),
        [first.sessionId],
      )
      const worktree = (yield* sessionStore.sessionDirectory(first.sessionId))!
      assert.deepStrictEqual(
        yield* fs.readDirectory(path.dirname(worktree)),
        [path.basename(worktree)],
        "the repeat's reserved worktree directory went again",
      )
      yield* until(
        sessionStore.getSession(SessionId.make(first.sessionId)),
        (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
      )

      const queued = (request: string) =>
        sql<{ n: number }>`SELECT count(*) AS n FROM event WHERE type = 'session.inbox.enqueued.4'
          AND json_extract(data, '$.requestId') = ${request}`.pipe(Effect.map((rows) => rows[0]!.n))

      const sends = sql<{ n: number }>`SELECT count(*) AS n FROM inbox i WHERE i.sender_type != 'vibest'
          AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = i.recipient_session_id AND s.message_id = i.id)`.pipe(
        Effect.map((rows) => rows[0]!.n),
      )

      assert.strictEqual(yield* queued("run-1"), 1)

      const sent = yield* c["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: first.sessionId },
        payload: { text: "more", requestId: "6f1c2a3e-8b7d-4c5a-9e10-2d3f4a5b6c7d" },
      })

      yield* joinVirtual(
        c["server.session"]["session.archive"]({ params: { sessionId: first.sessionId }, payload: { yes: true } }),
      )
      assert.deepStrictEqual(
        yield* c["server.session"]["session.send"]({
          headers: {},
          params: { sessionId: first.sessionId },
          payload: { text: "more", requestId: "6f1c2a3e-8b7d-4c5a-9e10-2d3f4a5b6c7d" },
        }),
        sent,
      )
      assert.strictEqual(yield* sends, 1)
      assert.strictEqual(
        (yield* Effect.flip(
          c["server.session"]["session.send"]({
            headers: {},
            params: { sessionId: first.sessionId },
            payload: { text: "more", requestId: "7a2d3b4f-9c8e-4d6b-8f21-3e4a5b6c7d8e" },
          }),
        ))._tag,
        "SessionNotFound",
      )
    }),
  )

  test(
    "a grok Stop ends the execution with its text as execution.reply and as Get's reply",
    Effect.gen(function* () {
      const raw = yield* client
      const sessionStore = yield* SessionStore.Service
      const sql = yield* SqlClient.SqlClient
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const c = yield* asCli(raw, yield* makeRepository)
      const spawner = yield* asEntry(raw, yield* makeRepository)

      const ran = yield* spawner["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "grok", prompt: "work" },
      })

      const id = SessionId.make(ran.sessionId)

      yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
      )
      yield* TestClock.adjust("2 seconds")
      yield* withHeaders(
        raw["server.hook"]["hook.executionEnd"]({
          params: { harness: "grok" },
          payload: JSON.stringify({
            hook_event_name: "Stop",
            reason: "end_turn",
            lastAssistantMessage: "grok said this",
          }),
        }),
        { ...protocolHeaders(), "vibest-session-id": id },
      )
      yield* herdr.endExecution(id)
      yield* until(
        sessions.check(id).pipe(Effect.andThen(sessionStore.getSession(id))),
        (w) => (w ? executionStateOf(w) : undefined) === "completed",
      )

      const [execution] = yield* sql<{
        reply: string | null
      }>`SELECT reply FROM execution WHERE session_id = ${id}`

      assert.strictEqual(execution?.reply, "grok said this")
      const reply = (yield* c["server.session"]["session.get"]({ params: { sessionId: id } })).reply
      assert.deepInclude(reply, { outcome: "completed", text: "grok said this", failure: null })
    }),
  )

  test(
    "a Turn 1 reported as typed while the launch execution is open starts that execution and completes it once, with the reply its creator reads",
    Effect.gen(function* () {
      const raw = yield* client
      const sessionStore = yield* SessionStore.Service
      const sql = yield* SqlClient.SqlClient
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const spawner = yield* asEntry(raw, repo)
      const parent = (yield* sessionStore.lastOpenedRoot(yield* projectOf(repo)))!.id
      yield* Ref.set(herdr.onStarted, () => Effect.void)

      const ran = yield* spawner["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "work" },
      })

      const id = SessionId.make(ran.sessionId)

      yield* until(sessionStore.getSession(id), (row) => (row?.process?.placedAt ?? null) !== null)
      const launch = (yield* sessionStore.openExecution(id))!
      const process = (yield* sessionStore.currentProcessId(id))!
      const headers = { ...protocolHeaders(), "vibest-session-id": `${id};process=${process}` }

      const pi = (hook: "hook.prompt" | "hook.executionEnd", body: string) =>
        withHeaders(raw["server.hook"][hook]({ params: { harness: "pi" }, payload: body }), headers)

      yield* withHeaders(
        raw["server.hook"]["hook.ready"]({ params: { harness: "pi" }, payload: { pid: 4242 } }),
        headers,
      )
      assert.deepStrictEqual(yield* pi("hook.prompt", JSON.stringify({ type: "input", text: "work" })), {
        executionId: launch,
      })
      assert.isTrue(
        yield* sessionStore.executionWasAccepted(id, launch),
        "the launch execution has started, so a turn longer than the ready timeout is not called not started",
      )
      yield* pi("hook.executionEnd", JSON.stringify({ type: "execution.end", reply: "the child's answer" }))
      yield* until(sessionStore.getSession(id), (row) => (row ? executionStateOf(row) : undefined) === "completed")

      assert.deepStrictEqual(
        yield* sql<{ id: number; outcome: string | null; reply: string | null }>`SELECT id, outcome, reply
          FROM execution WHERE session_id = ${id}`,
        [{ id: launch, outcome: "completed", reply: "the child's answer" }],
      )
      assert.deepStrictEqual(
        yield* sql<{ status: string; execution: number | null }>`SELECT status, recipient_execution_id AS execution
          FROM inbox WHERE recipient_session_id = ${id}`,
        [{ status: "delivered", execution: launch }],
        "the task is delivered once, into the launch execution",
      )
      assert.deepStrictEqual(
        yield* sql<{ n: number }>`SELECT count(*) AS n FROM inbox WHERE recipient_session_id = ${parent}`,
        [{ n: 0 }],
        "no lost or not-started notice reaches the creator; an execution end sends nothing",
      )
      const read = (yield* spawner["server.session"]["session.get"]({ params: { sessionId: id } })).reply
      assert.deepInclude(read, { outcome: "completed", text: "the child's answer", failure: null })
    }),
  )

  test(
    "List and Get show a long task cut to the same value; execution is the newest one",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const c = yield* asCli(yield* client, repo)
      const spawner = yield* asEntry(yield* client, repo)
      const prompt = "p".repeat(501)

      const ran = yield* spawner["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt },
      })

      const id = SessionId.make(ran.sessionId)

      yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
      )

      const listed = new Map(
        (yield* c["server.session"]["session.list"]({ headers: {}, query: {} })).data.map((w) => [w.sessionId, w]),
      )

      const cut = `${"p".repeat(499)}…`
      assert.strictEqual(listed.get(id)!.task, cut)
      assert.deepInclude(listed.get(id)!.execution, { outcome: null, summary: "", endedAt: null })
      assert.strictEqual((yield* c["server.session"]["session.get"]({ params: { sessionId: id } })).session.task, cut)
      yield* writeEnd(id, "pi", { reply: "\nfixed it\nand more" })
      yield* herdr.endExecution(id)
      yield* sessions.check(id)

      const after = (yield* c["server.session"]["session.list"]({ headers: {}, query: {} })).data.find(
        (w) => w.sessionId === id,
      )!.execution

      assert.strictEqual(after?.outcome, "completed")
      assert.strictEqual(after?.summary, "fixed it…")
      assert.isNumber(after?.endedAt)
      yield* c["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: id },
        payload: { text: "follow up" },
      })
      assert.strictEqual(
        (yield* c["server.session"]["session.list"]({ headers: {}, query: {} })).data.find((w) => w.sessionId === id)!
          .task,
        cut,
        "a follow-up is not the task",
      )
      assert.strictEqual((yield* c["server.session"]["session.get"]({ params: { sessionId: id } })).session.task, cut)
    }),
  )

  test(
    "Read returns the runtime's terminal text and asks for at most 500 lines; an exited session has no terminal to read",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const raw = yield* client
      const c = yield* asCli(raw, repo)
      const spawner = yield* asEntry(raw, repo)

      const ran = yield* spawner["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      const id = SessionId.make(ran.sessionId)

      yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
      )
      assert.deepStrictEqual(yield* c["server.session"]["session.read"]({ params: { sessionId: id }, query: {} }), {
        text: "pane tail",
      })
      assert.deepStrictEqual(
        yield* c["server.session"]["session.read"]({ params: { sessionId: id }, query: { lines: 100_000 } }),
        { text: "[the last 500 lines; a read returns at most 500]\npane tail" },
      )
      assert.deepInclude((yield* herdr.callsTo("read")).at(-1), { lines: 500 })
      yield* sessionStore.endProcess(id, "exited")
      assert.strictEqual(
        failureTag(yield* Effect.exit(c["server.session"]["session.read"]({ params: { sessionId: id }, query: {} }))),
        "SessionNotFound",
      )
    }),
  )

  test(
    "Project.EntrySession answers and frees the project when the runtime's present never returns",
    Effect.gen(function* () {
      const runtime = yield* FakeRuntime
      const repo = yield* makeRepository
      const c = yield* asCli(yield* client, repo)
      const held = yield* runtime.hold("present")

      const launch = yield* c["server.session"]
        ["session.claim"]({
          headers: {},
          payload: {
            agent: "coordinator",
            harness: "claude",
            terminal: { id: "test/p1" },
          },
        })
        .pipe(Effect.forkChild)

      yield* held.reached
      yield* TestClock.adjust(PRESENT_TIMEOUT)
      const saved = yield* Fiber.join(launch)
      assert.isString(saved.sessionId)

      const heldAgain = yield* runtime.hold("present")

      const again = yield* c["server.session"]
        ["session.claim"]({
          headers: {},
          payload: {
            agent: "coordinator",
            harness: "claude",
            harnessSession: "continue",
            terminal: { id: "test/p1" },
          },
        })
        .pipe(Effect.forkChild)

      yield* heldAgain.reached
      yield* TestClock.adjust(PRESENT_TIMEOUT)
      assert.strictEqual((yield* Fiber.join(again)).sessionId, saved.sessionId)
    }),
  )

  test(
    "every root session launch names its own process, so a new conversation in the same root session is told apart",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const c = yield* asCli(yield* client, yield* makeRepository)

      const enter = (harness: "pi" | "claude", harnessSession: "new" | "continue") =>
        c["server.session"]["session.claim"]({
          headers: {},
          payload: { agent: "coordinator", harness, harnessSession, terminal: { id: "test/p1" } },
        })

      const first = yield* enter("pi", "new")
      assert.strictEqual(
        first.command.env.VIBEST_PROCESS_ID,
        String(yield* sessionStore.currentProcessId(first.sessionId)),
      )
      const second = yield* enter("claude", "continue")
      assert.strictEqual(second.sessionId, first.sessionId)
      assert.strictEqual(
        second.command.env.VIBEST_PROCESS_ID,
        String(yield* sessionStore.currentProcessId(first.sessionId)),
      )
      assert.notStrictEqual(second.command.env.VIBEST_PROCESS_ID, first.command.env.VIBEST_PROCESS_ID)
    }),
  )

  test(
    "a session sends only as itself; an unknown session is refused",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const raw = yield* client
      const c = yield* asCli(raw, repo)
      const spawner = yield* asEntry(raw, repo)

      const ran = yield* spawner["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      const id = SessionId.make(ran.sessionId)

      yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
      )
      yield* (yield* FakeRuntime).seedAgent("test/p1")

      const launch = yield* c["server.session"]["session.claim"]({
        headers: {},
        payload: {
          agent: "coordinator",
          harness: "claude",
          harnessSession: "continue",
          terminal: { id: "test/p1" },
        },
      })

      yield* withHeaders(
        raw["server.hook"]["hook.ready"]({
          params: { harness: "claude" },
          payload: { harnessSessionId: "s1" },
        }),
        sessionHeaders({
          sessionId: launch.sessionId,
          projectId: launch.projectId,
          pluginVersion: "1.2.3",
        }),
      )

      const bare = yield* client
      yield* withHeaders(
        bare["server.hook"]["hook.prompt"]({ params: { harness: "pi" }, payload: "{}" }),
        sessionHeaders({ sessionId: id, harness: "pi", pluginVersion: "1.2.3" }),
      )
      assert.deepStrictEqual(
        (yield* sessionStore.getSession(id))?.process?.integration,
        { version: "1.2.3", protocol: PROTOCOL },
        "an integration's version is recorded even when its protocol is refused",
      )

      const old = {
        ...sessionHeaders({ sessionId: id, harness: "pi", pluginVersion: "1.0.0" }),
        "vibest-protocol": "1",
      }

      assert.strictEqual(
        failureTag(
          yield* Effect.exit(
            withHeaders(bare["server.hook"]["hook.prompt"]({ params: { harness: "pi" }, payload: "{}" }), old),
          ),
        ),
        "ProtocolRejected",
      )
      assert.deepStrictEqual((yield* sessionStore.getSession(id))?.process?.integration, {
        version: "1.0.0",
        protocol: 1,
      })

      assert.strictEqual(
        failureTag(
          yield* Effect.exit(
            withHeaders(
              bare["server.session"]["session.send"]({
                headers: {},
                params: { sessionId: launch.sessionId },
                payload: { text: "x" },
              }),
              sessionHeaders({ sessionId: "nope" }),
            ),
          ),
        ),
        "SessionNotFound",
      )
      const projectId = String((yield* sessionStore.sessionIdentity(id))!.projectId)

      assert.deepStrictEqual(
        yield* withHeaders(
          bare["server.session"]["session.send"]({
            headers: {},
            params: { sessionId: launch.sessionId },
            payload: { text: "x" },
          }),
          sessionHeaders({ sessionId: id }),
        ),
        { environmentId: (yield* Identity.Service).id, sessionId: launch.sessionId },
        "a session sends no project id: vibestd takes it from the session row",
      )

      const as = (harness: string, harnessSessionId: string) =>
        authed(raw, sessionHeaders({ sessionId: id, projectId, harness, harnessSessionId }))

      yield* as("pi", "pi-1")["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: launch.sessionId },
        payload: { text: "one" },
      })
      assert.strictEqual((yield* sessionStore.getSession(id))!.process?.harnessSessionId ?? null, "pi-1")
      yield* as("claude", "other")["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: launch.sessionId },
        payload: { text: "two" },
      })
      assert.strictEqual((yield* sessionStore.getSession(id))!.process?.harnessSessionId ?? null, "pi-1")
      yield* withHeaders(
        raw["server.hook"]["hook.executionEnd"]({ params: { harness: "pi" }, payload: "{}" }),
        sessionHeaders({ sessionId: id, projectId, harness: "pi", harnessSessionId: "pi-2" }),
      )
      assert.strictEqual((yield* sessionStore.getSession(id))!.process?.harnessSessionId ?? null, "pi-2")
      const w = yield* asSession(yield* client, id)
      yield* w["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: launch.sessionId },
        payload: { text: "half way" },
      })
      const sent = yield* latestSend(launch.sessionId)
      assert.strictEqual(
        sent!.text,
        `<vibest-agent-message>\n<session-id>${id}</session-id>\n<message>\nhalf way\n</message>\n</vibest-agent-message>`,
      )
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "open")
      assert.deepStrictEqual(
        yield* c["server.session"]["session.send"]({
          headers: {},
          params: { sessionId: launch.sessionId },
          payload: { text: "from the user" },
        }),
        { environmentId: (yield* Identity.Service).id, sessionId: launch.sessionId },
      )
      const fromUser = yield* latestSend(launch.sessionId)
      assert.deepInclude(fromUser, { text: "from the user", sender: { type: "user" } })
      yield* withHeaders(
        raw["server.hook"]["hook.ready"]({
          params: { harness: "claude" },
          payload: { harnessSessionId: "stale" },
        }),
        sessionHeaders({
          sessionId: launch.sessionId,
          projectId: launch.projectId,
          pluginVersion: "1.2.3",
        }),
      )
      yield* withHeaders(
        raw["server.hook"]["hook.ready"]({
          params: { harness: "claude" },
          payload: { harnessSessionId: "s2" },
        }),
        sessionHeaders({
          sessionId: launch.sessionId,
          projectId: launch.projectId,
          pluginVersion: "1.2.3",
        }),
      )
      yield* withHeaders(
        raw["server.hook"]["hook.ready"]({
          params: { harness: "pi" },
          payload: { harnessSessionId: "late-pi-report" },
        }),
        sessionHeaders({
          sessionId: launch.sessionId,
          projectId: launch.projectId,
          pluginVersion: "1.2.3",
        }),
      )
      assert.strictEqual(
        (yield* c["server.session"]["session.claim"]({
          headers: {},
          payload: {
            agent: "coordinator",
            harness: "claude",
            harnessSession: "continue",
            terminal: { id: "test/p1" },
          },
        })).harnessSessionId,
        "s2",
        "a conversation reported by another harness than the session's is ignored",
      )
      const worker = (yield* sessionStore.getSession(id))!
      yield* withHeaders(
        raw["server.hook"]["hook.ready"]({ params: { harness: "pi" }, payload: { harnessSessionId: "worker-report" } }),
        sessionHeaders({ sessionId: id, projectId: worker.projectId, pluginVersion: "1.2.3" }),
      )
      assert.notStrictEqual(
        (yield* sessionStore.getSession(id))!.process?.harnessSessionId ?? null,
        "worker-report",
        "a conversation reported by a session that is not its project's entry is ignored",
      )
    }),
  )

  test(
    "a root session manages only the sessions it started, and another project's reads them but does not list them; the command line (the user) manages any",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const inboxStore = yield* InboxStore.Service
      const repo = yield* makeRepository

      const a = yield* asClaimedEntry(repo, "p1")
      const b = yield* asClaimedEntry(yield* makeRepository, "p2")

      const ran = yield* a["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      const id = SessionId.make(ran.sessionId)

      yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
      )

      const others: ReadonlyArray<Effect.Effect<unknown, { readonly _tag: string }>> = [
        b["server.session"]["session.send"]({ headers: {}, params: { sessionId: id }, payload: { text: "x" } }),
        b["server.session"]["session.interrupt"]({ params: { sessionId: id } }),
        b["server.session"]["session.read"]({ params: { sessionId: id }, query: {} }),
        b["server.session"]["session.archive"]({ params: { sessionId: id }, payload: {} }),
      ]

      for (const call of others) {
        const exit = yield* Effect.exit(call)
        assert.strictEqual(failureTag(exit), "Forbidden")
        assert.match(
          String(Exit.isFailure(exit) && Cause.pretty(exit.cause)),
          /belongs to another project|was not started by this session/,
        )
      }

      assert.deepInclude((yield* b["server.session"]["session.get"]({ params: { sessionId: id } })).session, {
        sessionId: id,
        agent: "general",
      })
      assert.strictEqual(
        (yield* b["server.session"]["session.list"]({ headers: {}, query: {} })).data[0]?.agent,
        "coordinator",
      )
      assert.deepStrictEqual(
        (yield* b["server.session"]["session.list"]({ headers: {}, query: { stopped: true } })).data.filter(
          (s) => s.agent !== "coordinator",
        ),
        [],
      )
      assert.deepStrictEqual(
        (yield* b["server.session"]["session.list"]({ headers: {}, query: {} })).data.filter(
          (s) => s.agent !== "coordinator",
        ),
        [],
      )
      assert.strictEqual(
        failureTag(
          yield* Effect.exit(
            b["server.session"]["session.send"]({
              headers: {},
              params: { sessionId: newSessionId() },
              payload: { text: "x" },
            }),
          ),
        ),
        "SessionNotFound",
      )
      assert.deepStrictEqual(yield* inboxStore.pendingInbox(id), [])
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "open")
      yield* a["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: id },
        payload: { text: "from its own root session" },
      })
      const user = yield* asCli(yield* client, repo)
      yield* user["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: id },
        payload: { text: "from the user" },
      })
      assert.deepStrictEqual(
        (yield* inboxStore.pendingInbox(id)).map((r) => unwrapped(r.text)),
        ["from its own root session", "from the user"],
      )
      assert.strictEqual(
        failureTag(
          yield* Effect.exit(
            joinVirtual(
              user["server.session"]["session.archive"]({ params: { sessionId: id }, payload: { yes: true } }),
            ),
          ),
        ),
        "success",
        "the user's command line archives it even while it works",
      )
    }),
  )
})
