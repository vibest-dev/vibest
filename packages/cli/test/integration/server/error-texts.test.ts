import { assert, describe, it } from "@effect/vitest"
import { COMMIT, MB, REPOSITORY, twoMachines } from "@vibest/cli/fakes/machines-fakes"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { withHeaders } from "@vibest/client/unix-http"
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
import { Effect, Layer } from "effect"

describe("unreachable environment error texts", () => {
  it.effect("uses the environment name, or its id when unnamed, across run and forwarded reads", () =>
    Effect.gen(function* () {
      const unnamed = <T extends { readonly name: Environment.Name }>(row: T): T => ({
        ...row,
        name: "" as Environment.Name,
      })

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

      assert.strictEqual(namedRun._tag, "EnvironmentUnavailable")
      assert.strictEqual(
        namedRun.message,
        `${MB} is unreachable: ssh: connect to host b-host port 22: Connection refused`,
      )
      assert.strictEqual(namedRun.action, `Run it again once vibest environment ls shows ${MB} as connected.`)

      const namedGet = yield* Effect.flip(
        withHeaders(named.a.raw["server.session"]["session.get"]({ params: { sessionId: "ses_deadbeef" } }), {
          ...sessionHeaders({ sessionId: named.entryId, projectId: named.a.project }),
          [ENVIRONMENT_ID_HEADER]: named.b.id,
        }),
      )

      assert.strictEqual(namedGet._tag, "EnvironmentUnavailable")
      assert.strictEqual(
        namedGet.message,
        `${MB} is unreachable: ssh: connect to host b-host port 22: Connection refused`,
      )
      assert.strictEqual(namedGet.action, `Run it again once vibest environment ls shows ${MB} as connected.`)

      const blank = yield* twoMachines({
        a: {
          remoteStore: (store) => ({
            ...store,
            environments: Effect.map(store.environments, (rows) => rows.map(unnamed)),
            environment: (id) =>
              Effect.map(store.environment(id), (row) => (row === undefined ? undefined : unnamed(row))),
            addEnvironment: (row) =>
              Effect.map(store.addEnvironment(row), (added) => (added === undefined ? undefined : unnamed(added))),
          }),
        },
      })

      blank.net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* blank.net.cutAll("b-host")
      yield* until(
        blank.a.cli(blank.a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows[0]?.status === "unreachable",
      )

      const blankRun = yield* Effect.flip(
        blank.asEntry(
          blank.a.raw["server.session"]["session.run"]({
            payload: { agent: "general", environmentId: blank.b.id, prompt: "x", callerEnv: {} },
          }),
        ),
      )

      assert.strictEqual(blankRun._tag, "EnvironmentUnavailable")
      assert.strictEqual(
        blankRun.message,
        `${blank.b.id} is unreachable: ssh: connect to host b-host port 22: Connection refused`,
      )
      assert.strictEqual(blankRun.action, `Run it again once vibest environment ls shows ${blank.b.id} as connected.`)

      const blankGet = yield* Effect.flip(
        withHeaders(blank.a.raw["server.session"]["session.get"]({ params: { sessionId: "ses_deadbeef" } }), {
          ...sessionHeaders({ sessionId: blank.entryId, projectId: blank.a.project }),
          [ENVIRONMENT_ID_HEADER]: blank.b.id,
        }),
      )

      assert.strictEqual(blankGet._tag, "EnvironmentUnavailable")
      assert.strictEqual(
        blankGet.message,
        `${blank.b.id} is unreachable: ssh: connect to host b-host port 22: Connection refused`,
      )
      assert.strictEqual(blankGet.action, `Run it again once vibest environment ls shows ${blank.b.id} as connected.`)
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

          const expectedName = callsMe || selfName || selfId
          const noRepo = yield* Effect.flip(run(url, COMMIT))
          assert.strictEqual(noRepo._tag, "NoProject")
          assert.strictEqual(noRepo.message, `${expectedName} has no checkout of ${url}`)
          assert.strictEqual(
            noRepo.action,
            `Run vibest project clone ${url} --environment ${expectedName}, then run it again; no session was started.`,
          )

          const checkout = `${yield* tempDirectory("vibest-shop-")}/my shop`
          yield* git.repository(checkout, { ...REPOSITORY, origin: url })
          yield* projects.createProject(checkout, [{ path: checkout, url }])

          const noCommit = yield* Effect.flip(run(url, "3f2a91c"))
          assert.strictEqual(noCommit._tag, "NoCommit")
          assert.strictEqual(noCommit.message, `${expectedName}'s checkout ${checkout} does not have 3f2a91c`)
          assert.strictEqual(
            noCommit.action,
            `Push it, run git -C '${checkout}' fetch on ${expectedName}, then run it again; no session was started.`,
          )
        })

      yield* check("host-b", "work")
      yield* check("")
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

      assert.strictEqual(got._tag, "SessionNotFound")
      assert.strictEqual(got.message, `No session ${missingId} here`)
      assert.strictEqual(got.action, wantAction)

      const sent = yield* Effect.flip(
        asEntry(
          a.raw["server.session"]["session.send"]({
            headers: {},
            params: { sessionId: missingId },
            payload: { text: "hi" },
          }),
        ),
      )

      assert.strictEqual(sent._tag, "SessionNotFound")
      assert.strictEqual(sent.message, `No session ${missingId} here`)
      assert.strictEqual(sent.action, wantAction)

      const resumed = yield* Effect.flip(
        a.cli(
          a.raw["server.session"]["session.attach"]({
            payload: { callerEnv: {}, sessionId: missingId, harnessSession: "continue" },
          }),
        ),
      )

      assert.strictEqual(resumed._tag, "SessionNotFound")
      assert.strictEqual(
        resumed.message,
        `no session ${missingId} in this project; vibest ls --stopped lists its sessions`,
      )
      assert.strictEqual(resumed.action, "")
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
