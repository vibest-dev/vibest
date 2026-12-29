import { Text } from "@vibest/schema/text"

import { sessionKey, type SessionRef, type VibestSession } from "./vibest-model.ts"

const SHOWN = 5

export const EARLIER_PAGE = 20

type Listed = VibestSession["session"]

export const lastSpoke = (session: Listed): number => session.execution?.endedAt ?? session.activeAt

const starterOfListed = (session: Listed): SessionRef | null => {
  if (session.remoteParent) return session.remoteParent

  return session.parentSessionId === null
    ? null
    : { environmentId: session.environmentId, sessionId: session.parentSessionId }
}

export const earlierConversations = (
  listed: readonly Listed[],
  running: readonly Listed[],
  environmentId: string,
): Listed[] => {
  const live = new Set(running.map(sessionKey))

  const ended = listed.filter(
    (s) =>
      s.environmentId === environmentId && s.parentSessionId === null && !s.remoteParent && !live.has(sessionKey(s)),
  )

  return Text.cap(
    ended.sort((a, b) => lastSpoke(b) - lastSpoke(a)),
    SHOWN,
  ).shown
}

export const endedAgentsUnder = (live: readonly Listed[], listed: readonly Listed[], parent: SessionRef): Listed[] => {
  const liveKeys = new Set(live.map(sessionKey))
  const byStarter = new Map<string, Listed[]>()
  const seen = new Set<string>()

  for (const session of [...live, ...listed]) {
    const key = sessionKey(session)

    if (seen.has(key)) continue
    seen.add(key)
    const starter = starterOfListed(session)

    if (starter === null) continue
    const starterKey = sessionKey(starter)
    const children = byStarter.get(starterKey)

    if (children) children.push(session)
    else byStarter.set(starterKey, [session])
  }

  const visited = new Set<string>([sessionKey(parent)])
  const ended: Listed[] = []

  const walk = (ref: SessionRef): void => {
    for (const child of byStarter.get(sessionKey(ref)) ?? []) {
      const key = sessionKey(child)

      if (visited.has(key)) continue
      visited.add(key)

      if (!liveKeys.has(key)) ended.push(child)

      walk(child)
    }
  }

  walk(parent)

  return ended.sort((a, b) => lastSpoke(b) - lastSpoke(a) || a.sessionId.localeCompare(b.sessionId))
}
