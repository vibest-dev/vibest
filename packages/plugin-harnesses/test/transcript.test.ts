import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import { Transcript as T } from "@vibest/schema/transcript"
import { type UIMessage, validateUIMessages } from "ai"
import { Schema } from "effect"

import { agyTranscript } from "../src/agy-transcript.ts"
import { claudeTranscript } from "../src/claude-transcript.ts"
import { piTranscript } from "../src/pi-transcript.ts"
import { linesOf } from "../src/transcript-file.ts"
import { conversation } from "./shown.ts"

const fixture = (name: string) =>
  linesOf(new Uint8Array(fs.readFileSync(new URL(`fixtures/${name}`, import.meta.url))), "key")

const standard = <S extends Schema.Codec<unknown, unknown>>(schema: S) =>
  Schema.toStandardJSONSchemaV1(Schema.toStandardSchemaV1(schema))

const validated = (messages: ReadonlyArray<T.Message>) =>
  validateUIMessages<UIMessage<T.Metadata, T.DataParts, never>>({
    messages,
    metadataSchema: standard(T.Metadata),
    dataSchemas: {
      "vibest-edit": standard(T.Edit),
      "vibest-todos": standard(T.Todos),
      "vibest-session": standard(T.Launch),
      "vibest-notice": standard(T.Notice),
      "vibest-background": standard(T.Background),
    },
  })

const patch = (path: string, ...lines: ReadonlyArray<string>) => [`--- ${path}`, `+++ ${path}`, ...lines].join("\n")

const SUM_PATCH = patch(
  "/work/repo/src/sum.ts",
  "@@ -1,3 +1,3 @@",
  " export const sum = (a, b) => {",
  "-  return a - b",
  "+  return a + b",
  " }",
)

const README_PATCH = patch(
  "/work/repo/README.md",
  "@@ -1,2 +1,3 @@",
  " # sum",
  "-Adds two numbers.",
  "+Adds.",
  "+Two numbers.",
)

const assignable: UIMessage<T.Metadata, T.DataParts, never> = {} as T.Message
const assignableToAny: UIMessage = {} as T.Message

