import { act, cleanup, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { Api, SendRequest } from "@vibest/app-api/api"
import { DEMO, DEMO_LAPTOP, DEMO_MACHINE } from "@vibest/app-api/demo"
import { demoHarnesses } from "@vibest/app-api/demo-data"
import { modelsOf } from "@vibest/app-api/demo-stories"
import { RETRY_MS } from "@vibest/app-api/live"
import { EndpointNotFound } from "@vibest/schema/error"
import type { InboxItem } from "@vibest/schema/inbox-item"
import { SafeAreaInsetsContext } from "react-native-safe-area-context"
import { afterEach, describe, expect, it } from "vitest"

import { DRAFTS } from "../src/chat/drafts.ts"
import { AgentScreen } from "../src/screens/agent.tsx"
import { ChangesScreen, refreshChanges } from "../src/screens/changes.tsx"
import { mount } from "./harness.tsx"
import { previewed } from "./picked.ts"

const mounted: Array<ReturnType<typeof mount>> = []

const open = (sessionId: string, own?: Partial<Api>) => {
  const app = mount(own)

  mounted.push(app)
  app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={sessionId} />)

  return app
}

const button = (name: string | RegExp) => screen.findByRole("button", { name })

const SOON = { timeout: 5000 }

const LATER = { timeout: 10_000 }

const PUBLISH = "Commit, push and open a pull request"

const passes = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const waits = (id: number, text: string): InboxItem.Info => ({
  id,
  type: "user",
  payload: { text, files: [] },
  delivery: "queue",
  sender: { type: "user" },
  time: { created: 1 },
})

const ANSWERED = {
  type: "permission.replied",
  data: { sessionId: DEMO.chats.permission, requestId: "per_0" },
} as const

afterEach(async () => {
  cleanup()

  for (const app of mounted) {
    expect(app.failures).toEqual([])
    await app.done()
  }

  mounted.length = 0
})

