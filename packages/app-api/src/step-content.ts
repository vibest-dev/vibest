import { HarnessTools } from "@vibest/schema/harness-tools"
import type { Transcript } from "@vibest/schema/transcript"
import { Option, Schema } from "effect"

export interface Todo {
  readonly state: "done" | "current" | "open" | "canceled"
  readonly text: string
}

export interface Answered {
  readonly question: string
  readonly choices: readonly string[]
  readonly answer: string
}

export type StepContent =
  | { readonly type: "todos"; readonly todos: readonly Todo[] }
  | { readonly type: "plan"; readonly text: string | null }
  | { readonly type: "answers"; readonly answers: readonly Answered[] }

type Read = (part: Transcript.ToolPart) => StepContent | null

type Own<A> = Schema.Codec<A, Schema.Json>

const { claude, opencode, grok, agy, pi } = HarnessTools.TOOLS

const inputOf = <A>(schema: Own<A>) => {
  const decode = Schema.decodeUnknownOption(schema)

  return ({ input }: Transcript.ToolPart) => Option.getOrUndefined(decode(input))
}

const outputOf = <A>(schema: Own<A>) => {
  const decode = Schema.decodeUnknownOption(schema)

  return (part: Transcript.ToolPart) =>
    part.state === "output-available" ? Option.getOrUndefined(decode(part.output)) : undefined
}

const asks = <I, O>(
  tool: { readonly input: Own<I>; readonly output: Own<O> },
  answersIn: (input: I, output: O | undefined) => readonly Answered[],
): Read => {
  const [given, recorded] = [inputOf(tool.input), outputOf(tool.output)]

  return (part) => {
    const input = given(part)
    const output = recorded(part)
    const isUnknown = part.state === "output-available" && output === undefined

    if (input === undefined || isUnknown) return null
    const answers = answersIn(input, output)

    return { type: "answers", answers: output === undefined ? answers : answers.map((of) => ({ ...of, choices: [] })) }
  }
}

const labelsOf = (options: ReadonlyArray<{ readonly label: string }>) => options.map(({ label }) => label)

const plans =
  (planIn: (part: Transcript.ToolPart) => string | null | undefined): Read =>
  (part) => ({ type: "plan", text: planIn(part) ?? null })

const lists =
  (todosIn: (part: Transcript.ToolPart) => readonly Todo[] | undefined): Read =>
  (part) => {
    const todos = part.state === "output-available" ? todosIn(part) : undefined

    return todos === undefined ? null : { type: "todos", todos }
  }

const STATES = {
  pending: "open",
  in_progress: "current",
  completed: "done",
  done: "done",
  cancelled: "canceled",
} as const

const todo = (status: keyof typeof STATES, text: string): Todo => ({ state: STATES[status], text })

const claudePlan = { given: inputOf(claude.ExitPlanMode.input), recorded: outputOf(claude.ExitPlanMode.output) }

const claudeTodos = { given: inputOf(claude.TodoWrite.input), recorded: outputOf(claude.TodoWrite.output) }

const openCodeTodos = outputOf(opencode.todowrite.output)

const grokPlan = inputOf(grok.CreatePlan.input)

const grokTodos = outputOf(grok.UpdateTodos.output)

const readGrokTodos = lists((part) => grokTodos(part)?.todos.map(({ status, content }) => todo(status, content)))

const agySteps = inputOf(agy.update_steps.input)

const piTodos = outputOf(pi.todo.output)

type Readers = {
  readonly [Harness in keyof typeof HarnessTools.TOOLS]: {
    readonly [Name in keyof (typeof HarnessTools.TOOLS)[Harness]]: Read
  }
}

const READERS: Readers = {
  claude: {
    AskUserQuestion: asks(claude.AskUserQuestion, ({ questions }, output) =>
      output?.response === undefined
        ? questions.map(({ question, options }) => ({
            question,
            choices: labelsOf(options),
            answer: [output?.answers[question], output?.annotations?.[question]?.notes].filter(Boolean).join(", "),
          }))
        : [{ question: questions.map(({ question }) => question).join("\n"), choices: [], answer: output.response }],
    ),
    ExitPlanMode: plans((part) => claudePlan.recorded(part)?.plan ?? claudePlan.given(part)?.plan),
    TodoWrite: lists((part) =>
      (claudeTodos.recorded(part)?.newTodos ?? claudeTodos.given(part)?.todos)?.map(({ status, content }) =>
        todo(status, content),
      ),
    ),
  },
  opencode: {
    question: asks(opencode.question, ({ questions }, output) =>
      questions.map(({ question, options }, n) => ({
        question,
        choices: labelsOf(options),
        answer: output?.answers[n]?.join(", ") ?? "",
      })),
    ),
    todowrite: lists((part) => openCodeTodos(part)?.todos.map(({ status, content }) => todo(status, content))),
  },
  grok: {
    AskQuestion: asks(grok.AskQuestion, ({ questions }, output) =>
      questions.map(({ prompt, options }, n) => ({
        question: prompt,
        choices: labelsOf(options),
        answer: [...(output?.answers[n]?.chosen ?? []), output?.answers[n]?.freeformText].filter(Boolean).join(", "),
      })),
    ),
    CreatePlan: plans((part) => grokPlan(part)?.plan),
    UpdateTodos: readGrokTodos,
    ReadTodos: readGrokTodos,
  },
  agy: {
    ask_question: asks(agy.ask_question, ({ questions }, output) =>
      questions.map(({ question, options }, n) => ({ question, choices: options, answer: output?.answers[n] ?? "" })),
    ),
    update_steps: lists((part) => agySteps(part)?.steps.map(({ status, title }) => todo(status, title))),
  },
  pi: {
    todo: lists((part) => piTodos(part)?.todos.map(({ done, text }) => todo(done ? "done" : "pending", text))),
  },
}

const byName = new Map(
  Object.entries(READERS).flatMap(([harness, readers]) =>
    Object.entries(readers).map(([toolName, read]) => [`${harness} ${toolName}`, read] as const),
  ),
)

export const contentOf = (harness: string, part: Transcript.ToolPart): StepContent | null =>
  byName.get(`${harness} ${part.toolName}`)?.(part) ?? null
