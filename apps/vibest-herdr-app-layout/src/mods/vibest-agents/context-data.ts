export interface WorkStatus {
  readonly branch: string | null
  readonly head: string
  readonly upstream: string | null
  readonly ahead: number
  readonly behind: number
  readonly files: number
}

export interface WorkContext extends WorkStatus {
  readonly add: number
  readonly del: number
  readonly base: string | null
  readonly commits: number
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
    files: lines.filter((line) => !line.startsWith("#")).length,
  }
}

export const lineTotals = (numstat: string): { readonly add: number; readonly del: number } =>
  numstat
    .split("\n")
    .filter(Boolean)
    .reduce(
      (sum, line) => {
        const [a = "", d = ""] = line.split("\t")

        return { add: sum.add + (Number(a) || 0), del: sum.del + (Number(d) || 0) }
      },
      { add: 0, del: 0 },
    )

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
  const upstream = c.upstream === null ? "not pushed" : arrows || "synced"

  return c.base === null || c.commits === 0 ? upstream : `${upstream} · ${c.commits} ahead of ${c.base}`
}
