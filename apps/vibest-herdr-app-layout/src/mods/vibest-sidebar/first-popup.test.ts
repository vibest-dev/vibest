import { describe, expect, it } from "vitest"

import type { FirstStart } from "../../shared/first-start.ts"
import { FirstPopup } from "./first-popup.ts"

const stopped: FirstStart = { vibest: "stopped", popup: true, page: "stopped" }

const ready = (popup: boolean): FirstStart => ({ vibest: "ready", popup, page: "folder" })

const setup = (talked: boolean) => {
  const calls: string[] = []

  const popup = new FirstPopup({
    open: () => {
      calls.push("open")

      return "o1"
    },
    close: (id) => void calls.push(`close ${id}`),
    askTalked: (answered) => {
      calls.push("ask")
      answered(talked)
    },
  })

  return { calls, popup }
}

describe("the popup of the first start", () => {
  it("opens once, asks once, and closes when there was a conversation before", () => {
    const { calls, popup } = setup(true)

    popup.follow(stopped)
    popup.follow(stopped)
    expect(popup.over).toBe(false)
    popup.follow(ready(false))
    popup.follow(ready(false))
    expect(calls).toEqual(["open", "ask", "close o1"])
    expect(popup.over).toBe(true)
    expect(popup.covers).toBe(false)
  })

  it("covers the project that opens behind it, once Vibest has answered", () => {
    const { calls, popup } = setup(false)

    expect(popup.answered).toBe(false)
    popup.follow({ ...ready(false), page: "last-project" })
    expect(calls).toEqual(["ask"])
    expect(popup.answered).toBe(true)
    expect(popup.covers).toBe(true)
  })

  it("stays for a Vibest without a conversation", () => {
    const { calls, popup } = setup(false)

    popup.follow(stopped)
    popup.follow(ready(true))
    expect(calls).toEqual(["open", "ask"])
  })

  it("closes when the started Vibest does not match the layout, whose words are behind it", () => {
    const { calls, popup } = setup(false)

    popup.follow(stopped)
    popup.follow({ ...stopped, vibest: "layout-old", popup: false, page: "layout-old" })
    expect(calls).toEqual(["open", "close o1"])
  })

  it("closes while suspended for an update dialog and opens again afterward", () => {
    const { calls, popup } = setup(false)

    popup.follow(stopped)
    popup.suspend()
    expect(calls).toEqual(["open", "close o1"])

    popup.follow(ready(true))
    expect(calls).toEqual(["open", "close o1", "ask", "open"])
  })
})
