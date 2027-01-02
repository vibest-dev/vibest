import {
  branchLabel,
  changesLabel,
  changeTotals,
  parseStatus,
  shortFolder,
  syncLabel,
  type WorkContext,
} from "../../src/branch.ts"
import { type ChangedFile, changedFiles } from "../../src/changed-files.ts"
import { answers } from "./case.ts"

const parsed = answers("parseStatus", (i: { porcelain: string }) => parseStatus(i.porcelain))

interface Work {
  readonly work: WorkContext
}

const labels = answers("labels", (i: Work) => ({
  branch: branchLabel(i.work),
  sync: syncLabel(i.work),
  changes: changesLabel(i.work),
}))

const totals = answers("changeTotals", (i: { files: readonly ChangedFile[] }) => changeTotals(i.files))

const folder = answers("shortFolder", (i: { directory: string; root: string }) => shortFolder(i.directory, i.root))

const ahead = [
  "# branch.oid 1234567890abcdef",
  "# branch.head feat/x",
  "# branch.upstream origin/feat/x",
  "# branch.ab +2 -1",
  "1 .M N... 100644 100644 100644 a b src/a.ts",
].join("\n")

const synced = ahead.replace("+2 -1", "+0 -0")
const local = "# branch.oid abcdef1234\n# branch.head feat/x\n"
const detached = "# branch.oid abcdef1234\n# branch.head (detached)\n"

const work = (porcelain: string, over: Partial<WorkContext> = {}): Work => ({
  work: { ...parseStatus(porcelain), files: 0, add: 0, del: 0, base: "main", commits: 0, remote: true, ...over },
})

export const branch = () => [
  parsed("the branch, its place on the server and how far they are apart", { porcelain: ahead }),
  parsed("a commit without a branch", { porcelain: detached }),
  labels("arrows count the commits to push and to pull", work(ahead, { files: 1, commits: 3 })),
  labels("nothing to push or pull is synced", work(synced, { files: 4 })),
  labels("a branch that was never pushed says so", work(local, { commits: 2 })),
  labels("a branch without commits of its own has nothing to push", work(local)),
  labels("without a remote there is nowhere to push", work(local, { commits: 2, remote: false })),
  labels("a commit without a branch is named by its number", work(detached)),
  totals("all changed files together", {
    files: changedFiles("M\0a.ts\0A\0b.ts\0", "3\t1\ta.ts\x0010\t0\tb.ts\0", []),
  }),
  folder("the folder of the project is named by its last part", { directory: "/src/vibest/", root: "/src/vibest" }),
  folder("a worktree by its last two", { directory: "/trees/vibest/11e8", root: "/src/vibest" }),
]
