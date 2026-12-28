import path from "node:path"

import { Config, Effect } from "effect"

export const home = Config.String("HOME").pipe(Effect.orDie)

export const resolveCwd = (home: string, directory: string, cwd: string | undefined): string => {
  if (!cwd) return directory

  if (cwd === "~" || cwd.startsWith("~/")) return path.join(home, cwd.slice(2))

  return path.resolve(directory, cwd)
}
