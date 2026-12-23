import { type ChangedFile, changedFiles, newFileStat } from "@vibest/state/changed-files"
import { exec } from "herdr"

export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"]

export const git = async (cwd: string, on: string | null, args: readonly string[]): Promise<string> => {
  const r = await exec("git", [...READ, ...args], { cwd, on })

  if (r.code !== 0) throw new Error(r.stderr)

  return r.stdout
}

export const readChanged = async (
  path: string,
  on: string | null,
  against: readonly string[],
  untracked: boolean,
): Promise<ChangedFile[]> => {
  const [names, stats, others] = await Promise.all([
    git(path, on, ["diff", ...against, "--name-status", "-z", "--no-renames", "--"]),
    git(path, on, ["diff", ...against, "--numstat", "-z", "--no-renames", "--"]),
    untracked ? git(path, on, ["ls-files", "--others", "--exclude-standard", "-z"]) : "",
  ])

  const fresh = await Promise.all(
    others
      .split("\0")
      .filter(Boolean)
      .map(async (file) => {
        const stat = await exec("git", [...READ, "diff", "--no-index", "--numstat", "--", "/dev/null", file], {
          cwd: path,
          on,
        })

        return { path: file, stat: newFileStat(stat.stdout) }
      }),
  )

  return changedFiles(names, stats, fresh)
}
