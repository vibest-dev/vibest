import { cleanup, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { DEMO, DEMO_MACHINE } from "@vibest/app-api/demo"
import { afterEach, describe, expect, it } from "vitest"

import { readDraftFiles, writeDraftFiles } from "../src/chat/drafts.ts"
import { fitSize } from "../src/chat/picture.tsx"
import { AgentScreen } from "../src/screens/agent.tsx"
import { mount } from "./harness.tsx"
import { written } from "./picked.ts"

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

    await writeDraftFiles(DEMO.chats.empty, [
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

  it("keeps a draft-owned copy for bytes returned without a url after Edit or Stop, and deletes it when removed or sent", async () => {
    const user = userEvent.setup()
    const bytes = new Uint8Array([9, 8, 7, 6])

    const app = mount({
      takeBack: async (request) => {
        const taken = await app.api.takeBack(request)

        if (taken === null) return null

        return {
          ...taken,
          payload: {
            ...taken.payload,
            files: [{ name: "taken-back.png", mediaType: "image/png", size: bytes.byteLength, content: bytes }],
          },
        }
      },
    })

    mounted.push(app)
    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.retry} />)

    await user.click(await screen.findByRole("button", { name: "Edit the waiting message" }))
    await screen.findByRole("button", { name: "Remove taken-back.png" })

    const restored = await readDraftFiles(DEMO.chats.retry)

    expect(restored).toHaveLength(1)
    expect(restored[0]?.url).toContain("draft-copy-")
    expect(Array.from(restored[0]!.content)).toEqual([9, 8, 7, 6])

    const copyUrl = restored[0]!.url!

    expect(written.has(copyUrl)).toBe(true)

    await user.click(screen.getByRole("button", { name: "Remove taken-back.png" }))
    await waitFor(() => expect(written.has(copyUrl)).toBe(false))
    expect(await readDraftFiles(DEMO.chats.retry)).toEqual([])

    await writeDraftFiles(DEMO.chats.empty, [
      { name: "sent-after-edit.png", mediaType: "image/png", url: null, content: bytes },
    ])

    const again = await readDraftFiles(DEMO.chats.empty)
    const secondCopy = again[0]!.url!

    expect(written.has(secondCopy)).toBe(true)
    cleanup()
    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.empty} />)

    await screen.findByRole("button", { name: "Remove sent-after-edit.png" })
    await user.click(await screen.findByRole("button", { name: "Send" }))
    await waitFor(() => expect(written.has(secondCopy)).toBe(false))
    expect(await readDraftFiles(DEMO.chats.empty)).toEqual([])
  })
})
