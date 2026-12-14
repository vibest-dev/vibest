import { Effect, FileSystem, Path } from "effect"

import { tempDirectory } from "./directory.ts"
import { FakeGit } from "./fake-git.ts"

export const makeRepository = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* tempDirectory("vibest-repo-")
  yield* fs.writeFileString(path.join(root, "README.md"), "hi\n")
  yield* fs.writeFileString(path.join(root, "CLAUDE.md"), "local rules\n")
  yield* (yield* FakeGit).repository(root, { files: { "README.md": "hi\n" } })

  return root
}).pipe(Effect.orDie)
