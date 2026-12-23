import type { Chat } from "@vibest/schema/chat"

import { expect, until, type World } from "./world.ts"

export const sessionChat = (
  w: World,
  sessionId: string,
  at: { readonly cwd: string; readonly env: Record<string, string | undefined> },
) => {
  const read = () => w.json<Chat.Info>(["api", "experimental.session.chat", "--session-id", sessionId], at)

  const reaches = async (what: string, holds: (chat: Chat.Info) => boolean) => {
    await until(what, async () => holds(await read()), 60_000)

    return read()
  }

  const change = (control: Chat.Control) =>
    w.json<Chat.Asked>(
      ["api", "experimental.session.control", "--session-id", sessionId, "--data", JSON.stringify(control)],
      at,
    )

  const stateOf = async (id: string) => (await read()).controls.find((asked) => asked.id === id)

  const became = async (id: string) => {
    await until("what became of a change", async () => (await stateOf(id))?.state !== "waiting", 60_000)

    return stateOf(id)
  }

  return {
    until: reaches,
    outcome: async (control: Chat.Control) => became((await change(control)).id),
    afterTurn: async (control: Chat.Control, end: () => Promise<void>) => {
      const { id } = await change(control)
      await Bun.sleep(12_000)
      const asked = await stateOf(id)
      expect(asked?.state === "waiting", `a command given while the agent works: ${JSON.stringify(asked)}`)
      await end()

      return became(id)
    },
  }
}
