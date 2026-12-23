import { foundFiles, type RepoFiles, trackedFiles } from "@vibest/state/file-tree"
import type { exec } from "herdr"

const FILES_UNDER =
  "\\( -name .git -o -name node_modules -o -name dist -o -name build -o -name target -o -name .turbo -o -name .next -o -name .cache \\) -prune -o -type f -print"

const FIND_FILES = `find . ${FILES_UNDER} | sed "s|^\\./||" | head -n 4001`

const FIND_IN_ROOTS = `for root do [ -e "$root" ] || continue; find "$root" ${FILES_UNDER}; done | head -n 4001`

export const fileIndex = async (
  run: typeof exec,
  cwd: string,
  on: string | null,
  roots?: readonly string[],
): Promise<RepoFiles> => {
  if (roots) {
    const found = await run("sh", ["-c", FIND_IN_ROOTS, "files", ...roots], { cwd, on }).catch((): null => null)

    return found?.code === 0 ? foundFiles(found.stdout) : { files: [], more: 0 }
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

  if (git?.code === 0) return trackedFiles(git.stdout)

  const found = await run("sh", ["-c", FIND_FILES, "files"], { cwd, on }).catch((): null => null)

  return found?.code === 0 ? foundFiles(found.stdout) : { files: [], more: 0 }
}
