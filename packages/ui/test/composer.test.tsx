import { cleanup, fireEvent, render, screen } from "@testing-library/react"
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

  return (
    <Composer
      delivery={delivery}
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

  it("does not send while an IME composition is open", () => {
    const onSend = vi.fn()
    render(<Harness onDelivery={vi.fn()} onSend={onSend} />)

    const box = screen.getByRole("textbox", { name: "Message" })
    fireEvent.change(box, { target: { value: "你好" } })
    fireEvent.keyDown(box, { key: "Enter", metaKey: true, isComposing: true })

    expect(onSend).not.toHaveBeenCalled()
  })

  it("switches delivery between Queue and Steer", () => {
    const onDelivery = vi.fn()
    render(<Harness onDelivery={onDelivery} onSend={vi.fn()} />)

    const queue = screen.getByRole("button", { name: "Queue" })
    const steer = screen.getByRole("button", { name: "Steer" })

    expect(queue.getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(steer)
    expect(onDelivery).toHaveBeenCalledWith("steer")
    expect(steer.getAttribute("aria-pressed")).toBe("true")
  })

  it("disabled turns off the message box, Send and the Queue/Steer switch", () => {
    const onDelivery = vi.fn()
    render(<Harness disabled onDelivery={onDelivery} onSend={vi.fn()} />)

    fireEvent.click(screen.getByRole("button", { name: "Steer" }))

    expect(onDelivery).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Queue" }).getAttribute("aria-pressed")).toBe("true")
    expect(screen.getByRole("textbox", { name: "Message" }).hasAttribute("disabled")).toBe(true)
    expect(screen.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(true)
  })

  it("caps the draft height so a long draft scrolls inside the box", () => {
    render(<Harness onDelivery={vi.fn()} onSend={vi.fn()} />)

    const control = screen.getByRole("textbox", { name: "Message" }).closest("[data-slot=textarea-control]")

    expect(control?.className).toContain("[&_textarea]:max-h-32")
  })
})
