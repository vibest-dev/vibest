import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import {
  applyStoredTheme,
  Chip,
  ColorDot,
  Fold,
  Glyph,
  List,
  ListRow,
  Logo,
  MainScroll,
  Tile,
  TopBar,
} from "@vibest/ui"
import { CircleCheckIcon } from "lucide-react"
import { afterEach, describe, expect, it } from "vitest"

afterEach(cleanup)

describe("List, Tile, Chip, Fold and TopBar", () => {
  it("renders rows, tiles and chips as the element they are given and marks each part by slot", () => {
    render(
      <TopBar>
        <List>
          <ListRow>plain</ListRow>
          <ListRow render={<a href="/p/1" />}>linked</ListRow>
        </List>
        <Tile>card</Tile>
        <Chip render={<a href="/p/1/issues" />}>I-490</Chip>
      </TopBar>,
    )

    expect(screen.getByText("plain").getAttribute("data-slot")).toBe("list-row")
    expect(screen.getByRole("link", { name: "linked" }).getAttribute("data-slot")).toBe("list-row")
    expect(screen.getByText("card").getAttribute("data-slot")).toBe("tile")
    expect(screen.getByRole("link", { name: "I-490" }).getAttribute("data-slot")).toBe("chip")
    expect(screen.getByRole("banner").getAttribute("data-slot")).toBe("top-bar")
    expect(screen.getByRole("banner").className).toContain("overflow-x-auto")
  })

  it("MainScroll is the one region that scrolls, so the top bar beside it stays put", () => {
    render(
      <>
        <TopBar>bar</TopBar>
        <MainScroll>long page</MainScroll>
      </>,
    )

    const region = screen.getByText("long page")

    expect(region.getAttribute("data-slot")).toBe("main-scroll")
    expect(region.className).toContain("overflow-y-auto")
    expect(region.contains(screen.getByRole("banner"))).toBe(false)
  })

  it("applyStoredTheme sets the saved theme without the toggle on screen, as on a phone with the drawer closed", () => {
    localStorage.setItem("vibest-theme", "dark")
    applyStoredTheme()
    expect(document.documentElement.classList.contains("dark")).toBe(true)
    localStorage.removeItem("vibest-theme")
    document.documentElement.classList.remove("dark")
  })

  it("Logo links where it is told to and is named", () => {
    render(<Logo name="vibest" render={<a href="/" />} />)

    expect(screen.getByRole("link", { name: "vibest" }).getAttribute("href")).toBe("/")
  })

  it("Fold shows its content once opened", () => {
    render(<Fold label="6 finished">two cards</Fold>)

    const trigger = screen.getByRole("button", { name: "6 finished" })

    expect(trigger.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(trigger)
    expect(trigger.getAttribute("aria-expanded")).toBe("true")
    expect(screen.getByText("two cards")).toBeDefined()
  })

  it("ColorDot paints its colour and Glyph names its icon only when labelled", () => {
    const { container } = render(
      <>
        <ColorDot color="#22a99a" />
        <Glyph icon={CircleCheckIcon} label="Done" tone="success" />
        <Glyph icon={CircleCheckIcon} />
      </>,
    )

    expect(container.querySelector<HTMLElement>("[data-slot=color-dot]")?.style.background).toBe("#22a99a")
    expect(screen.getAllByRole("img", { name: "Done" })).toHaveLength(1)
  })
})
