/// <reference types="bun" />

import fs from "node:fs/promises"

import { Effect, FileSystem, Option, type PlatformError, Predicate } from "effect"

const isDirectory = (files: FileSystem.FileSystem, target: string) =>
  files.stat(target).pipe(
    Effect.map((info) => info.type === "Directory"),
    Effect.orElseSucceed(() => false),
  )

const exists = (files: FileSystem.FileSystem, target: string) =>
  files.stat(target).pipe(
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

const linkRefused = (error: PlatformError.PlatformError) => {
  const code = Predicate.hasProperty(error.reason.cause, "code") ? error.reason.cause.code : undefined

  return code === "EPERM" || code === "ENOTSUP"
}

const unlink = (files: FileSystem.FileSystem, target: string) => files.remove(target).pipe(Effect.ignore)

const moveToAbsent = (files: FileSystem.FileSystem, src: string, dest: string) =>
  Effect.gen(function* () {
    const linkError = yield* files.link(src, dest).pipe(
      Effect.as<PlatformError.PlatformError | undefined>(undefined),
      Effect.catchTag("PlatformError", (error) => Effect.succeed(error)),
    )

    if (linkError === undefined) {
      yield* unlink(files, src)

      return "moved" as const
    }

    const destExists = yield* exists(files, dest)

    if (Predicate.isTagged(linkError.reason, "AlreadyExists") || (linkRefused(linkError) && destExists)) {
      return "taken" as const
    }

    if (linkRefused(linkError)) {
      const renamed = yield* files.rename(src, dest).pipe(
        Effect.as(true),
        Effect.catch(() => Effect.succeed(false)),
      )

      if (renamed) return "moved" as const
    }

    return "stuck" as const
  })

const couldNotMove = (rel: string) => Effect.logWarning(`could not move memories/${rel}`)

const keepBeside = (files: FileSystem.FileSystem, src: string, dest: string, rel: string) =>
  Effect.gen(function* () {
    const when = stamp()

    for (let n = 0; n < 100; n++) {
      const side = sidePath(dest, when, n)
      const placed = yield* moveToAbsent(files, src, side)

      if (placed === "taken") continue

      if (placed === "moved") {
        yield* Effect.logWarning(`kept memories/${rel} as ${side}`)

        return
      }

      yield* couldNotMove(rel)

      return
    }

    yield* couldNotMove(rel)
  })

const placeFile = (files: FileSystem.FileSystem, src: string, dest: string, rel: string) =>
  Effect.gen(function* () {
    const slash = dest.lastIndexOf("/")

    if (slash > 0) yield* files.makeDirectory(dest.slice(0, slash), { recursive: true }).pipe(Effect.ignore)

    const placed = yield* moveToAbsent(files, src, dest)

    if (placed === "moved") return

    if (placed === "stuck") {
      yield* couldNotMove(rel)

      return
    }

    if (!(yield* exists(files, src))) return

    const before = yield* files.readFile(src).pipe(Effect.option)
    const current = yield* files.readFile(dest).pipe(Effect.option)

    if (Option.isNone(before)) return

    if (Option.isSome(current) && equal(before.value, current.value)) {
      const again = yield* files.readFile(src).pipe(Effect.option)

      if (Option.isSome(again) && equal(before.value, again.value)) {
        yield* unlink(files, src)

        return
      }
    }

    yield* keepBeside(files, src, dest, rel)
  })

const removeIfEmpty = (files: FileSystem.FileSystem, dir: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    const names = yield* files.readDirectory(dir).pipe(Effect.orElseSucceed(() => undefined))

    if (names === undefined) return

    for (const name of names) {
      const child = `${dir}/${name}`

      if (yield* isDirectory(files, child)) yield* removeIfEmpty(files, child)
    }

    const left = yield* files.readDirectory(dir).pipe(Effect.orElseSucceed(() => ["kept"]))

    if (left.length === 0) {
      yield* Effect.tryPromise({ try: () => fs.rmdir(dir), catch: () => undefined }).pipe(Effect.ignore)
    }
  })

const reserve = (files: FileSystem.FileSystem, dir: string) =>
  Effect.gen(function* () {
    const when = stamp()

    for (let n = 0; n < 100; n++) {
      const side = sidePath(dir, when, n)

      const held = yield* files.makeDirectory(side).pipe(
        Effect.as(true),
        Effect.catch(() => Effect.succeed(false)),
      )

      if (held) return side
    }

    return undefined
  })

const keepDirectoryBeside = (files: FileSystem.FileSystem, src: string, dest: string, rel: string) =>
  Effect.gen(function* () {
    if (!(yield* isDirectory(files, src))) return

    const side = yield* reserve(files, dest)

    if (side === undefined) return

    const moved = yield* files.rename(src, side).pipe(
      Effect.as(true),
      Effect.catch(() => Effect.succeed(false)),
    )

    if (!moved) {
      yield* Effect.tryPromise({ try: () => fs.rmdir(side), catch: () => undefined }).pipe(Effect.ignore)

      return
    }

    yield* Effect.logWarning(
      `memories/${rel} is a directory and memory/${rel} is a file; kept the directory as ${side}`,
    )
  })

const fold = (files: FileSystem.FileSystem, legacy: string, current: string) =>
  Effect.gen(function* () {
    const names = yield* files.readDirectory(legacy, { recursive: true }).pipe(Effect.orElseSucceed(() => []))
    const blocked: Array<string> = []

    for (const rel of names) {
      const normalized = rel.split(/[/\\]/).join("/")
      const src = `${legacy}/${normalized}`

      if (!(yield* isDirectory(files, src))) continue
      const dest = `${current}/${normalized}`

      if ((yield* exists(files, dest)) && !(yield* isDirectory(files, dest))) blocked.push(normalized)
    }

    for (const rel of blocked.sort((a, b) => a.length - b.length)) {
      const src = `${legacy}/${rel}`

      if (yield* isDirectory(files, src)) yield* keepDirectoryBeside(files, src, `${current}/${rel}`, rel)
    }

    const left = yield* files.readDirectory(legacy, { recursive: true }).pipe(Effect.orElseSucceed(() => []))

    for (const rel of [...left].sort()) {
      const normalized = rel.split(/[/\\]/).join("/")
      const src = `${legacy}/${normalized}`
      const info = yield* files.stat(src).pipe(Effect.option)

      if (Option.isNone(info) || info.value.type === "Directory") continue

      yield* placeFile(files, src, `${current}/${normalized}`, normalized)
    }

    yield* removeIfEmpty(files, legacy)
  })

export const migrateProjectMemory = Effect.fn("migrateProjectMemory")(function* (
  files: FileSystem.FileSystem,
  projectDir: string,
) {
  const legacy = `${projectDir}/memories`
  const current = `${projectDir}/memory`

  if (!(yield* isDirectory(files, legacy))) return

  if (!(yield* exists(files, current))) {
    const renamed = yield* files.rename(legacy, current).pipe(
      Effect.as(true),
      Effect.catch(() => Effect.succeed(false)),
    )

    if (renamed || !(yield* isDirectory(files, legacy))) return
  }

  if (!(yield* isDirectory(files, current))) {
    yield* keepDirectoryBeside(files, legacy, current, "")

    return
  }

  yield* fold(files, legacy, current)
})
