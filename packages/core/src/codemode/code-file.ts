import { CodeMode } from "@vibest/schema/codemode"
import { inside, Layout } from "@vibest/schema/layout"
import { Effect, FileSystem, Path } from "effect"

export const readCodeFile = Effect.fn("CodeFile.read")(function* (
  projectId: string,
  sessionId: string | undefined,
  codeFile: string,
) {
  const folder = (yield* Layout).codemodeFolder(projectId, sessionId)
  const fs = yield* FileSystem.FileSystem

  return yield* fs
    .readFileString(inside(yield* Path.Path, folder, codeFile))
    .pipe(Effect.mapError(() => new CodeMode.CodeFileNotFound({ codeFile, directory: folder })))
})
