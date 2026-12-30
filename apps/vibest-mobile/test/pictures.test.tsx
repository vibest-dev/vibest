import { cleanup, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { DEMO, DEMO_MACHINE } from "@vibest/app-api/demo"
import type { Row } from "@vibest/app-api/rows"
import { afterEach, describe, expect, it } from "vitest"

import { readDraftFiles, writeDraftFiles } from "../src/chat/drafts.ts"
import { fitSize, withoutRepeatedPictures } from "../src/chat/picture.tsx"
import { AgentScreen } from "../src/screens/agent.tsx"
import { mount } from "./harness.tsx"

const mounted: Array<ReturnType<typeof mount>> = []

afterEach(async () => {
  cleanup()

  for (const app of mounted.splice(0)) {
    expect(app.failures).toEqual([])
    await app.done()
  }
})

describe("photos in chat and drafts", () => {
  it("fits portrait and wide photos in their own proportions within the given greatest size", () => {
    expect(fitSize(640, 760, 220, 260)).toEqual({ width: 219, height: 260 })
    expect(fitSize(1200, 400, 220, 260)).toEqual({ width: 220, height: 73 })
    expect(fitSize(1200, 400, 89, 56)).toEqual({ width: 89, height: 30 })
    expect(fitSize(640, 760, 89, 56)).toEqual({ width: 47, height: 56 })
  })

  it("restores an attached draft photo after reopening, and quietly drops one whose file no longer exists", async () => {
    const user = userEvent.setup()
    const bytes = new Uint8Array([1, 2, 3])

    writeDraftFiles(DEMO.chats.empty, [
      { name: "photo.jpg", mediaType: "image/jpeg", url: "file:///photo.jpg", content: bytes },
      { name: "gone.jpg", mediaType: "image/jpeg", url: "file:///gone.jpg", content: bytes },
    ])

    const app = mount()

    mounted.push(app)
    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.empty} />)

    await screen.findByRole("button", { name: "Remove photo.jpg" })
    expect(screen.queryByRole("button", { name: "Remove gone.jpg" })).toBeNull()
    expect(await readDraftFiles(DEMO.chats.empty)).toHaveLength(1)

    await user.click(await screen.findByRole("button", { name: "Send" }))
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remove photo.jpg" })).toBeNull())
    expect(await readDraftFiles(DEMO.chats.empty)).toEqual([])
  })

  it("drops a photo the person just sent from the agent's read strip below the bubble, keeping other photos and later turns", () => {
    const picture = (name: string) => ({
      place: { messageId: "m1", part: name },
      mediaType: "image/png",
      name,
      url: null,
    })

    const rows: readonly Row[] = [
      {
        key: "u1",
        inside: false,
        line: {
          type: "item",
          latest: false,
          item: {
            type: "message",
            id: "u1",
            from: { type: "person" },
            text: "Check this sign",
            sentAt: 1,
            taken: true,
          },
        },
      },
      {
        key: "u1/files",
        inside: false,
        line: {
          type: "item",
          latest: false,
          item: { type: "files", id: "u1/files", mine: true, sent: true, files: [picture("chalkboard.png")] },
        },
      },
      { key: "t1/worked", inside: false, line: { type: "worked", went: "1s", steps: "2 steps", answers: "" } },
      {
        key: "t1/worked/pictures",
        inside: false,
        line: { type: "pictures", folds: ["t1/worked"], files: [picture("chalkboard.png")] },
      },
      {
        key: "t1/other/pictures",
        inside: false,
        line: { type: "pictures", folds: ["t1/other"], files: [picture("chalkboard.png"), picture("menu.png")] },
      },
      {
        key: "u2",
        inside: false,
        line: {
          type: "item",
          latest: false,
          item: { type: "message", id: "u2", from: { type: "person" }, text: "Check it again", sentAt: 2, taken: true },
        },
      },
      {
        key: "t2/worked/pictures",
        inside: false,
        line: { type: "pictures", folds: ["t2/worked"], files: [picture("chalkboard.png")] },
      },
    ]

    const filtered = withoutRepeatedPictures(rows)

    expect(filtered.map(({ key }) => key)).toEqual([
      "u1",
      "u1/files",
      "t1/worked",
      "t1/other/pictures",
      "u2",
      "t2/worked/pictures",
    ])
    expect(filtered[3]?.line).toEqual({
      type: "pictures",
      folds: ["t1/other"],
      files: [picture("menu.png")],
    })
    expect(filtered[5]?.line).toEqual({
      type: "pictures",
      folds: ["t2/worked"],
      files: [picture("chalkboard.png")],
    })
  })
})
