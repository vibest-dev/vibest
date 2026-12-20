import { describe, expect, it } from "vitest"

import { compareBase } from "../../shared/git-refs.ts"
import {
  branchOptions,
  changedFiles,
  diffRows,
  fileGroups,
  keptSelection,
  newFileLines,
  newFileStat,
  nextTarget,
  type Place,
  parseWorktrees,
  repositoriesOf,
  repositoryOptions,
  shownBranch,
  type Worktree,
} from "./changes-data.ts"

const PORCELAIN = [
  "worktree /repo",
  "HEAD 1111111aaaa",
  "branch refs/heads/main",
  "",
  "worktree /home/.vibest/worktrees/repo/ab12",
  "HEAD 2222222bbbb",
  "branch refs/heads/feat/cli",
  "",
  "worktree /home/.vibest/worktrees/repo/cd34",
  "HEAD 3333333cccc",
  "detached",
  "",
  "worktree /home/.vibest/worktrees/repo/gone",
  "HEAD 4444444dddd",
  "branch refs/heads/old",
  "prunable gitdir file points to non-existent location",
  "",
].join("\n")

describe("branch picker", () => {
  const options = branchOptions(
    parseWorktrees(PORCELAIN),
    [
      { directory: "/home/.vibest/worktrees/repo/ab12/", title: "Write the CLI" },
      { directory: "/repo", title: "Vibest/repo" },
    ],
    null,
  )

  it("lists each live worktree's branch, labelled with the session that owns it", () => {
    expect(options).toEqual([
      { key: "/repo", path: "/repo", ref: null, name: "main", title: "Vibest/repo" },
      {
        key: "/home/.vibest/worktrees/repo/ab12",
        path: "/home/.vibest/worktrees/repo/ab12",
        ref: null,
        name: "feat/cli",
        title: "Write the CLI",
      },
      {
        key: "/home/.vibest/worktrees/repo/cd34",
        path: "/home/.vibest/worktrees/repo/cd34",
        ref: null,
        name: "detached 3333333",
        title: "cd34",
      },
    ])
  })

  it("distinguishes detached worktrees at the same commit by session or folder", () => {
    const paths = ["/trees/ab12/api", "/trees/cd34/api", "/trees/ef56/api"]
    const owners = [{ directory: "/trees/ab12", title: "Review login" }]

    const options = branchOptions(
      paths.map((path): Worktree => ({ path, branch: null, head: "a112f16" })),
      owners,
      "api",
    )

    expect(options.map((option) => option.title)).toEqual(["Review login", "cd34/api", "ef56/api"])
    expect(options.map((option) => option.name)).toEqual(Array(3).fill("api · detached a112f16"))
  })

  it("shows the person's pick, else the focused session's worktree, else the root checkout", () => {
    const focused = "/home/.vibest/worktrees/repo/ab12"

    expect(shownBranch(options, focused, "/home/.vibest/worktrees/repo/cd34")?.name).toBe("detached 3333333")
    expect(shownBranch(options, focused, null)?.name).toBe("feat/cli")
    expect(shownBranch(options, "/elsewhere", null)?.name).toBe("main")
  })
})

describe("local branches", () => {
  it("adds each local branch no worktree has checked out, compared from the repository", () => {
    const options = repositoryOptions(
      {
        path: "/repo",
        label: null,
        worktrees: parseWorktrees("worktree /repo\nHEAD 1111111\nbranch refs/heads/feature\n"),
        branches: ["feature", "main"],
      },
      [],
    )

    expect(options).toEqual([
      { key: "/repo", path: "/repo", ref: null, name: "feature", title: null },
      { key: "/repo#main", path: "/repo", ref: "main", name: "main", title: null },
    ])
    expect(shownBranch(options, "/repo", "/repo#main")?.ref).toBe("main")
    expect(shownBranch(options, "/repo", null)?.ref).toBe(null)
  })
})

describe("changed files", () => {
  it("joins the diff against the base with untracked files", () => {
    const files = changedFiles(
      "M\0src/a.ts\0A\0src/b.ts\0D\0old.ts\0",
      "3\t1\tsrc/a.ts\0" + "5\t0\tsrc/b.ts\0" + "0\t7\told.ts\0",
      [
        { path: "notes.md", stat: newFileStat("4\t0\tnotes.md\n") },
        { path: "logo.png", stat: newFileStat("-\t-\tlogo.png\n") },
      ],
    )

    expect(files.map((f) => [f.path, f.status, f.add, f.del, f.fresh])).toEqual([
      ["logo.png", "A", 0, 0, true],
      ["notes.md", "A", 4, 0, true],
      ["old.ts", "D", 0, 7, false],
      ["src/a.ts", "M", 3, 1, false],
      ["src/b.ts", "A", 5, 0, false],
    ])
  })
})

