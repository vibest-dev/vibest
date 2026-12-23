import type { Chat } from "@vibest/schema/chat"

import { until, type World } from "./world.ts"

export const sessionChat = (
  w: World,
  sessionId: string,
  at: { readonly cwd: string; readonly env: Record<string, string | undefined> },
) => {
  const read = () => w.json<Chat.Info>(["api", "experimental.session.chat", "--session-id", sessionId], at)

  return {
    until: async (what: string, holds: (chat: Chat.Info) => boolean) => {
      await until(what, async () => holds(await read()), 60_000)

      return read()
    },
    change: (control: Chat.Control) =>
      w.ok(["api", "experimental.session.control", "--session-id", sessionId, "--data", JSON.stringify(control)], at),
  }
}
