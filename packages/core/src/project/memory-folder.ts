import { Effect, FileSystem } from "effect"

const isDirectory = (fs: FileSystem.FileSystem, target: string) =>
  fs.stat(target).pipe(
    Effect.map((info) => info.type === "Directory"),
    Effect.orElseSucceed(() => false),
  )

const pathExists = (fs: FileSystem.FileSystem, target: string) =>
  fs.stat(target).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  )

export const memoryFolderConflict = (fs: FileSystem.FileSystem, projectDir: string) =>
  Effect.gen(function* () {
    const legacy = `${projectDir}/memories`
    const current = `${projectDir}/memory`

    if ((yield* isDirectory(fs, legacy)) && (yield* pathExists(fs, current)))
      return `${projectDir} has both memories/ and memory/. Move the files from memories/ into memory/, then remove memories/.`

    return undefined
  })
