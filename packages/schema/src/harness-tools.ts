import { Schema, SchemaAST } from "effect"

export * as HarnessTools from "./harness-tools.ts"

const named = <S extends Schema.Top>(identifier: string, schema: S) => schema.annotate({ identifier })

const given = <S extends Schema.Top>(identifier: string, schema: S) =>
  schema.annotate({ identifier, description: "What the program was given; it may have more fields than these" })

const ClaudeQuestion = Schema.Struct({
  question: Schema.String,
  header: Schema.optionalKey(Schema.String),
  options: Schema.Array(
    Schema.Struct({
      label: Schema.String,
      description: Schema.optionalKey(Schema.String),
      preview: Schema.optionalKey(Schema.String),
    }),
  ),
  multiSelect: Schema.optionalKey(Schema.Boolean),
}).annotate({ identifier: "ClaudeQuestion" })

const ClaudeTodo = Schema.Struct({
  content: Schema.String,
  status: Schema.Literals(["pending", "in_progress", "completed"]),
  activeForm: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "ClaudeTodo" })

const claude = {
  AskUserQuestion: {
    kind: "question",
    input: given("ClaudeAskUserQuestionInput", Schema.Struct({ questions: Schema.Array(ClaudeQuestion) })),
    output: named(
      "ClaudeAskUserQuestionOutput",
      Schema.Struct({
        questions: Schema.Array(ClaudeQuestion),
        answers: Schema.Record(Schema.String, Schema.String).annotate({
          description: "By the text of the question; the labels of several choices are joined with a comma",
        }),
        response: Schema.optionalKey(Schema.String).annotate({
          description: "What the person wrote in place of answering the questions",
        }),
        annotations: Schema.optionalKey(
          Schema.Record(
            Schema.String,
            Schema.Struct({
              preview: Schema.optionalKey(Schema.String),
              notes: Schema.optionalKey(Schema.String),
              unanswered: Schema.optionalKey(Schema.String),
            }),
          ),
        ).annotate({ description: "By the text of the question" }),
      }),
    ),
  },
  ExitPlanMode: {
    kind: "plan",
    input: given(
      "ClaudeExitPlanModeInput",
      Schema.Struct({ plan: Schema.optionalKey(Schema.String), planFilePath: Schema.optionalKey(Schema.String) }),
    ),
    output: named(
      "ClaudeExitPlanModeOutput",
      Schema.Struct({
        plan: Schema.NullOr(Schema.String),
        filePath: Schema.optionalKey(Schema.String),
        planWasEdited: Schema.optionalKey(Schema.Boolean),
      }),
    ),
  },
  TodoWrite: {
    kind: "todos",
    input: given("ClaudeTodoWriteInput", Schema.Struct({ todos: Schema.Array(ClaudeTodo) })),
    output: named("ClaudeTodoWriteOutput", Schema.Struct({ newTodos: Schema.Array(ClaudeTodo) })),
  },
} as const

const OpenCodeTodos = Schema.Struct({
  todos: Schema.Array(
    Schema.Struct({
      content: Schema.String,
      status: Schema.Literals(["pending", "in_progress", "completed", "cancelled"]),
    }),
  ),
})

const opencode = {
  question: {
    kind: "question",
    input: given(
      "OpenCodeQuestionInput",
      Schema.Struct({
        questions: Schema.Array(
          Schema.Struct({
            question: Schema.String,
            header: Schema.String,
            options: Schema.Array(Schema.Struct({ label: Schema.String, description: Schema.String })),
            multiple: Schema.optionalKey(Schema.Boolean),
          }),
        ),
      }),
    ),
    output: named(
      "OpenCodeQuestionOutput",
      Schema.Struct({
        answers: Schema.Array(Schema.Array(Schema.String)).annotate({
          description: "One list for each question, in their order; empty where the person did not answer",
        }),
      }),
    ),
  },
  todowrite: {
    kind: "todos",
    input: given("OpenCodeTodoWriteInput", OpenCodeTodos),
    output: named("OpenCodeTodoWriteOutput", OpenCodeTodos),
  },
} as const

const GrokTodos = Schema.Struct({
  todos: Schema.Array(
    Schema.Struct({
      content: Schema.String,
      status: Schema.Literals(["pending", "in_progress", "completed", "cancelled"]),
    }),
  ),
})

const grokTodos = {
  kind: "todos",
  output: named("GrokTodosOutput", GrokTodos).annotate({ description: "The whole list as the step left it" }),
} as const

