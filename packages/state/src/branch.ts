import type { ChangedFile } from "./changed-files.ts"

export interface WorkStatus {
  readonly branch: string | null
  readonly head: string
  readonly upstream: string | null
  readonly ahead: number
  readonly behind: number
}

export interface WorkContext extends WorkStatus {
  readonly files: number
  readonly add: number
  readonly del: number
  readonly base: string | null
  readonly commits: number
  readonly remote: boolean
}

export const parseStatus = (porcelain: string): WorkStatus => {
  const lines = porcelain.split("\n").filter(Boolean)

  const header = (name: string): string | null =>
    lines.find((line) => line.startsWith(`# branch.${name} `))?.slice(`# branch.${name} `.length) ?? null

  const head = header("head")
  const [ahead = 0, behind = 0] = (header("ab") ?? "").split(" ").map((n) => Math.abs(Number(n)) || 0)

  return {
    branch: head === null || head === "(detached)" ? null : head,
    head: (header("oid") ?? "").slice(0, 7),
    upstream: header("upstream"),
    ahead,
    behind,
  }
}

export interface ChangeTotals {
  readonly files: number
  readonly add: number
  readonly del: number
}

export const changeTotals = (files: readonly ChangedFile[]): ChangeTotals => ({
  files: files.length,
  add: files.reduce((n, f) => n + f.add, 0),
  del: files.reduce((n, f) => n + f.del, 0),
})

export const shortFolder = (directory: string, root: string): string => {
  const trimmed = directory.replace(/\/+$/, "")

  if (trimmed === root.replace(/\/+$/, "")) return trimmed.split("/").at(-1) ?? trimmed

  return trimmed.split("/").slice(-2).join("/")
}

export const changesLabel = (c: Pick<WorkContext, "files">): string =>
  c.files === 0 ? "No changes" : `${c.files} file${c.files === 1 ? "" : "s"} changed`

export const branchLabel = (c: WorkStatus): string => c.branch ?? `detached at ${c.head}`

export const syncLabel = (c: WorkContext): string => {
  const arrows = [c.ahead > 0 && `↑${c.ahead}`, c.behind > 0 && `↓${c.behind}`].filter(Boolean).join(" ")
  const unpushed = c.branch !== null && c.remote && c.commits > 0
  const upstream = c.upstream !== null ? arrows || "synced" : unpushed ? "no upstream" : ""
  const base = c.base === null || c.commits === 0 ? "" : `${c.commits} ahead of ${c.base}`

  return [upstream, base].filter(Boolean).join(" · ")
}