describe("transcript decoders", () => {
  it("Claude: the active branch after a rewind, a tool and its result as one part, an edit as its diff (Claude's own patch, else a line diff) with the lines it changed, compaction and unknown lines as notices", async () => {
    const lines = fixture("claude-transcript.jsonl")
    const messages = claudeTranscript(lines)

    assert.deepStrictEqual(conversation(messages), [
      ["user", ["text:Fix the failing test"]],
      [
        "assistant",
        [
          "reasoning:The sum looks wrong.",
          "text:I'll run the tests.",
          "tool:Bash:output-available:1 failed:pnpm test",
          `tool:Edit:output-available:${SUM_PATCH}:/work/repo/src/sum.ts`,
          "edit:/work/repo/src/sum.ts:+1-1",
          `tool:Write:output-available:${README_PATCH}:/work/repo/README.md`,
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
    const messages = agyTranscript(fixture("agy-transcript.jsonl"))

    assert.deepStrictEqual(conversation(messages), [
      ["user", ["text:Fix the failing test"]],
      [
        "assistant",
        [
          "reasoning:Run the tests first.",
          "text:I'll run the tests.",
          "tool:run_command:output-available:1 failed:pnpm test",
          "tool:view_file:output-error:file not found:/work/repo/missing.ts",
          `tool:replace_file_content:output-available:${SUM_PATCH}:/work/repo/src/sum.ts`,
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
    const call = T.toolCall({
      ref: "k:9",
      toolCallId: "t",
      toolName: "Bash",
      kind: "command",
      title: "ls",
      input: { command: "ls" },
    })

    const done = T.toolResult(call, { output: "a\nb" })

    assert.deepStrictEqual(T.summary(done), {
      type: "dynamic-tool",
      toolName: "Bash",
      toolCallId: "t",
      input: null,
      state: "output-available",
      output: null,
      callProviderMetadata: { vibest: { ref: "k:9", size: 19, title: "ls", kind: "command" } },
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

    const claude = pending(claudeTranscript(fixture("claude-transcript.jsonl").slice(0, 8)))
    const agy = pending(agyTranscript(fixture("agy-transcript.jsonl").slice(0, 6)))

    assert.deepInclude(claude, { toolName: "Edit", state: "input-available", input: { path: "/work/repo/src/sum.ts" } })
    assert.deepInclude(agy, {
      toolName: "replace_file_content",
      state: "input-available",
      input: { path: "/work/repo/src/sum.ts" },
    })
  })

  it("a vibest run whose output printed a session ack adds a session part after its tool part; --help and failed calls do not", async () => {
    const record = (i: number, value: Schema.Json) => ({ ref: `k:${i}`, text: JSON.stringify(value) })
    const ack = { sessionId: "ses_1", environmentId: null }

    const bash = (i: number, command: string, content: string, isError = false) => [
      record(2 * i, {
        type: "assistant",
        uuid: `a${i}`,
        parentUuid: i === 0 ? null : `u${i - 1}`,
        message: {
          content: [{ type: "tool_use", id: `t${i}`, name: "Bash", input: { command, description: "Start" } }],
        },
      }),
      record(2 * i + 1, {
        type: "user",
        uuid: `u${i}`,
        parentUuid: `a${i}`,
        message: { content: [{ type: "tool_result", tool_use_id: `t${i}`, content, is_error: isError }] },
      }),
    ]

    const claude = claudeTranscript([
      ...bash(0, "vibest run --title 'Review it' -- explain vibest run --help", JSON.stringify(ack)),
      ...bash(1, "vibest run --help", "Start a session on a task"),
      ...bash(2, 'vibest run --title "Refused" -- x', JSON.stringify(ack), true),
    ])

    const agy = agyTranscript([
      record(0, {
        type: "PLANNER_RESPONSE",
        status: "DONE",
        tool_calls: [
          { name: "run_command", args: { CommandLine: 'vibest run --title "Agy" -- go', toolSummary: "Start" } },
        ],
      }),
      record(1, {
        type: "GENERIC",
        status: "DONE",
        content: `started\n${JSON.stringify({ sessionId: "ses_2", environmentId: "env_2" })}\n`,
      }),
    ])

    const kinds = (messages: ReadonlyArray<T.Message>) => messages.flatMap((m) => m.parts.map((p) => p.type))

    const launches = (messages: ReadonlyArray<T.Message>) =>
      messages.flatMap((m) => m.parts).flatMap((p) => (p.type === "data-vibest-session" ? [p.data] : []))

    assert.deepStrictEqual(kinds(claude), ["dynamic-tool", "data-vibest-session", "dynamic-tool", "dynamic-tool"])
    assert.deepStrictEqual(launches(claude), [
      { toolCallId: "t0", sessionId: "ses_1", environmentId: null, title: "Review it" },
    ])
    assert.deepStrictEqual(kinds(agy), ["dynamic-tool", "data-vibest-session"])
    assert.deepStrictEqual(launches(agy), [
      { toolCallId: "k:0.0", sessionId: "ses_2", environmentId: "env_2", title: "Agy" },
    ])
    assert.lengthOf(await validated([...claude, ...agy]), claude.length + agy.length)
  })

  it("Claude: a command the person ran, a slash command without its output, a picture, a failed command with its exit code and times, and the task list as it stands after each change", async () => {
    let parent: string | null = null

    const record = (second: number, type: string, content: Schema.Json, toolUseResult?: Schema.Json) => {
      const uuid = `r${second}`
      const timestamp = `2026-12-23T10:00:${String(second).padStart(2, "0")}.000Z`

      const text = JSON.stringify({ uuid, parentUuid: parent, type, timestamp, message: { content }, toolUseResult })
      parent = uuid

      return { ref: `k:${second}`, text }
    }

    const call = (second: number, id: string, name: string, input: Schema.Json) =>
      record(second, "assistant", [{ type: "tool_use", id, name, input }])

    const result = (second: number, id: string, content: string, detail?: Schema.Json, isError = false) =>
      record(second, "user", [{ type: "tool_result", tool_use_id: id, content, is_error: isError }], detail)

    const messages = claudeTranscript([
      record(1, "user", "<bash-input>git status</bash-input>"),
      record(2, "user", "<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>"),
      record(3, "user", "<command-name>/model</command-name>\n<command-args>opus</command-args>"),
      record(4, "user", "<local-command-stdout>Set model to opus</local-command-stdout>"),
      record(5, "user", [
        { type: "image", source: { type: "base64", media_type: "image/png", data: "aGk=" } },
        { type: "text", text: "What is this?" },
      ]),
      call(6, "t1", "Bash", { command: "pnpm test\necho done", description: "Run the tests" }),
      result(9, "t1", "Exit code 2\n1 failed", undefined, true),
      call(10, "t2", "TaskCreate", { subject: "Fix the sum" }),
      result(11, "t2", "Task #1 created", { task: { id: "1", subject: "Fix the sum" } }),
      call(12, "t3", "TaskUpdate", { taskId: "1", status: "completed" }),
      result(13, "t3", "Updated task #1", { success: true, taskId: "1" }),
      record(14, "user", "And the docs"),
      call(15, "t4", "TaskUpdate", { taskId: "1", subject: "Fix both sums" }),
      result(16, "t4", "Updated task #1", { success: true, taskId: "1" }),
      call(17, "t5", "TaskList", {}),
      result(18, "t5", "#2 Write the docs", {
        tasks: [{ id: "2", subject: "Write the docs", status: "in_progress" }],
      }),
    ])

    assert.deepStrictEqual(conversation(messages), [
      ["user", ["text:!git status", "tool:Bash:output-available:clean:git status"]],
      ["user", ["text:/model opus"]],
      ["user", ["file:image/png:data:image/png;base64,aGk=", "text:What is this?"]],
      [
        "assistant",
        [
          "tool:Bash:output-error:1 failed:pnpm test",
          "tool:TaskCreate:output-available:Task #1 created:Fix the sum",
          "todos:pending=Fix the sum",
          "tool:TaskUpdate:output-available:Updated task #1:",
          "todos:completed=Fix the sum",
        ],
      ],
      ["user", ["text:And the docs"]],
      [
        "assistant",
        [
          "tool:TaskUpdate:output-available:Updated task #1:Fix both sums",
          "todos:completed=Fix both sums",
          "tool:TaskList:output-available:#2 Write the docs:",
          "todos:in_progress=Write the docs",
        ],
      ],
    ])

    const [command] = messages[3]!.parts
    assert.deepInclude(command?.type === "dynamic-tool" ? command.callProviderMetadata.vibest : undefined, {
      kind: "command",
      startedAt: Date.parse("2026-12-23T10:00:06.000Z"),
      endedAt: Date.parse("2026-12-23T10:00:09.000Z"),
      exitCode: 2,
    })
    assert.lengthOf(await validated(messages), messages.length)
  })

  it("Claude: every call of a parallel batch gets its result, and a message sent while Claude works shows where it was read", () => {
    const record = (uuid: string, parentUuid: string | null, value: Schema.JsonObject) => ({
      ref: `k:${uuid}`,
      text: JSON.stringify({ uuid, parentUuid, ...value }),
    })

    const call = (id: string) => ({
      type: "assistant",
      message: { id: "msg_1", content: [{ type: "tool_use", id, name: "Read", input: { file_path: `/${id}` } }] },
    })

    const result = (id: string) => ({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: id, content: `text of ${id}` }] },
    })

    const queued = (prompt: string, commandMode: string) => ({
      type: "attachment",
      attachment: { type: "queued_command", prompt, commandMode },
    })

    const messages = claudeTranscript([
      record("p", null, { type: "user", message: { content: "Read both" } }),
      record("a", "p", call("a")),
      record("b", "a", call("b")),
      record("ra", "a", result("a")),
      record("rb", "b", result("b")),
      record("q", "rb", queued("And the third", "prompt")),
      record(
        "n",
        "q",
        queued("<task-notification>\n<summary>The build ended</summary>\n</task-notification>", "task-notification"),
      ),
      record("e", "n", { type: "assistant", message: { id: "msg_2", content: [{ type: "text", text: "Done." }] } }),
    ])

    assert.deepStrictEqual(conversation(messages), [
      ["user", ["text:Read both"]],
      ["assistant", ["tool:Read:output-available:text of a:/a", "tool:Read:output-available:text of b:/b"]],
      ["user", ["text:And the third"]],
      ["assistant", ["background:The build ended", "text:Done."]],
    ])
  })

  it("Pi: the active branch, tools with their results, an edit's lines, a command the person ran, a message from another agent and a compaction", async () => {
    const entry = (id: string, parentId: string | null, value: Schema.JsonObject) =>
      JSON.stringify({ id, parentId, timestamp: "2026-12-23T10:00:00.000Z", ...value })

    const said = (id: string, parentId: string | null, message: Schema.JsonObject) =>
      entry(id, parentId, { type: "message", message })

    const text = [
      JSON.stringify({ type: "session", version: 3, id: "s", timestamp: "2026-12-23T10:00:00.000Z", cwd: "/work" }),
      said("1", null, { role: "user", content: "Fix the failing test" }),
      said("2", "1", {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "Run it first." },
          { type: "text", text: "I'll run the tests." },
          { type: "toolCall", id: "t1", name: "bash", arguments: { command: "pnpm test" } },
          {
            type: "toolCall",
            id: "t2",
            name: "edit",
            arguments: { path: "src/sum.ts", edits: [{ oldText: "a", newText: "b" }] },
          },
        ],
      }),
      said("3", "2", {
        role: "toolResult",
        toolCallId: "t1",
        isError: true,
        content: [{ type: "text", text: "1 failed" }],
      }),
      said("4", "3", {
        role: "toolResult",
        toolCallId: "t2",
        isError: false,
        content: [{ type: "text", text: "Edited" }],
        details: { patch: "--- src/sum.ts\n+++ src/sum.ts\n@@ -1 +1,2 @@\n-a\n+b\n+c\n" },
      }),
      said("left", "4", { role: "user", content: "A question that was taken back" }),
      said("5", "4", { role: "bashExecution", command: "git status", output: "clean", exitCode: 0 }),
      entry("6", "5", { type: "custom_message", customType: "vibest", display: true, content: "Hello from an agent" }),
      entry("7", "6", { type: "compaction", summary: "…" }),
    ]

    const messages = piTranscript(linesOf(new TextEncoder().encode(`${text.join("\n")}\n`), "key"))

    assert.deepStrictEqual(conversation(messages), [
      ["user", ["text:Fix the failing test"]],
      [
        "assistant",
        [
          "reasoning:Run it first.",
          "text:I'll run the tests.",
          "tool:bash:output-error:1 failed:pnpm test",
          "tool:edit:output-available:--- src/sum.ts\n+++ src/sum.ts\n@@ -1 +1,2 @@\n-a\n+b\n+c:src/sum.ts",
          "edit:src/sum.ts:+2-1",
        ],
      ],
      ["user", ["text:!git status", "tool:bash:output-available:clean:git status"]],
      ["user", ["text:Hello from an agent"]],
      ["assistant", ["notice:compacted:The conversation was compacted"]],
    ])
    assert.lengthOf(await validated(messages), messages.length)
  })
})
