import { screen, waitFor, within } from "@testing-library/react"
import { agyTranscript } from "@vibest/plugin-harnesses/agy-transcript"
import { claudeTranscript } from "@vibest/plugin-harnesses/claude-transcript"
import { Transcript as T } from "@vibest/schema/transcript"
import { afterEach, describe, expect, it } from "vitest"

import {
  connected,
  FINISHER,
  PROJECT,
  recorded,
  RUNNER,
  sessions,
  sessionUpdated,
  STUCK,
  transcriptPage,
} from "./fixtures.ts"
import { mount } from "./harness.tsx"

const TRANSCRIPT = `GET /api/experimental/session/${RUNNER}/transcript`

const mounted: Array<ReturnType<typeof mount>> = []

afterEach(async () => {
  for (const app of mounted.splice(0)) await app.done()
})

const lines = (records: readonly object[]) =>
  records.map((record, i) => ({ ref: `k:${i}`, text: JSON.stringify(record) }))

const chained = <R extends { readonly uuid: string }>(records: readonly R[]) =>
  records.map((record, i) => ({ ...record, parentUuid: records[i - 1]?.uuid ?? null }))

const claudeCall = (id: string, command: string, result: string, isError = false) => [
  {
    type: "assistant",
    uuid: `a-${id}`,
    message: { content: [{ type: "tool_use", id, name: "Bash", input: { command, description: "Start a helper" } }] },
  },
  {
    type: "user",
    uuid: `u-${id}`,
    message: { content: [{ type: "tool_result", tool_use_id: id, content: result, is_error: isError }] },
  },
]

const ack = (sessionId: string) => JSON.stringify({ sessionId, environmentId: null })

const GONE = "ses_000000000009TestTestTestTe"

const gone = (state: "archived" | "queued") =>
  [
    `GET /api/session/${GONE}`,
    {
      session: {
        ...sessions.find((s) => s.sessionId === FINISHER)!,
        sessionId: GONE,
        title: "Gone reviewer",
        state,
        execution: { executionId: 1, outcome: "completed" as const, summary: "Old reply", endedAt: 5 },
      },
      reply: null,
    },
  ] as const

const card = () =>
  waitFor(() => {
    const found = document.querySelector<HTMLElement>("[data-slot=task-card]")

    expect(found).not.toBeNull()

    return found!
  })

const open = async (
  messages: readonly T.Message[],
  extra: ReadonlyArray<readonly [string, object]> = [],
  path = `/p/${PROJECT}/agents/${RUNNER}`,
) => {
  const answers = recorded()

  for (const [route, answer] of extra) answers.set(route, answer)

  answers.set(
    TRANSCRIPT,
    transcriptPage(
      messages.map((m) => ({ ...m, parts: m.parts.map(T.summary) })),
      {},
    ),
  )

  const app = mount(path, answers)

  mounted.push(app)
  await waitFor(() => expect(app.connections.length).toBe(1))
  app.push(connected(1))

  return { app, answers }
}

describe("Delegated runs", () => {
  it("Claude: a vibest run shows a pill and the helper it started, found by the session id it printed", async () => {
    const { app } = await open(
      claudeTranscript(
        lines(
          chained([
            { type: "user", uuid: "u0", message: { content: "Review it" } },
            ...claudeCall("t1", 'vibest run --title "Review the rebase" -- check it', ack(FINISHER)),
            ...claudeCall("t2", "vibest run --help", "Start a session on a task"),
            ...claudeCall("t3", 'vibest run --title "Refused" -- x', "HarnessUnavailable", true),
          ]),
        ),
      ),
    )

    const card = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-slot=task-card]")

      if (found === null) {
        const text = document.body.innerText.replace(/\s+/g, " ").slice(0, 1500)
        const pills = document.querySelectorAll("[data-slot=task-pill]").length
        const routes = app.calls.map((call) => call.route).join(", ")
        throw new Error(`missing task card pills=${pills} routes=${routes}: ${text}`)
      }

      return found
    })

    expect(screen.getByText("Review the rebase", { selector: "[data-slot=task-pill]" })).toBeDefined()
    expect(
      within(card)
        .getByRole("link", { name: /Finisher/ })
        .getAttribute("href"),
    ).toContain(FINISHER)
    expect(document.querySelectorAll("[data-slot=task-pill]")).toHaveLength(1)
    expect(document.querySelectorAll("[data-slot=chat-fold]")).toHaveLength(3)
  })

  it("agy: a run_command that ran vibest run pairs with its helper and shows the helper's real state", async () => {
    await open(
      agyTranscript(
        lines([
          { type: "USER_INPUT", status: "DONE", content: "Delegate it" },
          {
            type: "PLANNER_RESPONSE",
            status: "DONE",
            tool_calls: [
              {
                name: "run_command",
                args: { CommandLine: 'vibest run --title "Agy helper" -- go', toolSummary: "Start a helper" },
              },
            ],
          },
          { type: "GENERIC", status: "DONE", content: `started\n${ack(STUCK)}\n` },
        ]),
      ),
    )

    await waitFor(() => expect(document.querySelector("[data-slot=task-card]")?.textContent).toContain("Needs you"))
    const card = document.querySelector<HTMLElement>("[data-slot=task-card]")!

    expect(within(card).getByText("Agy helper")).toBeDefined()
    expect(
      within(card)
        .getByRole("link", { name: /Stuck helper/ })
        .getAttribute("href"),
    ).toContain(STUCK)
    expect(within(card).queryByText(/Done/)).toBeNull()
  })

  it("a helper no longer listed (archived) is fetched by the printed id, with its title from a single-quoted --title", async () => {
    await open(
      claudeTranscript(
        lines(chained([...claudeCall("t1", "vibest run --title 'Review it' -- check vibest run --help", ack(GONE))])),
      ),
      [gone("archived")],
    )

    const found = await card()

    await waitFor(() => expect(found.textContent).toContain("Archived"))
    expect(within(found).getByText("Review it")).toBeDefined()
    expect(
      within(found)
        .getByRole("link", { name: /Gone reviewer/ })
        .getAttribute("href"),
    ).toContain(GONE)
  })

  it("a queued follow-up shows Queued, not the previous Done reply", async () => {
    await open(claudeTranscript(lines(chained([...claudeCall("t1", 'vibest run --title "Again" -- go', ack(GONE))]))), [
      gone("queued"),
    ])

    const found = await card()

    await waitFor(() => expect(found.textContent).toContain("Queued"))
    expect(found.textContent).not.toContain("Done")
    expect(found.textContent).not.toContain("Old reply")
  })

  it("a helper archived after its page was visited shows Archived, not the cached detail from that visit", async () => {
    const finisher = sessions.find((s) => s.sessionId === FINISHER)!
    const archived = { ...finisher, state: "archived" as const, archivedAt: 9 }
    const DETAIL = `GET /api/session/${FINISHER}`

    const { app, answers } = await open(
      claudeTranscript(lines(chained([...claudeCall("t1", 'vibest run --title "Finish" -- go', ack(FINISHER))]))),
      [[DETAIL, { session: finisher, reply: null }]],
      `/p/${PROJECT}/agents/${FINISHER}`,
    )

    await waitFor(() => expect(app.calls.some((call) => call.route === DETAIL)).toBe(true))
    void app.router.navigate({ to: "/p/$project/agents/$sessionId", params: { project: PROJECT, sessionId: RUNNER } })
    await card()

    answers.set(DETAIL, { session: archived, reply: null })
    app.push(sessionUpdated(2, archived))

    await waitFor(() => expect(document.querySelector("[data-slot=task-card]")?.textContent).toContain("Archived"))
  })
})
