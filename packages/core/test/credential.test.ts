import { assert, describe, it } from "@effect/vitest"
import { Credential } from "@vibest/core/provider/credential"
import { SecretStore } from "@vibest/core/secret/store"
import { Credential as Schemas, Integration } from "@vibest/schema/provider"
import { Deferred, Effect, Exit, Fiber, Layer, Ref } from "effect"

const memoryStore = Layer.effect(
  SecretStore.Service,
  Effect.gen(function* () {
    const document = yield* Ref.make<SecretStore.Document>({ credentials: [], secrets: [] })

    return SecretStore.Service.of({
      read: Ref.get(document),
      snapshot: () => Ref.getUnsafe(document),
      update: (change) =>
        Ref.get(document).pipe(
          Effect.flatMap(change),
          Effect.flatMap(([next, result]) => Ref.set(document, next).pipe(Effect.as(result))),
        ),
    })
  }),
)

const layer = Credential.layer.pipe(Layer.provide(memoryStore))

const token = (access: string): Schemas.OAuth => ({
  type: "oauth",
  methodID: Integration.MethodID.make("mcp_a"),
  access,
  refresh: `refresh-${access}`,
  expires: 0,
})

const signIn = Effect.gen(function* () {
  const credentials = yield* Credential.Service

  return yield* credentials.create({ integrationID: Integration.ID.make("mcp_a"), label: "a", value: token("v1") })
})

const accessOf = (entry: Schemas.Entry | undefined) => (entry?.value.type === "oauth" ? entry.value.access : undefined)

describe("Credential.refresh", () => {
  it.effect("runs one refresh for concurrent callers that saw the same token", () =>
    Effect.gen(function* () {
      const credentials = yield* Credential.Service
      const created = yield* signIn
      const calls = yield* Ref.make(0)
      const stale = (value: Schemas.OAuth) => value.access === "v1"

      const refresh = credentials.refresh(created.id, {
        stale,
        refresh: () => Ref.update(calls, (n) => n + 1).pipe(Effect.as(token("v2"))),
        rejected: () => false,
      })

      const [first, second] = yield* Effect.all([refresh, refresh], { concurrency: 2 })

      assert.strictEqual(yield* Ref.get(calls), 1)
      assert.strictEqual(accessOf(first), "v2")
      assert.strictEqual(accessOf(second), "v2")
    }).pipe(Effect.provide(layer)),
  )

  it.effect("a rejected refresh removes the credential, a transient failure keeps it", () =>
    Effect.gen(function* () {
      const credentials = yield* Credential.Service
      const created = yield* signIn

      const failing = (rejected: boolean) =>
        credentials.refresh(created.id, {
          stale: () => true,
          refresh: () => Effect.fail("refused"),
          rejected: () => rejected,
        })

      assert.isTrue(Exit.isFailure(yield* Effect.exit(failing(false))))
      assert.strictEqual(accessOf(yield* credentials.get(created.id)), "v1")
      assert.isTrue(Exit.isFailure(yield* Effect.exit(failing(true))))
      assert.isUndefined(yield* credentials.get(created.id))
    }).pipe(Effect.provide(layer)),
  )

  it.effect("a logout during a refresh drops the refreshed token", () =>
    Effect.gen(function* () {
      const credentials = yield* Credential.Service
      const created = yield* signIn
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()

      const fiber = yield* credentials
        .refresh(created.id, {
          stale: () => true,
          refresh: () =>
            Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release)), Effect.as(token("v2"))),
          rejected: () => false,
        })
        .pipe(Effect.forkChild)

      yield* Deferred.await(started)
      yield* credentials.remove(created.id)
      yield* Deferred.succeed(release, undefined)

      assert.isUndefined(yield* Fiber.join(fiber))
      assert.isUndefined(yield* credentials.get(created.id))
    }).pipe(Effect.provide(layer)),
  )
})
