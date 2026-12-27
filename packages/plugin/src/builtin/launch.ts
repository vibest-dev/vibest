import { inside, shellQuote } from "@vibest/schema/layout"
import { Config, Context, Data, Effect, FileSystem, Option, Path, Predicate, Random } from "effect"

import type { Launch } from "./runtime.ts"

export type { Launch } from "./runtime.ts"

export class LaunchDirUnsafe extends Data.TaggedError("LaunchDirUnsafe")<{ readonly message: string }> {}

export interface LinkInfo {
  readonly symlink: boolean
  readonly directory: boolean
  readonly uid: number
  readonly mode: number
}

export const UserPlatform = Context.Reference<{
  readonly uid: number | undefined
  readonly lstat: (path: string) => Promise<LinkInfo>
}>("@vibest/plugin/UserPlatform", {
  defaultValue: () => ({ uid: undefined, lstat: () => Promise.reject(new Error("no lstat on this platform")) }),
})

export const privateTmp = Effect.fn("privateTmp")(function* (tmpdir: string, fallbackParent: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const unsafe = (message: string) => new LaunchDirUnsafe({ message })

  const user = yield* UserPlatform

  if (user.uid === undefined) return yield* unsafe("this platform has no user id")
  const dir = path.join(tmpdir === "" ? fallbackParent : tmpdir, `vibest-${user.uid}`)
  yield* fs
    .makeDirectory(dir, { mode: 0o700 })
    .pipe(
      Effect.catchTag("PlatformError", (e) =>
        Predicate.isTagged(e.reason, "AlreadyExists") ? Effect.void : Effect.fail(unsafe(e.message)),
      ),
    )
  const st = yield* Effect.tryPromise({ try: () => user.lstat(dir), catch: (e) => unsafe(`${dir}: ${String(e)}`) })

  if (st.symlink || !st.directory || st.uid !== user.uid || (st.mode & 0o777) !== 0o700)
    return yield* unsafe(
      `${dir} is not a private directory of this user (it must be a directory, not a symlink, owned by uid ${user.uid} with mode 0700); remove it or set TMPDIR`,
    )

  return dir
})

export const launchRoot = Effect.gen(function* () {
  return yield* privateTmp(
    Option.getOrElse(yield* Config.option(Config.String("TMPDIR")), () => ""),
    "/tmp",
  )
})

const writeAtomic = Effect.fn("writeAtomic")(function* (file: string, content: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  yield* fs.makeDirectory(path.dirname(file), { recursive: true })
  const tmp = `${file}.${yield* Random.nextIntBetween(0, 2 ** 31)}.tmp`
  yield* fs.writeFileString(tmp, content)
  yield* fs.rename(tmp, file)
})

const launchFile = (id: string, name: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path

    return inside(path, yield* launchRoot, id, name)
  })

const writeFirstInput = (id: string, text: string) =>
  Effect.gen(function* () {
    const file = yield* launchFile(id, "first-input.md")
    yield* writeAtomic(file, text)

    return file
  })

export const removeLaunchFiles = (id: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    yield* fs.remove(inside(path, yield* launchRoot, id), { recursive: true, force: true })
  }).pipe(Effect.ignore)

export const SHELL_HANDOFF: ReadonlyArray<string> = ["sh", "-c", '"$@"; exec "${SHELL:-/bin/sh}"', "sh"]

const INTERACTIVE_SHELLS = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh", "tcsh", "nu"])

const POSIX_SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"])

export const programName = (name: string) => name.replace(/^-/, "").replace(/^.*\//, "")

export const isInteractiveShell = (name: string) => INTERACTIVE_SHELLS.has(programName(name))

export const inLoginShell = (shell: string, argv: ReadonlyArray<string>): ReadonlyArray<string> => {
  const name = shell.replace(/^.*\//, "")

  if (POSIX_SHELLS.has(name)) return [shell, "-lic", '"$@"; exec "$0" -li', shell, ...argv]

  if (name === "fish") return [shell, "-lic", "command $argv[2..]; exec $argv[1] -li", shell, ...argv]

  return ["/bin/sh", "-c", '"$@"; exec "$0" -i', shell, ...argv]
}

export const isShellHandoff = (launch: Launch) =>
  launch.prompt === undefined &&
  launch.argv.length === SHELL_HANDOFF.length &&
  launch.argv.every((arg, i) => arg === SHELL_HANDOFF[i])

const IDENTITY_ENV = ["VIBEST_SESSION_ID", "VIBEST_PROCESS_ID", "VIBEST_HOME", "VIBEST_CLI_PATH"] as const

const prefixEnv = (launch: Launch) => [
  ...IDENTITY_ENV.flatMap((key) => {
    const value = launch.env[key]

    return value === undefined ? [] : [`${key}=${value}`]
  }),
  ...Object.entries(launch.launchEnv ?? {}).map(([key, value]) => `${key}=${value}`),
]

const TERMINAL_RESUME_TOKEN = "OSC7577_TOKEN"

const MESSAGE_FROM_FILE = 'm=$(cat -- "$0") || exit 1; exec "$@" "$m"'

const messageFromFile = (argv: ReadonlyArray<string>, file: string) => ["sh", "-c", MESSAGE_FROM_FILE, file, ...argv]

export const launchLine = Effect.fn("launchLine")(function* (launch: Launch) {
  const id = launch.env.VIBEST_SESSION_ID

  if (launch.prompt !== undefined && id === undefined)
    return yield* Effect.die("a launch with a prompt has no session id")

  const argv =
    launch.prompt === undefined || id === undefined
      ? [...launch.argv]
      : messageFromFile(launch.argv.slice(0, -1), yield* writeFirstInput(id, launch.prompt))

  const prefix = prefixEnv(launch)

  return prefix.length === 0 ? argv : ["env", "-u", TERMINAL_RESUME_TOKEN, ...prefix, ...argv]
})

const shellLine = (argv: ReadonlyArray<string>) => argv.map(shellQuote).join(" ")

export const typedLine = Effect.fn("typedLine")(function* (launch: Launch) {
  const line = shellLine(yield* launchLine(launch))
  const id = launch.env.VIBEST_SESSION_ID

  if (id === undefined) return line
  const script = yield* launchFile(id, "launch.sh")
  yield* writeAtomic(script, `exec ${line}\n`)

  return shellLine(["sh", script])
})
