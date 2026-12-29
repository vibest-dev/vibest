import { githubPull } from "./github-pull.ts"
import { hasPull, isOpenPull, type IssuePull, issuePulls } from "./issues.ts"
import { artifactRelPath } from "./panel-data.ts"
import { isClosedIssue, type VibestIssue, waitsForYou } from "./project-focus.ts"
import type { PullRow } from "./pulls.ts"
import {
  failureOf,
  isBusy,
  sameSession,
  sessionKey,
  shownStatus,
  starterOf,
  type SessionReply,
  type VibestSession,
} from "./vibest-model.ts"

export interface ReviewDocument {
  readonly issue: VibestIssue
  readonly path: string
}

export interface ReadyChild {
  readonly session: VibestSession
  readonly reply: string | null
}

export interface ReadyAgent {
  readonly session: VibestSession
  readonly reply: string | null
  readonly issues: readonly VibestIssue[]
  readonly documents: readonly ReviewDocument[]
  readonly children: readonly ReadyChild[]
}

export interface ReadyToReview {
  readonly agents: readonly ReadyAgent[]
  readonly issues: readonly VibestIssue[]
}

export const EMPTY_READY: ReadyToReview = { agents: [], issues: [] }

export const sessionNeeds = (session: VibestSession): "answer" | "look" | null => {
  const status = shownStatus(session)
  const raw = session.session.needs

  if (raw === "look" && (status === "error" || failureOf(session.session) !== null)) return "answer"

  if (raw !== undefined) return raw

  if (status === "done") return "look"

  return waitsForYou(status) ? "answer" : null
}

export const seenStamp = (session: VibestSession): string =>
  `${session.session.activeAt ?? 0}:${session.session.execution?.executionId ?? ""}`

const isHelper = (session: VibestSession): boolean =>
  session.parent !== null || session.session.parentSessionId !== null || Boolean(session.session.remoteParent)

const isFinishedHelper = (session: VibestSession): boolean => {
  if (session.away || isBusy(shownStatus(session)) || sessionNeeds(session) === "answer") return false

  return sessionNeeds(session) === "look" || session.session.execution?.outcome === "completed"
}

const CLOSING = new Set(['"', "'", "”", "’", ")", "]", "」", "』", "）", "】"])
const CJK_END = new Set(["。", "！", "？"])
const ASCII_END = new Set([".", "!", "?"])

export const firstSentence = (text: string): string | null => {
  const line = text
    .split("\n")
    .map((each) => each.trim())
    .find((each) => each !== "")

  if (line === undefined) return null

  const chars = [...line]
  const offsets: number[] = []
  let pos = 0

  for (const ch of chars) {
    offsets.push(pos)
    pos += ch.length
  }

  offsets.push(pos)

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!

    if (CJK_END.has(ch)) {
      let end = i + 1

      while (end < chars.length && CLOSING.has(chars[end]!)) end++

      return line.slice(0, offsets[end])
    }

    if (ASCII_END.has(ch)) {
      let end = i + 1

      while (end < chars.length && CLOSING.has(chars[end]!)) end++
      const next = chars[end]

      if (next === undefined || /\s/.test(next) || next === "…") return line.slice(0, offsets[end])
    }
  }

  return line
}

const replySentence = (session: VibestSession, replies: readonly SessionReply[]): string | null => {
  const summary = session.session.execution?.summary?.trim() ?? ""

  if (summary !== "") return firstSentence(summary)

  for (let i = replies.length - 1; i >= 0; i--) {
    const each = replies[i]!

    if (sameSession(each, session.session)) {
      const text = each.reply.reply.trim()

      if (text !== "") return firstSentence(text)
    }
  }

  return null
}

const starterIn = (
  session: VibestSession,
  byKey: ReadonlyMap<string, VibestSession>,
  topKeys: ReadonlySet<string>,
): string | null => {
  const visited = new Set([sessionKey(session.session)])
  let current: VibestSession = session

  for (;;) {
    const starter = starterOf(current)

    if (starter === null) return null
    const key = sessionKey(starter)

    if (visited.has(key)) return null
    visited.add(key)

    if (topKeys.has(key)) return key
    const parent = byKey.get(key)

    if (parent === undefined) return null
    current = parent
  }
}

