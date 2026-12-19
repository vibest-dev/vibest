import { cleanup, render, screen } from "@testing-library/react"
import { Message, TypingIndicator } from "@vibest/ui"
import { afterEach, describe, expect, it } from "vitest"

afterEach(cleanup)

describe("message", () => {
  it("Message is an article that says who wrote it", () => {
    render(
      <>
        <Message from="me" meta="You · now">
          Please rebase.
        </Message>
        <Message from="agent">Rebased.</Message>
      </>,
    )

    const [mine, theirs] = screen.getAllByRole("article")

    expect(mine?.getAttribute("data-from")).toBe("me")
    expect(mine?.textContent).toBe("You · nowPlease rebase.")
    expect(theirs?.getAttribute("data-from")).toBe("agent")
  })

  it("TypingIndicator is a status with its label", () => {
    render(<TypingIndicator label="Coordinator is working" />)

    expect(screen.getByRole("status").textContent).toBe("Coordinator is working")
  })
})
