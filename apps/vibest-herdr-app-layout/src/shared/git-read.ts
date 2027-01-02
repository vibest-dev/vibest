import { type ChangeTotals, changeTotals, parseStatus, type WorkContext } from "@vibest/state/branch"
import { type ChangedFile, changedFiles, lineCounts, type Untracked } from "@vibest/state/changed-files"
import { BASE_REFS, compareBase } from "@vibest/state/git-refs"
import { exec } from "herdr"

import { READ } from "./git-search.ts"

export { READ }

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

export const readWorkContext = async (cwd: string, on: string | null): Promise<WorkContext> => {
  const [status, changed, refs, remotes] = await Promise.all([
    git(cwd, on, ["status", "--porcelain=v2", "--branch"]),
    readChanged(cwd, on, ["HEAD"], true).catch((): ChangedFile[] => []),
    git(cwd, on, ["for-each-ref", "--format=%(refname)%09%(symref)", ...BASE_REFS]),
    git(cwd, on, ["remote"]),
  ])

  const base = compareBase(refs)

  const commits =
    base === null ? 0 : Number(await git(cwd, on, ["rev-list", "--count", `${base}..HEAD`, "--"]).catch(() => "0"))

  return {
    ...parseStatus(status),
    ...changeTotals(changed),
    base,
    commits: commits || 0,
    remote: remotes.trim() !== "",
  }
}

export interface CommitRange {
  readonly count: number
  readonly range: readonly [string, string]
}

export const commitRange = async (
  cwd: string,
  on: string | null,
  compared: string,
  tip: string,
): Promise<CommitRange | null> => {
  const merged = await exec("git", [...READ, "merge-base", compared, tip], { cwd, on })

  if (merged.code !== 0) return null

  const base = merged.stdout.trim()

  if (base === "") return null

  const count = Number(await git(cwd, on, ["rev-list", "--count", `${base}..${tip}`, "--"]))

  return count > 0 ? { count, range: [base, tip] } : null
}

export interface ReviewWorkSummary {
  readonly branch: string | null
  readonly base: string | null
  readonly totals: ChangeTotals
}

export const readReviewWork = async (cwd: string, on: string | null): Promise<ReviewWorkSummary> => {
  const [statusRaw, refs] = await Promise.all([
    git(cwd, on, ["status", "--porcelain=v2", "--branch"]),
    git(cwd, on, ["for-each-ref", "--format=%(refname)%09%(symref)", ...BASE_REFS]),
  ])

  const status = parseStatus(statusRaw)
  const base = compareBase(refs)
  const range = base === null ? null : await commitRange(cwd, on, base, "HEAD").catch((): CommitRange | null => null)
  const against = range ? range.range[0] : "HEAD"

  const files = await readChanged(cwd, on, [against], true).catch((): ChangedFile[] => [])

  return { branch: status.branch, base, totals: changeTotals(files) }
}
