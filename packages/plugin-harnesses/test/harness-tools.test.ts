import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { HarnessTools } from "@vibest/schema/harness-tools"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"

import { grokReader } from "../src/grok-transcript.ts"
import { opencodeReader } from "../src/opencode-transcript.ts"
import { agyMessages, claudeMessages, piMessages, readFrom } from "./shown.ts"

const Example = Schema.Struct({
  harness: Schema.String,
  toolName: Schema.String,
  input: Schema.Json,
  output: Schema.Json,
})

type Example = typeof Example.Type

const fixture = (name: string) => fs.readFileSync(new URL(`fixtures/${name}`, import.meta.url), "utf8")

const examples = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Example)))(fixture("harness-tools.json"))

const examplesOf = (harness: string) => examples.filter((example) => example.harness === harness)

const linesOf = (records: ReadonlyArray<Schema.JsonObject>) =>
  records.map((record, n) => ({ ref: `k:${n}`, text: JSON.stringify(record) }))

const toolsIn = (messages: ReadonlyArray<T.Message>) =>
  messages.flatMap(({ metadata: { harness }, parts }) =>
    parts.flatMap((part) =>
      part.type === "dynamic-tool" && part.state === "output-available"
        ? [{ harness, toolName: part.toolName, input: part.input, output: part.output }]
        : [],
    ),
  )

const listed = (messages: ReadonlyArray<T.Message>) =>
  messages.map((message) => ({ ...message, parts: message.parts.map(T.summary) }))

const withoutPlan = (example: Example): Example =>
  HarnessTools.PLANS.has(example.toolName) ? { ...example, input: null, output: null } : example

const FOR_THE_MODEL = "The person answered. You can now continue."

const claudeRecords = ({ toolName: name, input, output }: Example) =>
  linesOf([
    {
      uuid: "u0",
      parentUuid: null,
      type: "assistant",
      message: { content: [{ type: "tool_use", id: "t", name, input }] },
    },
    {
      uuid: "u1",
      parentUuid: "u0",
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "t", content: FOR_THE_MODEL }] },
      toolUseResult: output,
    },
  ])

const piRecords = ({ toolName: name, input, output }: Example) =>
  linesOf([
    {
      type: "message",
      id: "e0",
      message: { role: "assistant", content: [{ type: "toolCall", id: "t", name, arguments: input }] },
    },
    {
      type: "message",
      id: "e1",
      parentId: "e0",
      message: { role: "toolResult", toolCallId: "t", content: FOR_THE_MODEL, details: output },
    },
  ])

const Answers = Schema.Struct({ answers: Schema.Array(Schema.NullOr(Schema.String)) })

const agyRecords = ({ toolName: name, input, output }: Example) => {
  const args = Object.fromEntries(
    Object.entries(input as Schema.JsonObject).map(([key, value]) => [key, JSON.stringify(value)]),
  )

  const content = Schema.is(Answers)(output)
    ? output.answers.map((answer, n) => `Q${n + 1}: Which?\nA${n + 1}: ${answer ?? "User Skipped"}`).join("\n")
    : "OK"

  return linesOf([
    { type: "PLANNER_RESPONSE", tool_calls: [{ name, args }] },
    { type: "GENERIC", status: "DONE", content: `Created At: 2026-12-25T17:02:59Z\n${content}` },
  ])
}

const opened = (sql: SqlClient.SqlClient) => () => Layer.succeed(SqlClient.SqlClient, sql)

const isCarried = (messages: ReadonlyArray<T.Message>, expected: ReadonlyArray<Example>) => {
  assert.deepStrictEqual(toolsIn(messages), expected)
  assert.deepStrictEqual(toolsIn(listed(messages)), expected.map(withoutPlan))
}

