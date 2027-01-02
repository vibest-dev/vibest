import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { runtimeNode, sessionLayer } from "@vibest/cli/fakes/session"
import { runInput, runWorking, test } from "@vibest/cli/fakes/sessions-helpers"
import { executionStateOf, harnessIdOf, terminalOf } from "@vibest/core/database/rows"
import { database, session } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { pathsLayer } from "@vibest/core/fakes/files"
import { AGY, CLAUDE, GROK, harnessesLayer, PI, PULLING_CLAUDE } from "@vibest/core/fakes/harnesses"
import { until, untilVirtual } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { memoryBus, memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Harness } from "@vibest/core/harness"
import { Harnesses } from "@vibest/core/harness/registry"
import { Inbox } from "@vibest/core/inbox"
import { InboxStore } from "@vibest/core/inbox/store"
import { Session } from "@vibest/core/session"
import { SessionLaunch } from "@vibest/core/session/entry"
import { Launcher } from "@vibest/core/session/launcher"
import { unwrapped } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Environment } from "@vibest/schema/environment"
import { EmbeddedAssets, Layout } from "@vibest/schema/layout"
import { Project } from "@vibest/schema/project"
import { Clock, ConfigProvider, Effect, Fiber, Layer, Path } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const insertTopLevel = (projectId: string, name: string, cwd: string) =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const id = yield* sessionStore.newSessionId

    yield* sessionStore.insertSession(
      session(id, { name, terminal: null, createdAt: Date.now(), lastActiveAt: Date.now() }),
      Project.Id.make(projectId),
      { cwd },
    )

    return (yield* sessionStore.getSession(id))!
  })

const openStarted = (...args: Parameters<Launcher.Interface["openTerminal"]>) =>
  Effect.gen(function* () {
    yield* (yield* SessionStore.Service).startProcess(args[2].id, { harness: "pi", runtime: "herdr" })

    return yield* (yield* Launcher.Service).openTerminal(...args)
  })

