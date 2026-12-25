import { cleanup, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { DEMO, DEMO_MACHINE } from "@vibest/app-api/demo"
import { afterEach, describe, expect, it } from "vitest"

import { AgentScreen } from "../src/screens/agent.tsx"
import { AttentionScreen } from "../src/screens/attention.tsx"
import { AutomationDetail, AutomationList } from "../src/screens/automation.tsx"
import { IssueScreen } from "../src/screens/issue.tsx"
import { ProjectScreen } from "../src/screens/project.tsx"
import { ProjectsScreen } from "../src/screens/projects.tsx"
import { mount } from "./harness.tsx"

const mounted: Array<ReturnType<typeof mount>> = []

const open = () => {
  const app = mount()

  mounted.push(app)

  return app
}

afterEach(async () => {
  cleanup()

  for (const app of mounted) {
    expect(app.failures).toEqual([])
    await app.done()
  }

  mounted.length = 0
})

describe("phone app", () => {
  it("lists projects per machine in inbox order and opens one", async () => {
    const app = open()

    app.show(<ProjectsScreen />)

    const vibest = await screen.findByRole("button", { name: "vibest" })
    const website = screen.getByRole("button", { name: "website" })

    expect(within(vibest).getByText("Needs you")).toBeTruthy()
    expect(within(website).getByText("Idle")).toBeTruthy()
    expect(screen.getByText("This computer")).toBeTruthy()

    await userEvent.setup().click(vibest)
    expect(app.pushed).toEqual([`/project/${DEMO_MACHINE}/${DEMO.vibest}`])
  })

  it("sorts agents: needs you, done unseen, working; a seen done agent drops to idle", async () => {
    const app = open()
    const user = userEvent.setup()
    const view = app.show(<ProjectScreen environmentId={DEMO_MACHINE} projectId={DEMO.vibest} />)

    await user.click(await screen.findByRole("button", { name: "Agents" }))

    const order = async () =>
      (await screen.findAllByRole("button", { name: /Spec writer|Reviewer|Live state/ })).map((b) =>
        b.getAttribute("aria-label"),
      )

    expect(await order()).toEqual(["Spec writer", "Reviewer", "Live state"])
    view.unmount()

    app.show(<AgentScreen environmentId={DEMO_MACHINE} projectId={DEMO.vibest} sessionId={DEMO.reviewer} />)
    await screen.findByText("Approved with two nits: rename a hook, drop a comment.")
    cleanup()

    app.show(<ProjectScreen environmentId={DEMO_MACHINE} projectId={DEMO.vibest} />)
    await user.click(await screen.findByRole("button", { name: "Agents" }))
    await waitFor(async () => expect(await order()).toEqual(["Spec writer", "Live state", "Reviewer"]))
    expect(within(screen.getByRole("button", { name: "Reviewer" })).getByText("Idle")).toBeTruthy()
  })

  it("answers attention with a structured reply only after a hold", async () => {
    const app = open()
    const user = userEvent.setup()

    app.show(<AttentionScreen />)

    const approve = await screen.findByRole("button", { name: "Approve, sends “Approved: implement the spec”" })

    expect(screen.getByText("Sends “Not yet: tighten the sections on live state”")).toBeTruthy()
    await user.click(approve)
    expect(await screen.findByText("Hold to send")).toBeTruthy()
    expect(screen.getByText("Approve the web UI spec?")).toBeTruthy()

    await user.pointer({ keys: "[MouseLeft>]", target: approve })
    await new Promise((resolve) => setTimeout(resolve, 800))
    await user.pointer({ keys: "[/MouseLeft]", target: approve })
    await waitFor(() => expect(screen.queryByText("Approve the web UI spec?")).toBeNull())
    expect(screen.getByText("Requests agents send you, in any project, show up here.")).toBeTruthy()
  })

  it("shows the conversation, pages older messages, expands a tool and gets the reply live", async () => {
    const app = open()
    const user = userEvent.setup()

    app.show(<AgentScreen environmentId={DEMO_MACHINE} projectId={DEMO.vibest} sessionId={DEMO.runner} />)

    await screen.findByText("Ran the web and phone tests")
    expect(screen.queryByText("Make the live state survive a reconnect, then run the tests.")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Older messages" }))
    await screen.findByText("Make the live state survive a reconnect, then run the tests.")

    await user.click(screen.getByRole("button", { name: "bash pnpm check · done" }))
    expect(await screen.findByText(/Tasks: 214 successful/)).toBeTruthy()

    await user.type(screen.getByLabelText("Message Live state"), "Open the PR")
    await user.click(screen.getByRole("button", { name: "Send" }))

    expect(await screen.findByText("Done: Open the PR", undefined, { timeout: 4000 })).toBeTruthy()
    expect(screen.getAllByText("Open the PR")).toHaveLength(1)
  })

  it("moves an issue to done", async () => {
    const app = open()
    const user = userEvent.setup()

    app.show(
      <IssueScreen
        environmentId={DEMO_MACHINE}
        issueId={`iss_${"2".padStart(12, "0")}DemoDemoDemoDe`}
        projectId={DEMO.vibest}
      />,
    )

    await screen.findByText("Web UI spec")
    await user.click(screen.getByRole("button", { name: "Done" }))
    await waitFor(() => expect(screen.getByRole("button", { name: "Done" }).getAttribute("aria-disabled")).toBe("true"))
  })

  it("pauses an automation and runs one now", async () => {
    const app = open()
    const user = userEvent.setup()
    const list = app.show(<AutomationList />)

    const gate = await screen.findByRole("button", { name: "PR gate" })

    expect(within(gate).getByText("active")).toBeTruthy()
    list.unmount()

    const detail = app.show(<AutomationDetail automationId={DEMO.gate} environmentId={DEMO_MACHINE} />)

    await user.click(await screen.findByRole("button", { name: "Pause" }))
    expect(await screen.findByRole("button", { name: "Resume" })).toBeTruthy()
    detail.unmount()

    app.show(<AutomationDetail automationId={DEMO.digest} environmentId={DEMO_MACHINE} />)
    await screen.findByText("Summarise yesterday's merged PRs")
    await user.click(screen.getByRole("button", { name: "Run now" }))
    expect(await screen.findByText("5, 1 failed")).toBeTruthy()
  })
})
