import { Text } from "@vibest/schema/text"

import { sessionKey, type VibestSession } from "./vibest-model.ts"

const SHOWN = 5

type Listed = VibestSession["session"]

export const lastSpoke = (session: Listed): number => session.execution?.endedAt ?? session.activeAt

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
