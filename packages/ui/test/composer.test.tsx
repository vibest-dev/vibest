import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { Composer, type Delivery } from "@vibest/ui"
import * as React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

afterEach(cleanup)

const Harness = ({ onSend, onDelivery }: { onSend: () => void; onDelivery: (delivery: Delivery) => void }) => {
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
})
