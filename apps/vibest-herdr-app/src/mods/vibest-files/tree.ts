import { Text } from "@vibest/schema/text"
import { exec } from "herdr"

export interface Entry {
  readonly name: string
  readonly dir: boolean
}

export const PER_FOLDER = 500
export const TOTAL = 5000
export const REPO_FILES_LIMIT = 4000

const LIST =
  'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"'

const FIND_FILES =
  'find . \\( -name .git -o -name node_modules -o -name dist -o -name build -o -name target -o -name .turbo -o -name .next -o -name .cache \\) -prune -o -type f -print | sed "s|^\\./||" | head -n 4001'

export const directory = async (path: string, on: string | null): Promise<Entry[]> => {
  const r = await exec("sh", ["-c", LIST, "files", path], { on })

  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder")
  const fields = r.stdout.split("\0")
  const out: Entry[] = []

  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" })

  return out
}

export interface Marks {
  readonly marks: Record<string, string>
  readonly more: number
}

export interface RepoFiles {
  readonly files: string[]
  readonly more: number
}

export const gitMarks = async (cwd: string, on: string | null): Promise<Marks> => {
  const marks: Record<string, string> = {}
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch((): null => null)

  if (top?.code !== 0) return { marks, more: 0 }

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

  if (status?.code !== 0) return { marks, more: 0 }
  const { shown, more } = Text.cap(status.stdout.split("\0").filter(Boolean), TOTAL)

  for (const entry of shown) {
    const xy = entry.slice(0, 2)
    marks[`${top.stdout.trim()}/${entry.slice(3)}`] =
      xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M"
  }

  return { marks, more }
}

const listed = (files: string[]): RepoFiles => {
  const { shown, more } = Text.cap(files, REPO_FILES_LIMIT)

  return { files: shown, more }
}

export const repoFiles = async (cwd: string, on: string | null): Promise<RepoFiles> => {
  const git = await exec(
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

  if (git?.code === 0) {
    return listed(git.stdout.split("\0").filter(Boolean))
  }

  const found = await exec("sh", ["-c", FIND_FILES, "files"], { cwd, on }).catch((): null => null)

  if (found?.code !== 0) return { files: [], more: 0 }

  return listed(
    found.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  )
}
