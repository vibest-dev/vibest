import { assert, describe } from "@effect/vitest"
import { authed } from "@vibest/cli/fakes/fakes"
import { test, client, asCli, asEntry, asSession } from "@vibest/cli/fakes/rpc-helpers"
import { cliHeaders } from "@vibest/client/client"
import { projectOf, tempDirectory } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { projectRoot } from "@vibest/core/project/create"
import { Launcher } from "@vibest/core/session/launcher"
import { SessionStore } from "@vibest/core/session/store"
import { Plugin } from "@vibest/plugin/builtin"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { DIRECTORY_HEADER } from "@vibest/schema/headers"
import { SessionId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { Effect, Fiber, FileSystem, Path, Predicate, Ref } from "effect"
import { SqlClient } from "effect/sql"

const handMadeWorktree = (repo: string, commit: string) =>
  Effect.gen(function* () {
    const worktree = (yield* Path.Path).join(yield* tempDirectory("vibest-hand-made-"), "shop-checkout")
    yield* (yield* FakeGit).git.addWorktree(repo, worktree, commit)

    return worktree
  })

describe("vibest.sock", () => {
  const seenDirectory = { directory: "" }
  test(
    "Session.Claim schedules with the project directory, not its key; a reopened one keeps its harness",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const c = yield* asCli(yield* client, repo)

      const claimed = yield* c["server.session"]["session.claim"]({
        headers: {},
        payload: {
          agent: "coordinator",
          runtime: "herdr",
          harness: "claude",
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
          harnessSession: "continue",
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
    "S69: a session a person opens is the coordinator unless a role is picked; one started with session.run is general",
    Effect.gen(function* () {
      const store = yield* SessionStore.Service
      const raw = yield* client
      const repo = yield* makeRepository
      const c = yield* asCli(raw, repo)
      const agent = yield* asEntry(raw, repo)
      const open = { harness: "pi", callerEnv: {}, focus: false, runtime: "herdr" }

      const agentOf = (started: { readonly sessionId: SessionId }) =>
        Effect.map(store.getSession(started.sessionId), (session) => session?.agent)

      const opened = yield* c["server.session"]["session.launch"]({ headers: {}, payload: open })

      const picked = yield* c["server.session"]["session.launch"]({
        headers: {},
        payload: { ...open, agent: "planner" },
      })

      const ran = yield* agent["server.session"]["session.run"]({
        payload: { harness: "pi", callerEnv: {}, prompt: "do it" },
      })

      assert.strictEqual(yield* agentOf(opened), "coordinator")
      assert.strictEqual(yield* agentOf(picked), "planner")
      assert.strictEqual(yield* agentOf(ran), "general")
    }),
  )

  test(
    "S69: agent.list names first the role a session opened by a person gets",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const layout = yield* Layout
      const c = yield* asCli(yield* client, yield* makeRepository)
      const first = Effect.map(c["server.agent"]["agent.list"](), ({ data }) => data[0]?.agentId)

      assert.strictEqual(yield* first, "coordinator")
      yield* fs.writeFileString(layout.config, '{ "defaultVibestAgent": "reviewer" }')
      assert.strictEqual(yield* first, "reviewer")
    }),
  )

  const seenPrompt = { prompt: "" }
  test(
    "S10: text after -- is a new root session's first prompt and a message to a reopened one",
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const fs = yield* FileSystem.FileSystem
      const repo = yield* makeRepository
      const c = yield* asCli(yield* client, repo)

      const claim = (harnessSession: "new" | "continue", prompt: string) =>
        c["server.session"]["session.claim"]({
          headers: {},
          payload: { agent: "general", harness: "pi", harnessSession, terminal: { id: "w1:prompt" }, prompt },
        })

      const firstInputFile = (args: ReadonlyArray<string>) => {
        const script = args.findIndex((arg) => arg.includes('m=$(cat -- "$0")'))

        return script === -1 ? undefined : args[script + 1]
      }

      const started = yield* claim("new", "fix the login page")
      assert.strictEqual(seenPrompt.prompt, "fix the login page")
      const file = firstInputFile(started.command.args)
      assert.isDefined(file)
      assert.strictEqual(yield* fs.readFileString(file!), "fix the login page")

      const reopened = yield* claim("continue", "and the tests")
      assert.strictEqual(reopened.sessionId, started.sessionId)
      assert.isUndefined(firstInputFile(reopened.command.args))
      assert.notInclude(reopened.command.args, "and the tests")

      const inbox = yield* sql<{ text: string; sender: string }>`SELECT text, sender_type AS sender FROM inbox
        WHERE recipient_session_id = ${started.sessionId} ORDER BY id`

      assert.deepStrictEqual(inbox, [
        { text: "fix the login page", sender: "user" },
        { text: "and the tests", sender: "user" },
      ])
    }),
    {
      plugins: [
        Plugin.define({
          id: "see-prompt",
          effect: (ctx) =>
            ctx.session.hook("start.before", (e) =>
              Effect.sync(() => {
                seenPrompt.prompt = e.prompt
              }),
            ),
        }),
      ],
    },
  )

  test(
    "S90: an agent's session.launch or session.claim with a prompt is refused",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const agent = yield* asEntry(yield* client, repo)

      const claimed = yield* Effect.flip(
        agent["server.session"]["session.claim"]({
          headers: {},
          payload: { agent: "general", harness: "pi", terminal: { id: "w1:agent" }, prompt: "do it" },
        }),
      )

      const launched = yield* Effect.flip(
        agent["server.session"]["session.launch"]({
          headers: {},
          payload: { agent: "general", harness: "pi", callerEnv: {}, focus: false, runtime: "herdr", prompt: "do it" },
        }),
      )

      assert.strictEqual(claimed._tag, "Forbidden")
      assert.strictEqual(launched._tag, "Forbidden")
    }),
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
        payload: { agent: "coordinator", harness: "pi", terminal: { id: pane } },
      })
      const [entry] = (yield* c["server.session"]["session.list"]({ headers: {}, query: {} })).data
      assert.strictEqual(entry?.agent, "coordinator")

      const status = c["server.session"]
        ["session.status"]({ headers: {} })
        .pipe(Effect.map((all) => all[entry!.sessionId]))

      yield* herdr.updateAgent(pane, (a) => ({ ...a, status: "working" }))
      yield* until(status, (got) => got?.status === "working")
      yield* herdr.updateAgent(pane, (a) => ({ ...a, status: "idle" }))
      yield* until(status, (got) => got?.status === "idle")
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

      const ran = yield* spawner["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      const id = SessionId.make(ran.sessionId)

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
        {
          runtime: "herdr",
          target: { id: "test/main" },
        },
        { agent: "coordinator", directory: repo },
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
    "S14: a new root session works in the linked worktree it is opened in, a reopened one where it was",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const store = yield* SessionStore.Service
      const launcher = yield* Launcher.Service
      const herdr = yield* FakeRuntime
      const raw = yield* client
      const repo = yield* makeRepository
      const worktree = yield* handMadeWorktree(repo, "bbbbbbb")
      const inRepository = path.join(repo, "src")
      const inWorktree = path.join(worktree, "src")
      yield* fs.makeDirectory(inRepository)
      yield* fs.makeDirectory(inWorktree)
      const project = yield* projectOf(repo)
      const standingIn = (directory: string) => authed(raw, { ...cliHeaders(project), [DIRECTORY_HEADER]: directory })

      const claim = (directory: string, terminal: string, reopen?: SessionId) =>
        standingIn(directory)["server.session"]["session.claim"]({
          headers: {},
          payload: {
            harness: "pi",
            terminal: { id: terminal },
            ...(reopen !== undefined && { sessionId: reopen, harnessSession: "continue" as const }),
          },
        })

      const opened = yield* claim(inWorktree, "test/worktree")
      const beside = yield* claim(inRepository, "test/repository")
      const reopened = yield* claim(inRepository, "test/worktree", opened.sessionId)

      assert.deepInclude(opened, { projectId: project, directory: worktree })
      assert.strictEqual(yield* store.sessionDirectory(opened.sessionId), worktree)
      assert.deepInclude(beside, { projectId: project, directory: repo })
      assert.deepInclude(reopened, { sessionId: opened.sessionId, directory: worktree })
      assert.include(
        yield* launcher.systemPromptOf((yield* store.getSession(opened.sessionId))!),
        "Directory: the user's own checkout",
      )

      yield* standingIn(inWorktree)["server.session"]["session.launch"]({
        headers: {},
        payload: { harness: "pi", callerEnv: {}, focus: false, runtime: "herdr" },
      })
      const pane = (yield* herdr.callsTo("open")).at(-1)
      assert.deepStrictEqual([pane?.directory, pane?.cwd], [repo, worktree])
    }),
  )

  test(
    "S14: a new root session opened in a worktree Vibest made works in the project's directory",
    Effect.gen(function* () {
      const path = yield* Path.Path
      const repo = yield* makeRepository
      const worktree = path.join((yield* Layout).worktrees, "shop", "fix-cart")
      yield* (yield* FakeGit).git.addWorktree(repo, worktree, "bbbbbbb")

      const opened = yield* authed(yield* client, {
        ...cliHeaders(yield* projectOf(repo)),
        [DIRECTORY_HEADER]: worktree,
      })["server.session"]["session.claim"]({
        headers: {},
        payload: { harness: "pi", terminal: { id: "test/worktree" } },
      })

      assert.strictEqual(opened.directory, repo)
    }),
  )

  test(
    "S1: a run from a root session in a hand-made worktree starts at that worktree's commit, any other run at the checkout's",
    Effect.gen(function* () {
      const store = yield* SessionStore.Service
      const git = yield* FakeGit
      const raw = yield* client
      const repo = yield* makeRepository
      yield* git.update(repo, { head: "aaaaaaa", bases: { next: "ccccccc" } })
      const worktree = yield* handMadeWorktree(repo, "bbbbbbb")

      const { sessionId } = yield* store.startRoot(
        yield* projectOf(repo),
        "pi",
        { runtime: "herdr", target: { id: "test/worktree" } },
        { agent: "coordinator", directory: worktree },
      )

      const run = (
        creator: string,
        options: { readonly worktreeBase?: string; readonly worktreeSessionId?: string } = {},
      ) =>
        Effect.gen(function* () {
          const ran = yield* (yield* asSession(raw, creator))["server.session"]["session.run"]({
            payload: { harness: "pi", callerEnv: {}, prompt: "do it", ...options },
          })

          const directory = yield* store.sessionDirectory(ran.sessionId)

          return { id: ran.sessionId, commit: yield* git.git.head(directory!) }
        })

      const started = yield* run(sessionId)
      assert.strictEqual(started.commit, "bbbbbbb")
      assert.strictEqual((yield* run(sessionId, { worktreeBase: "next" })).commit, "ccccccc")
      assert.strictEqual((yield* run(started.id)).commit, "aaaaaaa")

      const beside = yield* run(sessionId, { worktreeSessionId: sessionId })
      assert.include(
        yield* (yield* Launcher.Service).systemPromptOf((yield* store.getSession(beside.id))!),
        "Directory: the user's own checkout; do not change its files or its branch.",
      )
      assert.strictEqual((yield* run(beside.id)).commit, "aaaaaaa")
    }),
  )

  test(
    "archiving a root session leaves the hand-made worktree it worked in",
    Effect.gen(function* () {
      const store = yield* SessionStore.Service
      const repo = yield* makeRepository
      const worktree = yield* handMadeWorktree(repo, "bbbbbbb")

      const { sessionId } = yield* store.startRoot(
        yield* projectOf(repo),
        "pi",
        { runtime: "herdr", target: { id: "test/worktree" } },
        { agent: "coordinator", directory: worktree },
      )

      const outcome = yield* (yield* asCli(yield* client, repo))["server.session"]["session.archive"]({
        params: { sessionId },
        payload: {},
      })

      assert.strictEqual(outcome?.worktree, "kept")
      assert.deepStrictEqual(yield* (yield* FakeGit).git.linkedWorktrees(repo), [worktree])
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
        {
          runtime: "herdr",
          target: { id: "test/main" },
        },
        { agent: "coordinator" },
      )
      const before = (yield* sessionStore.lastOpenedRoot(projectId))!.id

      const failed = yield* Effect.flip(
        (yield* asCli(yield* client, repo))["server.session"]["session.launch"]({
          headers: {},
          payload: {
            agent: "coordinator",
            callerEnv: {},
            harness: "agy",
            harnessSession: "new",
            focus: false,
            runtime: "herdr",
          },
        }),
      )

      assert.ok(
        Predicate.isTagged(failed, "SessionLaunchFailed") || Predicate.isTagged(failed, "SessionRefused"),
        failed._tag,
      )
      assert.strictEqual((yield* sessionStore.lastOpenedRoot(projectId))!.id, before)
    }),
    { missingBinary: ["agy"] },
  )

  test(
    "Session.Claim on a harness that cannot start fails HarnessUnavailable naming the harness, not SessionLaunchFailed",
    Effect.gen(function* () {
      const repo = yield* makeRepository

      const failed = yield* Effect.flip(
        (yield* asCli(yield* client, repo))["server.session"]["session.claim"]({
          headers: {},
          payload: { agent: "coordinator", runtime: "herdr", harness: "pi", terminal: { id: "test/p8" } },
        }),
      )

      assert.ok(Predicate.isTagged(failed, "HarnessUnavailable"), failed._tag)
      assert.strictEqual(failed.harness, "pi")
      assert.include(failed.message, "pi is not on PATH")
    }),
    { missingBinary: ["pi"] },
  )

  test(
    "a root launch whose typing fails leaves no open execution: the next start runs its first input",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const sql = yield* SqlClient.SqlClient
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)

      const launch = (harnessSession: "new" | "continue") =>
        Effect.flatMap(
          Effect.flatMap(client, (c) => asCli(c, repo)),
          (c) =>
            c["server.session"]["session.launch"]({
              headers: {},
              payload: {
                agent: "coordinator",
                callerEnv: {},
                harness: "agy",
                harnessSession,
                focus: false,
                runtime: "herdr",
              },
            }),
        )

      const held = yield* herdr.hold("run")
      const failing = yield* Effect.forkChild(Effect.flip(launch("new")))
      yield* held.reached
      yield* held.release("failed")
      assert.strictEqual((yield* Fiber.join(failing))._tag, "SessionLaunchFailed")
      yield* launch("continue")
      const id = (yield* sessionStore.lastOpenedRoot(projectId))!.id

      const executions = yield* sql<{ outcome: string | null }>`SELECT outcome FROM execution
        WHERE session_id = ${id} ORDER BY id`

      assert.deepStrictEqual(
        executions.map((e) => e.outcome),
        ["not_started", null],
      )
    }),
  )

  test(
    "Launch passes the project id and VIBEST_SESSION_ID to open and calls rt.present with session and projectId",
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
      assert.strictEqual(lastOpen?.projectId, projectId)
      assert.strictEqual(lastOpen?.env.VIBEST_SESSION_ID, opened.sessionId)

      const presents = yield* herdr.callsTo("present")
      const matched = presents.find((call) => call.info.session === opened.sessionId)
      assert.isDefined(matched)
      assert.strictEqual(matched?.info.projectId, projectId)
    }),
  )

  test(
    "S90: session.launch names the new session and puts the person's files with its first prompt, or alone",
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const fs = yield* FileSystem.FileSystem
      const repo = yield* makeRepository
      const raw = yield* client
      const c = yield* asCli(raw, repo)
      const files = [{ name: "photo.jpg", content: new Uint8Array([1, 2, 3]) }]
      const place = { agent: "general", harness: "pi", focus: false, runtime: "herdr", callerEnv: {} }

      const launched = (given: { readonly title?: string; readonly prompt?: string }) =>
        Effect.gen(function* () {
          const { sessionId } = yield* c["server.session"]["session.launch"]({
            headers: {},
            payload: { ...place, ...given, files },
          })

          const { session } = yield* c["server.session"]["session.get"]({ params: { sessionId } })

          const [first] = yield* sql<{ text: string }>`SELECT text FROM inbox
            WHERE recipient_session_id = ${sessionId}`

          const [, words, photo] = /^([^]*?)<attachment>(\/.*\/files\/1\/photo\.jpg)<\/attachment>$/.exec(first!.text)!
          assert.deepStrictEqual(yield* fs.readFile(photo!), files[0]!.content)

          return { title: session.title, words }
        })

      assert.deepStrictEqual(yield* launched({ title: "Login page", prompt: "What is wrong here?" }), {
        title: "Login page",
        words: "What is wrong here?\n\n",
      })
      assert.strictEqual((yield* launched({})).words, "")

      const agent = yield* asEntry(raw, repo)

      const refused = yield* Effect.flip(
        agent["server.session"]["session.launch"]({ headers: {}, payload: { ...place, files } }),
      )

      assert.strictEqual(refused._tag, "Forbidden")
    }),
  )

  test(
    "Launch with an exited child sessionId opens in the child worktree with the child system prompt",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const raw = yield* client
      const spawner = yield* asEntry(raw, repo)

      const ran = yield* spawner["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      const childId = SessionId.make(ran.sessionId)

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
      const promptText = promptFlagIndex === -1 ? undefined : lastRun!.argv[promptFlagIndex + 1]
      assert.isDefined(promptText)
      assert.notInclude(promptText, "do not edit files here")
    }),
  )

  test(
    "Claim of an exited child answers the child worktree as the directory to run in; an ambiguous prefix names its matches; another project's id names that project",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const other = yield* makeRepository
      const raw = yield* client
      const spawner = yield* asEntry(raw, repo)
      yield* asEntry(raw, other)

      const ran = yield* spawner["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      const childId = SessionId.make(ran.sessionId)

      yield* until(sessionStore.getSession(childId), (row) => (row?.process?.placedAt ?? null) !== null)
      const childWorktree = (yield* sessionStore.sessionDirectory(childId))!
      assert.notStrictEqual(childWorktree, repo)
      yield* sessionStore.endProcess(childId, "exited")

      const c = yield* asCli(raw, repo)

      const claim = (sessionId: string) =>
        c["server.session"]["session.claim"]({
          headers: {},
          payload: { sessionId, runtime: "herdr", terminal: { id: "test/p9" } },
        })

      const claimed = yield* claim(childId.slice(0, -3))
      assert.strictEqual(claimed.sessionId, childId)
      assert.strictEqual(claimed.directory, childWorktree)

      const rootId = (yield* sessionStore.lastOpenedRoot(yield* projectOf(repo)))!.id
      let shared = 0

      while (childId[shared] === rootId[shared]) shared += 1

      const prefix = childId.slice(0, shared)
      const ambiguous = yield* Effect.flip(claim(prefix))
      assert.include(ambiguous.message, `${prefix} matches more than one session (`)
      assert.include(ambiguous.message, childId)
      assert.include(ambiguous.message, rootId)

      const otherRoot = (yield* sessionStore.lastOpenedRoot(yield* projectOf(other)))!.id
      const foreign = yield* Effect.flip(claim(otherRoot))
      assert.include(foreign.message, `${otherRoot} belongs to the project in ${(yield* projectRoot(other)).root}`)
    }),
  )

  test(
    "Launch refuses a running root session without move, and moves it when harnessSession move is passed",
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
            sessionId: first.sessionId,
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
          harnessSession: "move",
          agent: "coordinator",
          harness: "pi",
          focus: false,
          runtime: "herdr",
          callerEnv: {},
        },
      })

      assert.strictEqual(moved.sessionId, first.sessionId)
      assert.notStrictEqual(moved.terminal.id, first.terminal.id)

      const herdr = yield* FakeRuntime
      yield* herdr.seedAgent(moved.terminal["id"]!)

      const wrongAgent = yield* Effect.flip(
        c["server.session"]["session.attach"]({
          headers: {},
          payload: {
            callerEnv: {},
            runtime: "herdr",
            harnessSession: "continue",
            agent: "general",
          },
        }),
      )

      assert.strictEqual(wrongAgent._tag, "SessionLaunchFailed")

      if (Predicate.isTagged(wrongAgent, "SessionLaunchFailed")) {
        assert.include(
          wrongAgent.message,
          "this session runs as coordinator; run vibest --agent general to start a new session as general",
        )
      }
    }),
  )

  test(
    "session.launch and session.claim with no harness fail SessionLaunchFailed, no harness was chosen, and open nothing",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const c = yield* asCli(yield* client, repo)

      const launched = yield* Effect.flip(
        c["server.session"]["session.launch"]({
          headers: {},
          payload: { callerEnv: {}, harnessSession: "new", focus: false, runtime: "herdr" },
        }),
      )

      const claimed = yield* Effect.flip(
        c["server.session"]["session.claim"]({
          headers: {},
          payload: { harnessSession: "new", runtime: "herdr", terminal: { id: "test/p1" } },
        }),
      )

      for (const failed of [launched, claimed]) {
        assert.ok(Predicate.isTagged(failed, "SessionLaunchFailed"), failed._tag)
        assert.match(failed.message, /^no harness was chosen: /)
        assert.include(failed.message, "--harness")
        assert.include(failed.message, "vibest config set defaultVibestHarness <harness>")
      }

      assert.isUndefined((yield* sessionStore.lastOpenedRoot(yield* projectOf(repo)))?.id)
      assert.deepStrictEqual(yield* herdr.callsTo("open"), [])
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

  test(
    "session.attach with no detected runtime is NoRuntime",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const c = yield* asCli(yield* client, repo)

      const failed = yield* Effect.flip(
        c["server.session"]["session.attach"]({
          headers: {},
          payload: { callerEnv: {} },
        }),
      )

      assert.strictEqual(failed._tag, "NoRuntime")

      if (Predicate.isTagged(failed, "NoRuntime")) assert.match(failed.message, /no runtime was detected/)
    }),
  )
})