describe("the questions, plans and to-dos of each program", () => {
  it("there is an example of each tool, and its type holds all of it", () => {
    for (const { harness, toolName, input, output } of examples) {
      const tool = HarnessTools.toolOf(harness, toolName)
      const name = `${harness} ${toolName}`
      assert.isDefined(tool, name)

      if (tool?.input) assert.deepStrictEqual(Schema.decodeUnknownSync(tool.input)(input), input, name)

      if (tool?.output) assert.deepStrictEqual(Schema.decodeUnknownSync(tool.output)(output), output, name)
      else assert.isNull(output, name)
    }
  })

  it("every type has an example", () => {
    const typed = Object.entries(HarnessTools.TOOLS).flatMap(([harness, tools]) =>
      Object.keys(tools).map((toolName) => `${harness} ${toolName}`),
    )

    assert.sameMembers([...new Set(examples.map(({ harness, toolName }) => `${harness} ${toolName}`))], typed)
  })

  it("a field its type does not name is left out of the input, and an input that does not fit stays as it was", () => {
    const plan = examplesOf("claude").find(({ toolName }) => toolName === "ExitPlanMode")!
    const allowedPrompts = [{ tool: "Bash", prompt: "run the tests" }]
    isCarried(claudeMessages(claudeRecords({ ...plan, input: { ...(plan.input as object), allowedPrompts } })), [plan])

    const other = { ...examplesOf("claude")[0]!, input: { questions: "Which wait?" } }
    isCarried(claudeMessages(claudeRecords(other)), [other])
  })

  it("agy: a long answer is whole in a message and in a list", () => {
    const [asked] = examplesOf("agy")
    const example = { ...asked!, output: { answers: ["Say ".concat("about ".repeat(2000), "Friday"), "The shop"] } }

    for (const isWhole of [true, false]) isCarried(agyMessages(agyRecords(example), isWhole), [example])
  })

  it("agy: answers that do not fit the questions are no answers; the message alone has agy's text", () => {
    const { toolName, input } = examplesOf("agy")[0]!
    const [called] = agyRecords({ harness: "agy", toolName, input, output: null })

    for (const content of [
      "The person chose the checkout and the shop.",
      "Q1: Which?\nA1: At the checkout",
      "A1: At the checkout\nA3: The shop",
      "A1: At the checkout\nWhom do we tell?\nA2: The shop",
    ]) {
      const [answered] = linesOf([{ type: "GENERIC", status: "DONE", content }])
      const messages = agyMessages([called!, { ...answered!, ref: "k:1" }])
      assert.deepStrictEqual(toolsIn(messages), [{ harness: "agy", toolName, input, output: content }])
      assert.deepStrictEqual(toolsIn(listed(messages)), [{ harness: "agy", toolName, input, output: null }])
    }
  })

  it("Claude, Pi and agy: a message and a list have the program's own data, a list no plan", () => {
    const recorded = [
      ...examplesOf("claude").map((example) => [claudeMessages, claudeRecords(example), example] as const),
      ...examplesOf("pi").map((example) => [piMessages, piRecords(example), example] as const),
      ...examplesOf("agy").map((example) => [agyMessages, agyRecords(example), example] as const),
    ]

    for (const [messagesIn, lines, example] of recorded)
      for (const isWhole of [true, false]) isCarried(messagesIn(lines, isWhole), [example])
  })

  it("a question the person declined has no answer, and a tool Vibest has no type for stays one line", () => {
    const [asked, declined] = claudeRecords(examplesOf("claude")[0]!)

    const refused = JSON.parse(declined!.text) as Schema.JsonObject
    const content = [{ type: "tool_result", tool_use_id: "t", content: "The person declined", is_error: true }]
    const text = JSON.stringify({ ...refused, message: { content }, toolUseResult: "Error: declined" })
    const [message] = claudeMessages([asked!, { ref: "k:1", text }])
    assert.deepInclude(message?.parts[0], { state: "output-error", errorText: "The person declined" })

    const other = { harness: "pi", toolName: "question", input: { question: "Which wait?" }, output: { answer: "10" } }
    isCarried(piMessages(piRecords(other)), [{ ...other, input: null, output: null }])
  })

  it.effect("OpenCode: a message and a list have what it recorded for itself", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`CREATE TABLE session_message (id TEXT, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, data TEXT)`
      yield* sql`CREATE TABLE session_part (message_id TEXT, session_id TEXT, ordinal INTEGER, type TEXT, data TEXT)`
      yield* sql`CREATE TABLE session_v2 (id TEXT, revert TEXT)`
      yield* sql`INSERT INTO session_message VALUES ('m', 'ses_c1', 'assistant', 1, 0, '{}')`

      const content = [{ type: "text", text: FOR_THE_MODEL }]

      yield* Effect.forEach(examplesOf("opencode"), ({ toolName: name, input, output }, n) => {
        const data = {
          id: `t${n}`,
          name,
          state: {
            status: "completed",
            input,
            content,
            metadata: { ...(output as Schema.JsonObject), truncated: false },
          },
        }

        return sql`INSERT INTO session_part VALUES ('m', 'ses_c1', ${n}, 'tool', ${JSON.stringify(data)})`
      })

      isCarried(yield* readFrom(opencodeReader(opened(sql)), "", "c1", 0), examplesOf("opencode"))
    }).pipe(Effect.provide(memorySqlOnly)),
  )

  for (const [what, name, toolName] of [
    ["to-dos", "grok-session.json", "UpdateTodos"],
    ["question", "grok-question.json", "AskQuestion"],
  ] as const)
    it.effect(`Grok: the ${what} of a recorded conversation, in a message and in a list`, () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const recorded = fixture(name)
        const { session } = JSON.parse(recorded) as { readonly session: string }
        yield* sql`CREATE TABLE ItemTable AS
          SELECT value ->> 'key' AS key, value ->> 'value' AS value FROM json_each(${recorded}, '$.ItemTable')`
        yield* sql`CREATE TABLE cursorDiskKV AS
          SELECT value ->> 'key' AS key, unhex(value ->> 'value') AS value FROM json_each(${recorded}, '$.cursorDiskKV')`

        const messages = yield* readFrom(grokReader(opened(sql)), "", session, 0)
        const ofTool = (example: Example) => example.toolName === toolName
        const [expected] = examplesOf("grok").filter(ofTool)
        assert.deepStrictEqual(toolsIn(messages).filter(ofTool), [expected])
        assert.deepStrictEqual(toolsIn(listed(messages)).filter(ofTool), [expected])
      }).pipe(Effect.provide(memorySqlOnly)),
    )
})
