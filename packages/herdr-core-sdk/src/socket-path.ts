import { Config, Context, Effect, Layer, Option, Path } from "effect"

const env = (name: string) => Config.option(Config.String(name)).pipe(Config.map(Option.filter((v) => v !== "")))

export const DEFAULT_SESSION = "default"

export interface SocketHostInput {
  readonly uid?: number | undefined
  readonly isDirectory?: (dir: string) => boolean
}

export class SocketHost extends Context.Service<
  SocketHost,
  {
    readonly uid: number | undefined
    readonly isDirectory: (dir: string) => Effect.Effect<boolean>
  }
>()("@vibest/herdr-core-sdk/SocketHost") {
  static readonly testLayer = (host: SocketHostInput = {}) =>
    Layer.succeed(SocketHost, {
      uid: host.uid,
      isDirectory: (dir) => Effect.sync(() => host.isDirectory?.(dir) ?? false),
    })
}

export const defaultSocketPath = Effect.fn("defaultSocketPath")(function* () {
  const override = yield* env("HC_SOCKET")

  if (Option.isSome(override)) return override.value
  const path = yield* Path.Path
  const session = Option.getOrElse(yield* env("HC_SESSION"), () => DEFAULT_SESSION)
  const runtimeDir = yield* env("XDG_RUNTIME_DIR")

  if (Option.isSome(runtimeDir)) return path.join(runtimeDir.value, "herdr-core", `${session}.sock`)
  const host = yield* SocketHost

  if (host.uid !== undefined) {
    const userRun = `/run/user/${host.uid}`

    if (yield* host.isDirectory(userRun)) return path.join(userRun, "herdr-core", `${session}.sock`)
  }

  const stateHome = yield* env("XDG_STATE_HOME")

  const state = Option.isSome(stateHome)
    ? stateHome.value
    : path.join(
        Option.getOrElse(yield* env("HOME"), () => "/tmp"),
        ".local",
        "state",
      )

  return path.join(state, "herdr-core", session, `${session}.sock`)
})
