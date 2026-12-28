import fs from "node:fs/promises"
import http from "node:http"

import { assert, describe } from "@effect/vitest"
import { authed } from "@vibest/cli/fakes/fakes"
import { asCli, client, test as rpcTest } from "@vibest/cli/fakes/rpc-helpers"
import { type TestServices } from "@vibest/cli/fakes/session"
import { cliHeaders, protocolHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { Bus, ProjectChanged, SessionChanged } from "@vibest/core/bus"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { until, joinVirtual } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Identity } from "@vibest/core/identity"
import { Project } from "@vibest/core/project"
import { ProjectStore } from "@vibest/core/project/store"
import { SessionStore } from "@vibest/core/session/store"
import { Git } from "@vibest/core/worktree/git"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { sessionHeaders } from "@vibest/protocol/protocol"
import type { EventStream } from "@vibest/schema/event-stream"
import { SessionId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { EdgeDirected } from "@vibest/schema/session"
import { EventFeed, SUBSCRIBER_BUDGET } from "@vibest/server/event-feed"
import * as Listing from "@vibest/server/listing"
import { Deferred, Effect, Fiber, Layer, Queue, type Scope, Stream } from "effect"

const test = <E>(name: string, program: Effect.Effect<void, E, TestServices | Project.Service | Scope.Scope>) =>
  rpcTest(name, program, { sshHosts: { work: "Git.Internal.Example" } })

const entryAt = (pane: string) =>
  Effect.gen(function* () {
    const projectStore = yield* ProjectStore.Service
    const sessionStore = yield* SessionStore.Service
    const herdr = yield* FakeRuntime
    const repo = yield* makeRepository
    const project = yield* projectStore.createProject(repo, [{ path: repo, url: undefined }])
    yield* herdr.addPane(pane, "ws", repo)
    yield* herdr.seedAgent(pane)

    const started = yield* sessionStore.startRoot(
      project,
      "pi",
      { runtime: "herdr", target: { id: pane } },
      { agent: "coordinator", projectDirectory: repo },
    )

    const entryClient = authed(yield* client, sessionHeaders({ sessionId: started.sessionId, projectId: project }))

    return { repo, project, entryId: started.sessionId, entryClient }
  })

const withEntry = entryAt("w1:p8")

type WatchEvent = EventStream.Item

type Of<T extends WatchEvent["type"]> = Extract<WatchEvent, { type: T }>

const watching = (repo: string) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<WatchEvent>()
    const c = yield* asCli(yield* client, repo)
    yield* c["server.event"]["event.subscribe"]({ query: {} }).pipe(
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
    "server.connected carries only the stream id, then each change follows as it commits: subagents name their root session",
    Effect.gen(function* () {
      const { repo, project, entryId, entryClient } = yield* withEntry
      const { next, c } = yield* watching(repo)
      const connected = yield* next(isSnapshot)
      const owner = (yield* Identity.Service).id
      assert.strictEqual(connected.environmentId, owner)
      assert.deepStrictEqual(Object.keys(connected.data), ["stream"])

      const { sessionId: id } = yield* entryClient["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      const ran = yield* next(
        (e): e is Of<"session.updated"> =>
          e.type === "session.updated" && e.data.session.sessionId === id && e.data.session.execution?.outcome === null,
      )

      assert.strictEqual(ran.environmentId, owner)
      assert.strictEqual(ran.data.session.environmentId, owner)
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

      assert.strictEqual(seen.environmentId, owner)
      assert.deepStrictEqual(seen.data.project, {
        projectId: opened.projectId,
        directory: other,
        archivedAt: null,
        repositories: [{ path: other, identity: null }],
      })

      yield* joinVirtual(c["server.session"]["session.archive"]({ params: { sessionId: id }, payload: {} }))

      const archived = yield* next(
        (e): e is Of<"session.archived"> => e.type === "session.archived" && e.data.sessionId === id,
      )

      assert.strictEqual(archived.environmentId, owner)
      assert.strictEqual(archived.durable.aggregateId, id)
      assert.match(archived.eventId, /^evt_/)
      assert.ok(archived.createdAt > 0)
      assert.isFalse("id" in archived || "created" in archived)

      const removed = yield* next(
        (e): e is Of<"session.removed"> =>
          e.type === "session.removed" && e.data.sessionId === id && e.data.projectId === project,
      )

      assert.strictEqual(removed.environmentId, owner)
    }),
  )

  test(
    "an exited-but-unarchived session stays on the stream without a terminal until it is archived",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const owner = (yield* Identity.Service).id
      const { repo, project, entryClient } = yield* withEntry
      const { next, c } = yield* watching(repo)
      yield* next(isSnapshot)

      const { sessionId: id } = yield* entryClient["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      yield* next(
        (e): e is Of<"session.updated"> =>
          e.type === "session.updated" && e.data.session.sessionId === id && e.data.session.terminal !== null,
      )

      yield* sessionStore.endProcess(id, "exited")

      const exited = yield* next(
        (e): e is Of<"session.updated"> =>
          e.type === "session.updated" && e.data.session.sessionId === id && e.data.session.terminal === null,
      )

      assert.strictEqual(exited.environmentId, owner)
      assert.notStrictEqual(exited.data.session.state, "running")

      yield* c["server.session"]["session.archive"]({ params: { sessionId: id }, payload: {} })

      const removed = yield* next(
        (e): e is Of<"session.removed"> =>
          e.type === "session.removed" && e.data.sessionId === id && e.data.projectId === project,
      )

      assert.strictEqual(removed.environmentId, owner)
    }),
  )

  test(
    "a finished session needs a look on every client until the user marks it as seen on one of them",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const { repo, entryId } = yield* withEntry
      const { next, c } = yield* watching(repo)
      yield* next(isSnapshot)

      const needing = (needs: "look" | null) =>
        next(
          (e): e is Of<"session.updated"> =>
            e.type === "session.updated" &&
            e.data.session.sessionId === entryId &&
            e.data.session.needs === needs &&
            e.data.session.execution?.outcome === "completed",
        )

      yield* sessionStore.startObserved(entryId, "hello", 10)
      yield* sessionStore.endObserved(entryId, {
        harness: "pi",
        at: 20,
        status: "completed",
        reply: "Hi",
        failure: undefined,
        limited: false,
        conversation: undefined,
        needsReady: false,
      })
      yield* needing("look")

      yield* c["server.session"]["session.markSeen"]({ params: { sessionId: entryId } })
      yield* needing(null)
      assert.isNull((yield* c["server.session"]["session.get"]({ params: { sessionId: entryId } })).session.needs)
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
          e.type === "session.updated" && e.data.session.sessionId === entryId && e.data.session.directory === moved,
      )
    }),
  )

  test(
    "a reader that names types gets server.connected and only those types, and nothing for a name vibestd does not know",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const { repo, entryId } = yield* withEntry
      const events = yield* Queue.unbounded<WatchEvent>()
      const c = yield* asCli(yield* client, repo)
      yield* c["server.event"]["event.subscribe"]({ query: { types: ["session.status", "session.unheard"] } }).pipe(
        Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Queue.offer(events, event)))),
        Effect.forkScoped,
      )
      assert.strictEqual((yield* Queue.take(events)).type, "server.connected")
      yield* sessionStore.setStatus(entryId, "working")
      const first = yield* Queue.take(events).pipe(Effect.timeout("20 seconds"), Effect.orDie)
      assert.strictEqual(first.type, "session.status")
    }),
  )

  test(
    "an agent's status goes out at once with the last known git state, and again when a slow git answers something new",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const { git, update } = yield* FakeGit
      const { repo, entryId } = yield* withEntry
      const other = yield* entryAt("w1:p9")
      const { next } = yield* watching(repo)
      const raw = yield* client
      yield* next(isSnapshot)

      const statusOf = (id: string, matches: (status: Of<"session.status">["data"]["status"]) => boolean) =>
        next(
          (e): e is Of<"session.status"> =>
            e.type === "session.status" && e.data.status.sessionId === id && matches(e.data.status),
        ).pipe(Effect.map((e) => e.data.status))

      yield* sessionStore.setStatus(entryId, "working")
      const known = yield* statusOf(entryId, (status) => status.git?.type === "known")

      const answered = yield* Deferred.make<void>()
      const read = git.state
      const asked: boolean[] = []

      Object.assign(git, {
        state: (dir: string) =>
          dir === repo
            ? Effect.flatMap(Git.InBackground, (behind) => Effect.sync(() => asked.push(behind))).pipe(
                Effect.andThen(Deferred.await(answered)),
                Effect.andThen(read(dir)),
              )
            : read(dir),
      })

      yield* update(repo, { branch: "fix/next" })
      yield* sessionStore.setStatus(entryId, "blocked")
      assert.deepStrictEqual(yield* statusOf(entryId, (status) => status.status === "blocked"), {
        ...known,
        status: "blocked",
      })
      yield* sessionStore.setStatus(other.entryId, "working")
      yield* statusOf(other.entryId, (status) => status.git?.type === "known")
      assert.deepStrictEqual(asked, [])
      yield* withHeaders(raw["server.hook"]["hook.executionEnd"]({ params: { harness: "pi" }, payload: "{}" }), {
        ...protocolHeaders(),
        "vibest-session-id": entryId,
      })
      yield* sessionStore.setStatus(other.entryId, "blocked")
      yield* statusOf(other.entryId, (status) => status.status === "blocked")
      yield* Deferred.succeed(answered, undefined)
      const changed = yield* statusOf(entryId, () => true)
      assert.strictEqual(changed.status, "blocked")
      assert.deepInclude(changed.git, { type: "known", branch: "fix/next" })
      assert.deepStrictEqual(asked, [true])
    }),
  )

  test(
    "a branch an agent makes while it works arrives when its turn ends: a tool call does not ask git",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const { git, update } = yield* FakeGit
      const { repo, entryId } = yield* withEntry
      const other = yield* entryAt("w1:p9")
      const { next } = yield* watching(repo)
      const raw = yield* client
      yield* next(isSnapshot)

      const gitWhere = (id: string, matches: (branch: string) => boolean) =>
        next(
          (e): e is Of<"session.status"> =>
            e.type === "session.status" &&
            e.data.status.sessionId === id &&
            e.data.status.git?.type === "known" &&
            matches(e.data.status.git.branch),
        )

      const reported = { ...protocolHeaders(), "vibest-session-id": entryId }
      yield* sessionStore.setStatus(entryId, "working")
      yield* gitWhere(entryId, () => true)
      yield* update(repo, { branch: "fix/next" })
      const read = git.state
      const asked: string[] = []

      Object.assign(git, {
        state: (dir: string) => Effect.sync(() => asked.push(dir)).pipe(Effect.andThen(read(dir))),
      })

      yield* withHeaders(raw["server.hook"]["hook.guard"]({ params: { harness: "pi" }, payload: "{}" }), reported)
      yield* sessionStore.setStatus(other.entryId, "working")
      yield* gitWhere(other.entryId, () => true)
      assert.deepStrictEqual(asked, [other.repo])
      yield* withHeaders(
        raw["server.hook"]["hook.executionEnd"]({ params: { harness: "pi" }, payload: "{}" }),
        reported,
      )
      const moved = yield* gitWhere(entryId, (branch) => branch === "fix/next")
      assert.strictEqual(moved.data.status.status, "working")
    }),
  )

  test(
    "session.message.updated comes on the stream of its session only: when it opens, and when the messages changed",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const { repo, entryId } = yield* withEntry
      const c = yield* asCli(yield* client, repo)

      const heardOn = Effect.fnUntraced(function* (sessionId?: SessionId) {
        const events = yield* Queue.unbounded<WatchEvent>()
        yield* c["server.event"]
          ["event.subscribe"]({
            query: { types: ["session.message.updated"], ...(sessionId && { sessionId }) },
          })
          .pipe(
            Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Queue.offer(events, event)))),
            Effect.forkScoped,
          )
        assert.strictEqual((yield* Queue.take(events)).type, "server.connected")

        return events
      })

      const everything = yield* heardOn()
      const own = yield* heardOn(entryId)
      const told = joinVirtual(Queue.take(own))
      assert.deepInclude(yield* told, { type: "session.message.updated", data: { sessionId: entryId } })
      yield* sessionStore.startExecution(entryId, 1)
      assert.deepInclude(yield* told, { type: "session.message.updated", data: { sessionId: entryId } })
      assert.strictEqual(yield* Queue.size(everything), 0)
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
        e.type === "session.status" && e.data.status.sessionId === entryId && e.data.status.status === status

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
    "a reader gets a session row again only when it says something new; one that connects later gets it from the start",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const bus = yield* Bus.Service
      const { repo, entryId } = yield* withEntry
      const first = yield* watching(repo)
      yield* first.next(isSnapshot)

      const rowsUntil = Effect.fnUntraced(function* (
        { next }: Effect.Success<ReturnType<typeof watching>>,
        isLast: (status: Of<"session.status">["data"]["status"]) => boolean,
      ) {
        const rows: string[] = []

        yield* next((e): e is WatchEvent => {
          if (e.type === "session.updated" || e.type === "session.status") rows.push(e.type)

          return e.type === "session.status" && isLast(e.data.status)
        })

        return rows
      })

      yield* sessionStore.setStatus(entryId, "working")
      yield* rowsUntil(first, ({ git }) => git?.type === "known")
      yield* bus.publish(SessionChanged, { sessionId: entryId })
      yield* sessionStore.setStatus(entryId, "idle")
      assert.deepStrictEqual(yield* rowsUntil(first, ({ status }) => status === "idle"), ["session.status"])

      const second = yield* watching(repo)
      yield* second.next(isSnapshot)
      yield* bus.publish(SessionChanged, { sessionId: entryId })
      assert.deepStrictEqual(yield* rowsUntil(second, ({ status }) => status === "idle"), [
        "session.updated",
        "session.status",
      ])
      yield* sessionStore.setStatus(entryId, "working")
      assert.deepStrictEqual(yield* rowsUntil(first, ({ status }) => status === "working"), ["session.status"])
    }),
  )

  test(
    "a change that cannot be read ends the watchers it was for with an error; the feed serves later watchers",
    Effect.gen(function* () {
      const projectStore = yield* ProjectStore.Service
      const bus = yield* Bus.Service
      const { project } = yield* withEntry
      const feed = yield* EventFeed.Service
      const before = yield* feed.subscribe({})
      const read = projectStore.activeProjects
      let failing = true
      Object.assign(projectStore, {
        activeProjects: (id?: Parameters<typeof read>[0]) => (failing ? Effect.die("unreadable") : read(id)),
      })
      yield* bus.publish(ProjectChanged, { projectId: project })
      const ended = yield* Effect.flip(Stream.runDrain(before))
      assert.strictEqual(ended._tag, "EventDeliveryFailed")
      assert.strictEqual(ended.reason, "unreadable")
      failing = false
      const after = yield* feed.subscribe({})

      const next = yield* after.pipe(
        Stream.takeUntil((text) => text.includes('"type":"project.updated"')),
        Stream.runCollect,
        Effect.forkScoped,
      )

      yield* bus.publish(ProjectChanged, { projectId: project })
      const [snapshot] = yield* Fiber.join(next)
      assert.include(snapshot, '"type":"server.connected"')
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
    "an attention item arrives as an attention.updated row when it opens and again with resolvedAt when it is resolved",
    Effect.gen(function* () {
      const { repo, project, entryClient } = yield* withEntry
      const { next } = yield* watching(repo)
      yield* next(isSnapshot)

      const opened = yield* entryClient["server.attention"]["attention.open"]({
        headers: {},
        payload: { summary: "pick a or b" },
      })

      const isRow = (e: WatchEvent): e is Of<"attention.updated"> =>
        e.type === "attention.updated" && e.data.attention.attentionId === opened.attentionId

      const open = yield* next(isRow)

      assert.strictEqual(open.data.attention.projectId, project)
      assert.isNull(open.data.attention.resolvedAt)

      yield* entryClient["server.attention"]["attention.resolve"]({
        headers: {},
        payload: { attentionId: opened.attentionId },
      })

      const resolved = yield* next(isRow)

      assert.isNotNull(resolved.data.attention.resolvedAt)
    }),
  )

  test(
    "an automation arrives as automation.updated rows when it is created and paused, and automation.removed when it is removed",
    Effect.gen(function* () {
      const { repo, project, entryClient } = yield* withEntry
      const { next } = yield* watching(repo)
      yield* next(isSnapshot)

      const created = yield* entryClient["server.automation"]["automation.create"]({
        headers: {},
        payload: {
          name: "on-the-stream",
          trigger: { type: "every", every: "5 minutes" },
          action: { type: "prompt", prompt: "tick" },
        },
      })

      const isUpdated = (e: WatchEvent): e is Of<"automation.updated"> =>
        e.type === "automation.updated" && e.data.automation.automationId === created.automationId

      const first = yield* next(isUpdated)

      assert.strictEqual(first.data.automation.projectId, project)
      assert.strictEqual(first.data.automation.status, "active")

      yield* entryClient["server.automation"]["automation.pause"]({ params: { automationId: created.automationId } })
      assert.strictEqual((yield* next(isUpdated)).data.automation.status, "paused")

      yield* entryClient["server.automation"]["automation.remove"]({ params: { automationId: created.automationId } })

      const removed = yield* next(
        (e): e is Of<"automation.removed"> =>
          e.type === "automation.removed" && e.data.automationId === created.automationId,
      )

      assert.strictEqual(removed.data.projectId, project)
    }),
  )

  test(
    "a root session's event stream carries its own project's rows, not another project's",
    Effect.gen(function* () {
      const { entryClient } = yield* withEntry
      const other = yield* asCli(yield* client, yield* makeRepository)
      const frames = yield* Queue.unbounded<unknown>()

      yield* entryClient["server.event"]["event.subscribe"]({ query: { types: ["issue.updated"] } }).pipe(
        Effect.flatMap((stream) => Stream.runForEach(stream, (frame) => Queue.offer(frames, frame))),
        Effect.forkScoped,
      )

      assert.include(JSON.stringify(yield* Queue.take(frames)), "server.connected")
      yield* other["server.issue"]["issue.create"]({ headers: {}, payload: { title: "elsewhere" } })
      yield* entryClient["server.issue"]["issue.create"]({ headers: {}, payload: { title: "here" } })

      const first = JSON.stringify(yield* Queue.take(frames))

      assert.include(first, "here")
      assert.notInclude(first, "elsewhere")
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
        sessionIdentity: (id: string) =>
          idSet.has(id) ? Effect.succeed({ id: SessionId.make(id), projectId: project }) : read(id),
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
      const readRemote = fakeGit.git.remoteUrl
      const readByStart = yield* Deferred.make<void>()
      let remoteReads = 0

      Object.assign(fakeGit.git, {
        remoteUrl: (dir: string, order?: "ranked" | "project") => {
          remoteReads++

          return readRemote(dir, order).pipe(Effect.ensuring(Deferred.succeed(readByStart, undefined)))
        },
      })

      const { repo, project, entryId } = yield* withEntry
      yield* Deferred.await(readByStart).pipe(Effect.timeout("20 seconds"), Effect.orDie)
      yield* fakeGit.update(repo, { origin: "git@github.com:Org/Cached.git" })

      const { next } = yield* watching(repo)
      yield* next(isSnapshot)
      yield* bus.publish(ProjectChanged, { projectId: project })

      const first = yield* next(
        (e): e is Of<"project.updated"> => e.type === "project.updated" && e.data.project.projectId === project,
      )

      assert.deepStrictEqual(first.data.project, {
        projectId: project,
        directory: repo,
        archivedAt: null,
        repositories: [{ path: repo, identity: "github.com/org/cached" }],
      })

      remoteReads = 0
      yield* sessionStore.setStatus(entryId, "working")
      yield* next(
        (e): e is Of<"session.status"> =>
          e.type === "session.status" && e.data.status.sessionId === entryId && e.data.status.status === "working",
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
    "project rows include normalized repository identities for single-repo, multi-repo and updated projects",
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
      yield* next(isSnapshot)
      yield* bus.publish(ProjectChanged, { projectId: openedSingle.projectId })

      const singleRow = yield* next(
        (e): e is Of<"project.updated"> =>
          e.type === "project.updated" && e.data.project.projectId === openedSingle.projectId,
      )

      assert.deepStrictEqual(singleRow.data.project.repositories, [{ path: single, identity: "github.com/org/app" }])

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
    "WatchSession.to reflects running edges in session rows on Session.Link and Session.Unlink",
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
      yield* next(isSnapshot)

      const environmentId = (yield* Identity.Service).id

      const spec = EdgeDirected.make({
        from: [{ environmentId, sessionId: a.sessionId }],
        to: [{ environmentId, sessionId: b.sessionId }],
      })

      yield* cli["server.session"]["session.link"]({
        headers: {},
        payload: { spec },
      })

      const linked = yield* next(
        (e): e is Of<"session.updated"> =>
          e.type === "session.updated" &&
          e.data.session.sessionId === a.sessionId &&
          e.data.session.to.some((t) => t.sessionId === b.sessionId),
      )

      assert.sameDeepMembers(
        [...linked.data.session.to],
        [
          { environmentId, sessionId: b.sessionId },
          { environmentId, sessionId: entryId },
        ],
      )

      yield* cli["server.session"]["session.unlink"]({
        headers: {},
        payload: { spec },
      })

      const unlinked = yield* next(
        (e): e is Of<"session.updated"> =>
          e.type === "session.updated" &&
          e.data.session.sessionId === a.sessionId &&
          !e.data.session.to.some((t) => t.sessionId === b.sessionId),
      )

      assert.deepStrictEqual(unlinked.data.session.to, [{ environmentId, sessionId: entryId }])
    }),
  )

  test(
    "an exited unarchived session reports a null terminal and is left out of its project's status",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const { repo, entryId, entryClient } = yield* withEntry

      const ran = yield* entryClient["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "work" },
      })

      const childId = SessionId.make(ran.sessionId)

      yield* until(
        sessionStore.getSession(childId),
        (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
      )

      const { next } = yield* watching(repo)
      yield* next(isSnapshot)
      yield* sessionStore.endProcess(entryId, "exited")
      yield* sessionStore.endProcess(childId, "exited")

      const exited = yield* next(
        (e): e is Of<"session.updated"> =>
          e.type === "session.updated" && e.data.session.sessionId === childId && e.data.session.terminal === null,
      )

      assert.strictEqual(exited.environmentId, (yield* Identity.Service).id)
      assert.notStrictEqual(exited.data.session.state, "running")
    }),
  )
})
