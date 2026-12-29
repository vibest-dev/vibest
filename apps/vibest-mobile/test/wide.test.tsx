import { cleanup, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { DEMO, DEMO_LAPTOP, DEMO_MACHINE } from "@vibest/app-api/demo"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { ListPane } from "../src/list-pane.tsx"
import { StartScreen } from "../src/screens/start.tsx"
import { WideProvider } from "../src/wide.ts"
import { path, tabs } from "./expo-router.tsx"
import { mount } from "./harness.tsx"
import { frame } from "./native.tsx"

const PHONE = { width: 390, height: 844 }

const TABLET = { width: 1280, height: 800 }

const SPEC_WRITER = `/agent/${DEMO_MACHINE}/${DEMO.vibest}/${DEMO.specWriter}`

const PANE = (
  <WideProvider>
    <ListPane />
  </WideProvider>
)

const mounted: Array<ReturnType<typeof mount>> = []

const open = () => {
  const app = mount()

  mounted.push(app)

  return app
}

describe("the list beside a page", () => {
  beforeEach(() => void Object.assign(frame, TABLET))

  afterEach(async () => {
    cleanup()
    Object.assign(frame, PHONE)
    path.now = "/"
    tabs.index = 0

    for (const app of mounted.splice(0)) await app.done()
  })

  it("is not there on a phone", () => {
    Object.assign(frame, PHONE)
    open().show(PANE)
    expect(screen.queryByTestId("list-pane")).toBeNull()
  })

  it("opens an agent at its right", async () => {
    const app = open()

    app.show(PANE)
    await userEvent.setup().click(await screen.findByTestId("agent-Spec writer"))
    expect(app.pushed).toEqual([SPEC_WRITER])
  })

  it("says over the list that the demo is shown, and leads to the way out", async () => {
    const app = open()

    app.show(PANE)
    await userEvent.setup().click(await screen.findByRole("button", { name: "Demo" }))
    expect(app.pushed).toEqual(["/settings"])
  })

  it("marks the open agent, also while its changes are open", async () => {
    path.now = SPEC_WRITER
    open().show(PANE)

    const row = () => screen.findByTestId("agent-Spec writer")

    expect((await row()).getAttribute("aria-selected")).toBe("true")
    expect(screen.getByTestId("agent-Benchmarks").getAttribute("aria-selected")).toBe("false")

    path.now = `/changes/${DEMO_MACHINE}/${DEMO.specWriter}`
    await userEvent.setup().type(screen.getByLabelText("Search by name"), "Spec")
    expect((await row()).getAttribute("aria-selected")).toBe("true")
  })

  it("shows the projects with their agents, and finds a project by its name", async () => {
    const user = userEvent.setup()

    open().show(PANE)
    await user.click(await screen.findByRole("tab", { name: "Projects" }))
    await screen.findByTestId("agent-Ship 1.4")
    await user.type(screen.getByLabelText("Search projects"), "website")
    expect(screen.queryByTestId("agent-Ship 1.4")).toBeNull()
    expect(screen.getByTestId("project-website")).toBeTruthy()
  })

  it("keeps the list that is open on turning, in both directions", async () => {
    tabs.index = 2
    open().show(PANE)
    expect((await screen.findByRole("tab", { name: "Projects" })).getAttribute("aria-selected")).toBe("true")
    await userEvent.setup().click(screen.getByRole("tab", { name: "Automation" }))
    expect(tabs.routes[tabs.index]?.name).toBe("automation")
  })

  it("counts what waits, and hides", async () => {
    open().show(PANE)

    const tab = await screen.findByRole("tab", { name: /^Attention, \d/ })

    expect(within(tab).getByText(/^\d+$/)).toBeTruthy()
    await userEvent.setup().click(screen.getByRole("button", { name: "Hide the list" }))
    expect(screen.getByTestId("list-pane").style.display).toBe("none")
  })

  it("counts at its right who needs the person and who works while no page is open, and does not repeat the list", async () => {
    open().show(<StartScreen />)
    expect(await screen.findByText(/^\d+ need you$/)).toBeTruthy()
    expect(screen.getByText(/^\d+ working/)).toBeTruthy()
    expect(screen.queryByText("Where should the nightly backups go?")).toBeNull()
  })

  it("hides search in the list when Agents or Projects has only one item", async () => {
    const app = mount({}, DEMO_LAPTOP)

    mounted.push(app)
    app.show(PANE)
    await screen.findByText("Sync conflicts")
    expect(screen.queryByLabelText("Search by name")).toBeNull()

    await userEvent.setup().click(await screen.findByRole("tab", { name: "Projects" }))
    await screen.findByTestId("project-notes")
    expect(screen.queryByLabelText("Search projects")).toBeNull()
  })
})
