const { owner, repo, n, tries = 3 } = input.args
const last = { key: "", said: "", seen: "", tried: 0, ...input.state }

const read = (method) =>
  tools.github
    .pull_request_read({ method, owner, repo, pullNumber: n, perPage: 100 })
    .then((r) => (typeof r === "string" ? JSON.parse(r) : r))

const pr = await read("get")

if (pr.state !== "open") return { done: true }

if (pr.mergeable_state === "unknown") return null

const [checks, status, reviews, talk, comments] = await Promise.all([
  read("get_check_runs"),
  read("get_status"),
  read("get_reviews"),
  read("get_review_comments"),
  read("get_comments"),
])

const results = [
  ...(checks.check_runs ?? []).map((c) => ({
    name: c.name,
    result: c.status === "completed" ? c.conclusion : "pending",
    url: c.details_url,
  })),
  ...(status.statuses ?? []).map((s) => ({ name: s.context, result: s.state, url: s.target_url })),
]

const failed = results.filter((r) => !["success", "skipped", "neutral", "pending"].includes(r.result))
const pending = results.some((r) => r.result === "pending")
const conflict = pr.mergeable_state === "dirty"
const verdict = conflict ? "conflict" : failed.length > 0 ? "failed" : pending ? "pending" : "green"
const key = `${pr.head.sha} ${verdict}`

const greenTwice = verdict === "green" && key === last.key
const broken = conflict || failed.length > 0
const news = key !== last.said && (broken || greenTwice)
const stuck = news && broken && last.tried >= tries

const notes = [
  ...(reviews ?? []).flatMap((r) => (r.body ? [{ by: r.user?.login, at: r.submitted_at }] : [])),
  ...(talk.review_threads ?? []).flatMap((t) =>
    t.is_resolved ? [] : t.comments.map((c) => ({ by: c.author, at: c.created_at })),
  ),
  ...(comments ?? []).map((c) => ({ by: c.user?.login, at: c.created_at })),
]

const fresh = notes.filter((note) => note.at > last.seen)

const state = {
  key,
  said: news ? key : pending && last.said.endsWith("failed") ? "" : last.said,
  seen:
    fresh
      .map((note) => note.at)
      .sort()
      .at(-1) ?? last.seen,
  tried: !news ? last.tried : broken ? last.tried + 1 : 0,
}

const lines = []

if (news && conflict) lines.push(`It conflicts with ${pr.base.ref}.`)

if (news) lines.push(...failed.map((r) => `${r.name}: ${r.result} ${r.url}`))

if (news && broken)
  lines.push(stuck ? `Stuck after ${tries} repairs; this gate has ended.` : `Repair ${state.tried} of ${tries}.`)

if (news && !broken) lines.push(`Every check is green; merge state ${pr.mergeable_state}.`)

if (fresh.length > 0) lines.push(`New comments from ${[...new Set(fresh.map((note) => note.by))].join(", ")}.`)

if (lines.length === 0) return { state }

return {
  state,
  done: stuck,
  send: { prompt: [`PR #${n} at ${pr.head.sha} (skill pull-request):`, ...lines].join("\n") },
}