describe.concurrent("Launcher project near-terminal", () => {
  it.effect(
    "lastProjectTerminal prefers live over ended, stays in its project and runtime, and excludes remote peer sessions",
    () =>
      Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        const repo = "/work/app"
        const projectId = yield* projectOf(repo)
        const otherProject = yield* projectOf("/work/other")
        assert.isUndefined(yield* sessionStore.lastProjectTerminal(projectId, "rex"))

        const liveId = yield* sessionStore.newSessionId
        yield* sessionStore.insertSession(
          session(liveId, {
            name: "live",
            runtime: "rex",
            terminal: { session: "session:live", block: "block:1" },
            startedAt: 100,
            createdAt: 100,
            lastActiveAt: 100,
          }),
          projectId,
          { cwd: repo },
        )

        const endedId = yield* sessionStore.newSessionId
        yield* sessionStore.insertSession(
          session(endedId, {
            name: "ended",
            runtime: "rex",
            terminal: { session: "session:ended", block: "block:2" },
            startedAt: 200,
            exitedAt: 250,
            createdAt: 200,
            lastActiveAt: 250,
          }),
          projectId,
          { cwd: repo },
        )

        const remoteId = yield* sessionStore.newSessionId
        yield* sessionStore.insertSession(
          session(remoteId, {
            name: "remote",
            runtime: "rex",
            terminal: { session: "session:remote", block: "block:3" },
            startedAt: 300,
            createdAt: 300,
            lastActiveAt: 300,
          }),
          projectId,
          {
            cwd: repo,
            origin: {
              environmentId: Environment.Id.make("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
              projectId: "remote-proj",
            },
          },
        )

        const elsewhereId = yield* sessionStore.newSessionId
        yield* sessionStore.insertSession(
          session(elsewhereId, {
            name: "elsewhere",
            runtime: "rex",
            terminal: { session: "session:elsewhere", block: "block:4" },
            startedAt: 400,
            createdAt: 400,
            lastActiveAt: 400,
          }),
          otherProject,
          { cwd: "/work/other" },
        )

        assert.deepStrictEqual(yield* sessionStore.lastProjectTerminal(projectId, "rex"), {
          session: "session:live",
          block: "block:1",
        })
        assert.isUndefined(yield* sessionStore.lastProjectTerminal(projectId, "herdr"))

        yield* sessionStore.endProcess(liveId, "exited")

        assert.deepStrictEqual(yield* sessionStore.lastProjectTerminal(projectId, "rex"), {
          session: "session:ended",
          block: "block:2",
        })
      }).pipe(Effect.provide(database(memorySqlOnly))),
  )

  test(
    "reuses the project's last terminal for top-level sessions while live and after exit, and isolates projects",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const fake = yield* FakeRuntime
      const repoA = yield* makeRepository
      const repoB = yield* makeRepository
      const projectA = yield* projectOf(repoA)
      const projectB = yield* projectOf(repoB)

      const s1 = yield* insertTopLevel(projectA, "first", repoA)

      const t1 = yield* openStarted(fake.runtime, undefined, s1, {
        directory: repoA,
        cwd: repoA,
        launch: () => ({ argv: [], env: {} }),
      })

      const opensAfter1 = yield* fake.callsTo("open")
      assert.isUndefined(opensAfter1.at(-1)?.near)
      assert.strictEqual(opensAfter1.at(-1)?.label, "first")

      const s2 = yield* insertTopLevel(projectA, "second", repoA)
      yield* openStarted(fake.runtime, undefined, s2, {
        directory: repoA,
        cwd: repoA,
        launch: () => ({ argv: [], env: {} }),
      })

      const opensAfter2 = yield* fake.callsTo("open")
      assert.strictEqual(opensAfter2.at(-1)?.near, t1.id)
      assert.isUndefined(opensAfter2.at(-1)?.parent)

      yield* sessionStore.endProcess(s1.id, "exited")
      yield* sessionStore.endProcess(s2.id, "exited")

      const s3 = yield* insertTopLevel(projectA, "third", repoA)
      yield* openStarted(fake.runtime, undefined, s3, {
        directory: repoA,
        cwd: repoA,
        launch: () => ({ argv: [], env: {} }),
      })

      const opensAfter3 = yield* fake.callsTo("open")
      assert.isDefined(opensAfter3.at(-1)?.near)
      assert.notStrictEqual(opensAfter3.at(-1)?.near, "")

      const sB = yield* insertTopLevel(projectB, "other-project", repoB)
      yield* openStarted(fake.runtime, undefined, sB, {
        directory: repoB,
        cwd: repoB,
        launch: () => ({ argv: [], env: {} }),
      })

      const opensAfterB = yield* fake.callsTo("open")
      assert.isUndefined(opensAfterB.at(-1)?.near)
    }),
  )

  test(
    "explicit target wins over lastProjectTerminal",
    Effect.gen(function* () {
      const fake = yield* FakeRuntime
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)

      const s1 = yield* insertTopLevel(projectId, "first", repo)
      yield* openStarted(fake.runtime, undefined, s1, {
        directory: repo,
        cwd: repo,
        launch: () => ({ argv: [], env: {} }),
      })

      const s2 = yield* insertTopLevel(projectId, "targeted", repo)
      yield* openStarted(fake.runtime, "other-session", s2, {
        directory: repo,
        cwd: repo,
        launch: () => ({ argv: [], env: {} }),
      })

      const lastOpen = (yield* fake.callsTo("open")).at(-1)
      assert.isUndefined(lastOpen?.near)
      assert.strictEqual(lastOpen?.label, "targeted")
      assert.strictEqual(lastOpen?.target, "other-session")
    }),
  )

  test(
    "SessionLaunch.launch starts the harness with the PATH Harness found its binary on, in a terminal with oh-my-zsh's update question switched off",
    Effect.gen(function* () {
      const entry = yield* SessionLaunch.Service
      const fake = yield* FakeRuntime
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)

      yield* entry.launch({
        projectId,
        root: repo,
        sessionId: undefined,
        harnessSession: "new",
        harness: "pi",
        provider: undefined,
        model: undefined,
        focus: false,
        runtime: "herdr",
        agent: "coordinator",
      })

      const started = (yield* fake.callsTo("run")).at(-1)
      assert.include(started?.argv ?? [], "pi")
      const path = yield* (yield* Harness.Service).path
      assert.include(started?.env ?? [], `PATH=${path}`)
      const [opened] = yield* fake.callsTo("open")
      assert.strictEqual(opened?.env.PATH, path)
      assert.strictEqual(opened?.env.DISABLE_AUTO_UPDATE, "true")
    }),
  )

  test(
    "SessionLaunch.launch of a new session on a harness that cannot start fails with that harness's status, before any terminal opens",
    Effect.gen(function* () {
      const entry = yield* SessionLaunch.Service
      const fake = yield* FakeRuntime
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)

      const error = yield* Effect.flip(
        entry.launch({
          projectId,
          root: repo,
          sessionId: undefined,
          harnessSession: "new",
          harness: "claude",
          provider: undefined,
          model: undefined,
          focus: false,
          runtime: "herdr",
          agent: "coordinator",
        }),
      )

      assert.include(error.message, "claude 1.0.0 is too old")
      assert.lengthOf(yield* fake.callsTo("open"), 0)
    }),
    { versions: { claude: "1.0.0" }, harnesses: [PI, { ...CLAUDE, version: { min: "2.0.0" } }, AGY, GROK] },
  )

  const installed = { claude: "2.0.0" }

  test(
    "SessionLaunch.launch of a stored session on a harness that is too old fails before the session is moved or a terminal opens",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const entry = yield* SessionLaunch.Service
      const fake = yield* FakeRuntime
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)

      const launchInput: Parameters<SessionLaunch.Interface["launch"]>[0] = {
        projectId,
        root: repo,
        sessionId: undefined,
        harnessSession: "new",
        harness: "claude",
        provider: undefined,
        model: undefined,
        focus: false,
        runtime: "herdr",
        agent: "coordinator",
      }

      yield* entry.launch(launchInput)
      const opened = yield* fake.callsTo("open")
      const before = yield* sessionStore.lastOpenedRoot(projectId)

      installed.claude = "1.0.0"
      const error = yield* Effect.flip(entry.launch({ ...launchInput, harness: undefined, harnessSession: "move" }))

      assert.include(error.message, "claude 1.0.0 is too old")
      assert.deepStrictEqual(yield* fake.callsTo("open"), opened)
      assert.deepStrictEqual(yield* sessionStore.lastOpenedRoot(projectId), before)
    }),
    { versions: installed, harnesses: [PI, { ...CLAUDE, version: { min: "2.0.0" } }, AGY, GROK] },
  )

  test(
    "SessionLaunch.launch reuses lastProjectTerminal when target is omitted and respects explicit target",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const entry = yield* SessionLaunch.Service
      const fake = yield* FakeRuntime
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)

      const launchInput: Parameters<SessionLaunch.Interface["launch"]>[0] = {
        projectId,
        root: repo,
        sessionId: undefined,
        harnessSession: "continue",
        harness: "pi",
        provider: undefined,
        model: undefined,
        focus: false,
        runtime: "herdr",
        agent: "coordinator",
      }

      const first = yield* entry.launch({ ...launchInput, harnessSession: "new" })

      const entryRow = (yield* sessionStore.lastOpenedRoot(projectId))!
      assert.strictEqual(entryRow.title, `Vibest/${path.basename(repo)}`)
      assert.strictEqual((yield* fake.callsTo("open")).at(-1)?.label, entryRow.title)
      yield* sessionStore.endProcess(entryRow.id, "exited")

      yield* entry.launch(launchInput)

      const secondOpen = (yield* fake.callsTo("open")).at(-1)
      assert.strictEqual(secondOpen?.near, first.terminal["id"])
      assert.isUndefined(secondOpen?.parent)

      const secondEntryRow = (yield* sessionStore.lastOpenedRoot(projectId))!
      yield* sessionStore.endProcess(secondEntryRow.id, "exited")

      yield* entry.launch({ ...launchInput, runtimeTarget: "explicit-session" })

      const thirdOpen = (yield* fake.callsTo("open")).at(-1)
      assert.isUndefined(thirdOpen?.near)
      assert.isUndefined(thirdOpen?.parent)
      assert.strictEqual(thirdOpen?.target, "explicit-session")
    }),
  )

  test(
    "SessionLaunch.launch names a new session after the first words of its task and keeps the name of a reopened one",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const entry = yield* SessionLaunch.Service
      const fake = yield* FakeRuntime
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)

      const launchInput: Parameters<SessionLaunch.Interface["launch"]>[0] = {
        projectId,
        root: repo,
        sessionId: undefined,
        harnessSession: "continue",
        harness: "pi",
        provider: undefined,
        model: undefined,
        focus: false,
        runtime: "herdr",
        agent: "coordinator",
      }

      yield* entry.launch({
        ...launchInput,
        harnessSession: "new",
        prompt: "Read the project and tell me what is missing\nStart with the tests",
      })

      const started = (yield* sessionStore.lastOpenedRoot(projectId))!
      assert.strictEqual(started.title, "Read the project and tell me what is")
      assert.strictEqual((yield* fake.callsTo("open")).at(-1)?.label, started.title)
      yield* sessionStore.endProcess(started.id, "exited")

      yield* entry.launch({ ...launchInput, prompt: "Go on" })
      const reopened = (yield* sessionStore.lastOpenedRoot(projectId))!
      assert.deepStrictEqual([reopened.id, reopened.title], [started.id, started.title])
    }),
  )

  test(
    "a root session that changes its harness takes its task, messages and replies along, and only the news back",
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const sessionStore = yield* SessionStore.Service
      const entry = yield* SessionLaunch.Service
      const root = yield* makeRepository
      const projectId = yield* projectOf(root)

      const launchInput: Parameters<SessionLaunch.Interface["launch"]>[0] = {
        projectId,
        root,
        sessionId: undefined,
        harnessSession: "new",
        harness: "pi",
        provider: undefined,
        model: undefined,
        focus: false,
        runtime: "herdr",
        agent: "coordinator",
        prompt: "fix the login page",
      }

      const { sessionId } = yield* entry.launch(launchInput)

      const answered = (harness: string, reply: string) =>
        Effect.gen(function* () {
          yield* TestClock.adjust("1 second")
          yield* sessionStore.endObserved(sessionId, {
            harness,
            status: "completed",
            reply,
            at: yield* Clock.currentTimeMillis,
            needsReady: false,
            failure: undefined,
            limited: false,
            conversation: undefined,
          })
        })

      const moveTo = (harness: string) =>
        entry.launch({ ...launchInput, sessionId, harnessSession: "move", harness, prompt: undefined })

      const given = sql<{ text: string; status: string }>`SELECT text, status FROM inbox
        WHERE recipient_session_id = ${sessionId} AND sender_type = 'vibest' ORDER BY id DESC LIMIT 1`.pipe(
        Effect.map((rows) => ({ text: unwrapped(rows[0]!.text), status: rows[0]!.status })),
      )

      yield* sessionStore.acceptExecution(sessionId, 1)
      yield* sessionStore.noteConversation(sessionId, "conversation-1")
      yield* answered("pi", "the button is fixed")
      yield* sessionStore.startObserved(sessionId, "now the tests", yield* Clock.currentTimeMillis)
      yield* answered("pi", "the tests pass")

      yield* moveTo("pulling-claude")
      const taken = yield* given
      assert.strictEqual(taken.status, "pending")

      for (const part of [
        "handed over to you from pi by the user",
        "First task, recorded from the user:\nfix the login page",
        "reply:\nthe button is fixed",
        "received from the user:\nnow the tests",
        "reply:\nthe tests pass",
      ])
        assert.include(taken.text, part)

      yield* sessionStore.startObserved(sessionId, "and the docs", yield* Clock.currentTimeMillis)
      yield* answered("pulling-claude", "the docs are written")

      yield* moveTo("pi")
      const back = yield* given
      const row = (yield* sessionStore.getSession(sessionId))!
      assert.strictEqual(back.status, "delivered")
      assert.strictEqual(row.process?.harnessSessionId, "conversation-1")
      assert.include(back.text, "handed back to you from pulling-claude by the user")
      assert.include(back.text, "received from the user:\nand the docs")
      assert.include(back.text, "reply:\nthe docs are written")
      assert.notInclude(back.text, "the tests pass")
    }),
    { harnesses: [PI, PULLING_CLAUDE] },
  )

  const workingPi = Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const entry = yield* SessionLaunch.Service
    const root = yield* makeRepository

    const input: Parameters<SessionLaunch.Interface["launch"]>[0] = {
      projectId: yield* projectOf(root),
      root,
      sessionId: undefined,
      harnessSession: "new",
      harness: "pi",
      provider: undefined,
      model: undefined,
      focus: false,
      runtime: "herdr",
      agent: "coordinator",
      prompt: "fix the login page",
    }

    const { sessionId } = yield* entry.launch(input)
    yield* sessionStore.acceptExecution(sessionId, 1)
    yield* sessionStore.noteConversation(sessionId, "conversation-1")

    const ends = (harness: string, reply: string) =>
      Effect.gen(function* () {
        yield* TestClock.adjust("1 second")
        yield* sessionStore.endObserved(sessionId, {
          harness,
          status: "completed",
          reply,
          at: yield* Clock.currentTimeMillis,
          needsReady: false,
          failure: undefined,
          limited: false,
          conversation: undefined,
        })
      })

    const moveTo = (harness: string) =>
      entry.launch({ ...input, sessionId, harnessSession: "move", harness, prompt: undefined })

    return { sessionStore, sessionId, ends, moveTo }
  })

  test(
    "whoever asked for a move goes away while the old program stops: the new one still starts in its own terminal",
    Effect.gen(function* () {
      const runtime = yield* FakeRuntime
      const { sessionStore, sessionId, moveTo } = yield* workingPi
      const old = String(terminalOf((yield* sessionStore.getSession(sessionId))!)!.target.id)
      const stopping = yield* runtime.hold("close", old)
      const moving = yield* Effect.forkChild(moveTo("pulling-claude"))
      yield* stopping.reached
      moving.interruptUnsafe()
      yield* stopping.release()
      yield* Fiber.await(moving)

      const row = (yield* sessionStore.getSession(sessionId))!
      const ran = (yield* runtime.callsTo("run")).at(-1)
      assert.strictEqual(harnessIdOf(row), "pulling-claude")
      assert.strictEqual(ran?.terminal, terminalOf(row)?.target.id)
      assert.notStrictEqual(ran?.terminal, old)
      assert.deepStrictEqual(yield* runtime.callsTo("close"), [{ terminal: old }])
    }),
    { harnesses: [PI, PULLING_CLAUDE] },
  )

  test(
    "a move given up before the old program is stopped leaves it running",
    Effect.gen(function* () {
      const runtime = yield* FakeRuntime
      const { sessionStore, sessionId, moveTo } = yield* workingPi
      const before = (yield* sessionStore.getSession(sessionId))!
      const looking = yield* runtime.hold("state")
      const moving = yield* Effect.forkChild(moveTo("pulling-claude"))
      yield* looking.reached
      yield* Fiber.interrupt(moving)

      assert.deepStrictEqual((yield* sessionStore.getSession(sessionId))!.process, before.process)
      assert.deepStrictEqual(yield* runtime.callsTo("close"), [])
    }),
    { harnesses: [PI, PULLING_CLAUDE] },
  )

  test(
    "a root session moved in the middle of a turn to a harness that pulls: it takes the record, ends its turn and takes the next message",
    Effect.gen(function* () {
      const { sessionStore, sessionId, ends, moveTo } = yield* workingPi
      const inbox = yield* Inbox.Service
      const inboxStore = yield* InboxStore.Service
      yield* moveTo("pulling-claude")

      const takes = Effect.gen(function* () {
        const taken = yield* inbox.take(sessionId, undefined)
        assert.isDefined(taken)
        yield* sessionStore.acceptClaim(sessionId, taken!.messageIds)

        return taken!.content
      })

      const record = yield* takes
      assert.include(record, "Its execution in progress was interrupted by the handoff.")
      assert.include(record, "fix the login page")
      yield* ends("pulling-claude", "the page is fixed")
      assert.isUndefined(yield* sessionStore.openExecution(sessionId))
      yield* inboxStore.sendOnce(sessionId, "now the tests", { type: "user" })
      assert.include(yield* takes, "now the tests")
    }),
    { harnesses: [PI, PULLING_CLAUDE] },
  )

  test(
    "a root session moved in the middle of a turn to a harness vibest types into: its first message is its turn, and the next one is typed after it",
    Effect.gen(function* () {
      const { sessionStore, sessionId, ends, moveTo } = yield* workingPi
      const herdr = yield* FakeRuntime
      yield* moveTo("grok")
      const execution = yield* sessionStore.openExecution(sessionId)
      assert.strictEqual(execution, 2)
      yield* sessionStore.acceptExecution(sessionId, execution!)
      yield* herdr.endExecution(sessionId)
      yield* ends("grok", "the page is fixed")
      assert.isUndefined(yield* sessionStore.openExecution(sessionId))
      yield* (yield* Session.Service).send(sessionId, "now the tests")
      yield* untilVirtual(herdr.callsTo("send"), (calls) =>
        calls.some((call) => call.text?.includes("now the tests") === true),
      )
    }),
    { harnesses: [PI, GROK] },
  )

  test(
    "a harness that was only opened again before the move does not get back what its conversation already has",
    Effect.gen(function* () {
      const { sessionStore, sessionId, ends, moveTo } = yield* workingPi
      yield* ends("pi", "the button is fixed")
      yield* moveTo("pi")
      yield* moveTo("claude")
      yield* sessionStore.startObserved(sessionId, "and the docs", yield* Clock.currentTimeMillis)
      yield* ends("claude", "the docs are written")

      const earlier = yield* sessionStore.conversationOf(sessionId, "pi", null)
      assert.deepStrictEqual(earlier, { conversation: "conversation-1", lastExecution: 1 })
    }),
    { harnesses: [PI, CLAUDE] },
  )

  test(
    "SessionLaunch.launch on resume keeps the stored harness, provider and model unless the group is overridden",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const entry = yield* SessionLaunch.Service
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)

      const launchInput: Parameters<SessionLaunch.Interface["launch"]>[0] = {
        projectId,
        root: repo,
        sessionId: undefined,
        harnessSession: "continue",
        harness: undefined,
        provider: undefined,
        model: undefined,
        focus: false,
        runtime: "herdr",
        agent: "coordinator",
      }

      const relaunch = (choice: Partial<typeof launchInput>) =>
        Effect.gen(function* () {
          yield* entry.launch({ ...launchInput, ...choice })
          const row = (yield* sessionStore.lastOpenedRoot(projectId))!
          yield* sessionStore.endProcess(row.id, "exited")

          return { harness: row.process?.harness, provider: row.process?.provider, model: row.process?.model }
        })

      assert.deepStrictEqual(yield* relaunch({ harnessSession: "new", harness: "pi", provider: "p1", model: "m1" }), {
        harness: "pi",
        provider: "p1",
        model: "m1",
      })
      assert.deepStrictEqual(yield* relaunch({}), { harness: "pi", provider: "p1", model: "m1" })
      assert.deepStrictEqual(yield* relaunch({ harness: "pi" }), { harness: "pi", provider: "p1", model: "m1" })
      assert.deepStrictEqual(yield* relaunch({ model: "m2" }), { harness: "pi", provider: "p1", model: "m2" })
      assert.deepStrictEqual(yield* relaunch({ provider: "p2" }), { harness: "pi", provider: "p2", model: null })
      assert.deepStrictEqual(yield* relaunch({ harness: "claude" }), { harness: "claude", provider: null, model: null })
    }),
  )

  test(
    "child session passes creator terminal as parent and near, while top-level sessions pass no parent",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const fake = yield* FakeRuntime
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)

      const creator = yield* insertTopLevel(projectId, "creator", repo)

      const creatorTerminal = yield* openStarted(fake.runtime, undefined, creator, {
        directory: repo,
        cwd: repo,
        launch: () => ({ argv: [], env: {} }),
      })

      const childId = yield* sessionStore.newSessionId
      yield* sessionStore.insertSession(
        session(childId, { name: "child", terminal: null, createdAt: Date.now(), lastActiveAt: Date.now() }),
        projectId,
        { cwd: repo, parentSessionId: creator.id },
      )
      const child = (yield* sessionStore.getSession(childId))!

      yield* openStarted(fake.runtime, undefined, child, {
        directory: repo,
        cwd: repo,
        launch: () => ({ argv: [], env: {} }),
      })

      const childOpen = (yield* fake.callsTo("open")).at(-1)
      assert.strictEqual(childOpen?.parent, creatorTerminal.id)
      assert.strictEqual(childOpen?.near, creatorTerminal.id)
    }),
  )

  test(
    "an agent's terminal opens with the PATH Harness found its binary on and oh-my-zsh's update question switched off",
    Effect.gen(function* () {
      yield* runWorking(yield* makeRepository)
      const [opened] = yield* (yield* FakeRuntime).callsTo("open")
      assert.strictEqual(opened?.env.PATH, yield* (yield* Harness.Service).path)
      assert.strictEqual(opened?.env.DISABLE_AUTO_UPDATE, "true")
    }),
  )

  test(
    "an agent's terminal opens with the PATH its run was given",
    Effect.gen(function* () {
      const fake = yield* FakeRuntime
      yield* fake.seedAgent("test/coord")
      yield* (yield* Session.Service).run({
        ...(yield* runInput(yield* makeRepository)),
        env: { PATH: "/theirs:/bin" },
      })
      const [opened] = yield* until(fake.callsTo("open"), (calls) => calls.length > 0)
      assert.strictEqual(opened?.env.PATH, "/theirs:/bin")
    }),
  )

  it.effect("a start does not wait for a login shell that never answers, though another harness is too old", () => {
    const definitions = [
      { ...PI, models: { args: () => ["models"], answer: () => [{ model: "fake-model", default: true }] } },
      { ...AGY, version: { min: "2.0.0" } },
    ]

    const spawner = FakeSpawner.make((call) =>
      call.command === "/bin/zsh" ? Effect.never : Effect.succeed({ stdout: "1.0.0\n" }),
    )

    const files = new Map(["/bin/pi", "/bin/agy", "/shipped/pi", "/shipped/agy"].map((file) => [file, 0]))

    const installed = Harness.layer.pipe(
      Layer.provide(memoryBus),
      Layer.provide(harnessesLayer(definitions)),
      Layer.provide(Layer.effect(Layout, Layout.make("/home/vibest"))),
      Layer.provide(Layer.succeed(EmbeddedAssets, () => ({ harnesses: "/shipped" }))),
      Layer.provide(Layer.mergeAll(spawner.layer, pathsLayer(files), Path.layer)),
      Layer.provide(
        ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home", PATH: "/bin", SHELL: "/bin/zsh" })),
      ),
    )

    return Effect.gen(function* () {
      const fake = yield* FakeRuntime
      yield* fake.seedAgent("test/coord")
      const repo = yield* makeRepository
      yield* (yield* Session.Service).run(yield* runInput(repo))
      yield* until(fake.callsTo("open"), (calls) => calls.length === 1)

      yield* (yield* SessionLaunch.Service).launch({
        projectId: yield* projectOf(repo),
        root: repo,
        sessionId: undefined,
        harnessSession: "new",
        harness: "pi",
        provider: undefined,
        model: undefined,
        focus: false,
        runtime: "herdr",
        agent: "coordinator",
      })
      assert.strictEqual((yield* fake.callsTo("open")).length, 2)
    }).pipe(
      Effect.provide(
        sessionLayer([
          runtimeNode.replace(FakeRuntime.layer({})),
          Harnesses.node.replace(harnessesLayer(definitions)),
          Harness.node.replace(installed),
        ]),
      ),
    )
  })
})

