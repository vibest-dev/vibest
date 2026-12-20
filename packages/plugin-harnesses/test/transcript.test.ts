import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import { linesOf } from "@vibest/core/session/transcript"
import { Transcript as T } from "@vibest/schema/transcript"
import { type UIMessage, validateUIMessages } from "ai"
import { Schema } from "effect"

import { agyTranscript } from "../src/agy-transcript.ts"
import { claudeTranscript } from "../src/claude-transcript.ts"

const resultOf = (part: T.ToolPart) => {
  switch (part.state) {
    case "output-available":
      return part.output
    case "output-error":
      return part.errorText
    case "input-available":
      return ""
  }
}

const fixture = (name: string) =>
  linesOf(new Uint8Array(fs.readFileSync(new URL(`fixtures/${name}`, import.meta.url))), "key")

const shown = (part: T.Part) => {
  switch (part.type) {
    case "text":
      return `text:${part.text}`
    case "reasoning":
      return `reasoning:${part.text}`
    case "dynamic-tool":
      return ["tool", part.toolName, part.state, resultOf(part), part.callProviderMetadata.vibest.title].join(":")
    case "data-vibest-edit":
      return `edit:${part.data.path}:+${part.data.added}-${part.data.removed}`
    case "data-vibest-notice":
      return `notice:${part.data.kind}:${part.data.text}`
  }
}

const conversation = (messages: ReadonlyArray<T.Message>) => messages.map((m) => [m.role, m.parts.map(shown)])

const standard = <S extends Schema.Codec<unknown, unknown>>(schema: S) =>
  Schema.toStandardJSONSchemaV1(Schema.toStandardSchemaV1(schema))

const validated = (messages: ReadonlyArray<T.Message>) =>
  validateUIMessages<UIMessage<T.Metadata, T.DataParts, never>>({
    messages,
    metadataSchema: standard(T.Metadata),
    dataSchemas: { "vibest-edit": standard(T.Edit), "vibest-notice": standard(T.Notice) },
  })

const assignable: UIMessage<T.Metadata, T.DataParts, never> = {} as T.Message
const assignableToAny: UIMessage = {} as T.Message

