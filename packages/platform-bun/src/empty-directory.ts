import fs from "node:fs/promises"

import { Effect, FileSystem } from "effect"

export const removeEmptyDirectory = (files: FileSystem.FileSystem): FileSystem.FileSystem => ({
  ...files,
  remove: (path, options) =>
    files.remove(path, options).pipe(
      Effect.catch((error) => {
        if (options?.recursive === true) return Effect.fail(error)

        return files.stat(path).pipe(
          Effect.flatMap((info) =>
            info.type === "Directory"
              ? Effect.tryPromise({ try: () => fs.rmdir(path), catch: () => error })
              : Effect.fail(error),
          ),
          Effect.catch(() => Effect.fail(error)),
        )
      }),
    ),
})
