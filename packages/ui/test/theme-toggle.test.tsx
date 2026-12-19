import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { ThemeToggle } from "@vibest/ui"
import { afterEach, describe, expect, it } from "vitest"

afterEach(() => {
  cleanup()
  localStorage.clear()
  document.documentElement.classList.remove("dark")
})

describe("ThemeToggle", () => {
  it("starts from the stored theme and remembers a switch", () => {
    localStorage.setItem("vibest-theme", "dark")
    render(<ThemeToggle />)

    expect(document.documentElement.classList.contains("dark")).toBe(true)

    fireEvent.click(screen.getByRole("button", { name: "Light theme" }))

    expect(document.documentElement.classList.contains("dark")).toBe(false)
    expect(localStorage.getItem("vibest-theme")).toBe("light")
    expect(screen.getByRole("button", { name: "Dark theme" }).getAttribute("data-theme")).toBe("light")
  })
})