const GrokTodosGiven = Schema.Struct({
  todos: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      content: Schema.optionalKey(Schema.String),
      status: Schema.Literals(["pending", "in_progress", "completed", "cancelled"]),
    }),
  ),
  merge: Schema.optionalKey(Schema.Boolean).annotate({
    description: "The to-dos change the list by their id; they are not the whole list",
  }),
})

const grok = {
  AskQuestion: {
    kind: "question",
    input: given(
      "GrokAskQuestionInput",
      Schema.Struct({
        title: Schema.optionalKey(Schema.String),
        questions: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            prompt: Schema.String,
            options: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
          }),
        ),
      }),
    ),
    output: named(
      "GrokAskQuestionOutput",
      Schema.Struct({
        answers: Schema.Array(
          Schema.Struct({
            question: Schema.String,
            chosen: Schema.Array(Schema.String).annotate({ description: "The labels of the options" }),
            freeformText: Schema.optionalKey(Schema.String).annotate({ description: "What the person wrote" }),
          }),
        ),
      }),
    ),
  },
  CreatePlan: {
    kind: "plan",
    input: given(
      "GrokCreatePlanInput",
      Schema.Struct({ name: Schema.optionalKey(Schema.String), plan: Schema.optionalKey(Schema.String) }),
    ),
  },
  UpdateTodos: { ...grokTodos, input: given("GrokUpdateTodosInput", GrokTodosGiven) },
  ReadTodos: grokTodos,
} as const

const agy = {
  ask_question: {
    kind: "question",
    input: given(
      "AgyAskQuestionInput",
      Schema.Struct({
        questions: Schema.Array(
          Schema.Struct({
            question: Schema.String,
            options: Schema.Array(Schema.String),
            is_multi_select: Schema.optionalKey(Schema.Boolean),
          }),
        ),
      }),
    ),
    output: named(
      "AgyAskQuestionOutput",
      Schema.Struct({
        answers: Schema.Array(Schema.NullOr(Schema.String)).annotate({
          description:
            "One for each question, in their order, as agy wrote it: several choices are one text. Null where the person did not answer",
        }),
      }),
    ),
  },
  update_steps: {
    kind: "todos",
    input: given(
      "AgyUpdateStepsInput",
      Schema.Struct({
        steps: Schema.Array(
          Schema.Struct({ title: Schema.String, status: Schema.Literals(["pending", "in_progress", "done"]) }),
        ),
      }),
    ),
  },
} as const

const pi = {
  todo: {
    kind: "todos",
    input: given(
      "PiTodoInput",
      Schema.Struct({
        action: Schema.String,
        text: Schema.optionalKey(Schema.String),
        id: Schema.optionalKey(Schema.Int),
      }),
    ),
    output: named(
      "PiTodoOutput",
      Schema.Struct({
        todos: Schema.Array(Schema.Struct({ id: Schema.Int, text: Schema.String, done: Schema.Boolean })),
      }),
    ).annotate({ description: "The whole list as the step left it" }),
  },
} as const

export interface Tool {
  readonly kind: "question" | "plan" | "todos"
  readonly input?: Schema.Codec<Schema.Json, Schema.Json>
  readonly output?: Schema.Codec<Schema.Json, Schema.Json>
}

interface Named {
  readonly harness: string
  readonly toolName: string
  readonly tool: Tool
}

export const TOOLS = { claude, opencode, grok, agy, pi } as const

const every = Object.entries(TOOLS).flatMap(([harness, tools]) =>
  Object.entries(tools).map(([toolName, tool]): Named => ({
    harness,
    toolName,
    tool,
  })),
)

const byName = new Map(every.map(({ harness, toolName, tool }) => [`${harness} ${toolName}`, tool]))

export const toolOf = (harness: string, toolName: string) => byName.get(`${harness} ${toolName}`)

export const PLANS = new Set(every.flatMap(({ toolName, tool }) => (tool.kind === "plan" ? [toolName] : [])))

export const SCHEMAS = [...new Set(every.flatMap(({ tool }) => [tool.input ?? [], tool.output ?? []].flat()))]

export const OPEN = new Set(
  [ClaudeQuestion, ClaudeTodo, ...every.flatMap(({ tool }) => tool.input ?? [])].map(({ ast }) =>
    SchemaAST.resolveIdentifier(ast),
  ),
)
