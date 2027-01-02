import { describe, expect, it } from "vitest"

import { sessionOf } from "../fakes/vibest-mock.ts"
import {
  branchPull,
  type BranchPull,
  type Changed,
  changesNext,
  ghRefused,
  isFollowed,
  LOOKS,
  pullSteps,
  stillUnderWay,
  workerOf,
} from "../src/finish.ts"
import type { PullDetail } from "../src/pulls.ts"

const URL = "https://github.com/shop/web/pull/12"

const onABranch: Changed = {
  machine: "m1",
  folder: "/work/shop",
  hasOthers: false,
  branch: "cart",
  tip: "aaa",
  base: "origin/main",
  hasChanges: true,
  hasCommits: true,
  unpushed: true,
  canOpen: true,
  pull: null,
}

const branchPullIn = (state: BranchPull["state"]): BranchPull => ({
  number: 12,
  title: "",
  url: URL,
  state,
  tip: "aaa",
})

const words = (changed: Changed): string | null => {
  const next = changesNext(changed)

  if (next === null) return null

  return next.kind === "ask" ? next.errand.words : next.pull.url
}

describe("what is next for changes", () => {
  it("leads to a pull request", () => {
    const committed = { ...onABranch, hasChanges: false }
    const pushed = { ...committed, unpushed: false }
    const open = branchPullIn("draft")
    const merged = branchPullIn("merged")

    expect(words(onABranch)).toBe("Commit, push and open a pull request.")
    expect(words(committed)).toBe("Push and open a pull request.")
    expect(words({ ...onABranch, pull: open })).toBe("Commit and push.")
    expect(words({ ...committed, pull: open })).toBe("Push.")
    expect(words({ ...pushed, pull: open })).toBe(URL)
    expect(words({ ...pushed, pull: merged })).toBeNull()
    expect(words({ ...pushed, pull: merged, tip: "bbb" })).toBe("Push and open a pull request.")
  })

  it("gives a pull request a branch of its own", () => {
    for (const branch of ["main", null]) {
      expect(words({ ...onABranch, branch })).toBe("Commit on a new branch, push it and open a pull request.")
      expect(words({ ...onABranch, branch, canOpen: false })).toBe("Commit and push.")
    }
  })

  it("tells a new agent where the changes are, and one for several repositories which", () => {
    expect(changesNext(onABranch)).toMatchObject({
      errand: {
        about: "m1 /work/shop",
        name: "cart",
        task: "Commit, push and open a pull request.\nThe changes are in /work/shop, on the branch cart.\n",
      },
    })
    expect(words({ ...onABranch, hasOthers: true })).toBe("Commit, push and open a pull request in shop.")
  })

  it("finds the newest pull request of the branch, not one of a fork", () => {
    const node = { number: 12, url: URL, state: "OPEN", isDraft: true, headRefOid: "aaa", isCrossRepository: false }
    const json = (nodes: readonly (typeof node)[]) => JSON.stringify({ data: { r0: { pullRequests: { nodes } } } })

    expect(branchPull(json([node]))).toEqual(branchPullIn("draft"))
    expect(branchPull(json([{ ...node, isCrossRepository: true }]))).toBeNull()
  })
})

const detail = (state: PullDetail["state"], checks: PullDetail["checks"] = []): PullDetail => ({
  number: 12,
  title: "Add a cart",
  url: URL,
  state,
  body: "",
  author: null,
  head: "cart",
  base: "main",
  additions: 0,
  deletions: 0,
  files: [],
  fileCount: 0,
  commitCount: 0,
  commits: [],
  checks,
  checkCount: checks.length,
  passed: 0,
  reviewCount: 0,
  reviews: [],
})

type Fields = Readonly<Record<string, string | boolean>>

const answer = (pull: Fields = {}, repository: Fields = {}): string =>
  JSON.stringify({
    data: {
      r0: {
        viewerPermission: "WRITE",
        squashMergeAllowed: true,
        mergeCommitAllowed: true,
        rebaseMergeAllowed: true,
        ...repository,
        pullRequest: {
          id: "PR_1",
          headRefOid: "aaabbb",
          isCrossRepository: false,
          mergeable: "MERGEABLE",
          mergeStateStatus: "CLEAN",
          reviewDecision: null,
          ...pull,
        },
      },
    },
  })

const wait = (why: string) => ({ kind: "wait", why })

