import path from "node:path"

import type { EventStream } from "@vibest/schema/event-stream"
import type { Transcript } from "@vibest/schema/transcript"

import { binary, expect, until, type World } from "./world.ts"

interface Following {
  readonly only: (text: string) => Promise<void>
  readonly recorded: (...texts: ReadonlyArray<string>) => Promise<void>
  readonly grew: (...states: ReadonlyArray<string>) => Promise<void>
}

export const followingText = async (
  w: World,
  sessionId: string,
  at: { readonly cwd: string; readonly env: Record<string, string | undefined> },
  evidence: string,
  body: (live: Following) => Promise<void>,
) => {
  const written = path.join(w.root, "written")

  const following = Bun.spawn([binary, "api", "event.subscribe", "--session-id", sessionId], {
    cwd: at.cwd,
    env: w.env(at.env),
    stdin: "ignore",
    stdout: Bun.file(written),
    stderr: "inherit",
  })

  const lines = async () => (await Bun.file(written).text()).split("\n").slice(0, -1)

  const states = async () => {
    const open = new Map<number, string>()

    return (await lines()).flatMap((line) => {
      const event = JSON.parse(line) as EventStream.Item

      switch (event.type) {
        case "session.text.started":
          open.set(event.data.ordinal, "")
          break
        case "session.text.delta":
          open.set(event.data.ordinal, `${open.get(event.data.ordinal)}${event.data.delta}`)
          break
        case "session.reasoning.started":
          open.set(event.data.ordinal, "()")
          break
        case "session.text.ended":
        case "session.reasoning.ended":
          open.delete(event.data.ordinal)
          break
        default:
          return []
      }

      return [[...open.values()].join()]
    })
  }

  const only = (text: string) =>
    until(`live: ${text || "nothing"}`, async () => ((await states()).at(-1) ?? "") === text, 60_000)

  try {
    await body({
      only,
      recorded: async (...texts) => {
        await only("")

        const read = ["api", "experimental.session.message.list", "--session-id", sessionId]
        const { data } = await w.json<typeof Transcript.MessagePage.Encoded>(read, at)

        const said = [...data]
          .reverse()
          .flatMap(({ role, parts }) =>
            role === "assistant" ? parts.flatMap((part) => (part.type === "text" ? [part.text] : [])) : [],
          )

        expect(
          said.filter((text) => texts.includes(text)).join() === texts.join(),
          `the conversation says ${JSON.stringify(said)}, not ${JSON.stringify(texts)}`,
        )
      },
      grew: async (...wanted) => {
        const seen = await states()
        const left = seen.reduce((rest, state) => (state === rest[0] ? rest.slice(1) : rest), wanted)
        expect(
          left.length === 0,
          `the live text was ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)} in this order`,
        )
      },
    })
  } finally {
    following.kill()
    await following.exited
    await w.writeEvidence(evidence, (await lines()).join("\n"))
  }
}
