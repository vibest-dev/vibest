import { cleanup, render, screen } from "@testing-library/react"
import { MarkdownView } from "@vibest/ui"
import { afterEach, describe, expect, it } from "vitest"

afterEach(cleanup)

describe("MarkdownView", () => {
  it("marks each block with its source line", () => {
    const { container } = render(<MarkdownView source={"# Title\n\nFirst paragraph.\n\n- one\n- two\n"} />)

    expect(screen.getByRole("heading", { level: 1 }).getAttribute("data-source-line")).toBe("1")
    expect(screen.getByText("First paragraph.").getAttribute("data-source-line")).toBe("3")
    expect(container.querySelector("ul")?.getAttribute("data-source-line")).toBe("5")
    expect(screen.getByText("two").closest("li")?.getAttribute("data-source-line")).toBe("6")
  })

  it("shows raw HTML as text and refuses javascript: links and images", () => {
    const { container } = render(
      <MarkdownView
        source={"<script>alert(1)</script>\n\n[run](javascript:alert(1)) ![logo](logo.png) [docs](docs.md)"}
      />,
    )

    expect(container.querySelector("script")).toBeNull()
    expect(container.textContent).toContain("<script>alert(1)</script>")
    expect(container.querySelector("img")).toBeNull()
    expect(screen.queryByRole("link", { name: "run" })).toBeNull()
    expect(screen.getByRole("link", { name: "docs" }).getAttribute("href")).toBe("docs.md")
  })
})