describe("what is next for a pull request", () => {
  const open = detail("open")

  it("merges as the repository allows, and asks before", () => {
    expect(pullSteps(answer(), open).next).toMatchObject({
      act: {
        question: { title: "Merge #12?", detail: "Add a cart goes into main as one commit." },
        mutation:
          'mutation { mergePullRequest(input: {pullRequestId: "PR_1", mergeMethod: SQUASH, expectedHeadOid: "aaabbb"}) { clientMutationId } }',
      },
    })
    const way = (repository: Fields) => JSON.stringify(pullSteps(answer({}, repository), open).next)

    expect(way({ squashMergeAllowed: false })).toContain("mergeMethod: MERGE")
    expect(way({ squashMergeAllowed: false, mergeCommitAllowed: false })).toContain("mergeMethod: REBASE")
    expect(pullSteps(answer({}, { viewerPermission: "READ" }), open).next).toEqual(wait("Can be merged"))
  })

  it("does not merge while GitHub has another commit than the page", () => {
    const shows = (oid: string) =>
      pullSteps(answer(), { ...open, commitCount: 1, commits: [{ oid, headline: "Add", at: 0, author: null }] }).next

    expect(shows("aaa")).toMatchObject({ kind: "do" })
    expect(shows("ccc")).toEqual(wait(LOOKS))
  })

  it("says what is between it and its merge", () => {
    const red = detail("open", [
      { name: "test", state: "fail" },
      { name: "lint", state: "fail" },
      { name: "docs", state: "pass" },
    ])

    expect(pullSteps(answer(), red).next).toMatchObject({
      errand: {
        label: "Fix the failing checks",
        branch: "cart",
        words: `Fix the failing checks (test, lint) of ${URL}`,
      },
    })
    const fork = pullSteps(answer({ isCrossRepository: true }), red)

    expect(fork.isCrossRepository).toBe(true)
    expect(fork.next).toMatchObject({ errand: { branch: null } })
    expect(pullSteps(answer({ mergeable: "CONFLICTING" }), red).next).toMatchObject({
      errand: { label: "Resolve the conflicts", words: `Resolve the conflicts with main of ${URL}` },
    })
    expect(pullSteps(answer(), detail("open", [{ name: "test", state: "pending" }])).next).toEqual(
      wait("Checks running"),
    )

    const blocked = (reviewDecision: string) =>
      pullSteps(answer({ mergeStateStatus: "BLOCKED", reviewDecision }), open).next

    expect(blocked("REVIEW_REQUIRED")).toEqual(wait("Not reviewed"))
    expect(blocked("CHANGES_REQUESTED")).toMatchObject({ errand: { label: "Address the review" } })
    expect(pullSteps(answer({ mergeStateStatus: "UNKNOWN" }), open).next).toEqual(wait(LOOKS))
  })

  it("makes a draft ready, and has nothing for a merged one", () => {
    expect(pullSteps(answer(), detail("draft")).next).toMatchObject({
      act: { label: "Ready for review", question: null },
    })
    expect(pullSteps(answer(), detail("merged"))).toEqual({ next: null, follow: null, isCrossRepository: false })
  })

  it("has the conflicts and the failing checks of a draft repaired before it is ready", () => {
    const next = (state: "fail" | "pending", pull: Fields = {}) =>
      pullSteps(answer(pull), detail("draft", [{ name: "test", state }])).next

    expect(next("fail", { mergeable: "CONFLICTING" })).toMatchObject({ errand: { label: "Resolve the conflicts" } })
    expect(next("fail")).toMatchObject({ errand: { label: "Fix the failing checks" } })
    expect(next("pending")).toMatchObject({ act: { label: "Ready for review" } })
  })

  it("is followed by an active automation with its name", () => {
    const name = "Follow shop/web#12"

    expect(pullSteps(answer(), open).follow?.words).toContain(`"${name}"`)
    expect(isFollowed(URL, [{ name, status: "active" }])).toBe(true)
    expect(isFollowed(URL, [{ name, status: "done" }])).toBe(false)
    expect(isFollowed(URL, [{ name: "Follow shop/web#1", status: "active" }])).toBe(false)
  })

  it("tells a refusal in the words of GitHub", () => {
    expect(ghRefused(1, "gh: Pull request is not mergeable\n", null)).toBe("Pull request is not mergeable")
    expect(ghRefused(4, "gh: To get started, run: gh auth login", null)).toMatch(/^Run gh auth login/)
  })
})

describe("the agent of a worktree", () => {
  const environmentId = "m1"
  const inside = sessionOf({ environmentId, sessionId: "inside", directory: "/work/shop/app", address: "a" })
  const above = sessionOf({ environmentId, sessionId: "above", directory: "/work", address: "b" })
  const ended = sessionOf({ environmentId, sessionId: "ended", directory: "/work/shop" })
  const nested = sessionOf({ environmentId, sessionId: "nested", directory: "/work/shop/other/src", address: "c" })
  const trees = ["/work/shop", "/work/shop/other"]
  const worker = (...sessions: (typeof inside)[]) => workerOf(sessions, environmentId, trees, "/work/shop")

  it("is one that runs in it, else above it, else one that ended", () => {
    expect(worker(nested, ended, above, inside)).toBe(inside)
    expect(worker(ended, above)).toBe(above)
    expect(worker(nested, ended)).toBe(ended)
    expect(worker(nested)).toBeNull()
  })

  it("is at it from when it is busy until it rests", () => {
    const asked = [{ about: "cart", session: inside.session, begun: false }]
    const begun = stillUnderWay(asked, [{ ...inside, status: "working" }])

    expect(stillUnderWay(asked, [inside])).toEqual(asked)
    expect(begun).toEqual([{ ...asked[0], begun: true }])
    expect(stillUnderWay(begun, [inside])).toEqual([])
  })
})
