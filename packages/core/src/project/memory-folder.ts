import { Effect, FileSystem, Option } from "effect"

const isDirectory = (fs: FileSystem.FileSystem, target: string) =>
  fs.stat(target).pipe(
    Effect.map((info) => info.type === "Directory"),
    Effect.orElseSucceed(() => false),
  )

const exists = (fs: FileSystem.FileSystem, target: string) =>
  fs.stat(target).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  )

const stamp = () => new Date().toISOString().replace(/[:.]/g, "")

const sidePath = (dest: string, when: string, n: number) => {
  const slash = dest.lastIndexOf("/")
  const dir = slash < 0 ? "" : dest.slice(0, slash + 1)
  const base = dest.slice(slash + 1)
  const dot = base.lastIndexOf(".")
  const stem = dot > 0 ? base.slice(0, dot) : base
  const ext = dot > 0 ? base.slice(dot) : ""
  const extra = n === 0 ? "" : `-${n}`

  return `${dir}${stem}.from-memories-${when}${extra}${ext}`
}

const sameBytes = (fs: FileSystem.FileSystem, left: string, right: string) =>
  Effect.gen(function* () {
    const a = yield* fs.readFile(left).pipe(Effect.option)
    const b = yield* fs.readFile(right).pipe(Effect.option)

    if (Option.isNone(a) || Option.isNone(b) || a.value.length !== b.value.length) return false

    return a.value.every((byte, i) => byte === b.value[i])
  })

const placeFile = (fs: FileSystem.FileSystem, src: string, dest: string, rel: string) =>
  Effect.gen(function* () {
    const slash = dest.lastIndexOf("/")

    if (slash > 0) yield* fs.makeDirectory(dest.slice(0, slash), { recursive: true }).pipe(Effect.ignore)

    if (!(yield* exists(fs, dest))) {
      const moved = yield* fs.rename(src, dest).pipe(
        Effect.as(true),
        Effect.catch(() => Effect.succeed(false)),
      )

      if (moved || !(yield* exists(fs, src))) return
    }

    if (!(yield* exists(fs, src))) return

    if (yield* sameBytes(fs, src, dest)) {
      yield* fs.remove(src).pipe(Effect.ignore)

      return
    }

    const when = stamp()

    for (let n = 0; n < 100; n++) {
      const side = sidePath(dest, when, n)

      const kept = yield* fs.rename(src, side).pipe(
        Effect.as(side),
        Effect.catch(() => Effect.succeed(undefined)),
      )

      if (kept !== undefined) {
        yield* Effect.logWarning(`kept memories/${rel} as ${kept}`)

        return
      }

      if (!(yield* exists(fs, src))) return
    }
  })

const removeIfEmpty = (fs: FileSystem.FileSystem, dir: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    const names = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => undefined))

    if (names === undefined) return

    for (const name of names) {
      const child = `${dir}/${name}`

      if (yield* isDirectory(fs, child)) yield* removeIfEmpty(fs, child)
    }

    const left = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => ["kept"]))

    if (left.length === 0) yield* fs.remove(dir, { recursive: true }).pipe(Effect.ignore)
  })

const fold = (fs: FileSystem.FileSystem, legacy: string, current: string) =>
  Effect.gen(function* () {
    const names = yield* fs.readDirectory(legacy, { recursive: true }).pipe(Effect.orElseSucceed(() => []))

    for (const rel of [...names].sort()) {
      const normalized = rel.split(/[/\\]/).join("/")
      const src = `${legacy}/${normalized}`
      const info = yield* fs.stat(src).pipe(Effect.option)

      if (Option.isNone(info) || info.value.type === "Directory") continue

      yield* placeFile(fs, src, `${current}/${normalized}`, normalized)
    }

    yield* removeIfEmpty(fs, legacy)
  })

export const migrateProjectMemory = Effect.fn("migrateProjectMemory")(function* (
  fs: FileSystem.FileSystem,
  projectDir: string,
) {
  const legacy = `${projectDir}/memories`
  const current = `${projectDir}/memory`

  if (!(yield* isDirectory(fs, legacy))) return

  if (!(yield* isDirectory(fs, current))) {
    const renamed = yield* fs.rename(legacy, current).pipe(
      Effect.as(true),
      Effect.catch(() => Effect.succeed(false)),
    )

    if (renamed || !(yield* isDirectory(fs, legacy))) return
  }

  yield* fold(fs, legacy, current)
})
