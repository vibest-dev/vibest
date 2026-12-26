import { assert, describe, it } from "@effect/vitest"

import { liveText, UNWATCHED_MS, WATCHED_MS } from "../src/live-text.ts"
import type { Transcript } from "../src/transcript.ts"

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

const writer = (watched: boolean) => {
  const sent: Array<string> = []
  const timers: Array<{ readonly ms: number; readonly wake: () => void }> = []

  const live = liveText(
    async ({ parts }: Transcript.Live) => {
      sent.push(parts.map((part) => `${part.type}:${part.text}`).join("|"))

      return { watched }
    },
    (ms, wake) => timers.push({ ms, wake }),
  )

  return {
    live,
    sent,
    rest: () => timers.at(-1)?.ms,
    wake: async () => {
      timers.shift()?.wake()
      await settle()
    },
  }
}

describe("live text", () => {
  it("sends all of the text at once, then the newest state after each pause", async () => {
    const { live, sent, rest, wake } = writer(true)
    live.add("reasoning", 0)
    await settle()
    live.add("text", 1, "I ")
    live.add("text", 1, "see")
    await settle()
    assert.deepStrictEqual(sent, ["reasoning:"])
    assert.strictEqual(rest(), WATCHED_MS)

    await wake()
    assert.deepStrictEqual(sent, ["reasoning:", "reasoning:|text:I see"])
    await wake()
    assert.lengthOf(sent, 2, "nothing new, nothing sent")
  })

  it("sends nothing while the agent only goes on thinking", async () => {
    const { live, sent, wake } = writer(true)
    live.add("reasoning", 0)
    await settle()
    live.add("reasoning", 0)
    await wake()
    assert.deepStrictEqual(sent, ["reasoning:"])
  })

  it("says without a pause that the text is recorded, once", async () => {
    const { live, sent } = writer(true)
    live.clear()
    live.add("text", 0, "Done")
    await settle()
    live.clear()
    live.clear()
    await settle()
    assert.deepStrictEqual(sent, ["text:Done", ""])
  })

  it("sends less often while no client shows the session", async () => {
    const { live, rest } = writer(false)
    live.add("text", 0, "Done")
    await settle()
    assert.strictEqual(rest(), UNWATCHED_MS)
  })
})
