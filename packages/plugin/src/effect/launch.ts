import { shellQuote } from "@vibest/schema/layout"
import {
  Clock,
  Config,
  Context,
  Data,
  Deferred,
  Duration,
  Effect,
  FileSystem,
  Option,
  Path,
  Predicate,
  Random,
  Schedule,
} from "effect"

import { reconnectSchedule } from "./reconnect.ts"
import { type Launch, RuntimeError } from "./runtime.ts"

export type { Launch } from "./runtime.ts"

export class SystemPromptDirUnsafe extends Data.TaggedError("SystemPromptDirUnsafe")<{ readonly message: string }> {}

export interface LinkInfo {
  readonly symlink: boolean
  readonly directory: boolean
  readonly uid: number
  readonly mode: number
}

export const UserPlatform = Context.Reference<{
  readonly uid: number | undefined
  readonly lstat: (path: string) => Promise<LinkInfo>
}>("vibest/UserPlatform", {
  defaultValue: () => ({ uid: undefined, lstat: () => Promise.reject(new Error("no lstat on this platform")) }),
})

export const privateTmp = Effect.fn("privateTmp")(function* (tmpdir: string, fallbackParent: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const unsafe = (message: string) => new SystemPromptDirUnsafe({ message })

  if (tmpdir !== "") {
    const dir = path.join(tmpdir, "vibest")
    yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 }).pipe(Effect.mapError((e) => unsafe(e.message)))

    return dir
  }

  const user = yield* UserPlatform

  if (user.uid === undefined) return yield* unsafe("TMPDIR is not set and this platform has no user id")
  const dir = path.join(fallbackParent, `vibest-${user.uid}`)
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

export const systemPromptRoot = Effect.gen(function* () {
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

const promptFile = (id: string, name: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path

    return path.join(yield* systemPromptRoot, id, name)
  })

export const systemPromptFile = (id: string) => promptFile(id, "system-prompt.md")

export const writeSystemPrompt = (id: string, text: string) =>
  Effect.gen(function* () {
    const file = yield* systemPromptFile(id)
    yield* writeAtomic(file, text)

    return file
  })

const writeFirstInput = (id: string, text: string) =>
  Effect.gen(function* () {
    const file = yield* promptFile(id, "first-input.md")
    yield* writeAtomic(file, text)

    return file
  })

export const removeSystemPrompt = (id: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    yield* fs.remove(path.join(yield* systemPromptRoot, id), { recursive: true, force: true })
  }).pipe(Effect.ignore)

export const SHELL_HANDOFF: ReadonlyArray<string> = ["sh", "-c", '"$@"; exec "${SHELL:-/bin/sh}"', "sh"]

export const isShellHandoff = (launch: Launch) =>
  launch.prompt === undefined &&
  launch.argv.length === SHELL_HANDOFF.length &&
  launch.argv.every((arg, i) => arg === SHELL_HANDOFF[i])

const IDENTITY_ENV = [
  "VIBEST_SESSION_ID",
  "VIBEST_PROCESS",
  "VIBEST_EXECUTION",
  "VIBEST_PROJECT_ID",
  "VIBEST_PROJECT_DIR",
  "VIBEST_SCRATCHPAD_DIR",
  "VIBEST_ISSUE_ID",
  "VIBEST_HARNESS",
  "VIBEST_RUNTIME",
  "VIBEST_HOME",
  "VIBEST_CLI",
] as const

const UNSET_WHEN_OMITTED = ["VIBEST_EXECUTION"] as const

const identityArgs = (env: Readonly<Record<string, string>>) => [
  ...UNSET_WHEN_OMITTED.flatMap((key) => (env[key] === undefined ? ["-u", key] : [])),
  ...IDENTITY_ENV.flatMap((key) => {
    const value = env[key]

    return value === undefined ? [] : [`${key}=${value}`]
  }),
]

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

  const prefix = identityArgs(launch.env)

  return prefix.length === 0 ? argv : ["env", ...prefix, ...argv]
})

const shellLine = (argv: ReadonlyArray<string>) => argv.map(shellQuote).join(" ")

export const typedLine = Effect.fn("typedLine")(function* (launch: Launch) {
  const line = shellLine(yield* launchLine(launch))
  const id = launch.env.VIBEST_SESSION_ID

  if (id === undefined) return line
  const script = yield* promptFile(id, "launch.sh")
  yield* writeAtomic(script, `exec ${line}\n`)

  return shellLine(["sh", script])
})

const INTERACTIVE_SHELLS = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh", "tcsh", "nu"])

const POSIX_SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"])

export const programName = (name: string) => name.replace(/^-/, "").replace(/^.*\//, "")

export const isInteractiveShell = (name: string) => INTERACTIVE_SHELLS.has(programName(name))

export const inLoginShell = (shell: string, argv: ReadonlyArray<string>): ReadonlyArray<string> => {
  const name = programName(shell)

  if (POSIX_SHELLS.has(name)) return [shell, "-lic", '"$@"; exec "$0" -li', shell, ...argv]

  if (name === "fish") return [shell, "-lic", "command $argv[2..]; exec $argv[1] -li", shell, ...argv]

  return ["/bin/sh", "-c", '"$@"; exec "$0" -i', shell, ...argv]
}

const SHELL_WAIT = Duration.seconds(30)

export const shellWaiters = () => {
  const waiting = new Map<string, Set<Deferred.Deferred<void>>>()

  const wake = (key: string) =>
    Effect.forEach(waiting.get(key) ?? [], (waiter) => Deferred.succeed(waiter, undefined), { discard: true })

  const backToShell = <E>(key: string, terminal: string, atShell: Effect.Effect<boolean, E>) =>
    Deferred.make<void>().pipe(
      Effect.flatMap((back) => {
        const waiters = waiting.get(key) ?? new Set()
        waiting.set(key, waiters.add(back))

        return atShell.pipe(
          Effect.flatMap((ready) =>
            ready
              ? Effect.void
              : Deferred.await(back).pipe(
                  Effect.timeoutOrElse({
                    duration: SHELL_WAIT,
                    orElse: () =>
                      Effect.fail(
                        new RuntimeError({
                          code: "busy",
                          message: `terminal ${terminal} did not come back to its shell within ${Duration.format(SHELL_WAIT)}`,
                        }),
                      ),
                  }),
                ),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              waiters.delete(back)

              if (waiters.size === 0 && waiting.get(key) === waiters) waiting.delete(key)
            }),
          ),
        )
      }),
    )

  return { wake, backToShell }
}

const FOLLOW_BACKOFF = reconnectSchedule({ first: Duration.millis(500), max: Duration.seconds(30) })

export const follow = <R>(
  subscribeOnce: Effect.Effect<boolean, never, R>,
  onSubscribed: Effect.Effect<void>,
  attempts = Number.POSITIVE_INFINITY,
) =>
  Effect.gen(function* () {
    let failures = 0
    let step = yield* Schedule.toStep(FOLLOW_BACKOFF)

    while (failures < attempts) {
      const subscribed = yield* subscribeOnce

      if (subscribed) {
        yield* onSubscribed
        step = yield* Schedule.toStep(FOLLOW_BACKOFF)
      }

      failures = subscribed ? 1 : failures + 1
      const [, delay] = yield* Effect.orDie(step(yield* Clock.currentTimeMillis, undefined))
      yield* Effect.sleep(delay)
    }
  })
