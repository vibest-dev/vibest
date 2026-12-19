import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { Brand, Fold, Grid, List, ListRow, TopBar } from "@vibest/ui"
import { afterEach, describe, expect, it } from "vitest"

afterEach(cleanup)

describe("List, Grid, Fold, TopBar and Brand", () => {
  it("renders rows as the element they are given and marks each part by slot", () => {
    render(
      <TopBar>
        <List>
          <ListRow>plain</ListRow>
          <ListRow render={<a href="/p/1" />}>linked</ListRow>
        </List>
        <Grid>cards</Grid>
      </TopBar>,
    )

    expect(screen.getByText("plain").getAttribute("data-slot")).toBe("list-row")
    expect(screen.getByRole("link", { name: "linked" }).getAttribute("data-slot")).toBe("list-row")
    expect(screen.getByText("cards").getAttribute("data-slot")).toBe("grid")
    expect(screen.getByRole("banner").getAttribute("data-slot")).toBe("top-bar")
  })

  it("Fold shows its content once opened", () => {
    render(<Fold label="Finished (2)">two cards</Fold>)

    const trigger = screen.getByRole("button", { name: "Finished (2)" })

    expect(trigger.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(trigger)
    expect(trigger.getAttribute("aria-expanded")).toBe("true")
    expect(screen.getByText("two cards")).toBeDefined()
  })

  it("Brand links where it is told to, with its name", () => {
    render(<Brand name="vibest" render={<a href="/" />} subtitle="Web" />)

    expect(screen.getByRole("link").getAttribute("href")).toBe("/")
    expect(screen.getByText("vibest")).toBeDefined()
  })
})
