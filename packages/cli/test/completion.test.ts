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

const topLevel = {
  zsh: (script: string) =>
    [...(script.match(/commands=\(\n([\s\S]*?)\n {2}\)/)?.[1] ?? "").matchAll(/^ {4}'([\w-]+):/gm)].map((m) => m[1]),
  bash: (script: string) =>
    [...(script.match(/^ {2}_vibest--choices "\$cur" "\$_comp_word" (.*)$/m)?.[1] ?? "").matchAll(/'([\w-]+)'/g)].map(
      (m) => m[1],
    ),
  fish: (script: string) =>
    [...script.matchAll(/^complete -c vibest -n '__fish_use_subcommand' -f -a '([\w-]+)'/gm)].map((m) => m[1]),
}

const opening = {
  zsh: "#compdef vibest",
  bash: "###-begin-vibest-completions-###",
  fish: "###-begin-vibest-completions-###",
}

describe("vibest completion", () => {
  for (const shell of ["zsh", "bash", "fish"] as const)
    it.effect(
      `${shell} prints the same script as --completions, listing current commands and no hidden or removed ones`,
      () =>
        Effect.gen(function* () {
          const [command, flag] = yield* Effect.all([vibest(["completion", shell]), vibest(["--completions", shell])])
          assert.deepStrictEqual([command.code, flag.code], [0, 0])
          assert.strictEqual(command.stdout, flag.stdout)
          assert.isTrue(command.stdout.startsWith(opening[shell]))

          const commands = topLevel[shell](command.stdout)

          for (const name of ["run", "ls", "task", "attention", "skill", "harness", "completion"])
            assert.include(commands, name)

          for (const name of ["models", "subscriptions", "plugins", "events", "connect", "herdr"])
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
