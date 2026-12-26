import { assert, describe, it } from "@effect/vitest"

import { liveText, RETRY_MS, WATCHED_MS } from "../src/live-text.ts"
import type { Transcript } from "../src/transcript.ts"

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

const writer = (answers: Array<() => Promise<{ readonly watched: boolean }>> = []) => {
  const sent: Array<string> = []
  const timers: Array<{ readonly ms: number; readonly wake: () => void }> = []

  const live = liveText(
    ({ parts }: Transcript.Live) => {
      sent.push(parts.map((part) => `${part.type}:${part.text}`).join("|"))

      return answers.shift()?.() ?? Promise.resolve({ watched: true })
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
  it("sends all of the text once a client follows, then the newest state after each pause", async () => {
    const { live, sent, rest, wake } = writer()
    live.add("reasoning", 0)
    await settle()
    live.add("text", 1, "I ")
    live.add("text", 1, "see")
    await settle()
    assert.deepStrictEqual(sent, ["", "reasoning:"])
    assert.strictEqual(rest(), WATCHED_MS)

    await wake()
    assert.deepStrictEqual(sent, ["", "reasoning:", "reasoning:|text:I see"])
    await wake()
    assert.lengthOf(sent, 3, "nothing new, nothing sent")
  })

  it("sends nothing while the agent only goes on thinking", async () => {
    const { live, sent, wake } = writer()
    live.add("reasoning", 0)
    await settle()
    live.add("reasoning", 0)
    await wake()
    assert.deepStrictEqual(sent, ["", "reasoning:"])
  })

  it("says without a pause that the text is recorded, once", async () => {
    const { live, sent } = writer()
    live.clear()
    live.add("text", 0, "Done")
    await settle()
    live.clear()
    live.clear()
    await settle()
    assert.deepStrictEqual(sent, ["", "text:Done", ""])
  })

  it("sends no text before a client follows, and none after the last one left", async () => {
    let follows: (answer: { readonly watched: boolean }) => void = () => undefined

    const waits = new Promise<{ readonly watched: boolean }>((resolve) => {
      follows = resolve
    })

    const { live, sent, rest, wake } = writer([
      () => waits,
      () => Promise.resolve({ watched: false }),
      () => Promise.reject(new Error("vibestd is gone")),
    ])

    live.add("text", 0, "Do")
    await settle()
    live.add("text", 0, "ne")
    await settle()
    assert.deepStrictEqual(sent, [""])
    follows({ watched: true })
    await settle()
    assert.deepStrictEqual(sent, ["", "text:Done"])
    assert.strictEqual(rest(), RETRY_MS)

    live.add("text", 0, "!")
    await wake()
    assert.deepStrictEqual(sent, ["", "text:Done", ""])
    live.clear()
    await wake()
    assert.lengthOf(sent, 3, "nothing is written, so nothing waits for a client")
  })
})
