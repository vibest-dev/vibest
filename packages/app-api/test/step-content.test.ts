import { Transcript } from "@vibest/schema/transcript"
import { describe, expect, it } from "vitest"

import { contentOf } from "../src/step-content.ts"
import { opens } from "../src/step.ts"
import { turnsOf } from "../src/turns.ts"

type Json = Transcript.ToolPart["input"]

const called = (toolName: string, input: Json) =>
  Transcript.toolCall({ ref: "r", toolCallId: "t", toolName, kind: "other", title: "A step", input })

const recorded = (toolName: string, input: Json, output: Json) =>
  Transcript.toolResult(called(toolName, input), { failed: false, output })

const [WHERE, WHOM, WHEN] = ["Where should it show?", "Whom do we tell?", "Which day?"]

const ANSWERS = {
  type: "answers",
  answers: [
    { question: WHERE, choices: [], answer: 'In the cart, as "about Friday"' },
    { question: WHOM, choices: [], answer: "The shop, The warehouse" },
    { question: WHEN, choices: [], answer: "" },
  ],
}

const TODOS = {
  type: "todos",
  todos: [
    { state: "done", text: "Read" },
    { state: "current", text: "Change" },
    { state: "open", text: "Tell" },
  ],
}

const PLAN = "# Show the day\n\n1. Ask for it."

const options = [
  { label: "The shop", description: "By mail" },
  { label: "The warehouse", description: "By phone" },
]

const asked = [WHERE, WHOM, WHEN].map((question) => ({ question, header: "News", options }))

const list = [
  { content: "Read", status: "completed" },
  { content: "Change", status: "in_progress" },
  { content: "Tell", status: "pending" },
]

const CASES: ReadonlyArray<readonly [harness: string, toolName: string, input: Json, output: Json, shown: object]> = [
  [
    "claude",
    "AskUserQuestion",
    { questions: asked },
    {
      questions: asked,
      answers: { [WHERE]: "In the cart", [WHOM]: "The shop, The warehouse" },
      annotations: { [WHERE]: { notes: 'as "about Friday"' }, [WHEN]: { unanswered: "skipped" } },
    },
    ANSWERS,
  ],
  ["claude", "TodoWrite", { todos: list }, { newTodos: list }, TODOS],
  [
    "opencode",
    "question",
    { questions: asked },
    { answers: [['In the cart, as "about Friday"'], ["The shop", "The warehouse"], []] },
    ANSWERS,
  ],
  ["opencode", "todowrite", { todos: list }, { todos: list }, TODOS],
  [
    "grok",
    "AskQuestion",
    {
      questions: [WHERE, WHOM, WHEN].map((prompt, n) => ({
        id: `q${n}`,
        prompt,
        options: options.map(({ label }) => ({ id: label, label })),
      })),
    },
    {
      answers: [
        { question: WHERE, chosen: ["In the cart"], freeformText: 'as "about Friday"' },
        { question: WHOM, chosen: ["The shop", "The warehouse"] },
        { question: WHEN, chosen: [] },
      ],
    },
    ANSWERS,
  ],
  ["grok", "UpdateTodos", {}, { todos: list }, TODOS],
  ["grok", "ReadTodos", {}, { todos: list }, TODOS],
  [
    "agy",
    "ask_question",
    {
      questions: [WHERE, WHOM, WHEN].map((question) => ({ question, options: options.map(({ label }) => label) })),
    },
    { answers: ['In the cart, as "about Friday"', "The shop, The warehouse", null] },
    ANSWERS,
  ],
  [
    "agy",
    "update_steps",
    {
      steps: [
        { title: "Read", status: "done" },
        { title: "Change", status: "in_progress" },
        { title: "Tell", status: "pending" },
      ],
    },
    null,
    TODOS,
  ],
  [
    "pi",
    "todo",
    { action: "toggle", id: 1 },
    {
      todos: [
        { id: 1, text: "Read", done: true },
        { id: 2, text: "Change", done: false },
      ],
    },
    {
      type: "todos",
      todos: [
        { state: "done", text: "Read" },
        { state: "open", text: "Change" },
      ],
    },
  ],
]

const stepsOf = (harness: string, parts: Transcript.Part[]) =>
  turnsOf([{ id: "m", role: "assistant", metadata: { harness }, parts }], false).flatMap(({ items }) =>
    items.flatMap((item) => (item.type === "step" ? [item] : [])),
  )

describe("a question, a plan and a to-do list", () => {
  it.each(CASES)("%s %s: a list has all that is shown of it", (harness, toolName, input, output, shown) => {
    const [step] = stepsOf(harness, [Transcript.summary(recorded(toolName, input, output))])

    expect(step!.content).toEqual(shown)
    expect(opens(step!)).toBe(true)
  })

  it.each([
    ["claude", "ExitPlanMode", { plan: "# The first" }, { plan: PLAN, planWasEdited: true }],
    ["grok", "CreatePlan", { name: "Show the day", plan: PLAN }, null],
  ])("%s %s: a list says that there is a plan, the message has its text", (harness, toolName, input, output) => {
    const part = recorded(toolName, input, output)
    const [step] = stepsOf(harness, [Transcript.summary(part)])

    expect(step!.content).toEqual({ type: "plan", text: null })
    expect(opens(step!)).toBe(true)
    expect(contentOf(harness, part)).toEqual({ type: "plan", text: PLAN })
  })

  it("shows what the person wrote to Claude in place of an answer", () => {
    const output = { questions: asked, answers: {}, response: "Ask me tomorrow" }

    expect(contentOf("claude", recorded("AskUserQuestion", { questions: asked }, output))).toEqual({
      type: "answers",
      answers: [{ question: [WHERE, WHOM, WHEN].join("\n"), choices: [], answer: "Ask me tomorrow" }],
    })
  })

  it.each(CASES.filter(([, , , , shown]) => shown === ANSWERS))(
    "%s %s: a question that ended before an answer keeps its choices",
    (harness, toolName, input) => {
      const choices = ["The shop", "The warehouse"]

      expect(contentOf(harness, Transcript.toolResult(called(toolName, input), { failed: true }))).toEqual({
        type: "answers",
        answers: [WHERE, WHOM, WHEN].map((question) => ({ question, choices, answer: "" })),
      })
    },
  )

  it("leaves a tool without a type one line, whatever its name and title are", () => {
    const steps = stepsOf("pi", [
      recorded("question", { questions: asked }, { answers: [["Friday"]] }),
      recorded("TodoWrite", { todos: list }, { newTodos: list }),
      Transcript.toolResult(
        Transcript.toolCall({ ref: "r", toolCallId: "t", toolName: "notes", kind: "other", title: "Plan" }),
        { failed: false, output: "Approved" },
      ),
    ])

    expect(steps.map(({ content }) => content)).toEqual([null, null, null])
    expect(steps.some(opens)).toBe(false)
  })
})
