import fs from "node:fs/promises"
import http from "node:http"

import { assert, describe } from "@effect/vitest"
import { cliHeaders } from "@vibest/client/client"
import { Bus, ProjectChanged, SessionChanged } from "@vibest/core/bus"
import { Project } from "@vibest/core/project"
import { ProjectStore } from "@vibest/core/project/store"
import { SessionStore } from "@vibest/core/session/store"
import type { EventStream } from "@vibest/protocol/event-stream"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { EdgeDirected } from "@vibest/protocol/schemas"
import { Layout } from "@vibest/schema/layout"
import { EventFeed, SUBSCRIBER_BUDGET } from "@vibest/server/event-feed"
import * as Listing from "@vibest/server/listing"
import {
  authed,
  FakeGit,
  FakeRuntime,
  makeRepository,
  projectOf,
  tempDirectory,
  until,
  type TestServices,
} from "@vibest/testkit/fakes"
import { asCli, client, test as rpcTest } from "@vibest/testkit/rpc-helpers"
import { Effect, Fiber, Layer, Queue, type Scope, Stream } from "effect"

const test = <E>(name: string, program: Effect.Effect<void, E, TestServices | Project.Service | Scope.Scope>) =>
  rpcTest(name, program, { sshHosts: { work: "Git.Internal.Example" } })

const withEntry = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const herdr = yield* FakeRuntime
  const repo = yield* makeRepository
  const project = yield* projectOf(repo)
  yield* herdr.addPane("w1:p8", "ws", repo)
  yield* herdr.seedAgent("w1:p8")

  const started = yield* sessionStore.startRoot(
    project,
    "pi",
    false,
    { runtime: "herdr", target: { id: "w1:p8" } },
    { agent: "coordinator", projectDirectory: repo },
  )

  const entryClient = authed(yield* client, sessionHeaders({ sessionId: started.sessionId, projectId: project }))

  return { repo, project, entryId: started.sessionId, entryClient }
})

type WatchEvent = EventStream.Item

type Of<T extends WatchEvent["type"]> = Extract<WatchEvent, { type: T }>

const watching = (repo: string) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<WatchEvent>()
    const c = yield* asCli(yield* client, repo)
    yield* c["server.event"]["event.subscribe"]().pipe(
      Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Queue.offer(events, event)))),
      Effect.forkScoped,
    )

    const next = <A extends WatchEvent>(match: (event: WatchEvent) => event is A) =>
      Effect.gen(function* () {
        for (;;) {
          const event = yield* Queue.take(events)

          if (match(event)) return event
        }
      }).pipe(Effect.timeout("20 seconds"), Effect.orDie)

    return { next, c }
  })

const isSnapshot = (e: WatchEvent): e is Of<"server.connected"> => e.type === "server.connected"

