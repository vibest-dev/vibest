import type { Chat } from "@vibest/schema/chat"
import type { Schema } from "effect"

import { expect, until, type World } from "./world.ts"

type Seen = Chat.Asked | Schema.JsonObject | undefined

export const sessionChat = (
  w: World,
  sessionId: string,
  at: { readonly cwd: string; readonly env: Record<string, string | undefined> },
) => {
  const read = () => w.json<Chat.Info>(["api", "experimental.session.chat", "--session-id", sessionId], at)

  const reaches = async (what: string, holds: (chat: Chat.Info) => boolean) => {
    const deadline = Date.now() + 60_000
    let known = await read()

    while (!holds(known)) {
      const { commands: _commands, terminalCommands: _terminal, ...facts } = known
      expect(Date.now() < deadline, `timed out waiting for ${what}: ${JSON.stringify(facts)}`)
      await Bun.sleep(100)
      known = await read()
    }

    return known
  }

  const change = (control: Chat.Control) =>
    w.json<Chat.Asked>(
      ["api", "experimental.session.control", "--session-id", sessionId, "--data", JSON.stringify(control)],
      at,
    )

  const askedOf = async (controlId: string) => (await read()).controls.find((asked) => asked.controlId === controlId)

  const became = async (controlId: string) => {
    await until("what became of a change", async () => (await askedOf(controlId))?.status !== "waiting", 60_000)

    return askedOf(controlId)
  }

  return {
    recorder: (file: string) => {
      const seen: Record<string, Seen> = {}

      return async <A extends Seen>(name: string, value: Promise<A>) => {
        const known = await value
        seen[name] = known
        await w.writeEvidence(file, JSON.stringify(seen, null, 2))

        return known
      }
    },
    until: reaches,
    outcome: async (control: Chat.Control) => became((await change(control)).controlId),
    afterTurn: async (control: Chat.Control, end: () => Promise<void>) => {
      const { controlId } = await change(control)
      await Bun.sleep(12_000)
      const asked = await askedOf(controlId)
      expect(asked?.status === "waiting", `a command given while the agent works: ${JSON.stringify(asked)}`)
      await end()

      return became(controlId)
    },
  }
}
