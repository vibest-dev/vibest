import { describe, expect, it } from "vitest"

import type { Evidence } from "../src/evidence.ts"
import {
  EMPTY_CHOICE,
  followQueue,
  nextEvidence,
  putAwayInQueue,
  selectInQueue,
  toggleInQueue,
} from "../src/question-queue.ts"

const doc = (name: string): Evidence => ({
  kind: { kind: "document", path: name, artifact: true },
  label: name,
  detail: `artifacts/${name}`,
  id: `doc-${name}`,
  issue: null,
})

describe("question queue", () => {
  it("opens on first click, puts away on second click, and advances to the next waiting item when answered", () => {
    const closed = followQueue(EMPTY_CHOICE, ["a", "b", "c"], false)
    expect(closed.current).toBeNull()

    const opened = followQueue(toggleInQueue(closed.choice, "b"), ["a", "b", "c"], false)
    expect(opened.current).toBe("b")
    expect(opened.prev).toBe("a")
    expect(opened.next).toBe("c")
    expect(opened.pos).toBe(1)

    const advanced = followQueue(opened.choice, ["a", "c"], false)
    expect(advanced.current).toBe("c")
    expect(advanced.prev).toBe("a")
    expect(advanced.next).toBeNull()

    const putAway = followQueue(toggleInQueue(advanced.choice, "c"), ["a", "c"], false)
    expect(putAway.current).toBeNull()
    expect(putAway.choice.isOpen).toBe(false)
  })

  it("auto-opens on Attention page until explicitly put away", () => {
    const first = followQueue(EMPTY_CHOICE, ["a", "b"], true, ["b"])
    expect(first.current).toBe("b")

    const dismissed = followQueue(putAwayInQueue(first.choice, true), ["a", "b"], true)
    expect(dismissed.current).toBeNull()
    expect(dismissed.choice.dismissed).toBe(true)

    const reopened = followQueue(selectInQueue(dismissed.choice, "a"), ["a", "b"], true)
    expect(reopened.current).toBe("a")
    expect(reopened.choice.dismissed).toBe(false)
  })

  it("steps through evidence items with Left and Right wrapping cleanly", () => {
    const items = [doc("one.md"), doc("two.md"), doc("three.png")]
    expect(nextEvidence(items, null, 1)?.label).toBe("one.md")
    expect(nextEvidence(items, null, -1)?.label).toBe("three.png")
    expect(nextEvidence(items, items[0]!, 1)?.label).toBe("two.md")
    expect(nextEvidence(items, items[2]!, 1)?.label).toBe("one.md")
    expect(nextEvidence(items, items[0]!, -1)?.label).toBe("three.png")
  })
})
