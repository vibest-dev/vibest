import { assert, describe, it } from "@effect/vitest"
import { runVibest, tempDirectory } from "@vibest/testkit/fakes"
import { Effect, Path } from "effect"

import * as Platform from "#platform"

const TIMEOUT = 30_000

const vibest = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const home = yield* tempDirectory("vibest-completion-")

    return yield* runVibest(home, { HOME: home, VIBEST_HOME: path.join(home, "vibest") }, args)
  })

const opening = {
  zsh: "#compdef vibest",
  bash: "_vibest() {",
  fish: "# Print an optspec for argparse",
}

const topLevel = (script: string) =>
  [...script.matchAll(/opts="([^"]*)"/g)].map((m) => m[1]!.split(" ")).find((opts) => opts.includes("--new")) ?? []

describe("vibest completion", () => {
  for (const shell of ["zsh", "bash", "fish"] as const)
    it.effect(
      `${shell} prints a script listing current commands and no hidden or removed ones`,
      () =>
        Effect.gen(function* () {
          const command = yield* vibest(["completion", shell])
          assert.strictEqual(command.code, 0)
          assert.isTrue(command.stdout.startsWith(opening[shell]))

          if (shell !== "bash") return

          const commands = topLevel(command.stdout)

          for (const name of ["run", "ls", "issue", "attention", "skill", "harness", "completion"])
            assert.include(commands, name)

          for (const name of ["subscriptions", "plugins", "events", "connect", "login"])
            assert.notInclude(commands, name)
        }).pipe(Effect.provide(Platform.services)),
      TIMEOUT,
    )

  it.effect(
    "refuses a shell it does not support",
    () =>
      Effect.gen(function* () {
        const r = yield* vibest(["completion", "tcsh"])
        assert.notStrictEqual(r.code, 0)
        assert.strictEqual(r.stdout.includes("#compdef"), false)
      }).pipe(Effect.provide(Platform.services)),
    TIMEOUT,
  )
})
