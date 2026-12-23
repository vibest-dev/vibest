import { type Entry, fileMarks, folderEntries, type Marks } from "@vibest/state/file-tree"
import { exec } from "herdr"

const LIST =
  'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"'

export const directory = async (path: string, on: string | null): Promise<Entry[]> => {
  const r = await exec("sh", ["-c", LIST, "files", path], { on })

  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder")

  return folderEntries(r.stdout)
}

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
