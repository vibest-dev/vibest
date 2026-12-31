import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import { fileInfo, textFiles } from "@vibest/core/fakes/files"
import { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { type UIMessage, validateUIMessages } from "ai"
import { ByteSize, Effect, FileSystem, Schema, Stream } from "effect"

import { agyReader } from "../src/agy-transcript.ts"
import { claudeTranscriptPath } from "../src/claude-transcript.ts"
import { linesOf } from "../src/transcript-file.ts"
import { TITLE_KEYS, transcriptBuilder } from "../src/transcript.ts"
import { agyMessages, claudeMessages, conversation, countsOf, piMessages, readFrom } from "./shown.ts"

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
      "vibest-session": standard(T.Launch),
      "vibest-notice": standard(T.Notice),
    },
  })

const assignable: UIMessage<T.Metadata, T.DataParts, never> = {} as T.Message
const assignableToAny: UIMessage = {} as T.Message

describe("transcript decoders", () => {
  it("Claude: the active branch after a rewind, a tool and its result as one part, an edit with the lines it changed (Claude's own patch, else a line diff), compaction and unknown lines as notices", async () => {
    const lines = fixture("claude-transcript.jsonl")
    const messages = claudeMessages(lines)

    assert.deepStrictEqual(conversation(messages), [
      ["user", ["text:Fix the failing test"]],
      [
        "assistant",
        [
          "reasoning:",
          "text:I'll run the tests.",
          "tool:Bash:output-available::Run the tests",
          "tool:Edit:output-available::/work/repo/src/sum.ts",
          "edit:/work/repo/src/sum.ts:+1-1",
          "tool:Write:output-available::/work/repo/README.md",
          "edit:/work/repo/README.md:+2-1",
          "tool:Read:output-error:failed:/work/repo/missing.ts",
          "text:Fixed.",
          "notice:unsupported:a Claude server_tool_use block",
        ],
      ],
      ["user", ["text:Run it again"]],
      ["assistant", ["text:Done again.", "notice:compacted:The conversation was compacted"]],
      ["user", ["text:After compaction"]],
      ["assistant", ["notice:unsupported:a Claude transcript line Vibest cannot read"]],
    ])

    const thinking = lines.find((line) => line.text.includes("The sum looks wrong."))!
    assert.strictEqual(messages[1]!.id, thinking.ref)
    assert.deepStrictEqual(messages[1]!.parts[0], T.reasoning(thinking.ref))
    assert.deepStrictEqual(messages[0]!.metadata, { harness: "claude", time: Date.parse("2026-12-19T10:00:00.000Z") })
    assert.lengthOf(await validated(messages), messages.length)
    assert.lengthOf(await validated(messages.map((m) => ({ ...m, parts: m.parts.map(T.summary) }))), messages.length)
  })

  it("Claude: the transcript is under ~/.claude, or under the config folder the user chose", () => {
    const source = { userHome: "/home/u", directory: "/work/my.repo", harnessSessionId: "c0ffee" }

    assert.strictEqual(claudeTranscriptPath(source), "/home/u/.claude/projects/-work-my-repo/c0ffee.jsonl")
    assert.strictEqual(
      claudeTranscriptPath({ ...source, configDir: "/home/u/claude-work" }),
      "/home/u/claude-work/projects/-work-my-repo/c0ffee.jsonl",
    )
  })

  it("agy: tool calls pair with the steps after them in order, an edit tool becomes an edit, an error of the provider is no message, unknown steps show", async () => {
    const messages = agyMessages(fixture("agy-transcript.jsonl"))

    assert.deepStrictEqual(conversation(messages), [
      ["user", ["text:Fix the failing test"]],
      [
        "assistant",
        [
          "reasoning:",
          "text:I'll run the tests.",
          "tool:run_command:output-available::run tests",
          "tool:view_file:output-error:failed:/work/repo/missing.ts",
          "tool:replace_file_content:output-available::/work/repo/src/sum.ts",
          "edit:/work/repo/src/sum.ts:+1-1",
          "text:Fixed.",
          "notice:unsupported:an agy BROWSER_ACTION step",
        ],
      ],
    ])
    assert.lengthOf(await validated(messages), messages.length)
  })

  it("agy: arguments written as JSON, several edits in one call, a command that ended in the background, one that was stopped, and to-dos", () => {
    const record = (step_index: number, type: string, value: Schema.JsonObject) => ({
      ref: `k:${step_index}`,
      text: JSON.stringify({ step_index, type, created_at: "2026-12-25T10:00:00Z", ...value }),
    })

    const call = (name: string, args: Readonly<Record<string, Schema.Json>>) => ({
      tool_calls: [
        { name, args: Object.fromEntries(Object.entries(args).map(([key, value]) => [key, JSON.stringify(value)])) },
      ],
    })

    const times = "Created At: 2026-12-25T10:00:00Z\n"

    const steps = [
      { status: "done", title: "Read" },
      { status: "in_progress", title: "Change" },
      { status: "pending", title: "Tell" },
    ]

    const task =
      'Task id "c1/task-3" finished with result:\nDuration: 15s\nCommand exited with code 1.\n\nCommand output:\nno\r\n'

    const messages = agyMessages([
      record(0, "PLANNER_RESPONSE", call("edit_file", { Path: "a.ts", Edits: [{ Target: "a", Replacement: "b\nc" }] })),
      record(1, "GENERIC", { status: "DONE", content: `${times}Made 1 replacement` }),
      record(2, "PLANNER_RESPONSE", call("run_command", { CommandLine: "sleep 15", toolSummary: "Wait" })),
      record(3, "GENERIC", { status: "RUNNING", content: `${times}Tool is running as a background task` }),
      record(4, "SYSTEM_MESSAGE", { content: `timestamp=2026-12-25T10:00:15Z content=${task}\nLog: file:///x` }),
      record(5, "PLANNER_RESPONSE", call("run_command", { CommandLine: "sleep 120", toolSummary: "Watch" })),
      record(6, "GENERIC", { status: "CANCELED", content: `${times}Step was canceled` }),
      record(7, "PLANNER_RESPONSE", call("update_steps", { steps })),
      record(8, "GENERIC", { status: "DONE", content: `${times}OK` }),
      record(
        9,
        "PLANNER_RESPONSE",
        call("ask_question", { questions: [{ question: "Which wait?" }, { question: "Tell the shop?" }] }),
      ),
      record(10, "GENERIC", {
        status: "DONE",
        content: `${times}Q1: Which wait?\nA1: 10 seconds\nQ2: Tell the shop?\nA2: User Skipped`,
      }),
    ])

    assert.deepStrictEqual(conversation(messages), [
      [
        "assistant",
        [
          "tool:edit_file:output-available::a.ts",
          "edit:a.ts:+2-1",
          "tool:run_command:output-error:failed:Wait",
          "tool:run_command:output-error:failed:Watch",
          "tool:update_steps:output-available::To-dos · Change · 2 of 3",
          'tool:ask_question:output-available:{"answers":["10 seconds",null]}:Question',
        ],
      ],
    ])
  })

  it("to-dos: the title names the current one and its place in the list while one is open", () => {
    const transcript = transcriptBuilder({ harness: "claude", kinds: {}, titleKeys: TITLE_KEYS, editsOf: () => [] })
    const long = "Ask the warehouse for the stock of every plant in the cart at once"

    const lists = [
      [
        { content: "Read", status: "completed" },
        { content: "Ask", status: "cancelled" },
        { content: long, status: "pending" },
        { content: "Tell", status: "pending" },
      ],
      [
        { content: "Read", status: "completed" },
        { content: "Ask", status: "cancelled" },
      ],
    ]

    lists.forEach((todos, n) => {
      const toolCallId = `t${n}`
      transcript.call(toolCallId, undefined, { ref: toolCallId, toolCallId, toolName: "TodoWrite", input: { todos } })
      transcript.resolve(toolCallId, { at: undefined, output: () => "Todos have been modified successfully" })
    })
    const input = { todos: lists[1]!, merge: true }
    transcript.call("t2", undefined, { ref: "t2", toolCallId: "t2", toolName: "TodoWrite", input })

    assert.deepStrictEqual(conversation(transcript.messages), [
      [
        "assistant",
        [
          `tool:TodoWrite:output-available::To-dos · ${long.slice(0, 59)}… · 3 of 4`,
          "tool:TodoWrite:output-available::To-dos",
          "tool:TodoWrite:input-available::To-dos",
        ],
      ],
    ])
  })

  it.effect(
    "agy: a picture a tool read is the file its record names, read only when asked for; a missing one is left out",
    () =>
      Effect.gen(function* () {
        const line = (value: Schema.JsonObject) => `${JSON.stringify(value)}\n`
        const media = [{ mime_type: "image/png", uri: "/brain/logo.png" }]

        const written = [
          line({ type: "PLANNER_RESPONSE", tool_calls: [{ name: "read_file", args: { Path: '"/w/logo.png"' } }] }),
          line({ type: "GENERIC", status: "DONE", content: "Showing binary file", media }),
        ].join("")

        const files = { stream: () => Stream.make(new TextEncoder().encode(written)) }
        const picture = { stat: () => Effect.succeed({ ...fileInfo(0), size: ByteSize.bytes(2) }) }
        const step = "tool:read_file:output-available::/w/logo.png"
        const read = (fs: FileSystem.FileSystem) => readFrom(agyReader(fs), "/t.jsonl", "k", 0)

        const messages = yield* read(FileSystem.makeNoop({ ...files, ...picture }))
        assert.deepStrictEqual(conversation(messages), [["assistant", [step, "file:image/png:/brain/logo.png"]]])
        assert.deepInclude(messages[0]!.parts[1], { providerMetadata: { vibest: { ref: "k:0.0.file0", size: 2 } } })
        assert.deepStrictEqual(conversation(yield* read(FileSystem.makeNoop(files))), [["assistant", [step]]])
      }),
  )

  it.effect("agy: the record with whole texts is read when there is one, its arguments as they are", () =>
    Effect.gen(function* () {
      const logs = "/home/u/.gemini/antigravity-cli/brain/c1/.system_generated/logs"
      const source = { userHome: "/home/u", directory: "/w", harnessSessionId: "c1" }

      const wrote = (args: Schema.JsonObject) =>
        [
          { type: "PLANNER_RESPONSE", tool_calls: [{ name: "write_file", args }] },
          { type: "GENERIC", status: "DONE" },
        ]
          .map((step) => `${JSON.stringify(step)}\n`)
          .join("")

      const files = new Map([
        [`${logs}/transcript.jsonl`, wrote({ Path: '"a.json"', Content: '"{\\"port\\":1}"', Overwrite: "false" })],
      ])

      const reader = agyReader(textFiles((path) => files.get(path)))

      const written = Effect.gen(function* () {
        const file = (yield* reader.file(source))!

        return { file, shown: conversation(yield* readFrom(reader, file, "k", 0)) }
      })

      const shown: Array<["assistant", Array<string>]> = [
        ["assistant", ["tool:write_file:output-available::a.json", "edit:a.json:+1-0"]],
      ]

      assert.deepStrictEqual(yield* written, { file: `${logs}/transcript.jsonl`, shown })
      files.set(`${logs}/transcript_full.jsonl`, wrote({ Path: "a.json", Content: '{"port":1}', Overwrite: false }))
      assert.deepStrictEqual(yield* written, { file: `${logs}/transcript_full.jsonl`, shown })
    }),
  )

  it("a step has its name, title, times and exit code but not its input and output; a plan keeps its own, which a page leaves out", () => {
    const transcript = transcriptBuilder({
      harness: "claude",
      kinds: { Bash: "command" },
      titleKeys: TITLE_KEYS,
      editsOf: () => [],
    })

    const ran = (
      ref: string,
      toolName: string,
      input: Schema.Json,
      output: string,
      exitCode = 0,
      detail?: Schema.Json,
    ) => {
      transcript.call(ref, 1000, { ref, toolCallId: ref, toolName, input })
      transcript.resolve(ref, { at: 2000, output: () => output, exitCode, detail })
    }

    ran("k:1", "Bash", { command: "cat /etc/secret" }, "permission denied", 1)
    ran("k:2", "ExitPlanMode", { plan: "# Do it" }, "Approved", 0, { plan: "# Do it" })
    const [step, plan] = transcript.messages[0]!.parts

    assert.deepStrictEqual(step, {
      type: "dynamic-tool",
      toolName: "Bash",
      toolCallId: "k:1",
      input: null,
      state: "output-error",
      errorText: "failed",
      callProviderMetadata: {
        vibest: {
          ref: "k:1",
          size: 0,
          title: "cat /etc/secret",
          kind: "command",
          startedAt: 1000,
          endedAt: 2000,
          exitCode: 1,
        },
      },
    })
    assert.deepInclude(plan, { input: { plan: "# Do it" }, output: { plan: "# Do it" } })
    assert.deepInclude(plan?.type === "dynamic-tool" ? plan.callProviderMetadata.vibest : undefined, { size: 36 })
    assert.deepInclude(T.summary(plan!), { input: null, output: null })
    assert.isDefined(assignable)
    assert.isDefined(assignableToAny)
  })

  it("a new file, a rewritten one and an edit in one turn have the lines the record knows; a rewritten file whose old text it does not hold has none", () => {
    const lines = (records: ReadonlyArray<Schema.JsonObject>) =>
      records.map((value, n) => ({
        ref: `k:${n}`,
        text: JSON.stringify({ uuid: `r${n}`, parentUuid: n === 0 ? null : `r${n - 1}`, ...value }),
      }))

    const linked = (records: ReadonlyArray<Schema.JsonObject>) =>
      lines(records.map((value, n) => ({ id: `r${n}`, parentId: n === 0 ? null : `r${n - 1}`, ...value })))

    const editsOf = (messages: ReadonlyArray<T.Message>) =>
      messages
        .flatMap(({ parts }) => parts)
        .flatMap((part) => (part.type === "data-vibest-edit" ? [`${part.data.path} ${countsOf(part.data)}`] : []))

    const claude = (id: string, name: string, input: Schema.JsonObject, toolUseResult: Schema.Json) => [
      { type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } },
      { type: "user", toolUseResult, message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } },
    ]

    const replaced = [{ lines: [" a", "-b", "-c", "+B", "+C", " d"] }]

    assert.deepStrictEqual(
      editsOf(
        claudeMessages(
          lines([
            ...claude("t1", "Write", { file_path: "new", content: "a\nb\n" }, { type: "create", structuredPatch: [] }),
            ...claude("t2", "Write", { file_path: "old" }, { type: "update", structuredPatch: replaced }),
            ...claude("t3", "Write", { file_path: "unknown", content: "a\n" }, "ok"),
            ...claude("t4", "Edit", { file_path: "edited", old_string: "a", new_string: "b" }, "ok"),
          ]),
        ),
      ),
      ["new +2-0", "old +2-2", "unknown ", "edited +1-1"],
    )

    const pi = (id: string, name: string, args: Schema.JsonObject, details?: Schema.Json) => [
      { type: "message", message: { role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }] } },
      { type: "message", message: { role: "toolResult", toolCallId: id, content: "ok", ...(details && { details }) } },
    ]

    assert.deepStrictEqual(
      editsOf(
        piMessages(
          linked([
            ...pi("t1", "write", { path: "new", content: "a\nb\n" }),
            ...pi("t2", "write", { path: "old", content: "a\nB\nC\nd\n" }),
            ...pi("t3", "edit", { path: "edited" }, { patch: "@@ -1 +1 @@\n-a\n+b\n" }),
          ]),
        ),
      ),
      ["new ", "old ", "edited +1-1"],
    )

    const agy = (name: string, args: Schema.JsonObject) => [
      { type: "PLANNER_RESPONSE", tool_calls: [{ name, args }] },
      { type: "GENERIC", status: "DONE", content: "Created file." },
    ]

    const messages = agyMessages(
      lines([
        ...agy("write_file", { Path: "new", Content: "a\nb\n", Overwrite: false }),
        ...agy("write_file", { Path: "old", Content: "a\nB\nC\nd\n", Overwrite: true }),
        ...agy("edit_file", { Path: "edited", Target: "a", Replacement: "b" }),
      ]),
      true,
      true,
    )

    assert.deepStrictEqual(editsOf(messages), ["new +2-0", "old ", "edited +1-1"])
  })

  it("Pi: an error of the provider is no message, neither one it tried again nor the last one, whose text the end of the turn has", () => {
    const entry = (n: number, message: Schema.JsonObject) => ({
      ref: `k:${n}`,
      text: JSON.stringify({ type: "message", id: `r${n}`, parentId: n === 0 ? null : `r${n - 1}`, message }),
    })

    const error = { role: "assistant", content: [], stopReason: "error", errorMessage: '429: {"message":"The limit"}' }

    const messages = piMessages([
      entry(0, { role: "user", content: "Fix the failing test" }),
      entry(1, error),
      entry(2, { role: "assistant", content: [{ type: "text", text: "I'll run the tests." }] }),
      entry(3, error),
      entry(4, error),
    ])

    assert.deepStrictEqual(conversation(messages), [
      ["user", ["text:Fix the failing test"]],
      ["assistant", ["text:I'll run the tests."]],
    ])
  })

  it("Pi: a skill the person asked for shows as it was typed, without the skill's text", () => {
    const skill =
      '<skill name="note" location="/home/u/.pi/agent/skills/note/SKILL.md">\nReferences are relative to /home/u.\n\nWrite one line.\n</skill>'

    const typed = [skill, `${skill}\n\nfor me`].map((content, n) => ({
      ref: `k:${n}`,
      text: JSON.stringify({ type: "message", id: `r${n}`, message: { role: "user", content } }),
    }))

    assert.deepStrictEqual(
      typed.flatMap((line) => conversation(piMessages([line]))),
      [
        ["user", ["text:/skill:note"]],
        ["user", ["text:/skill:note for me"]],
      ],
    )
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

    const claude = claudeMessages([
      ...bash(0, "vibest run --title 'Review it' -- explain vibest run --help", JSON.stringify(ack)),
      ...bash(1, "vibest run --help", "Start a session on a task"),
      ...bash(2, 'vibest run --title "Refused" -- x', JSON.stringify(ack), true),
      ...bash(
        3,
        "vibest run --harness pi --title Menu -- check it",
        JSON.stringify({ sessionId: "ses_3", environmentId: null }),
      ),
    ])

    const agy = agyMessages([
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

    assert.deepStrictEqual(kinds(claude), [
      "dynamic-tool",
      "data-vibest-session",
      "dynamic-tool",
      "dynamic-tool",
      "dynamic-tool",
      "data-vibest-session",
    ])
    assert.deepStrictEqual(launches(claude), [
      { sessionId: "ses_1", environmentId: null, title: "Review it" },
      { sessionId: "ses_3", environmentId: null, title: "Menu" },
    ])
    assert.deepStrictEqual(kinds(agy), ["dynamic-tool", "data-vibest-session"])
    assert.deepStrictEqual(launches(agy), [{ sessionId: "ses_2", environmentId: "env_2", title: "Agy" }])
    assert.lengthOf(await validated([...claude, ...agy]), claude.length + agy.length)
  })

  it("Claude: a command the person ran, a slash command without its output, a failed command with its exit code and times, and a turn the person stopped", async () => {
    let parent: string | null = null

    const record = (second: number, type: string, content: Schema.Json) => {
      const uuid = `r${second}`
      const timestamp = `2026-12-23T10:00:${String(second).padStart(2, "0")}.000Z`

      const text = JSON.stringify({ uuid, parentUuid: parent, type, timestamp, message: { content } })
      parent = uuid

      return { ref: `k:${second}`, text }
    }

    const call = (second: number, id: string, name: string, input: Schema.Json) =>
      record(second, "assistant", [{ type: "tool_use", id, name, input }])

    const failed = (second: number, id: string, content: string) =>
      record(second, "user", [{ type: "tool_result", tool_use_id: id, content, is_error: true }])

    const messages = claudeMessages([
      record(1, "user", "<bash-input>git status</bash-input>"),
      record(2, "user", "<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>"),
      record(3, "user", "<command-name>/review</command-name>\n<command-args>12</command-args>"),
      record(4, "user", "<local-command-stdout>Reviewing</local-command-stdout>"),
      ...["/compact", "/model", "/effort"].map((name, n) =>
        record(20 + n, "user", `<command-name>${name}</command-name>\n<command-args></command-args>`),
      ),
      record(5, "user", "Run the tests"),
      call(6, "t1", "Bash", { command: "pnpm test\necho done", description: "Run the tests" }),
      failed(9, "t1", "Exit code 2\n1 failed"),
      record(10, "user", [{ type: "text", text: "[Request interrupted by user]" }]),
      call(11, "t2", "Grep", { path: "src", pattern: "inStock" }),
    ])

    assert.deepStrictEqual(conversation(messages), [
      ["user", ["text:!git status", "tool:Bash:output-available::git status"]],
      ["user", ["text:/review 12"]],
      ["user", ["text:Run the tests"]],
      ["assistant", ["tool:Bash:output-error:failed:Run the tests", "tool:Grep:input-available::inStock"]],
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

  it("Claude: a refused tool call is output-denied with or without the user's words, while an interrupted or failed call stays output-error", async () => {
    let parent: string | null = null

    const record = (second: number, type: string, content: Schema.Json, extra: Schema.JsonObject = {}) => {
      const uuid = `d${second}`
      const timestamp = `2026-12-31T12:00:${String(second).padStart(2, "0")}.000Z`
      const text = JSON.stringify({ uuid, parentUuid: parent, type, timestamp, message: { content }, ...extra })
      parent = uuid

      return { ref: `k:${second}`, text }
    }

    const call = (second: number, id: string, command: string, description: string) =>
      record(second, "assistant", [{ type: "tool_use", id, name: "Bash", input: { command, description } }])

    const result = (second: number, id: string, content: string, extra: Schema.JsonObject = {}) =>
      record(second, "user", [{ type: "tool_result", tool_use_id: id, content, is_error: true }], extra)

    const REJECTED_BARE =
      "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed."

    const REJECTED_WORDS =
      "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\nUse dist instead."

    const INTERRUPTED_DURING = `${REJECTED_BARE} Correction to the text above: this call was stopped while running, not refused before it ran.`

    const lines = [
      record(1, "user", "Set up the build"),
      call(2, "t1", "mkdir build", "Make the build folder"),
      result(3, "t1", "Skip build folder for now.", {
        toolUseResult: "Error: Skip build folder for now.",
        toolDenialKind: "permission-rule",
        permissionDecision: {
          decision: "reject",
          reasonType: "hook",
          reasonCode: "hook:PermissionRequest",
        },
      }),
      call(4, "t2", "mkdir auto", "Make the auto folder"),
      result(5, "t2", Harness.NOBODY_HERE, {
        toolUseResult: `Error: ${Harness.NOBODY_HERE}`,
        toolDenialKind: "permission-rule",
        permissionDecision: {
          decision: "reject",
          reasonType: "hook",
          reasonCode: "hook:PermissionRequest",
        },
      }),
      call(6, "t3", "mkdir cache", "Make the cache folder"),
      result(7, "t3", "Permission denied by hook", {
        toolUseResult: "Error: Permission denied by hook",
        toolDenialKind: "permission-rule",
        permissionDecision: {
          decision: "reject",
          reasonType: "hook",
          reasonCode: "hook:PermissionRequest",
          hookFraming: { standIn: "Permission denied by hook" },
        },
      }),
      call(8, "t4", "mkdir tmp", "Make the temp folder"),
      result(9, "t4", REJECTED_BARE, {
        toolUseResult: "User rejected tool use",
        toolDenialKind: "user-rejected",
        toolDenialBeforeRun: true,
      }),
      call(10, "t5", "mkdir out", "Make the out folder"),
      result(11, "t5", REJECTED_WORDS, {
        toolUseResult: `Error: ${REJECTED_WORDS}`,
        toolDenialKind: "user-rejected",
        userFeedback: "Use dist instead.",
        permissionDecision: { decision: "reject" },
      }),
      call(12, "t6", "sleep 30", "Wait thirty seconds"),
      result(13, "t6", INTERRUPTED_DURING, {
        toolUseResult: "User rejected tool use",
        toolDenialKind: "user-rejected",
        toolCallEnded: "stopped_during_run",
      }),
      call(14, "t7", "echo oops; exit 1", "Fail with exit 1"),
      result(15, "t7", "Exit code 1\noops", {
        toolUseResult: "Error: Exit code 1\noops",
        permissionDecision: { decision: "accept" },
      }),
    ]

    const whole = claudeMessages(lines, true)
    const listed = claudeMessages(lines, false).map((m) => ({ ...m, parts: m.parts.map(T.summary) }))

    assert.deepStrictEqual(
      whole.map((m) => ({ ...m, parts: m.parts.map(T.summary) })),
      listed,
    )
    assert.deepStrictEqual(conversation(whole), [
      ["user", ["text:Set up the build"]],
      [
        "assistant",
        [
          "tool:Bash:output-denied:Skip build folder for now.:Make the build folder",
          "tool:Bash:output-denied::Make the auto folder",
          "tool:Bash:output-denied::Make the cache folder",
          "tool:Bash:output-denied::Make the temp folder",
          "tool:Bash:output-denied:Use dist instead.:Make the out folder",
          "tool:Bash:output-error:failed:Wait thirty seconds",
          "tool:Bash:output-error:failed:Fail with exit 1",
        ],
      ],
    ])
    assert.deepStrictEqual(whole[1]!.parts[0], {
      type: "dynamic-tool",
      toolName: "Bash",
      toolCallId: "t1",
      input: null,
      state: "output-denied",
      approval: { id: "t1", approved: false, reason: "Skip build folder for now." },
      callProviderMetadata: {
        vibest: {
          ref: "k:2",
          size: 0,
          title: "Make the build folder",
          kind: "command",
          startedAt: Date.parse("2026-12-31T12:00:02.000Z"),
          endedAt: Date.parse("2026-12-31T12:00:03.000Z"),
        },
      },
    })
    assert.deepStrictEqual(
      whole[1]!.parts[1]?.type === "dynamic-tool" &&
        whole[1]!.parts[1].state === "output-denied" &&
        whole[1]!.parts[1].approval,
      {
        id: "t2",
        approved: false,
      },
    )
    assert.deepStrictEqual(
      whole[1]!.parts[2]?.type === "dynamic-tool" &&
        whole[1]!.parts[2].state === "output-denied" &&
        whole[1]!.parts[2].approval,
      {
        id: "t3",
        approved: false,
      },
    )
    assert.lengthOf(await validated(whole), whole.length)
  })

  it("Claude: a real conversation shows its steps, the messages vibest brought in, work that ended behind it, a command the person ran and a turn they stopped", async () => {
    const messages = claudeMessages(fixture("claude-session.jsonl")).map((m) => ({
      ...m,
      parts: m.parts.map(T.summary),
    }))

    const task = [
      "<vibest-agent-message>",
      "<session-id>ses_d533c91fdffeXE6s0crvCjxAdE</session-id>",
      "<message>",
      "TASK-ONE Do the work.",
      "",
      "In small steps.",
      "</message>",
      "</vibest-agent-message>",
    ].join("\n")

    const fromAgent = "Message from @Coordinator · Vibest/shop (ses_d533c91fdffeXE6s0crvCjxAdE)"
    const answer = (nth: number): ["assistant", Array<string>] => ["assistant", [`text:done ${nth}\nstatus: completed`]]

    assert.deepStrictEqual(conversation(messages), [
      ["user", [`text:${task}`]],
      [
        "assistant",
        [
          "tool:Bash:output-available::Say hello",
          "tool:Bash:output-error:failed:Fail",
          "tool:Write:output-available::/work/repo/notes.md",
          "edit:/work/repo/notes.md:+3-0",
          "tool:Read:output-available::/work/repo/notes.md",
          "tool:Bash:output-available::List",
          "tool:Read:output-error:failed:/work/repo/notes.md.none",
          "tool:Edit:output-available::/work/repo/notes.md",
          "edit:/work/repo/notes.md:+2-1",
          "tool:Bash:output-available::Wait",
        ],
      ],
      ["user", ["text:Message from User\nSTEER-PERSON first line…"]],
      ["assistant", ["tool:Agent:output-available::Look around", "tool:Bash:output-available::Work behind"]],
      [
        "assistant",
        ['tool:Background task:output-available::Agent "Look around" finished', "text:done 9\nstatus: completed"],
      ],
      ["user", [`text:${fromAgent}`]],
      answer(11),
      ["user", ["text:Message from User\nPLAIN-ONE…"]],
      answer(13),
      ["user", [`text:${fromAgent}`]],
      answer(15),
      [
        "assistant",
        [
          'tool:Background task:output-available::Background command "Work behind" completed (exit code 0)',
          "text:done 17\nstatus: completed",
        ],
      ],
      ["user", ["text:Typed by hand"]],
      answer(19),
      ["user", ["text:!echo typed-command", "tool:Bash:output-available::echo typed-command"]],
      answer(21),
      ["user", ["text:Message from User\nHOLD-ME"]],
      ["user", ["text:vibest: you have new messages [wwkiq3]"]],
    ])

    const waited = messages[1]!.parts.at(-1)
    assert.deepInclude(waited?.type === "dynamic-tool" ? waited.callProviderMetadata.vibest : undefined, {
      startedAt: Date.parse("2026-12-25T10:33:42.626Z"),
      endedAt: Date.parse("2026-12-25T10:33:47.664Z"),
    })
    assert.lengthOf(await validated(messages), messages.length)
  })

  it("Claude: a picture and a document in a message, and a picture a tool returned, are files whose content a page leaves out", async () => {
    const attached = (type: string, media_type: string, data: string) => ({
      type,
      source: { type: "base64", media_type, data },
    })

    const record = (uuid: string, parentUuid: string | null, type: string, content: Schema.Json) => ({
      ref: `k:${uuid}`,
      text: JSON.stringify({ uuid, parentUuid, type, message: { id: uuid, content } }),
    })

    const messages = claudeMessages([
      record("0", null, "user", [
        { type: "text", text: "Is this our logo?" },
        attached("image", "image/png", "aGk="),
        { ...attached("document", "application/pdf", "aGVsbG8="), title: "brand.pdf" },
      ]),
      record("1", "0", "assistant", [
        { type: "tool_use", id: "t1", name: "mcp__shop__latest_logo", input: {} },
        { type: "tool_use", id: "t2", name: "AskUserQuestion", input: { questions: [] } },
        { type: "tool_use", id: "t3", name: "Skill", input: { skill: "commit" } },
      ]),
      record("2", "1", "user", [
        { type: "tool_result", tool_use_id: "t1", content: [attached("image", "image/jpeg", "aGk=")] },
      ]),
    ])

    assert.deepStrictEqual(conversation(messages), [
      [
        "user",
        [
          "text:Is this our logo?",
          "file:image/png:data:image/png;base64,aGk=",
          "file:application/pdf:data:application/pdf;base64,aGVsbG8=",
        ],
      ],
      [
        "assistant",
        [
          "tool:mcp__shop__latest_logo:output-available::shop: latest logo",
          "file:image/jpeg:data:image/jpeg;base64,aGk=",
          "tool:AskUserQuestion:input-available::Question",
          "tool:Skill:input-available::Skill · commit",
        ],
      ],
    ])
    assert.deepStrictEqual(messages[0]!.parts.map(T.summary).at(-1), {
      type: "file",
      mediaType: "application/pdf",
      filename: "brand.pdf",
      url: "",
      providerMetadata: { vibest: { ref: "k:0.2", size: 5 } },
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

    const messages = claudeMessages([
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
      ["assistant", ["tool:Read:output-available::/a", "tool:Read:output-available::/b"]],
      ["user", ["text:And the third"]],
      ["assistant", ["tool:Background task:output-available::The build ended", "text:Done."]],
    ])
  })

  it("Claude: a message vibest delivered shows as Claude does, with the whole text it came with kept for core", () => {
    const record = (uuid: string, parentUuid: string | null, value: Schema.JsonObject) => ({
      ref: `k:${uuid}`,
      text: JSON.stringify({ uuid, parentUuid, ...value }),
    })

    const messages = claudeMessages([
      record("p", null, {
        type: "user",
        message: { content: "The vibest plugin sent a message:\nMessage from Coordinator\n\nThis is how …" },
        pluginPrompt: { name: "vibest", text: "Message from Coordinator" },
      }),
      record("c", "p", {
        type: "attachment",
        attachment: { type: "hook_additional_context", content: ["Fix the test\n\nand the docs"] },
      }),
      record("a", "c", { type: "assistant", message: { id: "m", content: [{ type: "text", text: "On it." }] } }),
    ])

    assert.deepStrictEqual(conversation(messages), [
      ["user", ["text:Message from Coordinator"]],
      ["assistant", ["text:On it."]],
    ])
    assert.strictEqual(messages[0]?.given, "Fix the test\n\nand the docs")
  })
})
