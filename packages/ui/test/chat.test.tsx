import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { ChatView } from "@vibest/ui"
import * as React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

afterEach(cleanup)

const View = () => {
  const ref = React.useRef<HTMLDivElement>(null)

  return (
    <ChatView footer={<textarea aria-label="Draft" />} header="Agent" onScroll={() => {}} scrollRef={ref}>
      <p>Hello</p>
    </ChatView>
  )
}

const place = (el: HTMLElement, at: { top: number; height: number; client: number }) => {
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: at.height })
  Object.defineProperty(el, "clientHeight", { configurable: true, value: at.client })
  el.scrollTop = at.top
}

describe("ChatView", () => {
  it("fades the conversation at both ends", () => {
    const { container } = render(<View />)

    expect(container.querySelector("[data-slot=chat-scroll]")?.className).toContain("mask-image")
  })

  it("offers a scroll-to-bottom button only when the reader is away from the latest message", () => {
    const { container } = render(<View />)
    const scroll = container.querySelector<HTMLElement>("[data-slot=chat-scroll]")!
    const scrollTo = vi.fn()

    scroll.scrollTo = scrollTo as typeof scroll.scrollTo

    expect(screen.queryByRole("button", { name: "Scroll to the latest message" })).toBeNull()

    place(scroll, { top: 0, height: 2000, client: 500 })
    fireEvent.scroll(scroll)
    fireEvent.click(screen.getByRole("button", { name: "Scroll to the latest message" }))
    expect(scrollTo).toHaveBeenCalledWith({ top: 2000, behavior: "smooth" })
    expect(screen.getByRole("button", { name: "Scroll to the latest message" }).parentElement).toBe(
      scroll.parentElement,
    )

    place(scroll, { top: 1450, height: 2000, client: 500 })
    fireEvent.scroll(scroll)
    expect(screen.queryByRole("button", { name: "Scroll to the latest message" })).toBeNull()
  })
})
