import fs from "node:fs/promises"

import { Effect, FileSystem, Option, Predicate } from "effect"

export interface Probe {
  readonly afterListing?: (dir: string) => Effect.Effect<void>
  readonly beforeLink?: (from: string, to: string) => Effect.Effect<void>
  readonly afterCompare?: (src: string) => Effect.Effect<void>
}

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

const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i])

const linkNew = (fs: FileSystem.FileSystem, from: string, to: string) =>
  fs.link(from, to).pipe(
    Effect.as(true),
    Effect.catch((_error) => Effect.succeed(false)),
  )

const unlink = (fs: FileSystem.FileSystem, target: string) => fs.remove(target).pipe(Effect.ignore)

const keepBeside = (fs: FileSystem.FileSystem, src: string, dest: string, rel: string, probe?: Probe) =>
  Effect.gen(function* () {
    const when = stamp()

    for (let n = 0; n < 100; n++) {
      const side = sidePath(dest, when, n)

      if (probe?.beforeLink !== undefined) yield* probe.beforeLink(src, side)

      const linked = yield* linkNew(fs, src, side)

      if (!linked) continue
      yield* unlink(fs, src)
      yield* Effect.logWarning(`kept memories/${rel} as ${side}`)

      return
    }
  })

const placeFile = (fs: FileSystem.FileSystem, src: string, dest: string, rel: string, probe?: Probe) =>
  Effect.gen(function* () {
    const slash = dest.lastIndexOf("/")

    if (slash > 0) yield* fs.makeDirectory(dest.slice(0, slash), { recursive: true }).pipe(Effect.ignore)

    if (probe?.beforeLink !== undefined) yield* probe.beforeLink(src, dest)

    if (yield* linkNew(fs, src, dest)) {
      yield* unlink(fs, src)

      return
    }

    if (!(yield* exists(fs, src))) return

    const before = yield* fs.readFile(src).pipe(Effect.option)
    const current = yield* fs.readFile(dest).pipe(Effect.option)

    if (Option.isNone(before)) return

    if (probe?.afterCompare !== undefined) yield* probe.afterCompare(src)

    if (Option.isSome(current) && equal(before.value, current.value)) {
      const again = yield* fs.readFile(src).pipe(Effect.option)

      if (Option.isSome(again) && equal(before.value, again.value)) {
        yield* unlink(fs, src)

        return
      }
    }

    yield* keepBeside(fs, src, dest, rel)
  })

const removeIfEmpty = (files: FileSystem.FileSystem, dir: string, probe?: Probe): Effect.Effect<void> =>
  Effect.gen(function* () {
    const names = yield* files.readDirectory(dir).pipe(Effect.orElseSucceed(() => undefined))

    if (names === undefined) return

    for (const name of names) {
      const child = `${dir}/${name}`

      if (yield* isDirectory(files, child)) yield* removeIfEmpty(files, child, probe)
    }

    if (probe?.afterListing !== undefined) yield* probe.afterListing(dir)
    yield* files.remove(dir).pipe(
      Effect.catchTag("PlatformError", (error) =>
        Predicate.isTagged(error.reason, "Unknown")
          ? Effect.tryPromise({ try: () => fs.rmdir(dir), catch: () => undefined })
          : Effect.void,
      ),
      Effect.ignore,
    )
  })

const copyListed = (
  files: FileSystem.FileSystem,
  from: string,
  to: string,
  names: ReadonlyArray<string>,
): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const made = yield* files.makeDirectory(to).pipe(
      Effect.as(true),
      Effect.catch((_error) => Effect.succeed(true)),
    )

    if (!made) return false

    for (const name of names) {
      const src = `${from}/${name}`
      const dest = `${to}/${name}`
      const nested = yield* files.readDirectory(src).pipe(Effect.option)

      if (Option.isSome(nested)) {
        if (!(yield* copyListed(files, src, dest, nested.value))) return false
      } else if (!(yield* linkNew(files, src, dest))) {
        const copied = yield* files.copyFile(src, dest).pipe(
          Effect.as(true),
          Effect.catch((_error) => Effect.succeed(false)),
        )

        if (!copied) return false
      }
    }

    return true
  })

