import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { ReplyBox } from "@vibest/ui"
import { afterEach, describe, expect, it, vi } from "vitest"

afterEach(cleanup)

const box = (onReply = vi.fn(), onDismiss = vi.fn()) =>
  render(
    <ReplyBox
      dismissDescription="The agent keeps waiting."
      dismissTitle="Dismiss this request?"
      onDismiss={onDismiss}
      onReply={onReply}
      placeholder="Reply to Coordinator…"
    />,
  )

describe("ReplyBox", () => {
  it("replies with the trimmed text and clears the box; an empty reply is not sent", () => {
    const onReply = vi.fn()
    box(onReply)

    const input = screen.getByRole("textbox", { name: "Reply" })
    const reply = screen.getByRole("button", { name: "Reply" })

    expect(reply.hasAttribute("disabled")).toBe(true)
    fireEvent.change(input, { target: { value: "  yes, merge it  " } })
    fireEvent.click(reply)

    expect(onReply).toHaveBeenCalledWith("yes, merge it")
    expect(input.getAttribute("value") ?? "").toBe("")
  })

  it("dismisses only after the confirmation", async () => {
    const onDismiss = vi.fn()
    box(vi.fn(), onDismiss)

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(onDismiss).not.toHaveBeenCalled()

    const dialog = await screen.findByRole("alertdialog")
    const confirm = [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Dismiss")!

    fireEvent.click(confirm)
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it("without onReply offers only Dismiss", () => {
    render(<ReplyBox dismissDescription="d" dismissTitle="t" onDismiss={vi.fn()} placeholder="p" />)

    expect(screen.queryByRole("textbox", { name: "Reply" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull()
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeDefined()
  })
})
