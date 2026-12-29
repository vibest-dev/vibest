import { assert, describe, it } from "@effect/vitest"
import { COMMIT, MB, type Net, REMOTE, REPOSITORY, repoStack, ssh, twoMachines } from "@vibest/cli/fakes/machines-fakes"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { cliHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { Environments } from "@vibest/core/environment/environments"
import { Inbound } from "@vibest/core/environment/inbound"
import { databaseWithBusAndSql } from "@vibest/core/fakes/db"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { newSessionId, newUuid } from "@vibest/core/fakes/ids"
import { until } from "@vibest/core/fakes/observe"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Identity } from "@vibest/core/identity"
import { RepositoryUrl } from "@vibest/core/project/repository-url"
import { ProjectStore } from "@vibest/core/project/store"
import { RemoteStore } from "@vibest/core/remote/store"
import { type RunInput, Session as CoreSession } from "@vibest/core/session"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { Environment } from "@vibest/schema/environment"
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import { Session } from "@vibest/schema/session"
import { Effect, Fiber, Layer, Predicate } from "effect"
import { TestClock } from "effect/testing"

describe("error texts for computers and sessions", () => {
  it.effect("uses the environment name, or its id when unnamed or duplicated, across run and forwarded reads", () =>
    Effect.gen(function* () {
      const named = yield* twoMachines()
      named.net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* named.net.cutAll("b-host")
      yield* until(
        named.a.cli(named.a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows[0]?.status === "unreachable",
      )

      const namedRun = yield* Effect.flip(
        named.asEntry(
          named.a.raw["server.session"]["session.run"]({
            payload: { agent: "general", environmentId: named.b.id, prompt: "x", callerEnv: {} },
          }),
        ),
      )

      assert.isTrue(Predicate.isTagged(namedRun, "EnvironmentUnavailable"))

      if (Predicate.isTagged(namedRun, "EnvironmentUnavailable")) {
        assert.strictEqual(
          namedRun.message,
          `${MB} is unreachable: ssh: connect to host b-host port 22: Connection refused`,
        )
        assert.strictEqual(namedRun.action, `Run it again once vibest environment ls shows ${MB} as connected.`)
      }

      const namedGet = yield* Effect.flip(
        withHeaders(named.a.raw["server.session"]["session.get"]({ params: { sessionId: "ses_deadbeef" } }), {
          ...sessionHeaders({ sessionId: named.entryId, projectId: named.a.project }),
          [ENVIRONMENT_ID_HEADER]: named.b.id,
        }),
      )

      assert.isTrue(Predicate.isTagged(namedGet, "EnvironmentUnavailable"))

      if (Predicate.isTagged(namedGet, "EnvironmentUnavailable")) {
        assert.strictEqual(
          namedGet.message,
          `${MB} is unreachable: ssh: connect to host b-host port 22: Connection refused`,
        )
        assert.strictEqual(namedGet.action, `Run it again once vibest environment ls shows ${MB} as connected.`)
      }

      const dup = yield* twoMachines()
      const second = yield* repoStack(dup.net)
      dup.net.route("c-host", second.layout.socket)
      yield* dup.a.cli(
        dup.a.raw["server.environment"]["environment.add"]({ payload: { name: MB, target: ssh("c-host") } }),
      )
      dup.net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* dup.net.cutAll("b-host")
      yield* until(
        dup.a.cli(dup.a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows.find((row) => row.environmentId === dup.b.id)?.status === "unreachable",
      )

      const dupRun = yield* Effect.flip(
        dup.asEntry(
          dup.a.raw["server.session"]["session.run"]({
            payload: { agent: "general", environmentId: dup.b.id, prompt: "x", callerEnv: {} },
          }),
        ),
      )

      assert.isTrue(Predicate.isTagged(dupRun, "EnvironmentUnavailable"))

      if (Predicate.isTagged(dupRun, "EnvironmentUnavailable")) {
        assert.strictEqual(
          dupRun.message,
          `${dup.b.id} is unreachable: ssh: connect to host b-host port 22: Connection refused`,
        )
        assert.strictEqual(dupRun.action, `Run it again once vibest environment ls shows ${dup.b.id} as connected.`)
      }

      const dupGet = yield* Effect.flip(
        withHeaders(dup.a.raw["server.session"]["session.get"]({ params: { sessionId: "ses_deadbeef" } }), {
          ...sessionHeaders({ sessionId: dup.entryId, projectId: dup.a.project }),
          [ENVIRONMENT_ID_HEADER]: dup.b.id,
        }),
      )

      assert.isTrue(Predicate.isTagged(dupGet, "EnvironmentUnavailable"))

      if (Predicate.isTagged(dupGet, "EnvironmentUnavailable")) {
        assert.strictEqual(
          dupGet.message,
          `${dup.b.id} is unreachable: ssh: connect to host b-host port 22: Connection refused`,
        )
        assert.strictEqual(dupGet.action, `Run it again once vibest environment ls shows ${dup.b.id} as connected.`)
      }

      const unnamed = <T extends { readonly name: Environment.Name }>(row: T): T => ({
        ...row,
        name: "" as Environment.Name,
      })

      let hideName = false

      const blank = yield* twoMachines({
        a: {
          remoteStore: (store) => ({
            ...store,
            environments: Effect.map(store.environments, (rows) => (hideName ? rows.map(unnamed) : rows)),
            environment: (id) =>
              Effect.map(store.environment(id), (row) => (hideName && row !== undefined ? unnamed(row) : row)),
          }),
        },
      })

      blank.net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* blank.net.cutAll("b-host")
      yield* until(
        blank.a.cli(blank.a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows[0]?.status === "unreachable",
      )
      hideName = true
      const blankId = Environment.Id.make(newUuid())

      const blankLink = yield* blank.a.run(
        Effect.gen(function* () {
          const store = yield* RemoteStore.Service
          const envs = yield* Environments.Service

          yield* store.addEnvironment({
            name: MB,
            target: ssh("blank-host"),
            environmentId: blankId,
          })

          const waiting = yield* Effect.forkChild(Effect.flip(envs.link(blankId)))
          yield* TestClock.adjust("30 seconds")

          return yield* Fiber.join(waiting)
        }),
      )

      assert.isTrue(Predicate.isTagged(blankLink, "EnvironmentUnavailable"))

      if (Predicate.isTagged(blankLink, "EnvironmentUnavailable")) {
        assert.strictEqual(blankLink.message, `still connecting to ${blankId}`)
        assert.strictEqual(blankLink.action, `Run it again once vibest environment ls shows ${blankId} as connected.`)
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a call that breaks while under way keeps the write-effect line with the computer name", () =>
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
            payload: { agent: "general", environmentId: b.id, prompt: "x", callerEnv: {} },
          }),
        ),
      )

      assert.isTrue(cutOnce.done)
      assert.isTrue(Predicate.isTagged(lost, "EnvironmentUnavailable"))

      if (Predicate.isTagged(lost, "EnvironmentUnavailable")) {
        assert.strictEqual(
          lost.action,
          `The call may already have reached ${MB}. Check its effect there before retrying a write; \`vibest ls\` shows each environment's status.`,
        )
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("missing repository and missing commit Next lines fill in paths and names, also when unnamed", () =>
    Effect.gen(function* () {
      const url = "https://github.com/sam/shop"

      const check = (selfName: string, callsMe?: string) =>
        Effect.gen(function* () {
          const selfId = Environment.Id.make(newUuid())
          const callerId = Environment.Id.make(newUuid())

          const sessions = Layer.mock(CoreSession.Service, {
            run: (input: RunInput) =>
              Effect.succeed({
                sessionId: Session.Id.make(input.id ?? newSessionId()),
                harness: "pi" as const,
                provider: undefined,
                model: undefined,
                runtime: input.runtime ?? "herdr",
                decisions: {},
                trace: [],
              }),
          })

          const context = yield* Layer.build(
            Inbound.layer.pipe(
              Layer.provideMerge(sessions),
              Layer.provideMerge(Layer.succeed(Identity.Service, { id: selfId, name: selfName })),
              Layer.provideMerge(FakeGit.layers),
              Layer.provideMerge(databaseWithBusAndSql(memorySqlOnly)),
            ),
          )

          const inbound = yield* Effect.provideContext(Inbound.Service, context)
          const git = yield* Effect.provideContext(FakeGit, context)
          const projects = yield* Effect.provideContext(ProjectStore.Service, context)
          const remoteStore = yield* Effect.provideContext(RemoteStore.Service, context)

          if (callsMe !== undefined) yield* remoteStore.noteRemote({ id: callerId, name: "caller", callsMe })

          const run = (repository: string, commit: string) =>
            inbound
              .run(callerId, "aproj", undefined, {
                agent: "general",
                title: "x",
                start: { repository, commit },
                prompt: "x",
                requestId: newUuid(),
              })
              .pipe(Effect.provideService(RepositoryUrl.Service, { hostName: (alias) => Effect.succeed(alias) }))

          const expectedName = callsMe || selfId
          const noRepo = yield* Effect.flip(run(url, COMMIT))
          assert.isTrue(Predicate.isTagged(noRepo, "NoProject"))

          if (Predicate.isTagged(noRepo, "NoProject")) {
            assert.strictEqual(noRepo.message, `${expectedName} has no checkout of ${url}`)
            assert.strictEqual(
              noRepo.action,
              `Run vibest project clone ${url} --environment ${expectedName}, then run it again; no session was started.`,
            )
          }

          const checkout = `${yield* tempDirectory("vibest-shop-")}/my shop`
          yield* git.repository(checkout, { ...REPOSITORY, origin: url })
          yield* projects.createProject(checkout, [{ path: checkout, url }])

          const noCommit = yield* Effect.flip(run(url, "3f2a91c"))
          assert.isTrue(Predicate.isTagged(noCommit, "NoCommit"))

          if (Predicate.isTagged(noCommit, "NoCommit")) {
            assert.strictEqual(noCommit.message, `${expectedName}'s checkout ${checkout} does not have 3f2a91c`)
            assert.strictEqual(
              noCommit.action,
              `Push it, run git -C '${checkout}' fetch on ${expectedName}, then run it again; no session was started.`,
            )
          }
        })

      yield* check("host-b", "work")
      yield* check("host-b")
      yield* check("")
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("opening a line when two saved computers share a name sends the id for vibest project clone", () =>
    Effect.gen(function* () {
      const dup = yield* twoMachines()
      const second = yield* repoStack(dup.net, undefined, "https://example.com/o/other")
      dup.net.route("c-host", second.layout.socket)
      yield* dup.a.cli(
        dup.a.raw["server.environment"]["environment.add"]({ payload: { name: MB, target: ssh("c-host") } }),
      )

      yield* dup.net.cutAll("c-host")
      yield* until(second.db.remote.calledByRemote(dup.a.id), (called) => called === second.id)
      yield* until(
        dup.a.cli(dup.a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows.find((row) => row.environmentId === second.id)?.status === "connected",
      )

      const noRepo = yield* Effect.flip(
        dup.asEntry(
          dup.a.raw["server.session"]["session.run"]({
            payload: { agent: "general", environmentId: second.id, prompt: "x", callerEnv: {} },
          }),
        ),
      )

      assert.isTrue(Predicate.isTagged(noRepo, "NoProject"))

      if (Predicate.isTagged(noRepo, "NoProject")) {
        assert.strictEqual(noRepo.message, `${second.id} has no checkout of ${REMOTE}`)
        assert.strictEqual(
          noRepo.action,
          `Run vibest project clone ${REMOTE} --environment ${second.id}, then run it again; no session was started.`,
        )
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "vibest run --with a session on another computer warns to check first when linking fails after the session started",
    () =>
      Effect.gen(function* () {
        const hook = { onLink: undefined as Effect.Effect<void> | undefined }

        const { net, a, b, asEntry } = yield* twoMachines({
          a: {
            sessionStore: (store) => ({
              ...store,
              linkSessions: (...args) =>
                store.linkSessions(...args).pipe(
                  Effect.tap(() => {
                    const action = hook.onLink
                    hook.onLink = undefined

                    return action ?? Effect.void
                  }),
                ),
            }),
          },
        })

        const peer = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", environmentId: b.id, prompt: "peer", callerEnv: {} },
          }),
        )

        hook.onLink = Effect.gen(function* () {
          net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
          yield* net.cutAll("b-host")
          yield* until(
            a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
            (rows) => rows[0]?.status === "unreachable",
          )
        }).pipe(Effect.orDie)

        const failed = yield* Effect.flip(
          asEntry(
            a.raw["server.session"]["session.run"]({
              payload: {
                agent: "general",
                prompt: "local",
                callerEnv: {},
                with: [{ environmentId: b.id, sessionId: peer.sessionId }],
              },
            }),
          ),
        )

        assert.lengthOf(a.runs, 1, "the local session already started before the remote link failed")
        assert.isTrue(Predicate.isTagged(failed, "EnvironmentUnavailable"))

        if (Predicate.isTagged(failed, "EnvironmentUnavailable")) {
          assert.strictEqual(failed.status, "unreachable")
          assert.strictEqual(
            failed.action,
            `The call may already have reached ${MB}. Check its effect there before retrying a write; \`vibest ls\` shows each environment's status.`,
          )
        }
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("missing session says here and hints --environment on session commands, but not on --resume", () =>
    Effect.gen(function* () {
      const { a, asEntry } = yield* twoMachines()
      const missingId = "ses_deadbeef"

      const wantAction =
        "Run vibest ls --stopped and use a listed session id; for another computer add --environment <name>."

      const got = yield* Effect.flip(
        asEntry(a.raw["server.session"]["session.get"]({ params: { sessionId: missingId } })),
      )

      assert.isTrue(Predicate.isTagged(got, "SessionNotFound"))

      if (Predicate.isTagged(got, "SessionNotFound")) {
        assert.strictEqual(got.message, `No session ${missingId} here`)
        assert.strictEqual(got.action, wantAction)
      }

      const sent = yield* Effect.flip(
        asEntry(
          a.raw["server.session"]["session.send"]({
            headers: {},
            params: { sessionId: missingId },
            payload: { text: "hi" },
          }),
        ),
      )

      assert.isTrue(Predicate.isTagged(sent, "SessionNotFound"))

      if (Predicate.isTagged(sent, "SessionNotFound")) {
        assert.strictEqual(sent.message, `No session ${missingId} here`)
        assert.strictEqual(sent.action, wantAction)
      }

      const resumed = yield* Effect.flip(
        withHeaders(
          a.raw["server.session"]["session.attach"]({
            headers: {},
            payload: { callerEnv: {}, runtime: "herdr", sessionId: missingId, harnessSession: "continue" },
          }),
          cliHeaders(a.project),
        ),
      )

      assert.isTrue(Predicate.isTagged(resumed, "SessionNotFound"))

      if (Predicate.isTagged(resumed, "SessionNotFound")) {
        assert.strictEqual(
          resumed.message,
          `no session ${missingId} in this project; vibest ls --stopped lists its sessions`,
        )
        assert.strictEqual(resumed.action, "")
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