export const readyToReview = (
  sessions: readonly VibestSession[],
  issues: readonly VibestIssue[],
  replies: readonly SessionReply[],
  isSeen: (session: VibestSession) => boolean,
): ReadyToReview => {
  const byKey = new Map(sessions.map((session) => [sessionKey(session.session), session]))

  const tops = sessions
    .filter((s) => !isHelper(s) && !s.away && sessionNeeds(s) === "look" && !isBusy(shownStatus(s)) && !isSeen(s))
    .sort(
      (a, b) =>
        (b.session.activeAt ?? 0) - (a.session.activeAt ?? 0) || a.session.sessionId.localeCompare(b.session.sessionId),
    )

  const topKeys = new Set(tops.map((s) => sessionKey(s.session)))
  const childrenByParent = new Map<string, VibestSession[]>()

  for (const session of sessions) {
    if (!isHelper(session) || !isFinishedHelper(session) || isSeen(session)) continue
    const parent = starterIn(session, byKey, topKeys)

    if (parent === null) continue
    const list = childrenByParent.get(parent)

    if (list) list.push(session)
    else childrenByParent.set(parent, [session])
  }

  const agents: ReadyAgent[] = tops.map((session) => {
    const linked = issues
      .filter((issue) => issue.sessions.some((ref) => sameSession(ref, session.session)))
      .sort((a, b) => Number(isClosedIssue(a.status)) - Number(isClosedIssue(b.status)) || b.number - a.number)

    const seenDocs = new Set<string>()
    const documents: ReviewDocument[] = []

    for (const issue of linked) {
      for (const reference of issue.artifacts) {
        const path = artifactRelPath(reference)

        if (path !== null && !seenDocs.has(path)) {
          seenDocs.add(path)
          documents.push({ issue, path })
        }
      }
    }

    const kids = (childrenByParent.get(sessionKey(session.session)) ?? []).sort(
      (a, b) => a.session.createdAt - b.session.createdAt || a.session.sessionId.localeCompare(b.session.sessionId),
    )

    const children: ReadyChild[] = kids.map((child) => ({
      session: child,
      reply: replySentence(child, replies),
    }))

    return {
      session,
      reply: replySentence(session, replies),
      issues: linked,
      documents,
      children,
    }
  })

  const hasOwnAgent = (issue: VibestIssue): boolean =>
    issue.sessions.some((ref) => {
      const live = byKey.get(sessionKey(ref))

      return live === undefined || !isHelper(live)
    })

  const remaining = issues
    .filter((issue) => issue.status === "in_review" && !hasOwnAgent(issue))
    .sort((a, b) => b.updatedAt - a.updatedAt || b.number - a.number)

  return { agents, issues: remaining }
}

export const agentPull = (
  sessionBranch: string,
  worktreeBranch: string | null | undefined,
  base: string | null | undefined,
  issues: readonly VibestIssue[],
  pulls: readonly PullRow[],
): IssuePull | null => {
  const isBase = (branch: string) =>
    base !== null && base !== undefined ? branch === base : branch === "main" || branch === "master"

  const isOpen = (state: PullRow["state"]) => state === "open" || state === "draft"

  const candidates = [...(worktreeBranch ? [worktreeBranch] : []), ...sessionBranch.split(",")].flatMap((raw) => {
    const branch = raw.trim()

    return branch !== "" && !isBase(branch) ? [branch] : []
  })

  for (const branch of candidates) {
    let best: PullRow | null = null

    for (const row of pulls) {
      if (row.branch !== branch) continue

      if (
        best === null ||
        Number(isOpen(row.state)) > Number(isOpen(best.state)) ||
        (isOpen(row.state) === isOpen(best.state) &&
          (row.updatedAt > best.updatedAt || (row.updatedAt === best.updatedAt && row.number > best.number)))
      ) {
        best = row
      }
    }

    if (best !== null) return { url: best.url, number: best.number, known: best }
  }

  let best: IssuePull | null = null

  for (const issue of issues) {
    for (const pull of issuePulls(issue, pulls)) {
      if (
        best === null ||
        Number(isOpenPull(pull)) > Number(isOpenPull(best)) ||
        (isOpenPull(pull) === isOpenPull(best) &&
          (Number(pull.known !== null) > Number(best.known !== null) ||
            (Boolean(pull.known) === Boolean(best.known) && pull.number > best.number)))
      ) {
        best = pull
      }
    }
  }

  return best
}

export const reviewPullsKey = (groupKey: string, ready: ReadyToReview): string | null => {
  const hasLinked = ready.agents.some((agent) => agent.issues.some(hasPull)) || ready.issues.some(hasPull)

  if (!hasLinked) return null

  const parts: string[] = [groupKey]

  for (const agent of ready.agents) {
    parts.push(`${sessionKey(agent.session.session)}@${seenStamp(agent.session)}`)

    for (const issue of agent.issues) {
      const urls = issue.artifacts.filter((ref) => githubPull(ref) !== null)
      parts.push(`${issue.issueId}:${urls.join(",")}`)
    }
  }

  parts.push("---")

  for (const issue of ready.issues) {
    const urls = issue.artifacts.filter((ref) => githubPull(ref) !== null)
    parts.push(`${issue.issueId}:${urls.join(",")}`)
  }

  return parts.join("|")
}
