import { Text } from "@vibest/schema/text"
import type { exec } from "herdr"

export const REPO_FILES_LIMIT = 4000

const FILES_UNDER =
  "\\( -name .git -o -name node_modules -o -name dist -o -name build -o -name target -o -name .turbo -o -name .next -o -name .cache \\) -prune -o -type f -print"

const FIND_FILES = `find . ${FILES_UNDER} | sed "s|^\\./||" | head -n 4001`

const FIND_IN_ROOTS = `for root do [ -e "$root" ] || continue; find "$root" ${FILES_UNDER}; done | head -n 4001`

export interface RepoFiles {
  readonly files: string[]
  readonly more: number
}

const listed = (files: string[]): RepoFiles => {
  const { shown, more } = Text.cap(files, REPO_FILES_LIMIT)

  return { files: shown, more }
}

const lines = (stdout: string): string[] =>
  stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)

export const fileIndex = async (
  run: typeof exec,
  cwd: string,
  on: string | null,
  roots?: readonly string[],
): Promise<RepoFiles> => {
  if (roots) {
    const found = await run("sh", ["-c", FIND_IN_ROOTS, "files", ...roots], { cwd, on }).catch((): null => null)

    return found?.code === 0 ? listed(lines(found.stdout)) : { files: [], more: 0 }
  }

  const git = await run(
    "git",
    [
      "--no-optional-locks",
      "-c",
      "core.fsmonitor=false",
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "-z",
    ],
    { cwd, on },
  ).catch((): null => null)

  if (git?.code === 0) return listed(git.stdout.split("\0").filter(Boolean))

  const found = await run("sh", ["-c", FIND_FILES, "files"], { cwd, on }).catch((): null => null)

  return found?.code === 0 ? listed(lines(found.stdout)) : { files: [], more: 0 }
}
