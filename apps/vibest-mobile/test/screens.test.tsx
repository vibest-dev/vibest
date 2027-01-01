import { act, cleanup, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { LaunchRequest } from "@vibest/app-api/api"
import { DEMO, DEMO_LAPTOP, DEMO_MACHINE, DEMO_SERVER } from "@vibest/app-api/demo"
import { demoAsks, demoHarnesses } from "@vibest/app-api/demo-data"
import { Keyboard } from "react-native"
import { afterEach, describe, expect, it, vi } from "vitest"

import { Banner } from "../src/banner.tsx"
import { DRAFTS } from "../src/chat/drafts.ts"
import { AgentScreen } from "../src/screens/agent.tsx"
import { AskScreen } from "../src/screens/ask.tsx"
import { AttentionScreen } from "../src/screens/attention.tsx"
import { AutomationList } from "../src/screens/automation.tsx"
import { ComputerScreen } from "../src/screens/computer.tsx"
import { HomeScreen } from "../src/screens/home.tsx"
import { IssueScreen } from "../src/screens/issue.tsx"
import { NewAgentOnIssue, NewAgentScreen } from "../src/screens/new-agent.tsx"
import { ProjectScreen } from "../src/screens/project.tsx"
import { ProjectsScreen } from "../src/screens/projects.tsx"
import { SettingsScreen } from "../src/screens/settings.tsx"
import { StaleBanner } from "../src/ui.tsx"
import { search, went } from "./expo-router.tsx"
import { button, closeMounted, inOrder, open } from "./harness.tsx"

afterEach(closeMounted)

describe("phone app", () => {
  it.each([
    ["Agents", HomeScreen],
    ["Attention", AttentionScreen],
    ["Projects", ProjectsScreen],
    ["Automation", AutomationList],
  ])("says over the list of %s that the demo is shown, and leads to the way out", async (_, List) => {
    const app = open()

    app.show(<List />)
    await userEvent.setup().click(await button("Demo"))
    expect(app.pushed).toEqual(["/settings"])
  })

  it("opens with who needs the person, then who works, then what is finished, over all computers", async () => {
    const app = open()

    app.show(<HomeScreen />)
    expect(screen.queryByLabelText("Connecting")).toBeNull()
    await screen.findByText("Needs you")
    await screen.findByText("Benchmarks")
    await screen.findByText("Where should the nightly backups go?")

    inOrder(["Needs you", "Working", "Finished", /^Offline\. Last seen/])
    inOrder(["Needs you", "Spec writer", "Working"])
    inOrder(["Working", "Benchmarks", "Finished"])
    expect(screen.getByText("Sync conflicts")).toBeTruthy()

    await userEvent.setup().click(screen.getByTestId("agent-Spec writer"))
    expect(app.pushed).toEqual([`/agent/${DEMO_MACHINE}/${DEMO.vibest}/${DEMO.specWriter}`])
  })

  it("offers a first task only when no question waits", async () => {
    const app = open(undefined, DEMO_SERVER)

    app.show(<HomeScreen />)
    await screen.findByText("Nightly backups")

    act(() => {
      for (const { sessionId, projectId } of [
        { sessionId: DEMO.bench, projectId: DEMO.vibestOnServer },
        { sessionId: DEMO.flaky, projectId: DEMO.vibestOnServer },
        { sessionId: DEMO.backups, projectId: DEMO.infra },
      ])
        app.push(DEMO_SERVER, { type: "session.removed", data: { sessionId, projectId } })
    })

    await waitFor(() => expect(screen.queryByText("Nightly backups")).toBeNull())
    await screen.findByText("Where should the nightly backups go?")
    expect(screen.queryByText("No agents yet")).toBeNull()

    const ask = demoAsks(Date.now()).find(({ attentionId }) => attentionId === DEMO.backupAsk)

    act(() =>
      app.push(DEMO_SERVER, {
        type: "attention.updated",
        data: { attention: { ...ask!, resolvedAt: Date.now() } },
      }),
    )
    expect(await screen.findByText("No agents yet")).toBeTruthy()
  })

  it("lists the projects of all computers and opens one with its agents, helpers under their agent", async () => {
    const app = open()
    const user = userEvent.setup()
    const list = app.show(<ProjectsScreen />)

    await user.click(await button("vibest"))
    expect(app.pushed).toEqual([`/project/${DEMO_MACHINE}/${DEMO.vibest}`])
    list.unmount()

    app.show(<ProjectScreen environmentId={DEMO_MACHINE} projectId={DEMO.vibest} />)
    await screen.findByText("Ship 1.4")
    await screen.findByText("Flaky test hunt")
    inOrder(["Spec writer", "Flaky test hunt", "Ship 1.4", "Reviewer"])
    inOrder(["Ship 1.4", "Live state"])

    await user.click(await button("Issues"))
    expect(await screen.findByText("I-2")).toBeTruthy()
  })

  it("counts an agent that waits for an answer, also when it asks nothing under Attention", async () => {
    open({ attention: async () => [] }).show(<ProjectsScreen />)

    const row = await button("vibest")

    await waitFor(() => expect(row.textContent).toContain("2 need you"))
  })

  it("shows agents that were stopped under Earlier and finds them by name; a message wakes one", async () => {
    const app = open()
    const user = userEvent.setup()
    const project = app.show(<ProjectScreen environmentId={DEMO_MACHINE} projectId={DEMO.vibest} />)

    await screen.findByText("Rename the flags")
    inOrder(["Ship 1.4", "Earlier", "Rename the flags"])
    project.unmount()

    const home = app.show(<HomeScreen />)

    await screen.findByText("Needs you")
    expect(screen.queryByText("Rename the flags")).toBeNull()
    act(() => search.type("flags"))
    await user.click(await button("Rename the flags"))
    expect(app.pushed).toEqual([`/agent/${DEMO_MACHINE}/${DEMO.vibest}/${DEMO.flags}`])
    home.unmount()

    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.flags} />)
    await user.type(await screen.findByTestId("message"), "Also rename them in the README")
    await user.click(await button("Send"))
    await screen.findByText("Also rename them in the README")
    cleanup()

    app.show(<HomeScreen />)
    await screen.findByText("Rename the flags")
  })

  it("answers an ask with its form: a check stops an empty answer, then the words go along", async () => {
    const app = open()
    const user = userEvent.setup()
    const list = app.show(<AttentionScreen />)

    await button("Publish the package")
    await user.click(await button("Approve the web UI spec?"))
    expect(app.pushed).toEqual([`/ask/${DEMO_MACHINE}/${DEMO.vibest}/${DEMO.ask}`])
    list.unmount()

    const ask = app.show(<AskScreen attentionId={DEMO.ask} environmentId={DEMO_MACHINE} projectId={DEMO.vibest} />)

    expect(await screen.findByText("Open session")).toBeTruthy()
    expect(screen.queryByText("Open chat")).toBeNull()
    await user.click(await button("Open I-2 Web UI spec"))
    expect(app.pushed.at(-1)).toBe(`/issue/${DEMO_MACHINE}/${DEMO.vibest}/iss_${"2".padStart(12, "0")}DemoDemoDemoDe`)
    await user.click(await button("Ask for changes"))
    expect(screen.getByText("Write what should change")).toBeTruthy()
    await user.type(screen.getByLabelText("What should change?"), "Shorten the part on live state")
    await user.click(await button("Ask for changes"))
    expect(await screen.findByText("Answer sent")).toBeTruthy()
    ask.unmount()

    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.specWriter} />)
    expect(
      await screen.findByText("Not yet. Change this first: Shorten the part on live state", undefined, {
        timeout: 5000,
      }),
    ).toBeTruthy()
  })

  it("answers with choices, and shows the ask in the conversation until then", async () => {
    const app = open()
    const user = userEvent.setup()

    const conversation = app.show(<AgentScreen environmentId={DEMO_SERVER} sessionId={DEMO.backups} />)

    await user.click(await button("Answer: Where should the nightly backups go?"))
    expect(app.pushed).toEqual([`/ask/${DEMO_SERVER}/${DEMO.infra}/${DEMO.backupAsk}`])
    conversation.unmount()

    app.show(<AskScreen attentionId={DEMO.backupAsk} environmentId={DEMO_SERVER} projectId={DEMO.infra} />)
    await user.click(await button(/^The same region/))
    await user.click(await button("90 days"))
    await user.click(await button("Set it up"))
    await screen.findByText("Answer sent")
    cleanup()

    app.show(<AgentScreen environmentId={DEMO_SERVER} sessionId={DEMO.backups} />)
    expect(
      await screen.findByText(/^Set it up: place=.*same.*, keep .*90.* days, alert=true/, undefined, { timeout: 5000 }),
    ).toBeTruthy()
    expect(screen.queryByTestId("session-ask")).toBeNull()
  })

  it("goes back after one's own answer, also when the computer tells it to all before it replies", async () => {
    const app = open({
      resolveAttention: async (request) => {
        await app.api.resolveAttention(request)
        await waitFor(() => expect(screen.queryByText("What should change?")).toBeNull())
        expect(screen.queryByText("Already answered")).toBeNull()
      },
    })

    const before = went.back

    app.show(<AskScreen attentionId={DEMO.ask} environmentId={DEMO_MACHINE} projectId={DEMO.vibest} />)
    await userEvent.setup().click(await button("Approve"))
    await waitFor(() => expect(went.back).toBe(before + 1))
  })

  it("says so when an ask was answered elsewhere", async () => {
    const app = open()

    app.show(<AskScreen attentionId="att_gone" environmentId={DEMO_MACHINE} projectId={DEMO.vibest} />)
    expect(await screen.findByText("Already answered")).toBeTruthy()
  })

  it("starts an agent in the chosen project with a photo, and opens its conversation", async () => {
    const app = open()
    const user = userEvent.setup()

    app.show(<NewAgentScreen given={{ environmentId: DEMO_MACHINE, projectId: DEMO.website }} />)
    await user.type(await screen.findByLabelText("Task"), "Make the first page faster")
    await user.click(await button("Add photos or files"))
    await user.click(await button("Choose photos"))
    await button("Remove photo.jpg")
    await user.click(screen.getByLabelText("Image photo.jpg"))
    await user.click(await button("Close"))
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull()
    await user.click(await button("Start agent"))

    await waitFor(() => expect(app.pushed).toHaveLength(1))

    const [, , environmentId, projectId, sessionId] = app.pushed[0]!.split("/")

    expect([environmentId, projectId]).toEqual([DEMO_MACHINE, DEMO.website])
    cleanup()

    app.show(<AgentScreen environmentId={environmentId!} sessionId={sessionId!} />)
    expect(await screen.findByText("Make the first page faster")).toBeTruthy()
  })

  it("keeps the chosen project while its computer is away, and waits for it", async () => {
    const app = open()

    app.show(<NewAgentScreen given={{ environmentId: DEMO_LAPTOP, projectId: DEMO.notes }} />)
    await userEvent.setup().type(await screen.findByLabelText("Task"), "Sort the notes")
    expect(await button("Project: notes")).toBeTruthy()
    expect(screen.getByText("MacBook Pro does not answer. It may be asleep or off.")).toBeTruthy()
    expect((await button("Start agent")).getAttribute("aria-disabled")).toBe("true")
  })

  it("offers a known project when the only computer is away, and says that it is", async () => {
    const app = open({}, DEMO_LAPTOP)

    app.show(<NewAgentScreen given={null} />)
    await userEvent.setup().type(await screen.findByLabelText("Task"), "Sort the notes")
    expect(await screen.findByLabelText("Project: notes")).toBeTruthy()
    expect(screen.queryByTestId("project")).toBeNull()
    await screen.findByText("MacBook Pro does not answer. It may be asleep or off.")
    expect(screen.queryByText("Connecting")).toBeNull()
    expect((await button("Start agent")).getAttribute("aria-disabled")).toBe("true")
  })

  it("says that the only computer is away when it knows no project of it", async () => {
    const app = open({}, DEMO_LAPTOP, {})

    app.show(<NewAgentScreen given={null} />)
    await screen.findByText("MacBook Pro does not answer. It may be asleep or off.")
    expect(screen.queryByText("Connecting")).toBeNull()
    expect(screen.queryByText("No project to start in")).toBeNull()
  })

  it("says of what was never read that it can't be shown, not that nothing is there", async () => {
    const app = open({}, DEMO_LAPTOP)
    const user = userEvent.setup()

    app.show(<ProjectScreen environmentId={DEMO_LAPTOP} projectId={DEMO.notes} />)
    await user.click(await button("Issues"))
    await screen.findByText("Issues can't be shown now")
    expect(screen.queryByText("No issues yet")).toBeNull()
    cleanup()

    app.show(<AutomationList />)
    await screen.findByText("Automations can't be shown now")
    cleanup()

    app.show(<IssueScreen environmentId={DEMO_LAPTOP} issueId="issue_1" projectId={DEMO.notes} />)
    await screen.findByText("This issue can't be shown now")
  })

  it("keeps a finished agent in its place until its page has slid in", async () => {
    const seen: string[] = []

    const app = open({
      markSeen: async ({ sessionId }) => {
        seen.push(sessionId)
      },
    })

    app.show(<AgentScreen environmentId={DEMO_SERVER} sessionId={DEMO.flaky} />)
    await screen.findByTestId("message")
    expect(seen).toEqual([])
    await waitFor(() => expect(seen).toEqual([DEMO.flaky]), { timeout: 3000 })
  })

  it("starts an agent with its photo, and keeps the photo when that fails", async () => {
    const launches: LaunchRequest[] = []

    const app = open({
      launch: async (request) => {
        launches.push(request)

        if (launches.length === 1) throw new Error("The request timed out.")

        return DEMO.bench
      },
    })

    const user = userEvent.setup()

    app.show(<NewAgentScreen given={{ environmentId: DEMO_MACHINE, projectId: DEMO.website }} />)
    await user.type(await screen.findByLabelText("Task"), "Make the first page faster")
    await user.click(await button("Add photos or files"))
    await user.click(await button("Choose photos"))
    await user.click(await button("Start agent"))

    await screen.findByText("Couldn't start the agent")
    await user.clear(await screen.findByLabelText("Task"))
    await user.click(await button("Start agent"))

    await waitFor(() => expect(app.pushed).toEqual([`/agent/${DEMO_MACHINE}/${DEMO.website}/${DEMO.bench}`]))
    expect(launches.map(({ title, prompt, files }) => [title, prompt, files?.map(({ name }) => name)])).toEqual([
      [undefined, "Make the first page faster", ["photo.jpg"]],
      ["Photo", undefined, ["photo.jpg"]],
    ])
  })

  it("takes the program of a role, and lets the person choose another one", async () => {
    const programs: Array<string | undefined> = []

    const app = open({
      launch: async ({ harness }) => {
        programs.push(harness)

        if (programs.length === 1) throw new Error("The request timed out.")

        return DEMO.bench
      },
    })

    const user = userEvent.setup()

    app.show(<NewAgentScreen given={{ environmentId: DEMO_MACHINE, projectId: DEMO.website }} />)
    await user.type(await screen.findByLabelText("Task"), "Read the last change")
    await user.click(await screen.findByTestId("role"))
    await user.click(await button("review"))
    expect(await button("Coding agent: OpenCode")).toBeTruthy()
    await user.click(await button("Start agent"))
    await screen.findByText("Couldn't start the agent")
    await user.click(await screen.findByTestId("program"))
    await user.click(await button("Pi"))
    await user.click(await button("Start agent"))
    await waitFor(() => expect(programs).toEqual(["opencode", "pi"]))
  })

  it("leaves programs out that are not installed, and names the only one without a list", async () => {
    const app = open()
    const user = userEvent.setup()

    app.show(<NewAgentScreen given={{ environmentId: DEMO_MACHINE, projectId: DEMO.website }} />)
    await user.click(await screen.findByTestId("program"))
    expect(await button("Pi")).toBeTruthy()
    expect(screen.queryByText("Antigravity")).toBeNull()

    act(() => {
      for (const harness of demoHarnesses(DEMO_MACHINE))
        if (harness.harnessId !== "pi")
          app.push(DEMO_MACHINE, {
            type: "harness.updated",
            data: { harness: { ...harness, status: { type: "missing", message: "It is not installed" } } },
          })
    })
    expect(await screen.findByLabelText("Coding agent: Pi")).toBeTruthy()
    expect(screen.queryByTestId("program")).toBeNull()
  })

  it("starts with the chosen model, and forgets it with another program", async () => {
    const launches: LaunchRequest[] = []

    const app = open({
      launch: async (request) => {
        launches.push(request)

        if (launches.length === 1) throw new Error("The request timed out.")

        return DEMO.bench
      },
    })

    const user = userEvent.setup()

    app.show(<NewAgentScreen given={{ environmentId: DEMO_MACHINE, projectId: DEMO.website }} />)
    await user.type(await screen.findByLabelText("Task"), "Read the last change")
    await user.click(await screen.findByTestId("program"))
    await user.click(await button("Claude Code"))
    await screen.findByText("Opus 5.6")
    await user.click(await screen.findByTestId("model"))
    await user.click(await button("Haiku 5.5"))
    expect((await screen.findByTestId("model")).textContent).toContain("Haiku 5.5")
    await user.click(await button("Start agent"))
    await screen.findByText("Couldn't start the agent")
    await user.click(await screen.findByTestId("program"))
    await user.click(await button("Grok Build"))
    await screen.findByText("Grok 4.7")
    await user.click(await button("Start agent"))
    await waitFor(() => expect(launches).toHaveLength(2))
    expect(launches.map(({ harness, model }) => [harness, model?.id])).toEqual([
      ["claude", "claude-haiku-5-5"],
      ["grok", undefined],
    ])
  })

  it("says that the models could not be read, and starts without one", async () => {
    const app = open({ models: async () => Promise.reject(new Error("no answer in 15 s")) })
    const user = userEvent.setup()

    app.show(<NewAgentScreen given={{ environmentId: DEMO_MACHINE, projectId: DEMO.website }} />)
    await user.type(await screen.findByLabelText("Task"), "Read the last change")
    await user.click(await screen.findByTestId("program"))
    await user.click(await button("Claude Code"))
    await screen.findByText("Couldn't load the models of Claude Code. Trying again soon.", undefined, { timeout: 3000 })
    await user.click(await button("Start agent"))
    await waitFor(() => expect(app.pushed).toHaveLength(1))
  })

  it("keeps an agent with unsent words on the first page, a helper too, and shows the words in its row", async () => {
    const app = open()
    const user = userEvent.setup()
    const reviewer = <AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.reviewer} />

    app.show(<HomeScreen />)
    await screen.findByText("Benchmarks")
    expect(screen.queryByText("Reviewer")).toBeNull()
    cleanup()

    app.show(reviewer)
    await user.type(await screen.findByTestId("message"), "Also look at the")
    cleanup()

    app.show(<HomeScreen />)
    expect((await button("Reviewer")).textContent).toContain("Draft: Also look at the")
    cleanup()

    app.show(<ProjectScreen environmentId={DEMO_MACHINE} projectId={DEMO.vibest} />)
    expect((await button("Reviewer")).textContent).toContain("Draft: Also look at the")
    cleanup()

    app.show(reviewer)
    await user.click(await button("Send"))
    cleanup()

    app.show(<HomeScreen />)
    await screen.findByText("Benchmarks")
    expect(screen.queryByText("Reviewer")).toBeNull()
  })

  it("says once that the only computer is away", async () => {
    const app = open({}, DEMO_LAPTOP)

    app.show(<HomeScreen />)
    await screen.findByText("MacBook Pro does not answer. It may be asleep or off.")
    expect(screen.getAllByTestId(/^agent-/).length).toBeGreaterThan(0)
    expect(screen.queryByRole("heading", { name: "MacBook Pro" })).toBeNull()
    expect(screen.queryByText(/^Offline/)).toBeNull()
  })

  it("reads a row out with its state, its project and the last words", async () => {
    const app = open()

    app.show(<HomeScreen />)
    await screen.findByText("Approve the web UI spec?")
    expect((await button("Spec writer")).getAttribute("aria-valuetext")).toBe(
      "Needs you, vibest · Mac mini, Approve the web UI spec?",
    )
  })

  it("shows what an agent asks in its row, and not the words that were not sent", async () => {
    DRAFTS.write(DEMO.specWriter, "Also look at the")
    open().show(<HomeScreen />)
    await screen.findByText("Approve the web UI spec?")

    const row = await button("Spec writer")

    expect(row.textContent).toContain("Approve the web UI spec?")
    expect(row.textContent).not.toContain("Draft")
    DRAFTS.write(DEMO.specWriter, "")
  })

  it("keeps what a sleeping computer asked in its own away section on Agents and Attention", async () => {
    const [ask] = demoAsks(Date.now())
    const old = { ...ask!, environmentId: DEMO_LAPTOP, projectId: DEMO.notes, sessionId: null, summary: "Old question" }

    const app = open({ attention: async (environmentId) => (environmentId === DEMO_LAPTOP ? [old] : []) })

    app.show(<AttentionScreen />)
    await screen.findByText("Old question")
    expect(screen.getByRole("heading", { name: "MacBook Pro" })).toBeTruthy()
    expect(screen.queryByText("Nothing needs you")).toBeNull()
    inOrder(["Old question", /^Offline\. Last seen/])
    cleanup()

    app.show(<HomeScreen />)
    await screen.findByText("Needs you")
    await screen.findByText("Old question")

    const laptop = screen.getByRole("heading", { name: "MacBook Pro" })

    expect(screen.getByText("Finished").compareDocumentPosition(laptop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(
      laptop.compareDocumentPosition(screen.getByText("Old question")) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    inOrder(["Needs you", "Working", "Finished", "Old question", "Sync conflicts", /^Offline\. Last seen/])
  })

  it("shows a banner when an agent begins to need the person", async () => {
    const app = open()

    app.show(
      <>
        <Banner />
        <HomeScreen />
      </>,
    )
    await screen.findByText("Benchmarks")
    await screen.findByText("Where should the nightly backups go?")
    expect(screen.queryByTestId("banner")).toBeNull()

    act(() =>
      app.push(DEMO_SERVER, {
        type: "session.status",
        data: { status: { environmentId: DEMO_SERVER, sessionId: DEMO.bench, status: "blocked", git: null } },
      }),
    )

    const banner = await screen.findByTestId("banner")

    within(banner).getByText("Waiting for your answer")

    const [ask] = demoAsks(Date.now())

    act(() =>
      app.push(DEMO_SERVER, {
        type: "attention.updated",
        data: {
          attention: {
            ...ask!,
            projectId: DEMO.vibestOnServer,
            sessionId: DEMO.bench,
            issueId: null,
            summary: "Which page first?",
          },
        },
      }),
    )
    await within(banner).findByText("Which page first?")

    await userEvent.setup().click(banner)
    expect(app.pushed).toEqual([`/agent/${DEMO_SERVER}/${DEMO.vibestOnServer}/${DEMO.bench}`])
  })

  it("names every computer with its state, and what was last seen on one that is away", async () => {
    const app = open()
    const user = userEvent.setup()
    const settings = app.show(<SettingsScreen />)

    expect(await button("Mac mini, Connected")).toBeTruthy()
    await user.click(await button("MacBook Pro, Offline"))
    expect(app.pushed).toEqual([`/computer/${DEMO_LAPTOP}`])
    settings.unmount()

    app.show(<ComputerScreen environmentId={DEMO_LAPTOP} />)
    expect(await screen.findByText("MacBook Pro does not answer. It may be asleep or off.")).toBeTruthy()
    expect(screen.getByText("Last seen 3h ago")).toBeTruthy()
    expect(screen.getByText("notes")).toBeTruthy()
  })

  it("says that the phone is signed out of an environment it still reaches through another one", async () => {
    const app = open()
    const settings = app.show(<SettingsScreen />)

    expect(screen.queryByText("The size of the text follows the system.")).toBeNull()
    expect(await button("Mac mini, Connected")).toBeTruthy()
    expect(await button("Build server, Connected")).toBeTruthy()

    const [mini, server] = app.fleet.members
    const state = mini!.live.getSnapshot()
    const other = app.fleet.getSnapshot().environments.find((each) => each.environmentId === DEMO_SERVER)!

    act(() => {
      mini!.live.set({ ...state, environments: [...state.environments, other] })
      server!.live.signedOut()
    })
    expect(await button("Build server, Connected")).toBeTruthy()
    expect(screen.getByText("Phone signed out, connected through another environment")).toBeTruthy()
    settings.unmount()

    app.show(<ComputerScreen environmentId={DEMO_SERVER} />)
    expect(await screen.findByText("This phone is signed out of Build server. Scan a new code there.")).toBeTruthy()
    expect(screen.getByText("Through another environment")).toBeTruthy()
    await userEvent.setup().click(await button("Sign in again"))
    expect(app.pushed).toEqual(["/connect"])
  })

  it("counts on how long ago a computer that is away was last seen", async () => {
    const app = open()

    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
    app.show(<StaleBanner environmentId={DEMO_LAPTOP} />)
    expect(await screen.findByText("Showing what was last seen 3h ago.")).toBeTruthy()

    act(() => vi.advanceTimersByTime(3_600_000))
    expect(screen.getByText("Showing what was last seen 4h ago.")).toBeTruthy()
  })

  it("reads older messages when the person scrolls up", async () => {
    const app = open()

    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.long} />)
    await screen.findByText(/^Round 60: measure/)
    expect(screen.queryByText(/^Round 20: measure/)).toBeNull()

    await userEvent.setup().click(screen.getByRole("button", { name: "Scroll to the start" }))
    await waitFor(() => expect(screen.getAllByText(/^Round \d+: measure/).length).toBeGreaterThan(8))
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

    await screen.findByText("Approve the web UI spec?")
    await user.click(await button(/^Status: /))
    await user.click(await button("Done"))
    expect(await button("Status: Done")).toBeTruthy()
  })

  it("starts an agent on an issue, which then shows it", async () => {
    const issueId = `iss_${"3".padStart(12, "0")}DemoDemoDemoDe`
    const app = open()
    const user = userEvent.setup()
    const before = app.show(<IssueScreen environmentId={DEMO_MACHINE} issueId={issueId} projectId={DEMO.vibest} />)

    await user.click(await button("Start an agent"))
    expect(app.pushed).toEqual([`/new?environmentId=${DEMO_MACHINE}&projectId=${DEMO.vibest}&issueId=${issueId}`])
    before.unmount()

    const page = app.show(
      <NewAgentOnIssue given={{ environmentId: DEMO_MACHINE, projectId: DEMO.vibest }} issueId={issueId} />,
    )

    await user.type(await screen.findByLabelText("Task"), "Only the first page")
    expect(screen.getByText("I-3 will show this agent.")).toBeTruthy()
    await user.click(await button("Start agent"))
    await waitFor(() => expect(app.pushed).toHaveLength(2))
    page.unmount()

    app.show(<IssueScreen environmentId={DEMO_MACHINE} issueId={issueId} projectId={DEMO.vibest} />)
    await screen.findByText("Work on I-3: Phone app")
  })

  it("hides Agents and Projects search when there is only one item", async () => {
    const app = open()
    const home = app.show(<HomeScreen />)

    await screen.findByText("Needs you")
    expect(search.placeholder).toBe("Search by name")
    home.unmount()

    const many = app.show(<ProjectsScreen />)

    await button("vibest")
    expect(search.placeholder).toBe("Search projects")
    many.unmount()
    cleanup()

    const oneAgent = open({}, DEMO_LAPTOP).show(<HomeScreen />)

    await screen.findByText("Sync conflicts")
    expect(search.placeholder).toBeUndefined()
    oneAgent.unmount()
    cleanup()

    open({}, DEMO_LAPTOP).show(<ProjectsScreen />)
    await button("notes")
    expect(search.placeholder).toBeUndefined()
  })

  it("shows a project's open question inside the project and labels done issues Done", async () => {
    const [ask] = demoAsks(Date.now())

    const loose = {
      ...ask!,
      attentionId: "att_shop_paper",
      environmentId: DEMO_MACHINE,
      projectId: DEMO.website,
      sessionId: null,
      summary: "Which paper for weekend flyers?",
    }

    const app = open({
      attention: async (environmentId) => (environmentId === DEMO_MACHINE ? [loose] : []),
    })

    const user = userEvent.setup()

    app.show(<ProjectScreen environmentId={DEMO_MACHINE} projectId={DEMO.website} />)
    await screen.findByText("Needs you")
    await user.click(await button("Which paper for weekend flyers?"))
    expect(app.pushed).toEqual([`/ask/${DEMO_MACHINE}/${DEMO.website}/att_shop_paper`])

    await user.click(await button("Issues"))
    expect(await screen.findByText("Done")).toBeTruthy()
    expect(screen.queryByText("Closed")).toBeNull()
    expect(screen.getByText("Install page")).toBeTruthy()
  })

  it("hides sole project, role and model pickers on New agent and titles the model sheet Model", async () => {
    const app = open(
      {
        roles: async () => [{ agentId: "general", description: "General", plugin: "vibest" }],
        models: async () => [
          { modelId: "local", name: "Local", default: true, provider: "local" },
          { modelId: "local-large", name: "Local Large", default: false, provider: "local" },
        ],
      },
      DEMO_SERVER,
    )

    const user = userEvent.setup()

    app.show(<NewAgentScreen given={{ environmentId: DEMO_SERVER, projectId: DEMO.vibestOnServer }} />)
    await screen.findByText("Local")
    await screen.findByText("general")
    expect(screen.getByTestId("role").getAttribute("role")).toBeNull()

    const [server] = app.fleet.members
    const state = server!.live.getSnapshot()

    act(() => {
      server!.live.set({
        ...state,
        projects: state.projects.filter(({ project }) => project.projectId === DEMO.vibestOnServer),
      })
    })
    expect(await screen.findByLabelText("Project: vibest")).toBeTruthy()
    expect(screen.queryByTestId("project")).toBeNull()

    await user.click(await screen.findByTestId("model"))
    expect(screen.getByRole("heading", { name: "Model" })).toBeTruthy()
    expect(await button("Local Large")).toBeTruthy()
    expect(screen.queryByText("local / Local")).toBeNull()
    expect(screen.queryByTestId("sheet-scroll")).toBeNull()
    cleanup()

    open({
      roles: async () => [{ agentId: "general", description: "General", plugin: "vibest" }],
      models: async () => [{ modelId: "local", name: "Local", default: true, provider: "local" }],
    }).show(<NewAgentScreen given={{ environmentId: DEMO_MACHINE, projectId: DEMO.website }} />)
    await screen.findByText("Local")
    expect(screen.getByTestId("model").getAttribute("role")).toBeNull()
  })

  it("keeps the project picker when an offline project has one online alternative, and scrolls tall sheets", async () => {
    const app = open({
      roles: async () =>
        Array.from({ length: 8 }, (_, index) => ({
          agentId: index === 0 ? "general" : `role-${index}`,
          description: `Does task ${index} across multiple lines.`,
          plugin: "vibest",
        })),
      models: async () => [{ modelId: "local", name: "Local", default: false, provider: "local" }],
    })

    const user = userEvent.setup()

    app.show(<NewAgentScreen given={{ environmentId: DEMO_LAPTOP, projectId: DEMO.notes }} />)
    await waitFor(() =>
      expect(
        app.fleet.members.every(
          (each) => each.computer.id === DEMO_LAPTOP || each.live.getSnapshot().projects.length > 0,
        ),
      ).toBe(true),
    )

    act(() => {
      for (const member of app.fleet.members) {
        if (member.computer.id === DEMO_MACHINE) {
          const snapshot = member.live.getSnapshot()

          member.live.set({ ...snapshot, projects: [] })
        }

        if (member.computer.id === DEMO_SERVER) {
          const snapshot = member.live.getSnapshot()

          member.live.set({
            ...snapshot,
            projects: snapshot.projects.filter(({ project }) => project.projectId === DEMO.vibestOnServer),
          })
        }
      }
    })

    await user.type(await screen.findByLabelText("Task"), "Run the checks")
    expect((await button("Start agent")).getAttribute("aria-disabled")).toBe("true")
    await user.click(await button("Project: notes"))
    await user.click(await button("vibest"))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Start agent" }).getAttribute("aria-disabled")).not.toBe("true"),
    )
    expect(screen.queryByTestId("project")).toBeNull()

    await waitFor(() => expect(screen.getByTestId("model").getAttribute("role")).toBe("button"))
    await screen.findByText("general")
    await waitFor(() => expect(screen.getByTestId("role").getAttribute("role")).toBe("button"))

    await user.click(screen.getByTestId("role"))
    expect(await button("role-7")).toBeTruthy()
    expect(screen.getByTestId("sheet-scroll")).toBeTruthy()
    cleanup()

    const five = open({
      roles: async () => [
        {
          agentId: "coordinator",
          description: "plans, directs, reviews and summarizes the work; does not change code itself",
          plugin: "vibest",
        },
        {
          agentId: "general",
          description: "does the work itself; may start other sessions when the task splits",
          plugin: "vibest",
        },
        {
          agentId: "explorer",
          description: "finds where things are in the code and answers with paths and lines; changes nothing",
          plugin: "vibest",
        },
        {
          agentId: "planner",
          description:
            "reads the code and returns a plan someone else can implement, with risks and open questions; changes nothing",
          plugin: "vibest",
        },
        {
          agentId: "reviewer",
          description:
            "reads a change against its task or plan and reports the problems with file and line; changes no code",
          plugin: "vibest",
        },
      ],
    })

    five.show(<NewAgentScreen given={{ environmentId: DEMO_MACHINE, projectId: DEMO.website }} />)
    await screen.findByText("coordinator")
    await waitFor(() => expect(screen.getByTestId("role").getAttribute("role")).toBe("button"))
    await user.click(screen.getByTestId("role"))
    expect(await button("reviewer")).toBeTruthy()
    expect(screen.getByTestId("sheet-scroll")).toBeTruthy()
    expect(screen.getByTestId("sheet-92%")).toBeTruthy()
  })

  it("orders open questions newest first on both Agents and Attention", async () => {
    const now = Date.now()
    const [base] = demoAsks(now)

    const newerAgentAsk = {
      ...base!,
      attentionId: "att_newer_agent",
      environmentId: DEMO_MACHINE,
      projectId: DEMO.vibest,
      sessionId: DEMO.specWriter,
      summary: "Which brake pads for Saturday?",
      updatedAt: now - 10_000,
    }

    const olderLooseAsk = {
      ...base!,
      attentionId: "att_older_loose",
      environmentId: DEMO_MACHINE,
      projectId: DEMO.website,
      sessionId: null,
      summary: "Check spare chain links",
      updatedAt: now - 60_000,
    }

    const newestLooseAsk = {
      ...base!,
      attentionId: "att_newest_loose",
      environmentId: DEMO_MACHINE,
      projectId: DEMO.website,
      sessionId: null,
      summary: "Order new cables?",
      updatedAt: now - 1_000,
    }

    const app = open(
      {
        attention: async (environmentId) =>
          environmentId === DEMO_MACHINE ? [olderLooseAsk, newerAgentAsk, newestLooseAsk] : [],
      },
      DEMO_MACHINE,
    )

    const home = app.show(<HomeScreen />)

    await screen.findByText("Order new cables?")
    await screen.findByText("Which brake pads for Saturday?")
    await screen.findByText("Check spare chain links")
    inOrder(["Order new cables?", "Which brake pads for Saturday?", "Check spare chain links"])
    home.unmount()

    app.show(<AttentionScreen />)
    await screen.findByText("Order new cables?")
    inOrder(["Order new cables?", "Which brake pads for Saturday?", "Check spare chain links"])
  })

  it("dismisses an open keyboard before showing a sheet", async () => {
    let shown = true
    let onHide: (() => void) | undefined

    const isVisible = vi.spyOn(Keyboard, "isVisible").mockImplementation(() => shown)
    const dismiss = vi.spyOn(Keyboard, "dismiss")

    const addListener = vi.spyOn(Keyboard, "addListener").mockImplementation((event, listener) => {
      if (event === "keyboardDidHide") onHide = () => listener({} as never)

      return { remove: () => undefined } as never
    })

    try {
      const app = open(
        {
          models: async () => [
            { modelId: "local", name: "Local", default: true, provider: "local" },
            { modelId: "local-fast", name: "Local Fast", default: false, provider: "local" },
          ],
        },
        DEMO_SERVER,
      )

      const user = userEvent.setup()

      app.show(<NewAgentScreen given={{ environmentId: DEMO_SERVER, projectId: DEMO.vibestOnServer }} />)
      await screen.findByText("Local")

      await user.click(await screen.findByTestId("model"))
      expect(dismiss).toHaveBeenCalled()
      expect(screen.queryByRole("heading", { name: "Model" })).toBeNull()

      shown = false
      act(() => onHide?.())
      expect(screen.getByRole("heading", { name: "Model" })).toBeTruthy()
      expect(await button("Local Fast")).toBeTruthy()
    } finally {
      isVisible.mockRestore()
      dismiss.mockRestore()
      addListener.mockRestore()
    }
  })

  it("omits a bare program line on a single-computer project while keeping it for screen readers, and keeps computer names on multi-computer projects", async () => {
    const app = open()
    const single = app.show(<ProjectScreen environmentId={DEMO_MACHINE} projectId={DEMO.website} />)
    const docs = await button("Docs")

    expect(screen.queryByText("Grok Build")).toBeNull()
    expect(docs.getAttribute("aria-valuetext")).toBe("Idle, Grok Build, The install page is live.")
    single.unmount()

    app.show(<ProjectScreen environmentId={DEMO_MACHINE} projectId={DEMO.vibest} />)
    expect((await button("Ship 1.4")).textContent).toContain("Mac mini")
    expect((await button("Benchmarks")).textContent).toContain("Build server")
  })
})
