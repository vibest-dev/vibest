import { cleanup, render, screen } from "@testing-library/react"
import { Inline, Page, PageHeader, Split, Stack } from "@vibest/ui"
import { afterEach, describe, expect, it } from "vitest"

afterEach(cleanup)

describe("layout", () => {
  it("PageHeader shows the title as the page heading, with its description and actions", () => {
    render(<PageHeader actions={<button type="button">Open</button>} description="3 working" title="vibest" />)

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("vibest")
    expect(screen.getByText("3 working")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Open" })).toBeTruthy()
  })

  it("Page, Stack, Inline and Split mark their slot and keep their children in order", () => {
    const { container } = render(
      <Page width="narrow">
        <Stack gap="sm">
          <Inline justify="between" wrap>
            <span>a</span>
            <span>b</span>
          </Inline>
        </Stack>
        <Split aside={<span>side</span>} main={<span>main</span>} />
      </Page>,
    )

    for (const slot of ["page", "stack", "inline", "split"])
      expect(container.querySelector(`[data-slot="${slot}"]`)).not.toBeNull()

    expect(container.querySelector('[data-slot="inline"]')?.textContent).toBe("ab")
    expect(container.querySelector("aside")?.textContent).toBe("side")
  })
})