describe("the conversation of an agent", () => {
  it("has the words that were typed and not sent before the app was closed", async () => {
    const user = userEvent.setup()

    DRAFTS.write(DEMO.chats.failed, "Count them")
    open(DEMO.chats.failed)

    const field = await screen.findByLabelText<HTMLTextAreaElement>(/^Message /)

    expect(field.value).toBe("Count them")
    await user.type(field, " first")
    expect(DRAFTS.read(DEMO.chats.failed)).toBe("Count them first")
    await user.click(await button("Send"))
    expect(DRAFTS.read(DEMO.chats.failed)).toBe("")
  })

  it("shows at once what was read before, also while the computer cannot be reached", async () => {
    let away = false

    const app = mount({
      messages: async (...asked) => {
        if (away) throw new Error("The computer cannot be reached")

        return app.api.messages(...asked)
      },
    })

    mounted.push(app)

    const show = () => app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.retry} />)

    const first = show()

    await screen.findByText(/The test measured real time/)
    expect(screen.getByRole("button", { name: "Vibest: Check the three callers finished" })).toBeTruthy()
    first.unmount()
    away = true
    show()
    expect(screen.getByText(/The test measured real time/)).toBeTruthy()
  })

  it("says over the field how far a main agent is, and opens its to-dos and helpers", async () => {
    const user = userEvent.setup()

    open(DEMO.release)

    const agents = await button("2 agents · 1 working")
    const todo = await button("Read each change before it goes in · 3 of 5")

    expect(agents.compareDocumentPosition(todo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await user.click(agents)
    expect(await screen.findByText("Write the notes")).toBeTruthy()
    expect(screen.getByText("Its agents")).toBeTruthy()
    expect(screen.getAllByRole("button", { name: "Live state" })).toHaveLength(1)
    expect(screen.getAllByRole("button", { name: "Reviewer" })).toHaveLength(1)
  })

  it("opens a list of to-dos in the conversation", async () => {
    const user = userEvent.setup()

    open(DEMO.release)
    await user.click(await button("3 steps"))
    await user.click(await button("To-dos · Read each change before it goes in · 3 of 5"))
    expect(await screen.findByText("Write the notes")).toBeTruthy()
  })

  it("folds running steps from the start, hides reasoning rows, and names the running step at the foot", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.retry)
    await screen.findByText(/The queue reads the time in one place/)
    expect(screen.queryByText("Thought")).toBeNull()
    expect(screen.queryByText("Thinking…")).toBeNull()
    expect(screen.queryByText("tail -n 240 upload.log")).toBeNull()
    expect(screen.getByLabelText("Working, pnpm test upload --repeat 20")).toBeTruthy()

    const groups = await screen.findAllByRole("button", { name: "2 steps" })

    expect(groups).toHaveLength(2)
    await user.click(groups[1]!)
    expect(await screen.findByText("tail -n 240 upload.log")).toBeTruthy()
    expect(screen.queryByText("Thought")).toBeNull()
  })

  it("has no such line for a helper", async () => {
    open(DEMO.runner)
    await screen.findByText("Ran the web and phone tests")
    expect(screen.queryByTestId("progress")).toBeNull()
  })

  it("folds the steps of a turn, and opens them to a line each that does not open", async () => {
    open(DEMO.chats.retry)
    await screen.findByText(/The test measured real time/)
    expect(screen.queryByText("pnpm test retry --repeat 20")).toBeNull()

    await userEvent.setup().click(await button(/ · 8 steps$/))

    expect(await screen.findByLabelText("Edited src/retry.ts, 3 added, 2 removed")).toBeTruthy()
    expect(screen.getByLabelText("pnpm test retry --repeat 20, exit 1")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^(Edited|pnpm test|Thought)/ })).toBeNull()
  })

  it("shows a picture the agent looked at under its step, and opens it", async () => {
    open(DEMO.chats.writing)

    const picture = await screen.findByLabelText("Image product-page.png")

    await waitFor(() => expect(picture.getAttribute("aria-disabled")).not.toBe("true"))
    await userEvent.setup().click(picture)
    expect(await screen.findByLabelText("product-page.png")).toBeTruthy()
  })

  it("leads from what a turn changed to all changes of the folder", async () => {
    const app = open(DEMO.chats.retry)

    await userEvent.setup().click(await button(/^2 files \+6 −4 · /))
    expect(app.pushed).toEqual([`/changes/${DEMO_MACHINE}/${DEMO.chats.retry}`])
  })

  it("names only the files a turn changed when the lines of one are not known", async () => {
    const app = mount({
      messages: async (...asked) => {
        const page = await app.api.messages(...asked)

        if (page === null) return null

        const data = page.data.map((message) => ({
          ...message,
          parts: message.parts.map((part) => {
            if (part.type !== "data-vibest-idle") return part

            const files = part.data.files.map((file, n) => (n === 0 ? file : { path: file.path }))

            return { ...part, data: { ...part.data, files } }
          }),
        }))

        return { ...page, data }
      },
    })

    mounted.push(app)
    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.retry} />)

    expect(await button(/^2 files · /)).toBeTruthy()
  })

  it("shows the changes of a folder file by file, each to be folded", async () => {
    const user = userEvent.setup()
    const app = mount()

    mounted.push(app)
    app.show(<ChangesScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.retry} />)

    expect(await screen.findByText("2 files +6 −4")).toBeTruthy()
    expect(screen.getByText(/const wait = Math\.min/)).toBeTruthy()
    await user.click(await button("src/retry.ts, 3 added, 2 removed"))
    expect(screen.queryByText(/const wait = Math\.min/)).toBeNull()
    expect(screen.getByText(/const clock = fakeClock/)).toBeTruthy()
  })

  it("shows an added picture as an image without line counts, reloads it on refresh, falls back when unread, and marks other binaries", async () => {
    const png1 = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1])
    const png2 = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 2])
    let shotBytes = png1
    let shotReads = 0

    const app = mount({
      changes: async () => [
        {
          file: "assets/shot.png",
          status: "added",
          additions: 0,
          deletions: 0,
          patch:
            "diff --git a/assets/shot.png b/assets/shot.png\nBinary files /dev/null and b/assets/shot.png differ\n",
        },
        {
          file: "assets/missing.webp",
          status: "added",
          additions: 0,
          deletions: 0,
          patch:
            "diff --git a/assets/missing.webp b/assets/missing.webp\nBinary files /dev/null and b/assets/missing.webp differ\n",
        },
        {
          file: "build/bundle.bin",
          status: "added",
          additions: 0,
          deletions: 0,
          patch:
            "diff --git a/build/bundle.bin b/build/bundle.bin\nBinary files /dev/null and b/build/bundle.bin differ\n",
        },
      ],
      file: async ({ path }) => {
        if (path === "assets/shot.png") {
          shotReads += 1

          return shotBytes
        }

        throw new Error("cannot read")
      },
    })

    mounted.push(app)
    app.show(<ChangesScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.retry} />)

    expect(await screen.findByText("3 files")).toBeTruthy()
    expect(screen.queryByText(/\+0/)).toBeNull()
    expect(screen.getByRole("button", { name: "New assets/shot.png, image file" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "New assets/missing.webp, image file" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "New build/bundle.bin, binary file" })).toBeTruthy()

    const picture = await screen.findByLabelText("Image shot.png")

    await waitFor(() => expect(picture.getAttribute("aria-disabled")).not.toBe("true"))
    const firstSrc = picture.querySelector("img")?.getAttribute("src")

    expect(firstSrc).toBeTruthy()
    expect(shotReads).toBe(1)
    expect(await screen.findByText("Image file")).toBeTruthy()
    expect(screen.getByText("Binary file")).toBeTruthy()
    expect(screen.queryByText("This file has no lines to show.")).toBeNull()

    shotBytes = png2
    await refreshChanges(app.queryClient, { environmentId: DEMO_MACHINE, sessionId: DEMO.chats.retry })
    await waitFor(() => expect(picture.querySelector("img")?.getAttribute("src")).not.toBe(firstSrc))
    expect(shotReads).toBe(2)
  })

  it("shows the way back to the end as soon as one has scrolled up", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.long)
    await user.click(await button("Scroll to the start"))
    expect(await screen.findByRole("button", { name: "Jump to the end" }, SOON)).toBeTruthy()
  })

  it("stays with the text when much of it comes at once", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.long)
    await user.click(await button("Scroll to the start"))
    expect(await screen.findByRole("button", { name: "Jump to the end" }, SOON)).toBeTruthy()
    await user.click(await button("Grow under the end"))
    await waitFor(() => expect(screen.queryByRole("button", { name: "Jump to the end" })).toBeNull(), SOON)
  })

  it("names the agent a message came from, and opens it and a helper", async () => {
    const app = open(DEMO.chats.retry)
    const user = userEvent.setup()

    await user.click(await button(/Review the retry change/))
    await user.click(await button(/ · 3 steps$/))
    await user.click(await button("Check the three callers"))

    expect(app.pushed).toEqual([
      `/agent/${DEMO_MACHINE}/${DEMO.shop}/${DEMO.chats.markdown}`,
      `/agent/${DEMO_MACHINE}/${DEMO.shop}/${DEMO.chats.helper}`,
    ])
  })

  it("opens a file that is no picture in the phone's own viewer", async () => {
    open(DEMO.chats.retry)
    await userEvent.setup().click(await button("File upload.log"))
    await waitFor(() => expect(previewed).toEqual(["upload 1 of 240"]))
  })

  it("takes a waiting message back into the field, and sends another one at once", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.retry)
    await user.click(await button("Edit the waiting message"))

    const field = await screen.findByLabelText<HTMLTextAreaElement>("Message Fix the retry test")

    await waitFor(() => expect(field.value).toBe("Then open a pull request for both."))
    await user.click(await button("Send"))
    await user.click(await button("Send the waiting message now"))
    expect(await screen.findByText("Done: Then open a pull request for both.", undefined, SOON)).toBeTruthy()
  })

  it("keeps what the person wrote in sight while messages wait, and the others behind one line", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.retry)

    const line = await button("7 messages waiting")

    expect(screen.getByText("Also raise the version.")).toBeTruthy()
    expect(screen.queryByText("The release notes are ready for your part.")).toBeNull()
    expect(screen.getAllByRole("button", { name: "Send the waiting message now" })).toHaveLength(1)
    await user.click(line)
    expect(await screen.findByText("The release notes are ready for your part.")).toBeTruthy()
    expect(screen.getByText("Read the callers finished")).toBeTruthy()
    expect(screen.getAllByRole("button", { name: "Send the waiting message now" })).toHaveLength(7)
    expect(screen.getAllByRole("button", { name: "Edit the waiting message" })).toHaveLength(1)
  })

  it("switches off what a waiting message offers while the computer is away", async () => {
    const app = mount({
      messages: async () => ({ data: [], cursor: {} }),
      inbox: async () => [waits(1, "Then the pictures")],
    })

    mounted.push(app)
    app.show(<AgentScreen environmentId={DEMO_LAPTOP} sessionId={DEMO.notesSync} />)
    expect((await button("Edit the waiting message")).getAttribute("aria-disabled")).toBe("true")
    expect((await button("Send the waiting message now")).getAttribute("aria-disabled")).toBe("true")
  })

  it("reads the conversation again when its last read failed and nothing more is heard", async () => {
    let asked = 0
    let taken = false

    const app = open(DEMO.chats.retry, {
      inbox: async (session) => {
        if (!taken) return app.api.inbox(session)
        asked += 1

        if (asked === 1) throw new Error("no answer in 15 s")

        return []
      },
    })

    await button("7 messages waiting")
    taken = true
    app.push(DEMO_MACHINE, { type: "session.message.updated", data: { sessionId: DEMO.chats.retry } })
    await waitFor(() => expect(screen.queryByRole("button", { name: "7 messages waiting" })).toBeNull(), LATER)
    expect(asked).toBeGreaterThan(1)
  })

  it("asks a Vibest that does not know the chat only once, and again when it connects or the person says so", async () => {
    let old = true
    let asked = 0

    const unless = <A,>(read: () => Promise<A>): Promise<A> =>
      old ? Promise.reject(new EndpointNotFound({ method: "GET", path: "/api/later" })) : read()

    const app = open(DEMO.chats.retry, {
      messages: (...page) => {
        asked += 1

        return unless(() => app.api.messages(...page))
      },
      inbox: (session) => unless(() => app.api.inbox(session)),
    })

    const sentence = "Chat needs Vibest 0.0.9 or newer on Mac mini."

    await screen.findByText(sentence)
    expect(screen.queryByLabelText(/^Message /)).toBeNull()
    await passes(500)
    const before = asked

    app.push(DEMO_MACHINE, { type: "session.message.updated", data: { sessionId: DEMO.chats.retry } })
    await passes(RETRY_MS + 500)
    expect(asked).toBe(before)

    await userEvent.setup().click(await button("Try again"))
    await waitFor(() => expect(asked).toBe(before + 1))
    expect(screen.getByText(sentence)).toBeTruthy()

    app.drop()
    await passes(500)
    old = false
    expect(await screen.findByText(/The test measured real time/, undefined, LATER)).toBeTruthy()
    expect(screen.queryByText(sentence)).toBeNull()
    expect(screen.getByLabelText(/^Message /)).toBeTruthy()
  })

  it("keeps the older messages in sight when a turn became too long to be read from its start", async () => {
    let long = false

    const app = open(DEMO.chats.long, {
      messages: async (sessionId, environmentId, cursor) =>
        long && cursor?.startsWith("newer:") ? null : app.api.messages(sessionId, environmentId, cursor),
      inbox: async () => (long ? [waits(1, "Then the pictures")] : []),
    })

    await screen.findByText(/^Round 60: /)
    expect(screen.queryByText(/^Round 50: /)).toBeNull()
    await userEvent.setup().click(await button("Scroll to the start"))
    await screen.findByText(/^Round 50: /)
    long = true
    app.push(DEMO_MACHINE, { type: "session.message.updated", data: { sessionId: DEMO.chats.long } })
    await screen.findByText("Then the pictures")
    expect(screen.getByText(/^Round 50: /)).toBeTruthy()
  })

  it("answers a permission with a choice, and refuses the next one in the person's own words", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.permission)
    await screen.findByText("Run this command?")
    await user.click(await button("Yes"))

    await screen.findByText("Make this edit?")
    await user.type(screen.getByLabelText("Or tell the agent what to do instead"), "Leave the version alone")
    await user.click(await button("Send"))

    expect(await screen.findByText("Done: Leave the version alone", undefined, SOON)).toBeTruthy()
  })

  it("leaves a message that is being written a message when the agent asks meanwhile", async () => {
    const user = userEvent.setup()
    const answers: unknown[] = []
    let asks = false

    const app = open(DEMO.chats.permission, {
      permissions: (session) => (asks ? app.api.permissions(session) : Promise.resolve([])),
      replyToPermission: async (answer) => void answers.push(answer),
    })

    const field = await screen.findByLabelText<HTMLTextAreaElement>("Message Publish the package")

    await user.type(field, "Also check the docs")
    asks = true
    app.push(DEMO_MACHINE, ANSWERED)

    await button(/^Run this command\?/)
    expect(screen.queryByLabelText("Or tell the agent what to do instead")).toBeNull()
    expect(field.value).toBe("Also check the docs")
    await user.click(await button("Send"))
    await waitFor(() => expect(field.value).toBe(""))
    expect(await screen.findByLabelText(/^You: Also check the docs|^Also check the docs/, undefined, SOON)).toBeTruthy()
    expect(answers).toEqual([])
  })

  it("keeps what was written while the card is folded to read the conversation", async () => {
    const user = userEvent.setup()
    const placeholder = "Or tell the agent what to do instead"

    open(DEMO.chats.permission)
    await user.type(await screen.findByLabelText(placeholder), "Leave the version alone")
    await user.click(await button(/^Run this command\?/))
    expect(screen.queryByLabelText(placeholder)).toBeNull()
    await user.click(await button(/^Run this command\?/))
    expect(screen.getByLabelText<HTMLTextAreaElement>(placeholder).value).toBe("Leave the version alone")
  })

  it.each(["the first time", "after it asked nothing"])("offers to read again what an agent asks: %s", async (when) => {
    const user = userEvent.setup()
    let answers = when === "the first time" ? "nothing can be read" : "it asks nothing"

    const app = open(DEMO.chats.permission, {
      permissions: (session) => {
        if (answers === "it asks nothing") return Promise.resolve([])

        return answers === "all" ? app.api.permissions(session) : Promise.reject(new Error("offline"))
      },
    })

    if (answers === "it asks nothing") {
      await screen.findByText(/is waiting in its terminal/)
      answers = "nothing can be read"
      app.push(DEMO_MACHINE, ANSWERED)
    }

    await screen.findByRole("button", { name: "Try again" }, SOON)
    answers = "all"
    await user.click(await screen.findByRole("button", { name: "Try again" }, SOON))
    expect(await screen.findByText("Run this command?", undefined, SOON)).toBeTruthy()
    expect(screen.queryByText(/is waiting in its terminal/)).toBeNull()
  })

  it("puts a message that was taken back into the field also when the person left before it came", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.retry)
    await user.click(await button("Edit the waiting message"))
    cleanup()
    open(DEMO.chats.retry)

    const field = await screen.findByLabelText<HTMLTextAreaElement>("Message Fix the retry test")

    await waitFor(() => expect(field.value).toContain("Then open a pull request for both."))
    await user.clear(field)
  })

  it("puts back what could not be sent, and sends it again as the same message", async () => {
    const user = userEvent.setup()
    const requests: unknown[] = []

    const app = open(DEMO.chats.markdown, {
      sendToSession: async (message) => {
        requests.push(message.requestId)

        return requests.length === 1 ? Promise.reject(new Error("offline")) : app.api.sendToSession(message)
      },
    })

    const field = await screen.findByLabelText<HTMLTextAreaElement>(/^Message /)

    await user.type(field, "Ask for the test account")
    await user.click(await button("Send"))
    expect(await screen.findByText("Couldn't send. Your text is still here.")).toBeTruthy()
    expect(field.value).toBe("Ask for the test account")
    await user.click(await button("Send"))
    expect(await screen.findByText("Done: Ask for the test account", undefined, SOON)).toBeTruthy()
    expect(requests).toEqual([requests[0], requests[0]])
    expect(screen.getAllByText("Ask for the test account")).toHaveLength(1)
  })

  it("sends it as the same message also after the person left and came back, and as a new one once its words change", async () => {
    const user = userEvent.setup()
    const requests: unknown[] = []

    const openAway = () =>
      open(DEMO.chats.markdown, {
        sendToSession: async ({ requestId }) => {
          requests.push(requestId)
          throw new Error("offline")
        },
      })

    const send = async (words: string) => {
      const field = await screen.findByLabelText<HTMLTextAreaElement>(/^Message /)

      if (words !== "") await user.type(field, words)
      await user.click(await button("Send"))
      await screen.findByText("Couldn't send. Your text is still here.")

      return field
    }

    openAway()
    await send("Ask for the test account")
    cleanup()
    openAway()
    await send("")
    const field = await send(" today")

    expect(field.value).toBe("Ask for the test account today")
    expect(requests).toHaveLength(3)
    expect(requests[1]).toBe(requests[0])
    expect(requests[2]).not.toBe(requests[0])
    await user.clear(field)
  })

  it("gives the agent a command, and says that one of the terminal does not work here", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.permission, { permissions: () => Promise.resolve([]) })

    const field = await screen.findByLabelText<HTMLTextAreaElement>("Message Publish the package")

    await user.type(field, "/login")
    await user.click(await button("Send"))
    expect(await screen.findByText("/login works only in the agent's terminal.")).toBeTruthy()
    expect(field.value).toBe("/login")
    await user.clear(field)
  })

  it("keeps what was written when an answer did not arrive", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.permission, { replyToPermission: () => Promise.reject(new Error("offline")) })
    await screen.findByText("Run this command?")

    const field = screen.getByLabelText<HTMLTextAreaElement>("Or tell the agent what to do instead")

    await user.type(field, "Leave the version alone")
    await user.click(await button("Send"))

    expect(await screen.findByText("Couldn't send your answer. Try again.")).toBeTruthy()
    expect(field.isConnected).toBe(true)
    expect(field.value).toBe("Leave the version alone")
  })

  it("asks one question after the other and sends all answers together", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.questions)
    await user.click(await screen.findByRole("radio", { name: /In an object store/ }))
    await user.click(await button("Next"))
    await user.click(await screen.findByRole("checkbox", { name: "Small, for lists" }))
    await user.type(screen.getByLabelText("Or in your own words"), "and one for mails")
    await user.click(await button("Answer"))

    expect(await screen.findByText(/In an object store; .*and one for mails/, undefined, SOON)).toBeTruthy()
    await user.click(
      await screen.findByRole(
        "button",
        { name: /^\d+m \d+s · In an object store, Small, for lists, and one for mails$/ },
        SOON,
      ),
    )
    await user.click(await button("Question"))
    expect(await screen.findByText("Which sizes should I make of every picture?")).toBeTruthy()
    expect(screen.getByText("Small, for lists, and one for mails")).toBeTruthy()
  })

  it("reads a whole plan before it is approved, and in the conversation after that", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.plan)
    await user.click(await button("Read plan"))
    expect(await screen.findByText("Not part of this")).toBeTruthy()
    await user.click(await button("Yes, and ask before edits"))
    await waitFor(() => expect(screen.queryByText("Go on with this plan?")).toBeNull())
    await user.click(await button("Close"))
    await user.click(await screen.findByRole("button", { name: / · 4 steps$/ }, SOON))
    await user.click(await button("Plan"))
    expect(await screen.findByText("Not part of this")).toBeTruthy()
  })

  it("shows the terminal of an agent whose question has no card", async () => {
    open(DEMO.chats.terminal)

    expect(await screen.findByText("Grok Build is waiting in its terminal")).toBeTruthy()
    expect(await screen.findByText(/Yes, update and start again/)).toBeTruthy()
  })

  it("says why a turn failed and why a conversation cannot be shown", async () => {
    open(DEMO.chats.failed)
    expect(await screen.findByText(/The model is overloaded \(529\)/)).toBeTruthy()
    cleanup()

    open(DEMO.chats.unsupported)
    expect(await screen.findByText("Can't show this chat")).toBeTruthy()
    expect(screen.getByText("Tidy the names of the test files.")).toBeTruthy()
  })

  it("shows the text while it is written, and once when it is done", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.writing)
    expect(await screen.findByText(/That is 1\.8 of the 2\.1 seconds/)).toBeTruthy()
    cleanup()

    open(DEMO.chats.empty)
    await user.type(await screen.findByLabelText("Message New agent"), "Write a short poem")
    await user.click(await button("Send"))
    await waitFor(() => expect(screen.getAllByText("Done: Write a short poem")).toHaveLength(1), SOON)
  })

  it("leaves an answer where it was written when it is done", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.empty)

    for (const [many, text] of ["Write a poem", "Write one more"].entries()) {
      await user.type(await screen.findByLabelText("Message New agent"), text)
      await user.click(await button("Send"))
      await waitFor(() => expect(screen.getAllByText(/^Done:/)).toHaveLength(many + 1), SOON)
      const writes = screen.getAllByText(/^Done:/)[many]!

      await waitFor(() => expect(screen.getAllByRole("button", { name: "Copy answer" })).toHaveLength(many + 1), SOON)
      expect(writes.isConnected).toBe(true)
      expect(writes.textContent).toBe(`Done: ${text}`)
    }
  })

  it("shows the pictures of the steps in one row, and the whole course of the work behind the last place", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.pictures)

    const more = await button("Show all 20 pictures")

    expect(screen.getAllByLabelText(/^Image phone-\d+-light\.png$/).length).toBeGreaterThan(1)
    expect(screen.queryByLabelText("Image phone-10-dark.png")).toBeNull()
    expect(screen.queryByRole("button", { name: "Show all 3 pictures" })).toBeNull()
    expect(screen.getByLabelText("Image time.png")).toBeTruthy()
    await user.click(more)
    expect(await screen.findByLabelText(/^Edited src\/checkout\/page\.ts/)).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^Show all \d+ pictures$/ })).toBeNull()
  })

  it("shows a picture of the agent's folder that an answer names, and leads to one of the web", async () => {
    open(DEMO.chats.pictures)

    const picture = await screen.findByLabelText("Image The cart on the smallest phone")

    expect(screen.getByLabelText("Image Time to pay")).toBeTruthy()
    expect(screen.getByRole("link", { name: "before" })).toBeTruthy()
    await waitFor(() => expect(picture.getAttribute("aria-disabled")).not.toBe("true"))
    await userEvent.setup().click(picture)
    expect(await screen.findByLabelText("The cart on the smallest phone")).toBeTruthy()
  })

  it("asks the agent to commit, push and open a pull request once its turn changed files", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.long)
    await user.click(await button(PUBLISH))
    expect(screen.queryByRole("button", { name: PUBLISH })).toBeNull()
    expect(await screen.findByText(`Done: ${PUBLISH}`, undefined, SOON)).toBeTruthy()
    expect(screen.queryByRole("button", { name: PUBLISH })).toBeNull()
  })

  it("hides Commit, push and open a pull request when the project has no remote", async () => {
    const app = open(DEMO.chats.long)

    await button(PUBLISH)

    const [mini] = app.fleet.members
    const state = mini!.live.getSnapshot()

    act(() => {
      mini!.live.set({
        ...state,
        projects: state.projects.map((each) =>
          each.project.projectId === DEMO.shop
            ? {
                ...each,
                project: {
                  ...each.project,
                  repositories: each.project.repositories.map((repo) => ({ ...repo, identity: null })),
                },
              }
            : each,
        ),
      })
    })

    expect(screen.queryByRole("button", { name: PUBLISH })).toBeNull()
  })

  it("sends only the words of that button, also while the field has the same words with a photo", async () => {
    const user = userEvent.setup()
    const sent: SendRequest[] = []

    const app = open(DEMO.chats.long, {
      sendToSession: (message) => {
        sent.push(message)

        return app.api.sendToSession(message)
      },
    })

    const field = await screen.findByLabelText<HTMLTextAreaElement>(/^Message /)

    await user.type(field, PUBLISH)
    await user.click(await button("Add photos or files"))
    await user.click(await button("Choose photos"))
    await button("Remove photo.jpg")
    await user.click(await button(PUBLISH))
    await waitFor(() =>
      expect(sent.map(({ text, files }) => ({ text, files }))).toEqual([{ text: PUBLISH, files: [] }]),
    )
    expect(field.value).toBe(PUBLISH)
    await user.click(await button("Remove photo.jpg"))
    await user.clear(field)
  })

  it("sends the words of that button again as the same message when they could not be sent", async () => {
    const user = userEvent.setup()
    const requests: unknown[] = []

    const app = open(DEMO.chats.long, {
      sendToSession: (message) => {
        requests.push(message.requestId)

        return requests.length === 1 ? Promise.reject(new Error("offline")) : app.api.sendToSession(message)
      },
    })

    await user.click(await button(PUBLISH))
    await screen.findByText("Couldn't send. Your text is still here.")
    await user.click(await button(PUBLISH))
    await waitFor(() => expect(requests).toEqual([requests[0], requests[0]]))
    expect(screen.getByLabelText<HTMLTextAreaElement>(/^Message /).value).toBe("")
  })

  it("sends a photo with a message and changes the model", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.markdown)
    await user.click(await button("Add photos or files"))
    await user.click(await button("Choose photos"))
    await screen.findByRole("button", { name: "Remove photo.jpg" })
    await user.click(await button("Send"))
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remove photo.jpg" })).toBeNull())

    await user.click(await button("GLM 5.4 · high"))
    expect(await button("zai / GLM 5.4")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "openai / GPT-6.3" })).toBeNull()
    await user.type(await screen.findByLabelText("Search models"), "gpt 6.3")
    await user.click(await button("openai / GPT-6.3"))
    expect(await button("GPT-6.3 · high")).toBeTruthy()
    expect(await button("Show all 11 models")).toBeTruthy()
    expect(screen.getByLabelText<HTMLInputElement>("Search models").value).toBe("")
  })

  it("says that the models could not be read, and lists them as soon as the program answers", async () => {
    const user = userEvent.setup()
    let answers = false

    const app = open(DEMO.chats.markdown, {
      models: () => (answers ? Promise.resolve(modelsOf("opencode")) : Promise.reject(new Error("no answer in 15 s"))),
    })

    await user.click(await button(/ · high$/))
    expect(
      await screen.findByText("Couldn't load the models of OpenCode. Trying again soon.", undefined, SOON),
    ).toBeTruthy()
    answers = true

    app.push(DEMO_MACHINE, {
      type: "harness.updated",
      data: { harness: demoHarnesses(DEMO_MACHINE).find(({ harnessId }) => harnessId === "opencode")! },
    })
    expect(await button("Show all 11 models")).toBeTruthy()
    expect(screen.queryByText(/^Couldn't load the models/)).toBeNull()
  })

  it("puts back what it took back before a stop, in its order, also when one of them did not come", async () => {
    const user = userEvent.setup()
    const all = ["Look at the docs", "Then at the tests", "This is how it looks"].map((text, n) => waits(n + 1, text))
    const photo = { name: "photo.jpg", mediaType: "image/jpeg", size: 4, content: new Uint8Array(4) }

    open(DEMO.chats.retry, {
      inbox: async () => all,
      takeBack: async ({ inboxId }) => {
        const { payload, ...item } = all[inboxId - 1]!

        if (inboxId === 2) throw new Error("offline")

        return { ...item, payload: { text: payload.text, files: inboxId === 3 ? [photo] : [] } }
      },
    })

    await user.click(await button("Stop"))
    expect(await screen.findByText("Couldn't take back 1 waiting message.")).toBeTruthy()

    const field = screen.getByLabelText<HTMLTextAreaElement>("Message Fix the retry test")

    expect(field.value).toBe("Look at the docs\n\nThis is how it looks")
    await user.click(await button("Remove photo.jpg"))
    await user.clear(field)
  })

  it("stops an agent that works", async () => {
    const user = userEvent.setup()

    open(DEMO.chats.writing)
    await user.click(await button("Stop"))
    expect(await screen.findByText(/^Stopped after/)).toBeTruthy()
  })

  it("hides an empty context ring, keeps the ring alone at 75 %, and adjusts the settings sheet to its choices", async () => {
    const user = userEvent.setup()
    let readUsage = false

    open(DEMO.chats.markdown, {
      contextUsage: async () => {
        readUsage = true

        return { window: { measured: 0, limit: 200_000 } }
      },
      models: async () => [{ modelId: "glm-5.4", name: "GLM 5.4", default: true, provider: "zai" }],
    })
    await screen.findByText(/^GLM 5\.4/)
    await waitFor(() => expect(readUsage).toBe(true))
    expect(screen.queryByLabelText(/^Context /)).toBeNull()
    expect(screen.queryByTestId("settings")).toBeNull()
    cleanup()

    open(DEMO.chats.markdown, {
      models: async () => [{ modelId: "gpt-6.3", name: "GPT-6.3", default: false, provider: "openai" }],
    })
    await user.click(await screen.findByTestId("settings"))
    expect(screen.getByRole("heading", { name: "Model" })).toBeTruthy()
    expect(screen.getAllByRole("heading", { name: "Model" })).toHaveLength(1)
    expect(await button("GPT-6.3")).toBeTruthy()
    await user.click(await button("Close"))
    expect(screen.getByTestId("settings")).toBeTruthy()
    cleanup()

    const fiveEfforts = ["minimal", "low", "medium", "high", "max"].map((id) => ({ id }))

    open(DEMO.chats.markdown, {
      contextUsage: async () => ({ window: { measured: 150_000, limit: 200_000 } }),
      models: async () => [
        { modelId: "glm-5.4", name: "GLM 5.4", default: true, provider: "zai", variants: fiveEfforts },
        ...Array.from({ length: 7 }, (_, index) => ({
          modelId: `model-${index}`,
          name: `Model ${index}`,
          default: false,
          provider: "zai",
          variants: fiveEfforts,
        })),
      ],
    })
    expect(await screen.findByLabelText("Context 75 percent full")).toBeTruthy()
    expect(screen.queryByText("75%")).toBeNull()
    await screen.findByText("GLM 5.4 · high")
    await user.click(await screen.findByTestId("settings"))
    expect(await button("Model 6")).toBeTruthy()
    expect(await button("minimal")).toBeTruthy()
    expect(screen.getByTestId("sheet-scroll")).toBeTruthy()
    expect(screen.getByTestId("sheet-92%")).toBeTruthy()
  })

  it("opens the chat Model sheet at full height when Model and Effort do not fit, keeping the bottom inset free", async () => {
    const user = userEvent.setup()
    const sixEfforts = ["off", "minimal", "low", "medium", "high", "xhigh"].map((id) => ({ id }))

    const app = mount({
      contextUsage: async () => ({ window: { measured: 0, limit: 0 } }),
      models: async () => [
        { modelId: "glm-5.4", name: "GLM 5.4", default: true, provider: "zai", variants: sixEfforts },
        { modelId: "glm-5.4-mini", name: "GLM 5.4 Mini", default: false, provider: "zai", variants: sixEfforts },
      ],
    })

    mounted.push(app)
    app.show(
      <SafeAreaInsetsContext value={{ top: 0, right: 0, bottom: 24, left: 0 }}>
        <AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.markdown} />
      </SafeAreaInsetsContext>,
    )

    await user.click(await screen.findByTestId("settings"))
    expect(await button("xhigh")).toBeTruthy()
    expect(screen.getByTestId("sheet-92%")).toBeTruthy()

    const sheetScroll = screen.getByTestId("sheet-scroll")

    const paddingBottom = Number.parseFloat(
      sheetScroll.style.paddingBottom || getComputedStyle(sheetScroll).paddingBottom,
    )

    expect(paddingBottom).toBeGreaterThanOrEqual(48)
  })
})
