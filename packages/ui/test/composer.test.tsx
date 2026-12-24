import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Composer, type Delivery } from "@vibest/ui"
import * as React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

afterEach(cleanup)

const Harness = ({
  onSend,
  onDelivery,
  disabled = false,
}: {
  onSend: () => void
  onDelivery: (delivery: Delivery) => void
  disabled?: boolean
}) => {
  const [value, setValue] = React.useState("")
  const [delivery, setDelivery] = React.useState<Delivery>("queue")
  const [files, setFiles] = React.useState<readonly string[]>([])

  return (
    <Composer
      delivery={delivery}
      files={files}
      onFileRemove={(index) => setFiles(files.filter((_, i) => i !== index))}
      onFilesAdd={(added) => setFiles([...files, ...added.map((file) => file.name)])}
      onDeliveryChange={(next) => {
        onDelivery(next)
        setDelivery(next)
      }}
      onSend={onSend}
      onValueChange={setValue}
      disabled={disabled}
      placeholder="Message Coordinator…"
      value={value}
    />
  )
}

describe("Composer", () => {
  it("sends only with text, by button and by Mod+Enter", () => {
    const onSend = vi.fn()
    render(<Harness onDelivery={vi.fn()} onSend={onSend} />)

    const send = screen.getByRole("button", { name: "Send" })
    const box = screen.getByRole("textbox", { name: "Message" })

    expect(send.hasAttribute("disabled")).toBe(true)
    fireEvent.keyDown(box, { key: "Enter", metaKey: true })
    expect(onSend).not.toHaveBeenCalled()

    fireEvent.change(box, { target: { value: "rebase please" } })
    expect(send.hasAttribute("disabled")).toBe(false)

    fireEvent.click(send)
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true })
    expect(onSend).toHaveBeenCalledTimes(2)
  })

  it("sends files without text, and drops one that was removed", async () => {
    const onSend = vi.fn()
    render(<Harness onDelivery={vi.fn()} onSend={onSend} />)

    await userEvent.upload(screen.getByLabelText("Files"), [new File(["a"], "a.png"), new File(["b"], "b.png")])
    await userEvent.click(screen.getByRole("button", { name: "Remove a.png" }))

    expect(screen.queryByText("a.png")).toBeNull()
    expect(screen.getByText("b.png")).toBeDefined()
    await userEvent.click(screen.getByRole("button", { name: "Send" }))
    expect(onSend).toHaveBeenCalledOnce()
  })

  it("does not send while an IME composition is open", () => {
    const onSend = vi.fn()
    render(<Harness onDelivery={vi.fn()} onSend={onSend} />)

    const box = screen.getByRole("textbox", { name: "Message" })
    fireEvent.change(box, { target: { value: "你好" } })
    fireEvent.keyDown(box, { key: "Enter", metaKey: true, isComposing: true })

    expect(onSend).not.toHaveBeenCalled()
  })

  it("switches delivery between Queue and Steer from the + menu and shows the current one", async () => {
    const onDelivery = vi.fn()
    render(<Harness onDelivery={onDelivery} onSend={vi.fn()} />)

    expect(screen.getByText("Queue")).toBeDefined()
    fireEvent.click(screen.getByRole("button", { name: "Delivery" }))

    const steer = await screen.findByRole("menuitemradio", { name: "Steer the current turn" })

    expect(
      screen.getByRole("menuitemradio", { name: "Queue after the current turn" }).getAttribute("aria-checked"),
    ).toBe("true")
    fireEvent.click(steer)
    expect(onDelivery).toHaveBeenCalledWith("steer")
    await waitFor(() => expect(screen.getByText("Steer")).toBeDefined())
  })

  it("disabled turns off the message box, Send and the delivery menu", () => {
    const onDelivery = vi.fn()
    render(<Harness disabled onDelivery={onDelivery} onSend={vi.fn()} />)

    fireEvent.click(screen.getByRole("button", { name: "Delivery" }))

    expect(screen.queryByRole("menuitemradio", { name: "Steer the current turn" })).toBeNull()
    expect(onDelivery).not.toHaveBeenCalled()
    expect(screen.getByRole("textbox", { name: "Message" }).hasAttribute("disabled")).toBe(true)
    expect(screen.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(true)
  })

  it("grows with the draft up to a cap, so a long draft scrolls inside the bar", () => {
    render(<Harness onDelivery={vi.fn()} onSend={vi.fn()} />)

    const box = screen.getByRole("textbox", { name: "Message" })

    expect(box.className).toContain("field-sizing-content")
    expect(box.className).toContain("max-h-40")
  })
})
