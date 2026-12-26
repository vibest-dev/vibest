import path from "node:path"

import type { EventStream } from "@vibest/schema/event-stream"
import type { Transcript } from "@vibest/schema/transcript"

import { binary, expect, until, type World } from "./world.ts"

interface Following {
  readonly only: (text: string) => Promise<void>
  readonly recorded: (...texts: ReadonlyArray<string>) => Promise<void>
  readonly grew: (...states: ReadonlyArray<string>) => Promise<void>
}

const liveStates = (events: ReadonlyArray<typeof EventStream.Item.Encoded>) => {
  const states: Array<string> = []
  let parts: Array<{ readonly ordinal: number; readonly type: "text" | "reasoning"; text: string; open: boolean }> = []

  for (const event of events) {
    switch (event.type) {
      case "session.text.started":
        parts.push({ ordinal: event.data.ordinal, type: "text", text: "", open: true })
        break
      case "session.reasoning.started":
        parts.push({ ordinal: event.data.ordinal, type: "reasoning", text: "", open: true })
        break
      case "session.text.delta":
      case "session.text.ended":
      case "session.reasoning.ended": {
        const part = parts.findLast(({ ordinal }) => ordinal === event.data.ordinal)!

        if (event.type === "session.text.delta") part.text += event.data.delta
        else part.open = false
        break
      }

      case "session.message.updated":
        if (parts.every(({ open }) => !open)) parts = []
    }

    states.push(parts.map(({ type, text }) => (type === "reasoning" ? `(${text})` : text)).join())
  }

  return states
}

export const followingText = async (
  w: World,
  sessionId: string,
  at: { readonly cwd: string; readonly env: Record<string, string | undefined> },
  evidence: string,
  body: (live: Following) => Promise<void>,
) => {
  const written = path.join(w.root, "written")

  const following = Bun.spawn([binary, "api", "experimental.session.live", "--session-id", sessionId], {
    cwd: at.cwd,
    env: w.env(at.env),
    stdin: "ignore",
    stdout: Bun.file(written),
    stderr: "inherit",
  })

  const lines = async () => (await Bun.file(written).text()).split("\n").slice(0, -1)

  const states = async () =>
    liveStates((await lines()).map((line) => JSON.parse(line) as typeof EventStream.Item.Encoded))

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