describe("transcript decoders", () => {
  it("Claude: the active branch after a rewind, a tool and its result as one part, an edit as path and the lines it changed (Claude's own patch, else a line diff), compaction and unknown lines as notices", async () => {
    const { lines } = fixture("claude-transcript.jsonl")
    const messages = claudeTranscript(lines)

    assert.deepStrictEqual(conversation(messages), [
      ["user", ["text:Fix the failing test"]],
      [
        "assistant",
        [
          "reasoning:The sum looks wrong.",
          "text:I'll run the tests.",
          "tool:Bash:output-available:1 failed:Run the tests",
          "edit:/work/repo/src/sum.ts:+1-1",
          "edit:/work/repo/README.md:+2-1",
          "tool:Read:output-error:File does not exist.:/work/repo/missing.ts",
          "text:Fixed.",
          "notice:unsupported:a Claude server_tool_use block",
        ],
      ],
      ["user", ["text:Run it again"]],
      ["assistant", ["text:Done again.", "notice:compacted:The conversation was compacted"]],
      ["user", ["text:After compaction"]],
      ["assistant", ["notice:unsupported:a Claude transcript line vibest cannot read"]],
    ])

    const thinking = lines.find((line) => line.text.includes("The sum looks wrong."))!
    const reasoning = messages[1]!.parts[0]!
    assert.strictEqual(messages[1]!.id, thinking.ref)
    assert.strictEqual(T.refOf(reasoning), thinking.ref)
    assert.deepStrictEqual(messages[0]!.metadata, { harness: "claude", time: Date.parse("2026-12-19T10:00:00.000Z") })
    assert.lengthOf(await validated(messages), messages.length)
    assert.lengthOf(await validated(messages.map((m) => ({ ...m, parts: m.parts.map(T.summary) }))), messages.length)
  })

  it("agy: tool calls pair with the steps after them in order, an edit tool becomes an edit, errors and unknown steps show", async () => {
    const messages = agyTranscript(fixture("agy-transcript.jsonl").lines)

    assert.deepStrictEqual(conversation(messages), [
      ["user", ["text:Fix the failing test"]],
      [
        "assistant",
        [
          "reasoning:Run the tests first.",
          "text:I'll run the tests.",
          "tool:run_command:output-available:1 failed:run tests",
          "tool:view_file:output-error:file not found:/work/repo/missing.ts",
          "edit:/work/repo/src/sum.ts:+1-1",
          "text:Fixed.",
          "text:quota exceeded",
          "notice:unsupported:an agy BROWSER_ACTION step",
        ],
      ],
    ])
    assert.lengthOf(await validated(messages), messages.length)
  })

  it("a summary keeps a part's ref and size but not its reasoning text, tool output or error text", () => {
    const call = T.toolCall({ ref: "k:9", toolCallId: "t", toolName: "Bash", title: "ls", input: { command: "ls" } })
    const done = T.toolResult(call, { output: "a\nb" })

    assert.deepStrictEqual(T.summary(done), {
      type: "dynamic-tool",
      toolName: "Bash",
      toolCallId: "t",
      input: { command: "ls" },
      state: "output-available",
      output: null,
      callProviderMetadata: { vibest: { ref: "k:9", size: 19, title: "ls" } },
    })
    assert.deepInclude(T.summary(T.toolResult(call, { error: "permission denied: /etc/secret" })), {
      state: "output-error",
      errorText: "failed",
    })
    assert.deepStrictEqual(T.summary(T.reasoning("k:1", "why")), {
      type: "reasoning",
      text: "",
      providerMetadata: { vibest: { ref: "k:1", size: 3 } },
    })
    assert.isDefined(assignable)
    assert.isDefined(assignableToAny)
  })

  it("a summary of a pending edit keeps its name, path and status but not the text it replaces", () => {
    const pending = (messages: ReadonlyArray<T.Message>) =>
      messages
        .flatMap((m) => m.parts.map(T.summary))
        .filter((p) => p.type === "dynamic-tool")
        .at(-1)

    const claude = pending(claudeTranscript(fixture("claude-transcript.jsonl").lines.slice(0, 8)))
    const agy = pending(agyTranscript(fixture("agy-transcript.jsonl").lines.slice(0, 6)))

    assert.deepInclude(claude, { toolName: "Edit", state: "input-available", input: { path: "/work/repo/src/sum.ts" } })
    assert.deepInclude(agy, {
      toolName: "replace_file_content",
      state: "input-available",
      input: { path: "/work/repo/src/sum.ts" },
    })
  })

  it("a summary keeps the shell command of Claude's Bash and agy's run_command, even when the title is a description", () => {
    const record = (i: number, value: Schema.Json) => ({ ref: `k:${i}`, text: JSON.stringify(value) })
    const command = 'vibest run --title "Review" -- check it'

    const claude = claudeTranscript([
      record(0, {
        type: "assistant",
        uuid: "a",
        message: {
          content: [{ type: "tool_use", id: "t", name: "Bash", input: { command, description: "Start reviewer" } }],
        },
      }),
    ])

    const agy = agyTranscript([
      record(0, {
        type: "PLANNER_RESPONSE",
        status: "DONE",
        tool_calls: [{ name: "run_command", args: { CommandLine: command, toolSummary: "Start reviewer" } }],
      }),
    ])

    for (const messages of [claude, agy]) {
      const part = messages[0]!.parts.map(T.summary)[0]!

      assert.deepInclude(part, { type: "dynamic-tool", input: { command } })
      assert.strictEqual(part.type === "dynamic-tool" && part.callProviderMetadata.vibest.title, "Start reviewer")
    }
  })
})
