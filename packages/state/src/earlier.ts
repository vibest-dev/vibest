import { Text } from "@vibest/schema/text"

import { sessionKey, type VibestSession } from "./vibest-model.ts"

const SHOWN = 5

type Listed = VibestSession["session"]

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
    ended.sort((a, b) => b.activeAt - a.activeAt),
    SHOWN,
  ).shown
}