const READY_BOX = Effect.succeed(() => Effect.succeed(true))
const NEVER_READY = Effect.succeed(() => Effect.succeed(false))
const KIMI_LIKE = { ...AGY, id: "kimi", binary: "kimi", promptArgs: [] }

const rootStart = (harness: string) =>
  Effect.gen(function* () {
    const repo = yield* makeRepository

    return yield* (yield* SessionLaunch.Service).launch({
      projectId: yield* projectOf(repo),
      root: repo,
      sessionId: undefined,
      harnessSession: "new",
      harness,
      provider: undefined,
      model: undefined,
      focus: false,
      runtime: "herdr",
      agent: "coordinator",
      prompt: "THE TASK",
    })
  })

describe.concurrent("a root start with a task, on a harness that takes its first message typed", () => {
  test(
    "a harness with no argument for a prompt: the task stays out of argv and is typed once",
    Effect.gen(function* () {
      const fake = yield* FakeRuntime
      yield* rootStart(KIMI_LIKE.id)

      const [run] = yield* fake.callsTo("run")
      assert.notInclude(run!.argv.join("\n"), "THE TASK")

      const typed = Effect.map(fake.callsTo("send"), (calls) =>
        calls.filter((call) => call.text?.includes("THE TASK") === true),
      )

      yield* until(typed, (calls) => calls.length > 0)
      yield* TestClock.adjust("30 seconds")
      assert.lengthOf(yield* typed, 1)
    }),
    { harnesses: [{ ...KIMI_LIKE, takesFirstMessage: READY_BOX }] },
  )

  test(
    "a box that never becomes ready ends the execution as not started",
    Effect.gen(function* () {
      const store = yield* SessionStore.Service
      const { sessionId } = yield* rootStart(KIMI_LIKE.id)

      yield* untilVirtual(
        Effect.map(store.getSession(sessionId), (session) => executionStateOf(session!)),
        (state) => state === "not_started",
      )
    }),
    { harnesses: [{ ...KIMI_LIKE, takesFirstMessage: NEVER_READY }] },
  )

  test(
    "agy takes the task as an argument, so that its trust question stays the person's to answer",
    Effect.gen(function* () {
      const fake = yield* FakeRuntime
      yield* rootStart(AGY.id)

      const [run] = yield* fake.callsTo("run")
      assert.include(run!.argv.join("\n"), "--prompt-interactive")
      assert.include(run!.argv.join("\n"), "THE TASK")
    }),
    { harnesses: [{ ...AGY, takesFirstMessage: NEVER_READY }] },
  )
})
