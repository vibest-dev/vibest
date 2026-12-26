import { assert, describe, it } from "@effect/vitest"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { LoginShell } from "@vibest/core/login-shell"
import { ConfigProvider, Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"

const env = ConfigProvider.layer(ConfigProvider.fromUnknown({ PATH: "/usr/bin:/bin", SHELL: "/bin/zsh" }))

describe("the PATH vibestd starts with", () => {
  it.effect("is the login shell's, then what only the starting shell had", () => {
    const spawner = FakeSpawner.make(() => ({ stdout: "PATH=/printed by an rc\nHOME=/home\nPATH=/node/bin:/bin\n" }))

    return Effect.gen(function* () {
      assert.strictEqual(yield* LoginShell.path, "/node/bin:/bin:/usr/bin")
      assert.deepStrictEqual(
        spawner.calls.map((call) => call.line),
        ["/bin/zsh -lic env"],
      )
    }).pipe(Effect.provide([spawner.layer, env]))
  })

  it.effect("stays the starting shell's when the login shell does not end within 8 seconds", () => {
    const spawner = FakeSpawner.make(() => Effect.never)

    return Effect.gen(function* () {
      const path = yield* Effect.forkChild(LoginShell.path)
      yield* TestClock.adjust("8 seconds")
      assert.strictEqual(yield* Fiber.join(path), "/usr/bin:/bin")
    }).pipe(Effect.provide([spawner.layer, env]))
  })
})
