import { type ChangedFile, changedFiles, lineCounts, type Untracked } from "@vibest/state/changed-files"
import { exec } from "herdr"

export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"]

export const git = async (cwd: string, on: string | null, args: readonly string[]): Promise<string> => {
  const r = await exec("git", [...READ, ...args], { cwd, on })

  if (r.code !== 0) throw new Error(r.stderr)

  return r.stdout
}

const COUNT_LINES = `git "$@" ls-files --others --exclude-standard -z |
  LC_ALL=C xargs -0 grep -cIs -- '' /dev/null
true`

const untrackedFiles = async (cwd: string, on: string | null): Promise<Untracked[]> => {
  const [names, counted] = await Promise.all([
    git(cwd, on, ["ls-files", "--others", "--exclude-standard", "-z"]),
    exec("sh", ["-c", COUNT_LINES, "count", ...READ], { cwd, on }),
  ])

  const counts = lineCounts(counted.stdout)

  return names
    .split("\0")
    .filter(Boolean)
    .map((path) => ({ path, stat: { add: counts.get(path) ?? 0, del: 0, binary: !counts.has(path) } }))
}

export const readChanged = async (
  path: string,
  on: string | null,
  against: readonly string[],
  untracked: boolean,
): Promise<ChangedFile[]> => {
  const [names, stats, fresh] = await Promise.all([
    git(path, on, ["diff", ...against, "--name-status", "-z", "--no-renames", "--"]),
    git(path, on, ["diff", ...against, "--numstat", "-z", "--no-renames", "--"]),
    untracked ? untrackedFiles(path, on) : [],
  ])

  return changedFiles(names, stats, fresh)
}
