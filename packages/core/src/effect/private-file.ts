import { Clock, Effect, type FileSystem, Option, type Path, Predicate, Random } from "effect"

export * as PrivateFile from "./private-file.ts"

const randomSuffix = Effect.gen(function* () {
  return `${(yield* Clock.currentTimeMillis).toString(36)}-${(yield* Random.next).toString(36).slice(2, 10)}`
})

const ensurePrivateDir = (fs: FileSystem.FileSystem, dir: string) =>
  fs.stat(dir).pipe(
    Effect.map(Option.some),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Option.none<FileSystem.File.Info>())),
    Effect.flatMap((info) => {
      if (Option.isNone(info)) {
        return fs
          .makeDirectory(dir, { recursive: true, mode: 0o700 })
          .pipe(Effect.andThen(fs.chmod(dir, 0o700).pipe(Effect.ignore)))
      }

      return (info.value.mode & 0o777) === 0o700 ? Effect.void : fs.chmod(dir, 0o700).pipe(Effect.ignore)
    }),
  )

export const writeAtomic = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  filePath: string,
  content: string,
  mode?: number,
) =>
  Effect.gen(function* () {
    const dir = path.dirname(filePath)
    const tmpPath = path.join(dir, `.${path.basename(filePath)}.${yield* randomSuffix}.tmp`)

    const write = fs
      .writeFileString(tmpPath, content)
      .pipe(
        Effect.catchReason("PlatformError", "NotFound", () =>
          fs.makeDirectory(dir, { recursive: true }).pipe(Effect.andThen(fs.writeFileString(tmpPath, content))),
        ),
      )

    yield* write.pipe(
      Effect.andThen(mode === undefined ? Effect.void : fs.chmod(tmpPath, mode)),
      Effect.andThen(fs.rename(tmpPath, filePath)),
      Effect.onError(() => fs.remove(tmpPath, { force: true }).pipe(Effect.ignore)),
    )
  })

export const writePrivateAtomic = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  filePath: string,
  content: string | Uint8Array,
) =>
  Effect.gen(function* () {
    const dir = path.dirname(filePath)
    yield* ensurePrivateDir(fs, dir)
    const tmpPath = path.join(dir, `.${path.basename(filePath)}.${yield* randomSuffix}.tmp`)

    const written = Predicate.isString(content)
      ? fs.writeFileString(tmpPath, content, { mode: 0o600 })
      : fs.writeFile(tmpPath, content, { mode: 0o600 })

    yield* written.pipe(
      Effect.andThen(fs.rename(tmpPath, filePath)),
      Effect.onError(() => fs.remove(tmpPath, { force: true }).pipe(Effect.ignore)),
    )
  })
