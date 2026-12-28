import { Config, Duration, Effect, Option } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export * as LoginShell from "./login-shell.ts"

const TIMEOUT = Duration.seconds(8)

export const shell = Config.String("SHELL").pipe(Config.withDefault("/bin/sh"))

export const environment = Effect.fn("LoginShell.environment")(function* (
  command: string,
  env?: { readonly PATH: undefined },
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

  return yield* spawner
    .string(
      ChildProcess.make(command, ["-lic", "env"], { stdin: "ignore", env, extendEnv: true, killSignal: "SIGKILL" }),
    )
    .pipe(
      Effect.timeoutOption(TIMEOUT),
      Effect.map(Option.getOrElse(() => "")),
      Effect.orElseSucceed(() => ""),
    )
})

export const valueIn = (env: string, name: string) =>
  env
    .split("\n")
    .findLast((line) => line.startsWith(`${name}=`))
    ?.slice(name.length + 1) || undefined

export const widen = (login: string, current: string) =>
  [...new Set([...login.split(":"), ...current.split(":")].filter(Boolean))].join(":")

export const path = Effect.gen(function* () {
  const current = yield* Config.String("PATH").pipe(Config.withDefault(""))
  const command = yield* shell
  const login = valueIn(yield* environment(command), "PATH")

  if (login === undefined) {
    yield* Effect.logWarning("the login shell gave no PATH; vibestd keeps the one it was started with", {
      shell: command,
    })

    return current
  }

  return widen(login, current)
})
