import { fileMarks, type Marks } from "@vibest/state/file-tree"
import { exec } from "herdr"

export { listDirectory as directory } from "../../shared/breadcrumbs.ts"

export const gitMarks = async (cwd: string, on: string | null): Promise<Marks> => {
  const none: Marks = { marks: {}, more: 0 }
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch((): null => null)

  if (top?.code !== 0) return none

  const status = await exec(
    "git",
    [
      "--no-optional-locks",
      "-c",
      "core.fsmonitor=false",
      "status",
      "--porcelain=v1",
      "-z",
      "--no-renames",
      "--untracked-files=all",
    ],
    { cwd, on },
  ).catch((): null => null)

  return status?.code === 0 ? fileMarks(top.stdout, status.stdout) : none
}
