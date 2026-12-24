import { waitFor } from "@testing-library/react"
import { expect, it } from "vitest"

import { connected, recorded, sessions, sessionUpdated, usage } from "./fixtures.ts"
import { mount } from "./harness.tsx"

it("shows used quota in the sidebar for the harness that has numbers, and when a used-up window resets", async () => {
  const answers = recorded()
  const app = mount("/", answers)

  await waitFor(() => expect(app.connections.length).toBe(1))
  app.push(connected(1))

  const footer = () => document.querySelector("[data-sidebar=footer]")?.textContent

  await waitFor(() => expect(footer()).toContain("claude5h 42%7d 13%"))
  expect(footer()).not.toContain("pi")

  answers.set("GET /api/experimental/usage", usage(100))
  app.push(sessionUpdated(2, sessions[2]!))
  await waitFor(() => expect(footer()).toMatch(/5h 100%, resets /))
  await app.done()
})
