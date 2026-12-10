import { assert, describe } from "@effect/vitest"
import { projectRoot } from "@vibest/core/project/create"
import { SessionStore } from "@vibest/core/session/store"
import { Plugin } from "@vibest/plugin/effect"
import { FakeRuntime, makeRepository, until, projectOf } from "@vibest/testkit/fakes"
import { test, client, asCli, asEntry } from "@vibest/testkit/rpc-helpers"
import { Effect, Fiber, FileSystem, Predicate, Ref } from "effect"
import { SqlClient } from "effect/sql"

describe("vibest.sock", () => {
  const seenDirectory = { directory: "" }
  test(
    "Session.Claim schedules with the project directory, not its key; with no harness it fails until a root session exists, then takes its harness",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const c = yield* asCli(yield* client, repo)

      const first = yield* Effect.flip(
        c["server.session"]["session.claim"]({
          headers: {},
          payload: { agent: "general", runtime: "herdr", fresh: false, terminal: { id: "test/p1" } },
        }),
      )

      assert.strictEqual(first._tag, "SessionLaunchFailed")
      assert.match(first.message, /no harness to inherit/)

      const claimed = yield* c["server.session"]["session.claim"]({
        headers: {},
        payload: {
          agent: "coordinator",
          runtime: "herdr",
          harness: "claude",
          fresh: false,
          terminal: { id: "test/p1" },
        },
      })

      assert.strictEqual(seenDirectory.directory, (yield* projectRoot(repo)).root)
      assert.notStrictEqual(seenDirectory.directory, yield* projectOf(repo))

      const resumed = yield* c["server.session"]["session.claim"]({
        headers: {},
        payload: {
          agent: "coordinator",
          runtime: "herdr",
          fresh: false,
          terminal: { id: "test/p1" },
        },
      })

      assert.strictEqual(resumed.sessionId, claimed.sessionId)
    }),
    {
      plugins: [
        Plugin.define({
          id: "see",
          effect: (ctx) =>
            ctx.session.hook("start.before", (e) =>
              Effect.sync(() => {
                seenDirectory.directory = e.directory
              }),
            ),
        }),
      ],
    },
  )

  test(
    "List shows the root session's live status from its pane, not a stored unknown",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const c = yield* asCli(yield* client, repo)
      const pane = "w1:coord"
      yield* herdr.seedAgent(pane)
      yield* c["server.session"]["session.claim"]({
        headers: {},
        payload: { agent: "coordinator", harness: "pi", fresh: false, terminal: { id: pane } },
      })
      yield* herdr.updateAgent(pane, (a) => ({ ...a, status: "working" }))
      yield* until(
        c["server.session"]["session.list"]({ headers: {}, query: {} }),
        (list) => list.data[0]?.status === "working",
      )
      assert.deepInclude((yield* c["server.session"]["session.list"]({ headers: {}, query: {} })).data[0], {
        agent: "coordinator",
        status: "working",
      })
      yield* herdr.updateAgent(pane, (a) => ({ ...a, status: "idle" }))
      yield* until(
        c["server.session"]["session.list"]({ headers: {}, query: {} }),
        (list) => list.data[0]?.status === "idle",
      )
      assert.deepInclude((yield* c["server.session"]["session.list"]({ headers: {}, query: {} })).data[0], {
        agent: "coordinator",
        status: "idle",
      })
    }),
    { statusEvents: true },
  )

  test(
    "Archive names the resolved session when the runtime is unreachable, not the prefix typed",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const c = yield* asCli(yield* client, repo)
      const spawner = yield* asEntry(yield* client, repo)

      const { sessionId: id } = yield* spawner["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
      )
      yield* Ref.set(herdr.reachable, false)

      const failed = yield* Effect.flip(
        c["server.session"]["session.archive"]({ params: { sessionId: id.slice(0, 20) }, payload: {} }),
      )

      assert.strictEqual(failed._tag, "RuntimeUnreachable")
      assert.strictEqual("sessionId" in failed ? failed.sessionId : failed._tag, id)
    }),
  )

  test(
    "archive archives a root session and leaves its checkout directory untouched",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const fs = yield* FileSystem.FileSystem
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)

      const started = yield* sessionStore.startRoot(
        projectId,
        "pi",
        false,
        {
          runtime: "herdr",
          target: { id: "test/main" },
        },
        { agent: "coordinator", projectDirectory: repo },
      )

      const outcome = yield* (yield* asCli(yield* client, repo))["server.session"]["session.archive"]({
        params: { sessionId: started.sessionId },
        payload: {},
      })

      assert.isNotNull(outcome)
      assert.strictEqual(outcome?.worktree, "kept")
      assert.isTrue(yield* fs.exists(repo))
      assert.isNotNull((yield* sessionStore.getSession(started.sessionId))?.endedAt)
    }),
  )

  test(
    "--new with a missing harness does not archive the current root session",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)
      yield* sessionStore.startRoot(
        projectId,
        "pi",
        false,
        {
          runtime: "herdr",
          target: { id: "test/main" },
        },
        { agent: "coordinator" },
      )
      const before = (yield* sessionStore.latestRoot(projectId))!.id

      const failed = yield* Effect.flip(
        (yield* asCli(yield* client, repo))["server.session"]["session.launch"]({
          headers: {},
          payload: {
            agent: "coordinator",
            callerEnv: {},
            harness: "agy",
            fresh: true,
            focus: false,
            runtime: "herdr",
          },
        }),
      )

      assert.ok(
        Predicate.isTagged(failed, "SessionLaunchFailed") || Predicate.isTagged(failed, "SessionRefused"),
        failed._tag,
      )
      assert.strictEqual((yield* sessionStore.latestRoot(projectId))!.id, before)
    }),
    { missingBinary: ["agy"] },
  )

  test(
    "a root launch whose typing fails leaves no open execution: the next start runs its first input",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const sql = yield* SqlClient.SqlClient
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)

      const launch = Effect.flatMap(
        Effect.flatMap(client, (c) => asCli(c, repo)),
        (c) =>
          c["server.session"]["session.launch"]({
            headers: {},
            payload: {
              agent: "coordinator",
              callerEnv: {},
              harness: "agy",
              focus: false,
              runtime: "herdr",
            },
          }),
      )

      const held = yield* herdr.hold("run")
      const failing = yield* Effect.forkChild(Effect.flip(launch))
      yield* held.reached
      yield* held.release("failed")
      assert.strictEqual((yield* Fiber.join(failing))._tag, "SessionLaunchFailed")
      yield* launch
      const id = (yield* sessionStore.latestRoot(projectId))!.id

      const executions = yield* sql<{ outcome: string | null }>`SELECT outcome FROM execution
        WHERE session_id = ${id} ORDER BY id`

      assert.deepStrictEqual(
        executions.map((e) => e.outcome),
        ["not_started", null],
      )
    }),
  )

  test(
    "Launch passes VIBEST_PROJECT_ID and VIBEST_SESSION_ID to open and calls rt.present with session and projectId",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)
      const c = yield* asCli(yield* client, repo)

      const opened = yield* c["server.session"]["session.launch"]({
        headers: {},
        payload: {
          agent: "coordinator",
          harness: "pi",
          focus: false,
          runtime: "herdr",
          callerEnv: {},
        },
      })

      const opens = yield* herdr.callsTo("open")
      const lastOpen = opens.at(-1)
      assert.isDefined(lastOpen)
      assert.strictEqual(lastOpen?.env.VIBEST_PROJECT_ID, projectId)
      assert.strictEqual(lastOpen?.env.VIBEST_SESSION_ID, opened.sessionId)

      const presents = yield* herdr.callsTo("present")
      const matched = presents.find((call) => call.info.session === opened.sessionId)
      assert.isDefined(matched)
      assert.strictEqual(matched?.info.projectId, projectId)
    }),
  )

  test(
    "Launch with an exited child sessionId opens in the child worktree with the child system prompt",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const fs = yield* FileSystem.FileSystem
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const raw = yield* client
      const spawner = yield* asEntry(raw, repo)

      const { sessionId: childId } = yield* spawner["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      yield* until(
        sessionStore.getSession(childId),
        (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
      )
      const childWorktree = yield* sessionStore.sessionDirectory(childId)
      assert.isDefined(childWorktree)
      assert.notStrictEqual(childWorktree, repo)

      yield* sessionStore.endProcess(childId, "exited")

      const c = yield* asCli(raw, repo)
      yield* c["server.session"]["session.launch"]({
        headers: {},
        payload: {
          sessionId: childId,
          focus: false,
          runtime: "herdr",
          callerEnv: {},
        },
      })

      const opens = yield* herdr.callsTo("open")
      const lastOpen = opens.at(-1)
      assert.strictEqual(lastOpen?.cwd, childWorktree)

      const runs = yield* herdr.callsTo("run")
      const lastRun = runs.at(-1)
      assert.isDefined(lastRun)
      const promptFlagIndex = lastRun!.argv.indexOf("--append-system-prompt")
      const promptPath = promptFlagIndex === -1 ? undefined : lastRun!.argv[promptFlagIndex + 1]
      assert.isDefined(promptPath)
      const promptText = yield* fs.readFileString(promptPath!)
      assert.notInclude(promptText, "do not edit files here")
    }),
  )

  test(
    "Launch refuses a running root session without move, and moves it when move: true is passed",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const c = yield* asCli(yield* client, repo)

      const first = yield* c["server.session"]["session.launch"]({
        headers: {},
        payload: {
          agent: "coordinator",
          harness: "pi",
          focus: false,
          runtime: "herdr",
          callerEnv: {},
        },
      })

      const refused = yield* Effect.flip(
        c["server.session"]["session.launch"]({
          headers: {},
          payload: {
            agent: "coordinator",
            harness: "pi",
            focus: false,
            runtime: "herdr",
            callerEnv: {},
          },
        }),
      )

      assert.strictEqual(refused._tag, "Forbidden")

      const moved = yield* c["server.session"]["session.launch"]({
        headers: {},
        payload: {
          sessionId: first.sessionId,
          move: true,
          agent: "coordinator",
          harness: "pi",
          focus: false,
          runtime: "herdr",
          callerEnv: {},
        },
      })

      assert.strictEqual(moved.sessionId, first.sessionId)
      assert.notStrictEqual(moved.terminal, first.terminal)

      const herdr = yield* FakeRuntime
      yield* herdr.seedAgent(moved.terminal["id"]!)

      const wrongAgent = yield* Effect.flip(
        c["server.session"]["session.attach"]({
          headers: {},
          payload: {
            callerEnv: {},
            runtime: "herdr",
            agent: "general",
            agentNamed: true,
          },
        }),
      )

      assert.strictEqual(wrongAgent._tag, "SessionLaunchFailed")

      if (Predicate.isTagged(wrongAgent, "SessionLaunchFailed")) {
        assert.include(
          wrongAgent.message,
          "this session runs as coordinator; add --fresh to start a new conversation as general",
        )
      }
    }),
  )

  test(
    "session.attach with detach: true resolves to launch even inside a runtime terminal",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const c = yield* asCli(yield* client, repo)

      const detached = yield* c["server.session"]["session.attach"]({
        headers: {},
        payload: {
          callerEnv: {},
          runtime: "herdr",
          detach: true,
        },
      })

      assert.deepStrictEqual(detached.place, { type: "launch", runtime: "herdr" })
    }),
  )
})
