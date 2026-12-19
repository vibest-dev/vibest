import { cleanup, render, screen } from "@testing-library/react"
import { Quote, SectionLabel, StatusDot, Text } from "@vibest/ui"
import { afterEach, describe, expect, it } from "vitest"

afterEach(cleanup)

describe("text", () => {
  it("Text is a span unless render gives another element", () => {
    render(
      <>
        <Text tone="muted">plain</Text>
        <Text render={<p />} weight="medium">
          paragraph
        </Text>
      </>,
    )

    expect(screen.getByText("plain").tagName).toBe("SPAN")
    expect(screen.getByText("paragraph").tagName).toBe("P")
    expect(screen.getByText("paragraph").getAttribute("data-slot")).toBe("text")
  })

  it("StatusDot is hidden from assistive technology unless it has a label", () => {
    const { container } = render(
      <>
        <StatusDot tone="warning" />
        <StatusDot label="working" tone="info" />
      </>,
    )

    const [hidden] = container.querySelectorAll('[data-slot="status-dot"]')

    expect(hidden?.getAttribute("aria-hidden")).toBe("true")
    expect(hidden?.getAttribute("data-tone")).toBe("warning")
    expect(screen.getByRole("img", { name: "working" }).getAttribute("data-tone")).toBe("info")
  })

  it("SectionLabel is a heading and Quote a blockquote", () => {
    render(
      <>
        <SectionLabel tone="warning">Waiting for you</SectionLabel>
        <Quote>retry logic</Quote>
      </>,
    )

    expect(screen.getByRole("heading", { name: "Waiting for you" })).toBeTruthy()
    expect(screen.getByText("retry logic").tagName).toBe("BLOCKQUOTE")
  })
})
