import { assert, describe, it } from "@effect/vitest"
import { Bus, SessionGitChanged } from "@vibest/core/bus"
import { Config } from "@vibest/core/config"
import { PlatformNode } from "@vibest/core/effect/platform"
import { session, testIdentityLayer } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { harnessesLayer, PI } from "@vibest/core/fakes/harnesses"
import { fakeRandom } from "@vibest/core/fakes/secure-random"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Harnesses } from "@vibest/core/harness/registry"
import { Identity } from "@vibest/core/identity"
import { ProjectStore } from "@vibest/core/project/store"
import { Runtimes } from "@vibest/core/runtime/registry"
import { Infos } from "@vibest/core/session/infos"
import { SessionLive } from "@vibest/core/session/live"
import { SessionStore } from "@vibest/core/session/store"
import { Git } from "@vibest/core/worktree/git"
import { Session } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Deferred, Effect, Fiber, FileSystem, Layer, Path, PubSub, Stream } from "effect"

const FAST_A = Session.Id.make("ses_ffffffffffff0aaaaaaaaaaaaa")
const FAST_B = Session.Id.make("ses_ffffffffffff0bbbbbbbbbbbbb")
const SLOW = Session.Id.make("ses_ffffffffffff0ccccccccccccc")

const layer = (gitLayer: Layer.Layer<Git.Service>, files: ReadonlySet<string>) =>
  LayerNode.compile(LayerNode.group([Infos.node, SessionLive.node, SessionStore.node, ProjectStore.node, Bus.node]), {
    replacements: [
      Config.node.replace(Config.testLayer()),
      Identity.node.replace(testIdentityLayer),
      PlatformNode.sqlClientLayer.replace(Layer.succeed(PlatformNode.SqlClientLayer, Layer.fresh(memorySqlOnly))),
      PlatformNode.secureRandom.replace(fakeRandom),
      PlatformNode.childProcessSpawner.replace(FakeSpawner.make(() => ({ exitCode: 1 })).layer),
      PlatformNode.fileSystem.replace(
        FileSystem.layerNoop({
          exists: (p) => Effect.sync(() => files.has(p)),
          realPath: (p) => Effect.succeed(p),
        }),
      ),
      PlatformNode.path.replace(Path.layer),
      Runtimes.hostEnvNode.replace(Layer.succeed(Runtimes.HostEnv, { drop: () => {} })),
      Git.node.replace(gitLayer),
    ],
  }).pipe(Layer.provide(harnessesLayer()))

