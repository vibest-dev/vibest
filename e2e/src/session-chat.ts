import type { Command } from "@vibest/schema/command"
import type { InboxItem } from "@vibest/schema/inbox-item"
import type { Session } from "@vibest/schema/session"
import type { SessionModel } from "@vibest/schema/session-model"
import type { Schema } from "effect"

import { row, until, type World } from "./world.ts"

interface Ended {
  readonly outcome: string
  readonly failure: string | null
}

type Seen = { readonly refused: string | null } | Ended | Schema.JsonObject

export const sessionChat = (
  w: World,
  sessionId: string,
  at: { readonly cwd: string; readonly env: Record<string, string | undefined> },
) => {
  const get = <A>(operation: string) => w.json<A>(["api", operation, "--session-id", sessionId], at)

  const read = async () => {
    const { session } = await get<typeof Session.Result.Encoded>("session.get")
    const usage = await get<typeof SessionModel.ContextUsageAnswer.Encoded>("experimental.session.contextUsage")
    const commands = await get<{ readonly data: ReadonlyArray<Command.Info> }>("experimental.command.list")

    return { model: session.model, variant: session.variant ?? null, usage: usage.data, commands: commands.data }
  }

  type Known = Awaited<ReturnType<typeof read>>

  const reaches = async (what: string, holds: (known: Known) => boolean) => {
    let known = await read()
    await until(what, async () => holds((known = await read())), 60_000)

    return known
  }

  const waits = async (text: string) => {
    const { data } = await get<{ readonly data: ReadonlyArray<InboxItem.Info> }>("experimental.session.inbox.list")

    return data.some(({ payload }) => payload.text === text)
  }

  const command = async (name: string, text: string, meanwhile = () => Promise.resolve()): Promise<Ended> => {
    const sent = `/${name} ${text}`.trim()

    const ended = () =>
      row<Ended>(
        w,
        `SELECT e.outcome, e.failure FROM inbox i
          JOIN execution e ON e.session_id = i.recipient_session_id AND e.id = i.recipient_execution_id
          WHERE i.recipient_session_id = ? AND i.text = ? AND e.outcome IS NOT NULL`,
        sessionId,
        sent,
      )

    const data = JSON.stringify({ name, text })
    await w.ok(["api", "experimental.session.command", "--session-id", sessionId, "--data", data], at)
    await meanwhile()
    await until(`${sent} ended`, () => ended() !== undefined, 60_000)

    return ended()!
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
    switchModel: async (providerId: string | null, id: string, variant: string | null = null) => {
      const data = JSON.stringify({ model: { providerId, id, variant } })
      const switching = ["api", "experimental.session.switchModel", "--session-id", sessionId, "--data", data]
      const { code, stdout, stderr } = await w.vibest(switching, { ...at, timeoutMs: 60_000 })

      return { refused: code === 0 ? null : stderr + stdout }
    },
    command,
    afterTurn: (name: string, end: () => Promise<void>) =>
      command(name, "", async () => {
        await until(`/${name} waits while the agent works`, () => waits(`/${name}`))
        await end()
      }),
  }
}
