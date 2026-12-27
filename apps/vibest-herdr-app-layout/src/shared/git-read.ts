import { type ChangedFile, changedFiles, lineCounts, type Untracked } from "@vibest/state/changed-files"
import { CONTENT_LIMIT, contentMatches, type ContentMatches } from "@vibest/state/content-search"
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

const SEARCH = `query=$1; shift
exec 3>&1
status=$(exec 4>&1; { (
if [ "$1" = . ] && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  exec git ${READ.join(" ")} grep --untracked --exclude-standard --no-color -IinFz -e "$query" -- .
fi
exec find "$@" \\( -name .git -o -name node_modules -o -name dist -o -name build -o -name target -o -name .turbo -o -name .next -o -name .cache \\) -prune -o -type f -exec grep -IHinF --null -e "$query" {} +
); echo $? >&4; } | head -n ${CONTENT_LIMIT + 1} >&3)
exit "$status"`

export const searchContents = async (
  cwd: string,
  on: string | null,
  query: string,
  roots?: readonly string[],
): Promise<ContentMatches> => {
  const r = await exec("sh", ["-c", SEARCH, "search", query, ...(roots ?? ["."])], { cwd, on })

  if (!roots && r.stdout === "" && r.stderr !== "") throw new Error(r.stderr.trim())

  const found = contentMatches(r.stdout, query)

  if (r.code !== 0 && r.code !== 1 && !found.more) throw new Error("Cannot search this folder")

  return found
}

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