const moveNew = (files: FileSystem.FileSystem, from: string, to: string) =>
  Effect.gen(function* () {
    const made = yield* files.makeDirectory(to).pipe(
      Effect.as(true),
      Effect.catchTag("PlatformError", (error) =>
        Predicate.isTagged(error.reason, "AlreadyExists") ? Effect.succeed(false) : Effect.succeed(false),
      ),
    )

    if (!made) return false

    const names = yield* files.readDirectory(from).pipe(Effect.option)

    if (Option.isNone(names)) return false

    const copied = yield* copyListed(files, from, to, names.value)

    if (!copied) return false

    for (const name of names.value) {
      const child = `${from}/${name}`

      if (!(yield* isDirectory(files, child))) yield* files.remove(child).pipe(Effect.ignore)
    }

    yield* removeIfEmpty(files, from)

    return true
  })

const keepDirectoryBeside = (files: FileSystem.FileSystem, src: string, dest: string, rel: string) =>
  Effect.gen(function* () {
    const when = stamp()

    for (let n = 0; n < 100; n++) {
      const side = sidePath(dest, when, n)
      const moved = yield* moveNew(files, src, side)

      if (!moved) {
        if (!(yield* isDirectory(files, src))) return
        continue
      }

      yield* Effect.logWarning(
        `memories/${rel} is a directory and memory/${rel} is a file; kept the directory as ${side}`,
      )

      return
    }
  })

const fold = (fs: FileSystem.FileSystem, legacy: string, current: string, probe?: Probe) =>
  Effect.gen(function* () {
    const names = yield* fs.readDirectory(legacy, { recursive: true }).pipe(Effect.orElseSucceed(() => []))
    const blocked: Array<string> = []

    for (const rel of names) {
      const normalized = rel.split(/[/\\]/).join("/")
      const src = `${legacy}/${normalized}`

      if (!(yield* isDirectory(fs, src))) continue
      const dest = `${current}/${normalized}`

      if ((yield* exists(fs, dest)) && !(yield* isDirectory(fs, dest))) blocked.push(normalized)
    }

    for (const rel of blocked.sort((a, b) => a.length - b.length)) {
      const src = `${legacy}/${rel}`

      if (yield* isDirectory(fs, src)) yield* keepDirectoryBeside(fs, src, `${current}/${rel}`, rel)
    }

    const left = yield* fs.readDirectory(legacy, { recursive: true }).pipe(Effect.orElseSucceed(() => []))

    for (const rel of [...left].sort()) {
      const normalized = rel.split(/[/\\]/).join("/")
      const src = `${legacy}/${normalized}`
      const info = yield* fs.stat(src).pipe(Effect.option)

      if (Option.isNone(info) || info.value.type === "Directory") continue

      yield* placeFile(fs, src, `${current}/${normalized}`, normalized, probe)
    }

    yield* removeIfEmpty(fs, legacy, probe)
  })

export const migrateProjectMemory = Effect.fn("migrateProjectMemory")(function* (
  fs: FileSystem.FileSystem,
  projectDir: string,
  probe?: Probe,
) {
  const legacy = `${projectDir}/memories`
  const current = `${projectDir}/memory`

  if (!(yield* isDirectory(fs, legacy))) return

  if (!(yield* exists(fs, current))) {
    const renamed = yield* fs.rename(legacy, current).pipe(
      Effect.as(true),
      Effect.catch((_error) => Effect.succeed(false)),
    )

    if (renamed || !(yield* isDirectory(fs, legacy))) return
  }

  if (!(yield* isDirectory(fs, current))) {
    yield* keepDirectoryBeside(fs, legacy, current, "")

    return
  }

  yield* fold(fs, legacy, current, probe)
})
