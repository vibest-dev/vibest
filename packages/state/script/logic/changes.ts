import { changedFiles, newFileStat } from "../../src/changed-files.ts"
import {
  type BranchOption,
  type Commits,
  diffRows,
  type FileGroup,
  fileGroups,
  hunkLines,
  keptSelection,
  newFileLines,
  nextTarget,
  type RepositoryBranches,
  repositoryOptions,
  type Selection,
  shownBranch,
  shownLines,
  type Target,
} from "../../src/changes.ts"
import type { OwnerSession, Place } from "../../src/worktrees.ts"
import { answers } from "./case.ts"

const changed = answers(
  "changedFiles",
  (i: {
    nameStatus: string
    numstat: string
    untracked: readonly { readonly path: string; readonly numstat: string }[]
  }) =>
    changedFiles(
      i.nameStatus,
      i.numstat,
      i.untracked.map(({ path, numstat }) => ({ path, stat: newFileStat(numstat) })),
    ),
)

const options = answers("repositoryOptions", (i: { repository: RepositoryBranches; owners: readonly OwnerSession[] }) =>
  repositoryOptions(i.repository, i.owners),
)

const branch = answers(
  "shownBranch",
  (i: { options: readonly BranchOption[]; wanted: string | null; picked: string | null }) =>
    shownBranch(i.options, i.wanted, i.picked),
)

const target = answers(
  "nextTarget",
  (i: { previous: Target | null; place: Place | null; picks: Readonly<Record<string, string>> }) =>
    nextTarget(i.previous, i.place, new Map(Object.entries(i.picks))),
)

interface Status {
  readonly staged: FileGroup["files"]
  readonly unstaged: FileGroup["files"]
  readonly commits: Commits | null
}

const groups = answers("fileGroups", (i: Status) => fileGroups(i.staged, i.unstaged, i.commits))

const selection = answers("keptSelection", (i: { groups: readonly FileGroup[]; previous: Selection | null }) =>
  keptSelection(i.groups, i.previous),
)

const rows = answers("diffRows", (i: { diff: string; binary: boolean }) => diffRows(hunkLines(i.diff, i.binary)))
const added = answers("newFileLines", (i: { text: string | null }) => newFileLines(i.text))

const cut = answers("shownLines", (i: { line: string; times: number }) => {
  const shown = shownLines(Array.from({ length: i.times }, () => i.line))

  return { count: shown.length, last: shown.at(-1) }
})

const files = (...paths: string[]) => changedFiles(paths.map((path) => `M\0${path}\0`).join(""), "", [])

const status: Status = {
  staged: files("src/a.ts"),
  unstaged: files("README.md", "src/a.ts"),
  commits: { count: 2, base: "main", files: files("src/a.ts", "src/b.ts") },
}

const listed = fileGroups(status.staged, status.unstaged, status.commits)

const repository: RepositoryBranches = {
  path: "/repo",
  label: null,
  worktrees: [
    { path: "/repo", branch: "main", head: "1111111aaaa" },
    { path: "/trees/ab12", branch: "feat/cli", head: "2222222bbbb" },
    { path: "/trees/cd34", branch: null, head: "3333333cccc" },
  ],
  branches: ["feat/cli", "main", "old"],
}

const owners: readonly OwnerSession[] = [{ directory: "/trees/ab12", title: "Write the CLI" }]
const offered = repositoryOptions(repository, owners)

const place = (wanted: string): Place => ({
  projectId: "prj_a",
  environmentId: "local",
  project: "p",
  key: JSON.stringify(["p", wanted]),
  repositories: [{ path: "/repo", label: null }],
  on: null,
  wanted,
  owners: [],
})

const first = nextTarget(null, place("/repo"), new Map())

export const changes = () => [
  changed("files of a diff and new files in one list, each with its state and its lines", {
    nameStatus: "M\0src/a.ts\0A\0src/b.ts\0D\0old.ts\0U\0src/c.ts\0",
    numstat: "3\t1\tsrc/a.ts\x005\t0\tsrc/b.ts\x000\t7\told.ts\0",
    untracked: [
      { path: "notes.md", numstat: "4\t0\tnotes.md\n" },
      { path: "logo.png", numstat: "-\t-\tlogo.png\n" },
    ],
  }),
  options("each worktree with the session that works in it, then the branches without a worktree", {
    repository,
    owners,
  }),
  options("with several repositories a branch is named with its repository", {
    repository: { ...repository, label: "api" },
    owners,
  }),
  branch("the worktree of the shown session", { options: offered, wanted: "/trees/ab12", picked: null }),
  branch("the branch the person picked", { options: offered, wanted: "/trees/ab12", picked: "/repo#old" }),
  branch("a session elsewhere shows the first one", { options: offered, wanted: "/elsewhere", picked: null }),
  target("another session shows another worktree", { previous: first, place: place("/trees/ab12"), picks: {} }),
  target("a picked branch stays while the person looks at other sessions of the project", {
    previous: first,
    place: place("/trees/ab12"),
    picks: { p: "/repo#old" },
  }),
  groups("staged, unstaged, then the commits of the branch", status),
  groups("a group without files is left out", { staged: [], unstaged: files("a.ts"), commits: null }),
  selection("the selected file stays selected in its group", {
    groups: listed,
    previous: { group: "unstaged", path: "src/a.ts" },
  }),
  selection("a file that moved to another group is followed", {
    groups: listed,
    previous: { group: "unstaged", path: "src/b.ts" },
  }),
  selection("without its changes the first file is selected", {
    groups: listed,
    previous: { group: "staged", path: "gone.ts" },
  }),
  rows("old and new lines have their own numbers, and a tab is as wide as in an editor", {
    diff: "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -10,2 +10,2 @@ fn\n \tsame\n-gone\n+came\n",
    binary: false,
  }),
  rows("a picture has no lines", { diff: "Binary files a/a.png and b/a.png differ\n", binary: true }),
  added("a new file is shown as added lines", { text: "a\nb\n" }),
  added("a new file that is not text says so", { text: "PNG\0" }),
  added("a new file that cannot be read says so", { text: null }),
  cut("a long diff ends with how many lines are left out", { line: " a", times: 1510 }),
]