describe("file groups", () => {
  const files = (...paths: string[]) => changedFiles(paths.flatMap((p) => ["M", p]).join("\0") + "\0", "", [])

  const groups = fileGroups(files("src/a.ts"), files("README.md", "src/a.ts"), {
    count: 2,
    base: "main",
    files: files("src/a.ts", "src/b.ts"),
  })

  it("lists staged, unstaged and the branch's commits against its base, each file under every group it is in", () => {
    expect(groups.map((g) => [g.kind, g.title, g.files.map((f) => f.path)])).toEqual([
      ["staged", "Staged", ["src/a.ts"]],
      ["unstaged", "Unstaged", ["README.md", "src/a.ts"]],
      ["commits", "2 commits ahead of main", ["src/a.ts", "src/b.ts"]],
    ])
  })

  it("leaves out empty groups and a branch with no commits of its own", () => {
    expect(fileGroups([], files("a"), null).map((g) => g.kind)).toEqual(["unstaged"])
    expect(fileGroups([], [], null)).toEqual([])
    expect(fileGroups([], [], { count: 1, base: "main", files: files("a") })[0]!.title).toBe("1 commit ahead of main")
  })

  it("keeps the selected file across a refresh by path, in its group when it is still there", () => {
    expect(keptSelection(groups, { group: "unstaged", path: "src/a.ts" })).toEqual({
      group: "unstaged",
      path: "src/a.ts",
    })
    expect(keptSelection(groups, { group: "unstaged", path: "src/b.ts" })).toEqual({
      group: "commits",
      path: "src/b.ts",
    })
  })

  it("selects the first file when nothing was selected or the selected file has no changes left", () => {
    expect(keptSelection(groups, null)).toEqual({ group: "staged", path: "src/a.ts" })
    expect(keptSelection(groups, { group: "staged", path: "gone.ts" })).toEqual({ group: "staged", path: "src/a.ts" })
    expect(keptSelection([], { group: "staged", path: "src/a.ts" })).toBe(null)
  })
})

describe("base to compare commits against", () => {
  it("is local main when there is one", () => {
    expect(compareBase("refs/heads/main\t\nrefs/remotes/origin/main\t\n")).toBe("main")
  })

  it("is origin's default branch when there is no local main, as in a project created on a feature branch", () => {
    expect(compareBase("refs/remotes/origin/HEAD\trefs/remotes/origin/trunk\nrefs/remotes/origin/main\t\n")).toBe(
      "origin/trunk",
    )
    expect(compareBase("refs/remotes/origin/main\t\n")).toBe("origin/main")
  })

  it("is missing when neither exists", () => {
    expect(compareBase("")).toBe(null)
  })
})

describe("diff rows", () => {
  it("numbers old and new lines in their own columns from each hunk", () => {
    expect(diffRows(["@@ -10,2 +10,2 @@", " same", "-gone", "+came"])).toEqual([
      { kind: "@", text: "@@ -10,2 +10,2 @@" },
      { kind: " ", before: 10, after: 10, text: "same" },
      { kind: "-", before: 11, text: "gone" },
      { kind: "+", after: 11, text: "came" },
    ])
  })

  it("shows a new file as all added lines", () => {
    expect(newFileLines("a\nb\n")).toEqual(["@@ -0,0 +1,2 @@", "+a", "+b"])
  })
})

describe("a project of several repositories", () => {
  it("lists each repository's worktrees, named by repository and branch, owned by the session folder holding them", () => {
    const repositories = repositoriesOf(["/proj/api", "/proj/web"])
    const owners = [{ directory: "/home/.vibest/worktrees/proj/ab12", title: "Wire the API" }]

    const options = [
      ...branchOptions(
        parseWorktrees(
          "worktree /proj/api\nHEAD 1111111\nbranch refs/heads/main\n\nworktree /home/.vibest/worktrees/proj/ab12/api\nHEAD 2222222\nbranch refs/heads/feat/api\n",
        ),
        owners,
        repositories[0]!.label,
      ),
      ...branchOptions(
        parseWorktrees("worktree /proj/web\nHEAD 3333333\nbranch refs/heads/main\n"),
        owners,
        repositories[1]!.label,
      ),
    ]

    expect(options).toEqual([
      { key: "/proj/api", path: "/proj/api", ref: null, name: "api · main", title: null },
      {
        key: "/home/.vibest/worktrees/proj/ab12/api",
        path: "/home/.vibest/worktrees/proj/ab12/api",
        ref: null,
        name: "api · feat/api",
        title: "Wire the API",
      },
      { key: "/proj/web", path: "/proj/web", ref: null, name: "web · main", title: null },
    ])
    expect(shownBranch(options, "/home/.vibest/worktrees/proj/ab12", null)?.name).toBe("api · feat/api")
    expect(shownBranch(options, "/proj", null)?.name).toBe("api · main")
  })

  it("names a single repository's branches without the repository", () => {
    expect(repositoriesOf(["/repo"])).toEqual([{ path: "/repo", label: null }])
  })
})

describe("target", () => {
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

  it("keeps the same target across redraws, so a load in flight still lands", () => {
    const first = nextTarget(null, place("/repo"), new Map())
    const again = nextTarget(first, place("/repo"), new Map())

    expect(again).toBe(first)
  })

  it("follows the focused session until the person picks a branch, then keeps the pick", () => {
    const picks = new Map<string, string>()
    const first = nextTarget(null, place("/repo"), picks)

    expect(nextTarget(first, place("/wt/a"), picks)).not.toBe(first)

    picks.set("p", "/wt/b")
    const picked = nextTarget(first, place("/wt/a"), picks)

    expect(picked?.picked).toBe("/wt/b")
    expect(nextTarget(picked, place("/repo"), picks)).toBe(picked)
  })

  it("keeps a pick of the worktree already shown after focus moves", () => {
    const picks = new Map<string, string>()
    const shown = nextTarget(null, place("/repo"), picks)

    picks.set("p", "/repo")
    const picked = nextTarget(shown, place("/repo"), picks)

    expect(picked?.picked).toBe("/repo")

    const after = nextTarget(picked, place("/wt/a"), picks)

    expect(after).toBe(picked)
    expect(
      shownBranch(
        [
          { key: "/repo", path: "/repo", ref: null, name: "main", title: null },
          { key: "/wt/a", path: "/wt/a", ref: null, name: "feat/a", title: null },
        ],
        after!.place.wanted,
        after!.picked,
      )?.path,
    ).toBe("/repo")
  })
})