describe("the event stream", () => {
  test(
    "server.connected carries projects and sessions, then each change follows as it commits: subagents name their entry session",
    Effect.gen(function* () {
      const { repo, project, entryId, entryClient } = yield* withEntry
      const { next, c } = yield* watching(repo)
      const snapshot = yield* next(isSnapshot)
      assert.deepStrictEqual(snapshot.data.projects, [
        {
          projectId: project,
          directory: repo,
          status: "idle",
          repositories: [{ path: repo, identity: null }],
          openAttentionCount: 0,
        },
      ])
      assert.deepStrictEqual(
        snapshot.data.sessions.map((s) => [s.sessionId, s.agent, s.parentSessionId]),
        [[entryId, "coordinator", null]],
      )

      const { sessionId: id } = yield* entryClient["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      const ran = yield* next(
        (e): e is Of<"session.updated"> =>
          e.type === "session.updated" && e.data.session.sessionId === id && e.data.session.execution?.outcome === null,
      )

      assert.strictEqual(ran.data.session.parentSessionId, entryId)
      assert.strictEqual(ran.data.session.projectId, project)
      assert.strictEqual(ran.data.session.task, "do it")

      const other = yield* makeRepository

      const opened = yield* authed(yield* client, cliHeaders())["server.project"]["project.add"]({
        payload: { directory: other },
      })

      const seen = yield* next(
        (e): e is Of<"project.updated"> => e.type === "project.updated" && e.data.project.directory === other,
      )

      assert.deepStrictEqual(seen.data.project, {
        projectId: opened.projectId,
        directory: other,
        status: "idle",
        repositories: [{ path: other, identity: null }],
        openAttentionCount: 0,
      })

      yield* c["server.session"]["session.archive"]({ params: { sessionId: id }, payload: {} })

      const archived = yield* next(
        (e): e is Of<"session.archived"> => e.type === "session.archived" && e.data.sessionId === id,
      )

      assert.strictEqual(archived.durable.aggregateId, id)
      yield* next(
        (e): e is Of<"session.removed"> =>
          e.type === "session.removed" && e.data.sessionId === id && e.data.projectId === project,
      )
    }),
  )

  test(
    "an exited-but-unarchived session stays on the stream with exitedAt set until it is archived",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const { repo, project, entryClient } = yield* withEntry
      const { next, c } = yield* watching(repo)
      yield* next(isSnapshot)

      const { sessionId: id } = yield* entryClient["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      yield* next(
        (e): e is Of<"session.updated"> =>
          e.type === "session.updated" && e.data.session.sessionId === id && e.data.session.startedAt !== null,
      )

      yield* sessionStore.endProcess(id, "exited")

      const exited = yield* next(
        (e): e is Of<"session.updated"> =>
          e.type === "session.updated" && e.data.session.sessionId === id && e.data.session.exitedAt !== null,
      )

      assert.isNotNull(exited.data.session.exitedAt)

      const snapshotAfterExit = yield* (yield* watching(repo)).next(isSnapshot)
      assert.isTrue(snapshotAfterExit.data.sessions.some((s) => s.sessionId === id && s.exitedAt !== null))

      yield* c["server.session"]["session.archive"]({ params: { sessionId: id }, payload: {} })
      yield* next(
        (e): e is Of<"session.removed"> =>
          e.type === "session.removed" && e.data.sessionId === id && e.data.projectId === project,
      )
    }),
  )

  test(
    "a project move sends the sessions it moved again, with their new directories",
    Effect.gen(function* () {
      const projectStore = yield* ProjectStore.Service
      const { repo, project, entryId } = yield* withEntry
      const { next } = yield* watching(repo)
      yield* next(isSnapshot)
      const moved = `${yield* tempDirectory("vibest-moved-")}/repo`
      yield* Effect.promise(() => fs.cp(repo, moved, { recursive: true }))
      yield* projectStore.moveProject(project, moved, [])
      yield* next(
        (e): e is Of<"session.updated"> =>
          e.type === "session.updated" && e.data.session.sessionId === entryId && e.data.session.worktree === moved,
      )
    }),
  )

  test(
    "a change committed while a new reader's server.connected is read reaches every reader after it",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const { repo, entryClient } = yield* withEntry

      const { sessionId: id } = yield* entryClient["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "race" },
      })

      yield* until(sessionStore.getSession(id), (row) => (row?.process?.placedAt ?? null) !== null)
      const terminal = (yield* herdr.terminalOf(id))!
      const observer = yield* watching(repo)
      yield* observer.next(isSnapshot)
      const reading = yield* herdr.hold("seen", "w1:p8")
      const { next } = yield* watching(repo)
      yield* reading.reached

      const counted = (e: WatchEvent): e is Of<"session.updated"> =>
        e.type === "session.updated" && e.data.session.sessionId === id && e.data.session.finishedTurns === 1

      yield* herdr.countFinished(terminal["id"]!)
      yield* reading.release()
      yield* next(isSnapshot)
      yield* next(counted)
      yield* observer.next(counted)
    }),
  )

  test(
    "an execution that ends unwatched is done, for the session and its project, until Session.Seen raises the mark to it",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const { repo, project, entryClient } = yield* withEntry
      const { next, c } = yield* watching(repo)
      yield* next(isSnapshot)

      const { sessionId: id } = yield* entryClient["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      const isSession = (status: string, finished: number) => (e: WatchEvent) =>
        e.type === "session.updated" &&
        e.data.session.sessionId === id &&
        e.data.session.status === status &&
        e.data.session.finishedTurns === finished

      yield* next((e): e is WatchEvent => isSession("working", 0)(e))
      const terminal = (yield* herdr.terminalOf(id))!
      yield* herdr.endExecution(id)
      yield* sessionStore.setStatus(id, "idle")

      const isProject = (activity: string) => (e: WatchEvent) =>
        e.type === "project.updated" && e.data.project.projectId === project && e.data.project.status === activity

      yield* next((e): e is WatchEvent => isSession("idle", 0)(e))
      yield* herdr.countFinished(terminal["id"]!)
      yield* next((e): e is WatchEvent => isSession("done", 1)(e))
      yield* next((e): e is WatchEvent => isProject("done")(e))

      yield* c["server.session"]["session.seen"]({ params: { sessionId: id }, payload: { finishedTurns: 2 } })
      yield* c["server.session"]["session.seen"]({ params: { sessionId: id }, payload: { finishedTurns: 0 } })
      assert.deepStrictEqual(yield* herdr.runtime.seen!(terminal), { finishedTurns: 1, seenTurn: 0 })
      yield* c["server.session"]["session.seen"]({ params: { sessionId: id }, payload: { finishedTurns: 1 } })
      yield* next((e): e is WatchEvent => isSession("idle", 1)(e))
      yield* next((e): e is WatchEvent => isProject("idle")(e))
      assert.deepStrictEqual(yield* herdr.runtime.seen!(terminal), { finishedTurns: 1, seenTurn: 1 })
      assert.strictEqual(
        (yield* Effect.flip(
          entryClient["server.session"]["session.seen"]({ params: { sessionId: id }, payload: { finishedTurns: 1 } }),
        ))._tag,
        "Forbidden",
        "only the user marks what they saw",
      )
    }),
  )

  test(
    "overlapping Session.Seen calls on one terminal run one after another, so the mark ends at the higher finished count",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { repo, entryClient } = yield* withEntry
      const { next, c } = yield* watching(repo)
      yield* next(isSnapshot)

      const { sessionId: id } = yield* entryClient["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      yield* next(
        (e): e is WatchEvent =>
          e.type === "session.updated" && e.data.session.sessionId === id && e.data.session.status === "working",
      )
      const terminal = (yield* herdr.terminalOf(id))!
      yield* Effect.repeat(herdr.countFinished(terminal["id"]!), { times: 5 })
      const held = yield* herdr.hold("see", terminal["id"]!)

      const five = yield* c["server.session"]
        ["session.seen"]({ params: { sessionId: id }, payload: { finishedTurns: 5 } })
        .pipe(Effect.forkScoped)

      yield* held.reached

      const six = yield* c["server.session"]
        ["session.seen"]({ params: { sessionId: id }, payload: { finishedTurns: 6 } })
        .pipe(Effect.forkScoped)

      yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 200)))
      yield* held.release()
      yield* Fiber.join(five)
      yield* Fiber.join(six)
      assert.deepStrictEqual(yield* herdr.runtime.seen!(terminal), { finishedTurns: 6, seenTurn: 6 })
    }),
  )

  test(
    "two watchers share one change: its session row is read once",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const { repo, entryId } = yield* withEntry
      const first = yield* watching(repo)
      const second = yield* watching(repo)
      yield* first.next(isSnapshot)
      yield* second.next(isSnapshot)
      const briefs = sessionStore.sessionBriefs
      let reads = 0
      Object.assign(sessionStore, {
        sessionBriefs: (ids: Parameters<typeof briefs>[0]) => {
          reads++

          return briefs(ids)
        },
      })

      const inStatus = (status: string) => (e: WatchEvent) =>
        e.type === "session.updated" && e.data.session.sessionId === entryId && e.data.session.status === status

      yield* sessionStore.setStatus(entryId, "working")
      yield* first.next((e): e is WatchEvent => inStatus("working")(e))
      yield* second.next((e): e is WatchEvent => inStatus("working")(e))
      reads = 0
      yield* sessionStore.setStatus(entryId, "idle")
      yield* first.next((e): e is WatchEvent => inStatus("idle")(e))
      yield* second.next((e): e is WatchEvent => inStatus("idle")(e))
      assert.strictEqual(reads, 1)
    }),
  )

  test(
    "a change that cannot be read ends the watchers it was for with an error; the feed serves later watchers",
    Effect.gen(function* () {
      const projectStore = yield* ProjectStore.Service
      const bus = yield* Bus.Service
      const { project } = yield* withEntry
      const feed = yield* EventFeed.Service
      const before = yield* feed.subscribe({ user: false, machines: [] })
      const read = projectStore.watchProjects
      let failing = true
      Object.assign(projectStore, {
        watchProjects: (id?: string) => (failing ? Effect.die("unreadable") : read(id)),
      })
      yield* bus.publish(ProjectChanged, { projectId: project })
      const ended = yield* Effect.flip(Stream.runDrain(before))
      assert.strictEqual(ended._tag, "EventDeliveryFailed")
      assert.strictEqual(ended.reason, "unreadable")
      failing = false
      const after = yield* feed.subscribe({ user: false, machines: [] })
      const next = yield* Effect.forkScoped(Stream.runCollect(Stream.take(after, 2)))
      yield* bus.publish(ProjectChanged, { projectId: project })
      const [snapshot, event] = yield* Fiber.join(next)
      assert.include(snapshot, '"type":"server.connected"')
      assert.include(event, '"type":"project.updated"')
    }).pipe(Effect.provide(EventFeed.layer.pipe(Layer.provide(Listing.layer)))),
  )

  test(
    "an issue change arrives as an issue.updated row; the stored issue fact stays internal",
    Effect.gen(function* () {
      const { repo, project, entryClient } = yield* withEntry
      const { next } = yield* watching(repo)
      yield* next(isSnapshot)

      const created = yield* entryClient["server.issue"]["issue.create"]({
        headers: {},
        payload: { title: "seen on the stream" },
      })

      const row = yield* next(
        (e): e is Of<"issue.updated"> =>
          e.type.startsWith("project.issue.") ||
          (e.type === "issue.updated" && e.data.issue.title === "seen on the stream"),
      )

      assert.strictEqual(row.type, "issue.updated")
      assert.strictEqual(row.data.issue.issueId, created.issueId)
      assert.strictEqual(row.data.issue.projectId, project)
    }),
  )

  test(
    "the event stream is the user's: an entry session is refused",
    Effect.gen(function* () {
      const { entryClient } = yield* withEntry

      const refused = yield* Effect.flip(
        entryClient["server.event"]["event.subscribe"]().pipe(Effect.flatMap(Stream.runDrain)),
      )

      assert.strictEqual(refused._tag, "Forbidden")
    }),
  )

  test(
    "a client that stops reading falls behind, and the stream fails with EventDeliveryFailed instead of growing",
    Effect.gen(function* () {
      const { repo, project, entryId } = yield* withEntry
      const layout = yield* Layout
      const sessionStore = yield* SessionStore.Service
      const bus = yield* Bus.Service

      const res = yield* Effect.acquireRelease(
        Effect.callback<http.IncomingMessage>((resume) => {
          const req = http.request(
            {
              socketPath: layout.socket,
              path: "/api/event",
              method: "GET",
              headers: cliHeaders(repo),
            },
            (response) => {
              response.once("data", (chunk: Buffer) => {
                response.pause()
                assert.include(chunk.toString("utf8"), "server.connected")
                resume(Effect.succeed(response))
              })
            },
          )

          req.end()
        }),
        (response) => Effect.sync(() => response.destroy()),
      )

      const read = sessionStore.sessionIdentity

      const ids = Array.from({ length: SUBSCRIBER_BUDGET / 64 }, (_, i) => `ses_${String(i).padStart(26, "0")}`)

      const idSet = new Set(ids)

      Object.assign(sessionStore, {
        sessionIdentity: (id: string) => (idSet.has(id) ? Effect.succeed({ projectId: project }) : read(id)),
      })

      for (const id of ids) yield* bus.publish(SessionChanged, { sessionId: id })
      yield* bus.publish(SessionChanged, { sessionId: entryId })

      const rest = yield* Effect.callback<string>((resume) => {
        const chunks: Array<Buffer> = []
        res.on("data", (chunk: Buffer) => chunks.push(chunk))
        res.on("end", () => resume(Effect.succeed(Buffer.concat(chunks).toString("utf8"))))
        res.resume()
      }).pipe(Effect.timeout("20 seconds"), Effect.orDie)

      assert.include(rest, "EventDeliveryFailed")
      assert.include(rest, "lagged")
    }),
  )

  test(
    "session.changed ticks reuse cached project repositories without re-probing git, while project.changed invalidates the cache",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const bus = yield* Bus.Service
      const fakeGit = yield* FakeGit
      const { repo, project, entryId } = yield* withEntry
      yield* fakeGit.update(repo, { origin: "git@github.com:Org/Cached.git" })

      const { next } = yield* watching(repo)
      const snapshot = yield* next(isSnapshot)

      assert.deepStrictEqual(snapshot.data.projects, [
        {
          projectId: project,
          directory: repo,
          status: "idle",
          repositories: [{ path: repo, identity: "github.com/org/cached" }],
          openAttentionCount: 0,
        },
      ])

      const readRemote = fakeGit.git.remoteUrl
      let remoteReads = 0

      Object.assign(fakeGit.git, {
        remoteUrl: (dir: string, order?: "ranked" | "project") => {
          remoteReads++

          return readRemote(dir, order)
        },
      })

      yield* sessionStore.setStatus(entryId, "working")
      yield* next(
        (e): e is Of<"project.updated"> =>
          e.type === "project.updated" && e.data.project.projectId === project && e.data.project.status === "working",
      )
      yield* sessionStore.setStatus(entryId, "idle")
      yield* next(
        (e): e is Of<"project.updated"> =>
          e.type === "project.updated" && e.data.project.projectId === project && e.data.project.status === "idle",
      )
      assert.strictEqual(remoteReads, 0)

      yield* fakeGit.update(repo, { origin: "git@github.com:Org/Updated.git" })
      yield* bus.publish(ProjectChanged, { projectId: project })

      const refreshed = yield* next(
        (e): e is Of<"project.updated"> =>
          e.type === "project.updated" &&
          e.data.project.projectId === project &&
          e.data.project.repositories[0]?.identity === "github.com/org/updated",
      )

      assert.strictEqual(remoteReads, 1)
      assert.deepStrictEqual(refreshed.data.project.repositories, [{ path: repo, identity: "github.com/org/updated" }])
    }),
  )

  test(
    "server.connected and project rows include normalized repository identities for single-repo, multi-repo and updated projects",
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const fakeGit = yield* FakeGit
      const single = yield* makeRepository
      yield* fakeGit.update(single, { origin: "git@github.com:Org/App.git" })

      const openedSingle = yield* authed(yield* client, cliHeaders())["server.project"]["project.add"]({
        payload: { directory: single },
      })

      const parent = yield* tempDirectory("vibest-multi-")
      const repoA = `${parent}/a-origin`
      const repoB = `${parent}/b-alias`
      const repoC = `${parent}/c-local`
      yield* Effect.promise(() => fs.mkdir(repoA))
      yield* Effect.promise(() => fs.mkdir(repoB))
      yield* Effect.promise(() => fs.mkdir(repoC))
      yield* fakeGit.repository(repoA, { origin: "https://GitHub.com/Org/Web.git" })
      yield* fakeGit.repository(repoB, { origin: "work:team/service.git" })
      yield* fakeGit.repository(repoC)

      const { next } = yield* watching(single)
      const snapshot = yield* next(isSnapshot)
      const singleRow = snapshot.data.projects.find((p) => p.projectId === openedSingle.projectId)

      assert.deepStrictEqual(singleRow?.repositories, [{ path: single, identity: "github.com/org/app" }])

      const openedMulti = yield* authed(yield* client, cliHeaders())["server.project"]["project.add"]({
        payload: { directory: parent },
      })

      const multiEvent = yield* next(
        (e): e is Of<"project.updated"> =>
          e.type === "project.updated" && e.data.project.projectId === openedMulti.projectId,
      )

      const expectedMulti = [
        { path: repoA, identity: "github.com/org/web" },
        { path: repoB, identity: "git.internal.example/team/service" },
        { path: repoC, identity: null },
      ]

      assert.deepStrictEqual(multiEvent.data.project.repositories, expectedMulti)

      const snapshotAfter = yield* (yield* watching(parent)).next(isSnapshot)
      const multiRow = snapshotAfter.data.projects.find((p) => p.projectId === openedMulti.projectId)

      assert.deepStrictEqual(multiRow?.repositories, expectedMulti)

      yield* fakeGit.update(repoC, { origin: "git@gitlab.com:team/newly-added.git" })
      yield* bus.publish(ProjectChanged, { projectId: openedMulti.projectId })

      const updated = yield* next(
        (e): e is Of<"project.updated"> =>
          e.type === "project.updated" &&
          e.data.project.projectId === openedMulti.projectId &&
          e.data.project.repositories.some((r) => r.path === repoC && r.identity === "gitlab.com/team/newly-added"),
      )

      assert.deepStrictEqual(updated.data.project.repositories, [
        { path: repoA, identity: "github.com/org/web" },
        { path: repoB, identity: "git.internal.example/team/service" },
        { path: repoC, identity: "gitlab.com/team/newly-added" },
      ])
    }),
  )

  test(
    "WatchSession.to reflects running edges in server.connected and in session rows on Session.Link and Session.Unlink",
    Effect.gen(function* () {
      const { repo, entryId, entryClient } = yield* withEntry
      const cli = yield* asCli(yield* client, repo)

      const a = yield* entryClient["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "a" },
      })

      const b = yield* entryClient["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "b" },
      })

      const { next } = yield* watching(repo)
      const snapshot = yield* next(isSnapshot)
      const snapA = snapshot.data.sessions.find((s) => s.sessionId === a.sessionId)
      const snapB = snapshot.data.sessions.find((s) => s.sessionId === b.sessionId)

      assert.deepStrictEqual(snapA?.to, [{ sessionId: entryId }])
      assert.deepStrictEqual(snapB?.to, [{ sessionId: entryId }])

      yield* cli["server.session"]["session.link"]({
        headers: {},
        payload: { spec: EdgeDirected.make({ from: [{ sessionId: a.sessionId }], to: [{ sessionId: b.sessionId }] }) },
      })

      const linked = yield* next(
        (e): e is Of<"session.updated"> =>
          e.type === "session.updated" &&
          e.data.session.sessionId === a.sessionId &&
          e.data.session.to.some((t) => t.sessionId === b.sessionId),
      )

      assert.deepStrictEqual(linked.data.session.to.map((t) => t.sessionId).sort(), [b.sessionId, entryId].sort())

      yield* cli["server.session"]["session.unlink"]({
        headers: {},
        payload: { spec: EdgeDirected.make({ from: [{ sessionId: a.sessionId }], to: [{ sessionId: b.sessionId }] }) },
      })

      const unlinked = yield* next(
        (e): e is Of<"session.updated"> =>
          e.type === "session.updated" &&
          e.data.session.sessionId === a.sessionId &&
          !e.data.session.to.some((t) => t.sessionId === b.sessionId),
      )

      assert.deepStrictEqual(unlinked.data.session.to, [{ sessionId: entryId }])
    }),
  )

  test(
    "exited unarchived sessions report null terminal and are excluded from the project status in server.connected",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const { repo, entryId, entryClient } = yield* withEntry

      const { sessionId: childId } = yield* entryClient["server.session"]["session.run"]({
        payload: {
          agent: "general",
          callerEnv: {},
          harness: "pi",
          prompt: "work",
        },
      })

      yield* until(
        sessionStore.getSession(childId),
        (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
      )

      yield* sessionStore.endProcess(entryId, "exited")
      yield* sessionStore.endProcess(childId, "exited")

      const { next } = yield* watching(repo)
      const snapshot = yield* next(isSnapshot)
      const exitedChild = snapshot.data.sessions.find((s) => s.sessionId === childId)
      assert.isDefined(exitedChild)
      assert.isNotNull(exitedChild?.exitedAt)
      assert.isNull(exitedChild?.terminal)

      const project = snapshot.data.projects.find((p) => p.projectId === exitedChild?.projectId)
      assert.strictEqual(project?.status, "idle")
    }),
  )
})