describe("SessionInfos.statuses", () => {
  it.effect(
    "groups sessions by worktree per request, publishes each repository as soon as it finishes, and never lets a slower older read overwrite a newer one",
    () =>
      Effect.gen(function* () {
        const slowStarted = yield* Deferred.make<void>()
        const releaseSlow = yield* Deferred.make<void>()
        let fastCalls = 0
        let slowCalls = 0
        let slowBranch = "old"

        const gitLayer = Layer.succeed(
          Git.Service,
          Git.Service.of({
            inspect: (dir) =>
              Effect.succeed({
                mainCheckout: dir,
                isMainCheckout: true,
                remoteUrl: () => Effect.succeed(undefined),
              }),
            mainCheckout: (dir) => Effect.succeed(dir),
            topLevel: (dir) => Effect.succeed(dir),
            insideWorkTree: () => Effect.succeed(true),
            isMainCheckout: () => Effect.succeed(true),
            originUrl: () => Effect.succeed(undefined),
            remoteUrl: () => Effect.succeed(undefined),
            currentBranch: () => Effect.succeed("main"),
            uncommitted: () => Effect.succeed([]),
            copyRepository: () => Effect.void,
            clone: () => Stream.empty,
            addWorktree: () => Effect.void,
            head: () => Effect.succeed("0000000"),
            startCommit: () => Effect.succeed("0000000"),
            hasCommit: () => Effect.succeed(true),
            removeWorktree: () => Effect.void,
            archiveWorktree: () => Effect.succeed(undefined),
            linkedWorktrees: () => Effect.succeed([]),
            includedFiles: () => Effect.succeed([]),
            ignored: () => Effect.succeed([]),
            state: (worktree) => {
              if (worktree === "/fast") {
                fastCalls++

                return Effect.succeed({ branch: "fast", pushed: true, saved: true, why: "" })
              }

              const call = ++slowCalls

              if (call === 1) {
                const seen = slowBranch

                return Deferred.succeed(slowStarted, undefined).pipe(
                  Effect.andThen(Deferred.await(releaseSlow)),
                  Effect.as({ branch: seen, pushed: true, saved: true, why: "" }),
                )
              }

              return Effect.succeed({ branch: slowBranch, pushed: true, saved: true, why: "" })
            },
          }),
        )

        const env = layer(gitLayer, new Set(["/fast", "/slow"]))

        yield* Effect.gen(function* () {
          const bus = yield* Bus.Service
          const sessions = yield* SessionStore.Service
          const live = yield* SessionLive.Service
          const infos = yield* Infos.Service
          const fastProject = yield* projectOf("/fast")
          const slowProject = yield* projectOf("/slow")

          yield* sessions.insertSession(session(FAST_A), fastProject, { cwd: "/fast" })
          yield* sessions.insertSession(session(FAST_B), fastProject, { cwd: "/fast" })
          yield* sessions.insertSession(session(SLOW), slowProject, { cwd: "/slow" })

          const changes = yield* bus.subscribe([SessionGitChanged])
          const first = yield* Effect.forkChild(infos.statuses())
          yield* Deferred.await(slowStarted)

          const emitted = [
            (yield* PubSub.take(changes)).data.sessionId,
            (yield* PubSub.take(changes)).data.sessionId,
          ].sort()

          assert.deepStrictEqual(emitted, [FAST_A, FAST_B].sort())
          assert.strictEqual(fastCalls, 1)
          assert.deepStrictEqual(yield* live.git(FAST_A), {
            type: "known",
            branch: "fast",
            pushed: true,
            saved: true,
            why: "",
          })
          assert.isUndefined(yield* live.git(SLOW))

          slowBranch = "switched"
          const fresh = yield* infos.status(SLOW)
          assert.strictEqual(fresh.git?.type, "known")

          if (fresh.git?.type === "known") assert.strictEqual(fresh.git.branch, "switched")
          assert.strictEqual(slowCalls, 2)
          assert.strictEqual((yield* PubSub.take(changes)).data.sessionId, SLOW)

          yield* Deferred.succeed(releaseSlow, undefined)
          yield* Fiber.join(first)

          assert.deepStrictEqual(yield* live.git(SLOW), {
            type: "known",
            branch: "switched",
            pushed: true,
            saved: true,
            why: "",
          })
          assert.deepStrictEqual(yield* PubSub.takeUpTo(changes, 10), [])
        }).pipe(Effect.provide(env), Effect.scoped)
      }),
  )

  it.effect("clears a stale working status after an interrupted or failed turn for a promptStartsTurn harness", () =>
    Effect.gen(function* () {
      const gitLayer = Layer.succeed(
        Git.Service,
        Git.Service.of({
          inspect: (dir) =>
            Effect.succeed({ mainCheckout: dir, isMainCheckout: true, remoteUrl: () => Effect.succeed(undefined) }),
          mainCheckout: (dir) => Effect.succeed(dir),
          topLevel: (dir) => Effect.succeed(dir),
          insideWorkTree: () => Effect.succeed(true),
          isMainCheckout: () => Effect.succeed(true),
          originUrl: () => Effect.succeed(undefined),
          remoteUrl: () => Effect.succeed(undefined),
          currentBranch: () => Effect.succeed("main"),
          uncommitted: () => Effect.succeed([]),
          copyRepository: () => Effect.void,
          clone: () => Stream.empty,
          addWorktree: () => Effect.void,
          head: () => Effect.succeed("0000000"),
          startCommit: () => Effect.succeed("0000000"),
          hasCommit: () => Effect.succeed(true),
          removeWorktree: () => Effect.void,
          archiveWorktree: () => Effect.succeed(undefined),
          linkedWorktrees: () => Effect.succeed([]),
          includedFiles: () => Effect.succeed([]),
          ignored: () => Effect.succeed([]),
          state: () => Effect.succeed({ branch: "main", pushed: true, saved: true, why: "" }),
        }),
      )

      const env = LayerNode.compile(
        LayerNode.group([Infos.node, SessionLive.node, SessionStore.node, ProjectStore.node, Bus.node]),
        {
          replacements: [
            Config.node.replace(Config.testLayer()),
            Identity.node.replace(testIdentityLayer),
            PlatformNode.sqlClientLayer.replace(Layer.succeed(PlatformNode.SqlClientLayer, Layer.fresh(memorySqlOnly))),
            PlatformNode.secureRandom.replace(fakeRandom),
            PlatformNode.childProcessSpawner.replace(FakeSpawner.make(() => ({ exitCode: 1 })).layer),
            PlatformNode.fileSystem.replace(
              FileSystem.layerNoop({
                exists: (p) => Effect.sync(() => p === "/fast"),
                realPath: (p) => Effect.succeed(p),
              }),
            ),
            PlatformNode.path.replace(Path.layer),
            Runtimes.hostEnvNode.replace(Layer.succeed(Runtimes.HostEnv, { drop: () => {} })),
            Harnesses.node.replace(
              harnessesLayer([
                {
                  ...PI,
                  id: "opencode",
                  binary: "opencode",
                  promptStartsTurn: true,
                  failureStatus: "idle",
                  delivery: "pull",
                },
              ]),
            ),
            Git.node.replace(gitLayer),
          ],
        },
      )

      yield* Effect.gen(function* () {
        const sessions = yield* SessionStore.Service
        const live = yield* SessionLive.Service
        const infos = yield* Infos.Service
        const project = yield* projectOf("/fast")

        yield* sessions.insertSession(session(FAST_A, { harnessId: "opencode" }), project, { cwd: "/fast" })
        yield* sessions.admitProcess(FAST_A, { harness: "opencode", runtime: "hc" }, undefined)
        yield* sessions.startObserved(FAST_A, "write a long answer", 100)
        yield* live.setStatus(FAST_A, "working")
        yield* sessions.endObserved(FAST_A, {
          harness: "opencode",
          status: "interrupted",
          reply: "partial",
          failure: undefined,
          limited: false,
          conversation: undefined,
          needsReady: false,
          at: 200,
        })

        assert.strictEqual((yield* infos.status(FAST_A)).status, "idle")

        yield* sessions.startObserved(FAST_A, "again", 300)
        yield* live.setStatus(FAST_A, "working")
        yield* sessions.endObserved(FAST_A, {
          harness: "opencode",
          status: "failed",
          reply: "",
          failure: "boom",
          limited: false,
          conversation: undefined,
          needsReady: false,
          at: 400,
        })

        assert.strictEqual((yield* infos.status(FAST_A)).status, "error")
      }).pipe(Effect.provide(env), Effect.scoped)
    }),
  )
})
