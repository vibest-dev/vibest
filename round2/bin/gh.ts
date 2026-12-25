// A gh for a walk: GitHub is a bare repository beside the slot and a file with the pull requests.
import fs from "node:fs"
import path from "node:path"

const work = path.dirname(import.meta.dirname)
const bare = path.join(work, "github", "shop.git")
const file = path.join(work, "github", "pulls.json")
const base = "https://github.com/acme/shop"

type Pull = { number: number; title: string; body: string; head: string; state: string; isDraft: boolean; at: string; tip?: string }
const pulls: Array<Pull> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : []
const save = () => fs.writeFileSync(file, JSON.stringify(pulls, null, 2))
const git = (...args: Array<string>) => {
  const p = Bun.spawnSync(["git", "-C", bare, ...args], { stdout: "pipe", stderr: "pipe" })
  return { ok: p.exitCode === 0, out: p.stdout.toString() }
}
const args = process.argv.slice(2)
fs.appendFileSync(path.join(work, "github", "asked.log"), args.map((a) => a.replace(/\s+/g, " ").slice(0, 220)).join(" ") + "\n")
const fail = (why: string): never => {
  console.error(why)
  process.exit(1)
}
const tip = (p: Pull) => p.tip ?? git("rev-parse", `refs/heads/${p.head}`).out.trim()
const checks = (p: Pull) => {
  const has = git("grep", "-q", "TODO", tip(p)).ok
  return [
    { __typename: "CheckRun", name: "test", conclusion: has ? "FAILURE" : "SUCCESS" },
    { __typename: "CheckRun", name: "lint", conclusion: has ? "FAILURE" : "SUCCESS" },
    { __typename: "CheckRun", name: "docs", conclusion: "SUCCESS" },
  ]
}
const conflicts = (p: Pull) => p.state === "OPEN" && !git("merge-tree", "--write-tree", "main", tip(p)).ok
const files = (p: Pull) =>
  git("diff", "--numstat", p.state === "MERGED" ? `${tip(p)}~1...${tip(p)}` : `main...${tip(p)}`)
    .out.trim().split("\n").filter(Boolean)
    .map((l) => l.split("\t")).map(([a, d, f]) => ({ path: f, additions: Number(a), deletions: Number(d) }))
const sum = (l: Array<number>) => l.reduce((a, b) => a + b, 0)
const row = (p: Pull) => ({
  number: p.number, title: p.title, url: `${base}/pull/${p.number}`, state: p.state, isDraft: p.isDraft,
  additions: sum(files(p).map((f) => f.additions)), deletions: sum(files(p).map((f) => f.deletions)),
  updatedAt: p.at, headRefName: p.head, mergeable: conflicts(p) ? "CONFLICTING" : "MERGEABLE", reviewDecision: null,
  commits: { nodes: [{ commit: { statusCheckRollup: { state: checks(p).some((c) => c.conclusion === "FAILURE") ? "FAILURE" : "SUCCESS" } } }] },
})
const detail = (p: Pull) => {
  const log = git("log", "--reverse", "--format=%h%x09%s%x09%cI%x09%an", p.state === "MERGED" ? `${tip(p)}~1..${tip(p)}` : `main..${tip(p)}`)
    .out.trim().split("\n").filter(Boolean).map((l) => l.split("\t"))
  return {
    ...row(p), body: p.body, author: { login: "me" }, baseRefName: "main",
    files: { totalCount: files(p).length, nodes: files(p) },
    commits: { totalCount: log.length, nodes: log.map(([h, s, d, a]) => ({ commit: { abbreviatedOid: h, messageHeadline: s, committedDate: d, author: { name: a, user: null } } })) },
    tip: { nodes: [{ commit: { statusCheckRollup: { contexts: { totalCount: 3, nodes: checks(p) } } } }] },
    reviews: { totalCount: 0, nodes: [] },
  }
}
const answer = (repository: unknown) => console.log(JSON.stringify({ data: { r0: repository } }))
const find = (n: number) => pulls.find((p) => p.number === n) ?? fail("gh: Could not resolve to a PullRequest")

if (args[0] === "pr" && args[1] === "create") {
  const of = (name: string) => args[args.indexOf(name) + 1] ?? ""
  const head = Bun.spawnSync(["git", "branch", "--show-current"], { stdout: "pipe" }).stdout.toString().trim()
  pulls.push({ number: 14 + pulls.length, title: of("--title"), body: of("--body"), head, state: "OPEN", isDraft: args.includes("--draft"), at: new Date().toISOString() })
  save()
  console.log(`${base}/pull/${pulls.at(-1)!.number}`)
  process.exit(0)
}
const query = args.find((a) => a.startsWith("query="))
if (query === undefined) {
  const n = Number(/pulls\/(\d+)/.exec(args.join(" "))?.[1])
  console.log(git("diff", `main...${tip(find(n))}`).out)
} else if (query.includes("mutation")) {
  const p = find(Number(/PR_(\d+)/.exec(query)?.[1]))
  await Bun.sleep(1500)
  if (query.includes("markPullRequestReadyForReview")) p.isDraft = false
  else {
    const refuse = path.join(work, "github", "refuse")
    if (fs.existsSync(refuse)) fail(`gh: ${fs.readFileSync(refuse, "utf8").trim()}`)
    const oid = /expectedHeadOid: "(\w+)"/.exec(query)?.[1]
    if (oid !== tip(p)) fail("gh: Head branch was modified. Review and try the merge again.")
    p.tip = tip(p)
    p.state = "MERGED"
    const tree = git("merge-tree", "--write-tree", "main", p.tip).out.split("\n")[0]!
    const made = Bun.spawnSync(["git", "-C", bare, "commit-tree", tree, "-p", "main", "-m", `${p.title} (#${p.number})`], { stdout: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "me", GIT_AUTHOR_EMAIL: "me@shop.invalid", GIT_COMMITTER_NAME: "me", GIT_COMMITTER_EMAIL: "me@shop.invalid" } })
    git("update-ref", "refs/heads/main", made.stdout.toString().trim())
  }
  save()
  console.log(JSON.stringify({ data: {} }))
} else if (query.includes("headRefName:")) {
  const head = /headRefName: "([^"]+)"/.exec(query)?.[1]
  const own = pulls.filter((p) => p.head === head).slice(-1)
  answer({ pullRequests: { nodes: own.map((p) => ({ number: p.number, url: `${base}/pull/${p.number}`, state: p.state, isDraft: p.isDraft, headRefOid: tip(p), isCrossRepository: false })) } })
} else if (query.includes("viewerPermission")) {
  const p = find(Number(/number: (\d+)/.exec(query)?.[1]))
  const red = checks(p).some((c) => c.conclusion === "FAILURE")
  answer({
    viewerPermission: "ADMIN", squashMergeAllowed: true, mergeCommitAllowed: true, rebaseMergeAllowed: true,
    pullRequest: { id: `PR_${p.number}`, headRefOid: tip(p), isCrossRepository: false, mergeable: conflicts(p) ? "CONFLICTING" : "MERGEABLE",
      mergeStateStatus: conflicts(p) ? "DIRTY" : p.isDraft ? "DRAFT" : red ? "UNSTABLE" : "CLEAN", reviewDecision: null },
  })
} else if (query.includes("states: OPEN")) {
  const page = (state: string) => {
    const nodes = pulls.filter((p) => p.state === state).map(row)
    return { totalCount: nodes.length, nodes }
  }
  answer({ open: page("OPEN"), merged: page("MERGED"), closed: page("CLOSED") })
} else answer({ pullRequest: detail(find(Number(/number: (\d+)/.exec(query)?.[1]))) })