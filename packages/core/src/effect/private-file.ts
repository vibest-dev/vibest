import { Clock, Effect, type FileSystem, type Path, Predicate, Random } from "effect"

export * as PrivateFile from "./private-file.ts"

const randomSuffix = Effect.gen(function* () {
  return `${(yield* Clock.currentTimeMillis).toString(36)}-${(yield* Random.next).toString(36).slice(2, 10)}`
})

export const writeAtomic = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  filePath: string,
  content: string,
  mode?: number,
) =>
  Effect.gen(function* () {
    const dir = path.dirname(filePath)
    yield* fs.makeDirectory(dir, { recursive: true })
    const tmpPath = path.join(dir, `.${path.basename(filePath)}.${yield* randomSuffix}.tmp`)

    yield* fs.writeFileString(tmpPath, content).pipe(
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
    yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 })
    yield* fs.chmod(dir, 0o700).pipe(Effect.ignore)
    const tmpPath = path.join(dir, `.${path.basename(filePath)}.${yield* randomSuffix}.tmp`)

    const written = Predicate.isString(content)
      ? fs.writeFileString(tmpPath, content, { mode: 0o600 })
      : fs.writeFile(tmpPath, content, { mode: 0o600 })

    yield* written.pipe(
      Effect.andThen(fs.chmod(tmpPath, 0o600).pipe(Effect.ignore)),
      Effect.andThen(fs.rename(tmpPath, filePath)),
      Effect.onError(() => fs.remove(tmpPath, { force: true }).pipe(Effect.ignore)),
    )
  })
