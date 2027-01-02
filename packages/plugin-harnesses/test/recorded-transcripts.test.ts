import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import { fileInfo, textFiles } from "@vibest/core/fakes/files"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, FileSystem, Layer, type Schema, Stream } from "effect"
import { SqlClient } from "effect/sql"

import { agyReader } from "../src/agy-transcript.ts"
import { claudeLine } from "../src/claude-transcript.ts"
import { codexLine, codexTranscript } from "../src/codex-transcript.ts"
import { copilotLine, copilotTranscript } from "../src/copilot-transcript.ts"
import { grokReader } from "../src/grok-transcript.ts"
import { kiloReader } from "../src/kilo-transcript.ts"
import { kimiLine, kimiReader, kimiTranscript } from "../src/kimi-transcript.ts"
import { opencodeReader } from "../src/opencode-transcript.ts"
import { ompReader } from "../src/pi-transcript.ts"
import { qwenLine, qwenTranscript } from "../src/qwen-transcript.ts"
import { linesOf } from "../src/transcript-file.ts"
import { vibeReader } from "../src/vibe-transcript.ts"
import { agyMessages, claudeMessages, countsOf, piMessages, readFrom } from "./shown.ts"

const recording = (name: string) => fs.readFileSync(new URL(`fixtures/${name}`, import.meta.url))

const linesIn = (name: string) => linesOf(new Uint8Array(recording(name)), "key")

const opened = (sql: SqlClient.SqlClient) => () => Layer.succeed(SqlClient.SqlClient, sql)

const TOOL_OUTCOME: Readonly<Record<T.ToolPart["state"], string>> = {
  "input-available": "ended",
  "output-available": "ended",
  "output-error": "failed",
  "output-denied": "denied",
}

const shown = (part: T.Part) => {
  switch (part.type) {
    case "text":
      return part.text.replace(/\s+/g, " ").slice(0, 70)
    case "reasoning":
      return "reasoning"
    case "file":
      return `${part.filename} ${part.mediaType}`
    case "dynamic-tool": {
      const { kind, title, exitCode } = part.callProviderMetadata.vibest

      return `${kind} ${title} ${TOOL_OUTCOME[part.state]} ${exitCode ?? ""}`.trim()
    }

    case "data-vibest-edit":
      return `${part.data.path} ${countsOf(part.data)}`.trim()
    case "data-vibest-session":
      return `session ${part.data.title}`
    case "data-vibest-notice":
      return part.data.text
    case "data-vibest-idle":
      return part.data.outcome
  }
}

const outline = (messages: ReadonlyArray<T.Message>) =>
  messages.map(({ role, parts }) => [
    role,
    ...parts.map((part) => shown(part).replaceAll(/\/home\/runner\/Projects\/\w+\/shop\//g, "")),
  ])

describe("conversations recorded from the real programs", () => {
  it("Kimi Code 2.12.0: tool calls with their own times, and a picture it read", () => {
    const [user, assistant] = kimiTranscript(linesIn("kimi-wire.jsonl").map(kimiLine))

    assert.deepStrictEqual(outline([user!]), [["user", "CASE-TOOLS"]])

    assert.deepStrictEqual(
      outline([assistant!])[0]!.map((line) => line.replaceAll("/home/runner/walk/work/", "")),
      [
        "assistant",
        "command printf shell-ok; sleep 1 ended",
        "read note.txt ended",
        "edit note.txt ended",
        "note.txt +2-1",
        "edit made.txt ended",
        "made.txt",
        "search two ended",
        "search *.txt ended",
        "read dot.png ended",
        "dot.png image/png",
        "command exit 3 failed 3",
        "command echo DENYME failed",
        "other To-dos ended",
        "other Question failed",
        "reasoning",
        "tools-done",
      ],
    )
    const first = assistant!.parts.find((part) => part.type === "dynamic-tool")!.callProviderMetadata.vibest

    assert.strictEqual(first.endedAt! - first.startedAt!, 1047)
  })

  it("Kimi Code 2.12.0: commands the person typed, a compaction, and a plan under review", () => {
    const typed = outline(kimiTranscript(linesIn("kimi-wire-typed.jsonl").map(kimiLine)))

    assert.deepStrictEqual(typed[0], [
      "user",
      "!printf typed-by-the-person",
      "command printf typed-by-the-person ended",
    ])
    assert.deepStrictEqual(typed[1], ["user", "!echo DENYME", "command echo DENYME failed"])
    assert.include(typed.flat(), "The conversation was compacted")
    const plan = outline(kimiTranscript(linesIn("kimi-wire-plan.jsonl").map(kimiLine)))

    assert.include(plan.flat(), "# The plan Do one thing. ")
  })

  it.effect("Kimi Code's picture is the file its session keeps, with its name and size", () =>
    Effect.gen(function* () {
      const session = "/k/sessions/wd_shop/session_1"
      const id = "f_13df935953777dcaee9b6466261417840981db1816cb0174200311ca2ee89601"

      const files = new Map([
        [`${session}/agents/main/wire.jsonl`, recording("kimi-wire.jsonl").toString()],
        [
          `${session}/media/meta/${id}.json`,
          JSON.stringify({ key: `${id}.png`, name: "dot.png", mediaType: "image/png" }),
        ],
        [`${session}/media/${id}.png`, "1234"],
      ])

      const reader = kimiReader({
        ...textFiles((file) => files.get(file)),
        readFileString: (file) => Effect.succeed(files.get(file)!),
      })

      const opened = yield* reader.open(`${session}/agents/main/wire.jsonl`, "key")
      const { messages } = yield* opened.earlier(0)
      const pictures = messages.flatMap((m) => m.parts).filter((part) => part.type === "file")

      assert.deepStrictEqual(
        pictures.map((part) => [part.filename, part.url, part.providerMetadata?.vibest?.size]),
        [["dot.png", `${session}/media/${id}.png`, 4]],
      )
    }),
  )

  it("Qwen Code 0.36.0", () => {
    const messages = qwenTranscript(linesIn("qwen-session.jsonl").map((line) => qwenLine(line, true)))

    const here = outline(messages).map(([role, ...parts]) => [
      role,
      ...parts.map((p) => p!.replace("/home/runner/shop/", "")),
    ])

    assert.deepStrictEqual(here.slice(0, 2), [
      ["user", "WALK_TOOLS look at the stock"],
      [
        "assistant",
        "reasoning",
        "read stock.js ended",
        "reasoning",
        "edit stock.js ended",
        "stock.js +1-1",
        "reasoning",
        "command echo hello-from-qwen; ls; false failed 1",
        "reasoning",
        "edit notes.md ended",
        "notes.md +1-0",
        "reasoning",
        "search stock ended",
        "reasoning",
        "search *.js ended",
        "reasoning",
        "read noise.png ended",
        "noise.png image/jpeg",
        "reasoning",
        "other To-dos · Tell the shop · 2 of 2 ended",
        "reasoning",
        "The tools are done.",
      ],
    ])
    assert.include(here.flat(), "command vibest harness hook qwen guard denied")
    assert.include(here.flat(), "1. Count the stock.")

    const read = messages.flatMap((m) => m.parts).find((part) => part.type === "dynamic-tool")!
    assert.deepStrictEqual(
      [read.callProviderMetadata.vibest.startedAt, read.callProviderMetadata.vibest.endedAt],
      [Date.parse("2027-01-02T09:07:54.742Z"), Date.parse("2027-01-02T09:07:54.916Z")],
    )
  })

  it("Qwen Code shows what the person wrote, keeps a picture's name and size, and reads the shell's exit code", () => {
    const record = (uuid: string, parent: string | null, type: string, rest: Schema.JsonObject) =>
      JSON.stringify({ uuid, parentUuid: parent, type, ...rest })

    const picture = { mimeType: "image/png", data: "aGVsbG8=", displayName: "shot.png" }

    const call = (id: string, name: string) => ({ functionCall: { id, name, args: { command: "ls" } } })

    const answered = (id: string, output: string) => ({ functionResponse: { id, response: { output } } })

    const lines = [
      record("u", null, "user", {
        message: { parts: [{ text: "look" }, { inlineData: picture }, { text: "context of a hook" }] },
        systemPayload: { displayText: "look", hookContext: "context of a hook" },
      }),
      record("a", "u", "assistant", {
        message: { parts: [call("read", "read_file"), call("ls", "run_shell_command")] },
      }),
      record("r", "a", "tool_result", {
        message: { parts: [answered("read", "Exit Code: 1")] },
        toolCallResult: { status: "success", resultDisplay: "" },
      }),
      record("s", "r", "tool_result", {
        message: { parts: [answered("ls", "")] },
        toolCallResult: { status: "success", resultDisplay: { type: "shell_result", exitCode: 2 } },
      }),
    ].map((text, n) => ({ ref: String(n), text }))

    for (const isWhole of [true, false]) {
      const messages = qwenTranscript(lines.map((line) => qwenLine(line, isWhole)))
      const [user, assistant] = outline(messages)

      assert.deepStrictEqual(user, ["user", "look", "shot.png image/png"])
      assert.deepStrictEqual(assistant, ["assistant", "read ls ended", "command ls failed 2"])
      const file = messages[0]!.parts.find((part) => part.type === "file")!
      assert.strictEqual(file.providerMetadata?.vibest?.size, 5)
    }
  })

  it("Codex 0.180.0", () => {
    const [user, assistant] = outline(codexTranscript(linesIn("codex-rollout.jsonl").map(codexLine)))

    assert.deepStrictEqual(user, ["user", "WALK_TOOLS look at the stock"])
    assert.deepStrictEqual(assistant, [
      "assistant",
      "reasoning",
      "command cat stock.js; echo hello-from-codex ended",
      "edit /home/runner/shop/notes.md ended",
      "/home/runner/shop/notes.md +1-0",
      "/home/runner/shop/stock.js +1-1",
      "command ls; false failed 1",
      "The tools are done.",
      "The conversation was compacted",
    ])
  })

  it("Codex 0.180.0: a picture it looked at, a command the person typed, a plan, and each step's own times", () => {
    const messages = codexTranscript(linesIn("codex-rollout-more.jsonl").map(codexLine))

    assert.deepStrictEqual(outline(messages), [
      ["assistant", "read /home/runner/shop/dot.png ended", "dot.png image/png"],
      ["user", "!echo typed-by-the-person", "command echo typed-by-the-person ended"],
      ["assistant", "1. Count the stock twice. 2. Write it down. "],
    ])

    const times = messages
      .flatMap(({ parts }) => parts)
      .flatMap((part) => (part.type === "dynamic-tool" ? [part.callProviderMetadata.vibest] : []))
      .map(({ startedAt, endedAt }) => [startedAt, endedAt])

    assert.deepStrictEqual(times, [
      [1798879871807, 1798879871807],
      [1798879993163, 1798879993189],
    ])
  })

  it("Pi 1.10.0", () => {
    assert.deepStrictEqual(outline(piMessages(linesIn("pi-session.jsonl"))), [
      ["user", "The cart asks for the stock of each plant on its own. Ask for all of t"],
      [
        "assistant",
        "reasoning",
        "I'll read the cart first.",
        "read src/cart.js ended",
        "command npm test ended",
        "command npm run lint failed 1",
        "edit src/cart.js ended",
        "src/cart.js +2-5",
        "edit docs/cart.md ended",
        "docs/cart.md",
        "The cart now asks for the stock of all plants at once: - ten plants ta",
      ],
      ["user", "Message from User Wait until the warehouse answers."],
      ["assistant", "I'll wait for it.", "command sleep 15 && echo ready ended"],
      ["user", "Message from User And tell me how long it took."],
      ["assistant", "It took 15 seconds."],
      ["user", "Message from User Then thank the warehouse."],
      ["assistant", "Thank you, warehouse."],
      ["user", "Message from User Ask a helper to check the prices."],
      [
        "assistant",
        "command vibest run --harness pi --title \"Check the prices\" 'Compare the prices of all plants with the price list.' ended",
        "session Check the prices",
        "A helper compares the prices. I will tell you what it finds.",
      ],
      ["user", "Message from @General · Check the prices (ses_d51d88e60ffeXTJjFZgU1iGx"],
      ["assistant", "The helper found no wrong price."],
      ["user", "Message from User Look at the logo."],
      ["assistant", "read logo.png ended", "logo.png image/png", "The logo is a green leaf."],
      ["user", "Message from User Watch the server."],
      ["assistant", "command sleep 120 failed"],
      ["user", "!git status --short", "command git status --short ended"],
      ["user", "Message from User What do we sell?"],
      [
        "assistant",
        "Four plants: Boston fern, Snake plant, Peace lily and String of pearls",
        "The conversation was compacted",
      ],
      ["user", "Message from User What do we sell in our shop?"],
      ["assistant", "Four plants: Boston fern, Snake plant, Peace lily and String of pearls"],
    ])
  })

  it.effect("oh-my-pi 19.9.2", () =>
    Effect.gen(function* () {
      const reader = ompReader(
        FileSystem.makeNoop({
          stream: () => Stream.make(new Uint8Array(recording("omp-session.jsonl"))),
          stat: () => Effect.succeed(fileInfo(0)),
          readFile: (path) =>
            Effect.succeed(
              new Uint8Array(
                path === "/h/.omp/agent/blobs/7df025ec36207b918e94ba33e5866ef0e6b57e9ff2f0a13b6eb5a10f89669a0d"
                  ? [1]
                  : [],
              ),
            ),
        }),
      )

      const messages = yield* readFrom(reader, "/h/.omp/agent/sessions/shop/a.jsonl", "key", 0)
      const parts = messages.flatMap((message) => message.parts)

      assert.deepStrictEqual(
        parts.flatMap((part) =>
          part.type === "dynamic-tool" && part.toolName === "bash"
            ? [[part.callProviderMetadata.vibest.startedAt, part.callProviderMetadata.vibest.endedAt]]
            : [],
        ),
        [[Date.parse("2027-01-02T08:36:18.446Z"), Date.parse("2027-01-02T08:36:18.522Z")]],
      )
      assert.deepStrictEqual(
        parts.flatMap((part) =>
          part.type === "file" ? [[part.filename, part.url, part.providerMetadata.vibest.size]] : [],
        ),
        [["noise.png", "data:image/webp;base64,AQ==", 1]],
      )
      assert.deepStrictEqual(outline(messages), [
        ["user", "WALK_TOOLS look at the stock"],
        [
          "assistant",
          "reasoning",
          "read stock.js ended",
          "reasoning",
          "edit stock.js ended",
          "/home/runner/shop/stock.js +1-1",
          "reasoning",
          "command echo hello-from-omp; ls; false failed 1",
          "reasoning",
          "edit notes.md ended",
          "notes.md",
          "reasoning",
          "search stock ended",
          "reasoning",
          "search *.js ended",
          "reasoning",
          "read noise.png ended",
          "noise.png image/webp",
          "reasoning",
          "The tools are done.",
        ],
        ["user", "Message from User WALK second message"],
        ["assistant", "Answer to: WALK second message"],
        ["assistant", "other sleep 25; echo slept ended", "# Plan"],
      ])
    }),
  )

  it("a list keeps less of each line and says the same", () => {
    const summaries = (messages: ReadonlyArray<T.Message>) =>
      messages.map((message) => ({ ...message, parts: message.parts.map(T.summary) }))

    const recorded = [
      [claudeMessages, "claude-session.jsonl"],
      [claudeMessages, "claude-transcript.jsonl"],
      [piMessages, "pi-session.jsonl"],
      [agyMessages, "agy-session.jsonl"],
    ] as const

    for (const [messagesIn, name] of recorded) {
      const lines = linesIn(name)
      assert.deepStrictEqual(summaries(messagesIn(lines, false)), summaries(messagesIn(lines)), name)
    }

    const line = (n: number, type: string, block: Schema.JsonObject) => ({
      ref: `key:${n}`,
      text: JSON.stringify({
        uuid: `u${n}`,
        parentUuid: n === 0 ? null : `u${n - 1}`,
        type,
        message: { content: [block] },
      }),
    })

    const runs = (id: string, command: string) => ({ type: "tool_use", id, name: "Bash", input: { command } })
    const printed = "a line of the output\n".repeat(1000)

    const long = [
      line(0, "assistant", runs("t1", "pnpm test")),
      line(1, "user", { type: "tool_result", tool_use_id: "t1", content: `Exit code 1\n${printed}`, is_error: true }),
      line(2, "assistant", runs("t2", "vibest run -- go")),
      line(3, "user", {
        type: "tool_result",
        tool_use_id: "t2",
        content: `${printed}{"sessionId":"ses_2","environmentId":null}`,
      }),
    ]

    const [listed] = summaries(claudeMessages(long, false))
    assert.deepStrictEqual([listed], summaries(claudeMessages(long)))
    assert.strictEqual(listed?.parts.at(-1)?.type, "data-vibest-session")
    assert.isBelow(JSON.stringify(long.map((each) => claudeLine(each, false))).length, 12_000)
  })

  it.effect("Antigravity 1.6.4", () =>
    Effect.gen(function* () {
      const reader = agyReader(
        FileSystem.makeNoop({
          stream: () => Stream.make(new Uint8Array(recording("agy-session.jsonl"))),
          stat: () => Effect.succeed(fileInfo(0)),
        }),
      )

      assert.deepStrictEqual(outline(yield* readFrom(reader, "", "key", 0)), [
        ["user", "<vibest> You are running inside vibest, which runs coding agents in te"],
        [
          "assistant",
          "reasoning",
          "I'll read the cart first.",
          "read src/cart.js ended",
          "command Run the tests ended",
          "command Check the style failed 1",
          "edit src/cart.js ended",
          "src/cart.js +2-5",
          "edit docs/cart.md ended",
          "docs/cart.md",
          "other To-dos · Measure the checkout · 2 of 3 ended",
          "The cart now asks for the stock of all plants at once: - ten plants ta",
        ],
        ["user", "Wait until the warehouse answers."],
        ["assistant", "I'll wait for it.", "command Wait for the warehouse failed"],
        ["user", "And tell me how long it took."],
        ["assistant", "It took 15 seconds."],
        ["user", "Then thank the warehouse."],
        ["assistant", "Thank you, warehouse."],
        ["user", "Ask a helper to check the prices."],
        [
          "assistant",
          "command Start a helper ended",
          "session Check the prices",
          "A helper compares the prices. I will tell you what it finds.",
        ],
        ["user", "<vibest-agent-message> <session-id>ses_d51d7c444ffeMB2ClVGrMy7QGv</ses"],
        ["assistant", "The helper found no wrong price."],
        ["user", "Look at the logo."],
        ["assistant", "read logo.png ended", "logo.png image/png", "The logo is a green leaf."],
        ["user", "Watch the server."],
        ["assistant", "command Watch the server failed"],
        ["user", "!git status --short"],
        ["assistant", "Nothing happened."],
        ["user", "What do we sell?"],
        [
          "assistant",
          "Four plants: Boston fern, Snake plant, Peace lily and String of pearls",
          "The conversation was compacted",
        ],
        ["user", "What do we sell in our shop?"],
        ["assistant", "Four plants: Boston fern, Snake plant, Peace lily and String of pearls"],
      ])
    }),
  )

  it.effect("Kilo 7.11.3: messages, pictures, tools with their own times, a command the person typed, a plan", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const recorded = recording("kilo-session.json").toString()
      yield* sql`CREATE TABLE session AS
        SELECT value ->> 'id' AS id, value ->> 'directory' AS directory, value ->> 'revert' AS revert
        FROM json_each(${recorded}, '$.session')`
      yield* sql`CREATE TABLE message AS
        SELECT value ->> 'id' AS id, value ->> 'session_id' AS session_id, value ->> 'time_created' AS time_created,
          value ->> 'time_updated' AS time_updated, value ->> 'data' AS data
        FROM json_each(${recorded}, '$.message')`
      yield* sql`CREATE TABLE part AS
        SELECT value ->> 'id' AS id, value ->> 'message_id' AS message_id, value ->> 'session_id' AS session_id,
          value ->> 'time_updated' AS time_updated, value ->> 'data' AS data
        FROM json_each(${recorded}, '$.part')`

      const reader = kiloReader(opened(sql))
      const messages = yield* readFrom(reader, "", "ses_d29f0165dffeTm2Fhz8epnysIA", 0)
      const shownAs = outline(messages).map((message) => message.map((part) => part.replaceAll("/tmp/probe/work/", "")))

      assert.deepStrictEqual(shownAs, [
        ["user", "MODE-REPLY boot"],
        ["assistant", "reply-done"],
        ["user", "MODE-TOOLS run the tools"],
        [
          "assistant",
          "command Fail on purpose failed 3",
          "edit new.txt ended",
          "new.txt +2-0",
          "edit note.txt ended",
          "note.txt +1-0",
          "read dot.png ended",
          "dot.png image/png",
          "search *.txt ended",
          "search hello ended",
          "other To-dos · Measure · 1 of 2 ended",
          "reasoning",
          "tools-done",
        ],
        ["user", "MODE-REPLY look", "dot.png image/png"],
        ["assistant", "reply-done"],
        ["user", "MODE-HOLD first"],
        ["assistant", "hold-done"],
        ["user", "MODE-HOLD second, sent while busy"],
        ["assistant", "hold-done"],
        ["user", "MODE-HOLD stop me"],
        ["user", "MODE-REPLY after stop"],
        ["assistant", "reply-done"],
        ["user", "MODE-ASK ask me"],
        ["assistant", "other Question · Which color? ended", "ask-done"],
        ["user", "!echo typed-by-person", "command echo typed-by-person ended"],
        ["assistant", "The conversation was compacted"],
        ["user", "MODE-400 fail"],
        ["user", "MODE-429 limit"],
      ])

      const tools = messages
        .flatMap(({ parts }) => parts)
        .flatMap((part) => (part.type === "dynamic-tool" ? [part.callProviderMetadata.vibest] : []))

      assert.deepStrictEqual([tools[1]!.startedAt, tools[1]!.endedAt], [1798887782724, 1798887782743])

      const planned = outline(yield* readFrom(reader, "", "ses_d29e91bdcffeYspyRoLfVkyjpx", 0))
      assert.include(planned.flat().join(), "1. Do it.")

      const before = yield* reader.version("", "ses_d29f0165dffeTm2Fhz8epnysIA")
      yield* sql`UPDATE session SET revert = '{"messageID":"msg_1","diff":"diff --git a/x b/x"}' WHERE id = 'ses_d29f0165dffeTm2Fhz8epnysIA'`
      const undone = yield* reader.version("", "ses_d29f0165dffeTm2Fhz8epnysIA")
      assert.notStrictEqual(undone, before)
      assert.notInclude(String(undone), "diff --git")
    }).pipe(Effect.provide(memorySqlOnly)),
  )

  it.effect("OpenCode 2.5.1", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const recorded = recording("opencode-session.json").toString()
      yield* sql`CREATE TABLE session_message AS
        SELECT value ->> 'id' AS id, value ->> 'session_id' AS session_id, value ->> 'type' AS type,
          value ->> 'seq' AS seq, value ->> 'time_created' AS time_created, value ->> 'data' AS data
        FROM json_each(${recorded}, '$.session_message')`
      yield* sql`CREATE TABLE session_part AS
        SELECT value ->> 'message_id' AS message_id, value ->> 'session_id' AS session_id,
          value ->> 'ordinal' AS ordinal, value ->> 'type' AS type, value ->> 'data' AS data
        FROM json_each(${recorded}, '$.session_part')`
      yield* sql`CREATE TABLE session_v2 (id TEXT, revert TEXT)`

      const messages = yield* readFrom(opencodeReader(opened(sql)), "", "d51d8e929ffeHLTMxa9wY1X5S9", 0)
      assert.deepStrictEqual(outline(messages), [
        ["user", "The cart asks for the stock of each plant on its own. Ask for all of t"],
        [
          "assistant",
          "reasoning",
          "I'll read the cart first.",
          "read src/cart.js ended",
          "command npm test ended",
          "command npm run lint failed 1",
          "edit src/cart.js ended",
          "src/cart.js +2-5",
          "edit docs/cart.md ended",
          "docs/cart.md +3-0",
          "search inStock ended",
          "The cart now asks for the stock of all plants at once: - ten plants ta",
        ],
        ["user", "Message from User Wait until the warehouse answers."],
        ["assistant", "I'll wait for it.", "command sleep 15 && echo ready ended"],
        ["user", "Message from User Steer: arrived while you worked. And tell me how lon"],
        ["assistant", "It took 15 seconds."],
        ["user", "Message from User Then thank the warehouse."],
        ["assistant", "Thank you, warehouse."],
        ["user", "Message from User Ask a helper to check the prices."],
        [
          "assistant",
          "command vibest run --harness pi --title \"Check the prices\" 'Compare the prices of all plants with the price list.' ended",
          "session Check the prices",
          "A helper compares the prices. I will tell you what it finds.",
        ],
        ["user", "Message from @General · Check the prices (ses_d51d86dbfffeAeqVTlNgpkSQ"],
        ["assistant", "The helper found no wrong price."],
        ["user", "Message from User Look at the logo."],
        ["assistant", "read logo.png ended", "logo.png image/png", "The logo is a green leaf."],
        ["user", "Message from User Watch the server."],
        ["assistant", "command sleep 120 failed"],
        ["user", "!git status --short"],
        ["assistant", "Nothing happened."],
        ["user", "Message from User What do we sell?"],
        [
          "assistant",
          "Four plants: Boston fern, Snake plant, Peace lily and String of pearls",
          "The conversation was compacted",
        ],
        ["user", "Message from User What do we sell in our shop?"],
        ["assistant", "Four plants: Boston fern, Snake plant, Peace lily and String of pearls"],
      ])

      const [, prompt, steer] = messages.filter(({ role }) => role === "user")
      assert.deepStrictEqual(
        [prompt, steer].map((message) => [message?.messageIds, message?.given]),
        [
          [[2], "Message from User\n\nWait until the warehouse answers."],
          [[3], "Message from User\n\nSteer: arrived while you worked.\n\nAnd tell me how long it took."],
        ],
      )
    }).pipe(Effect.provide(memorySqlOnly)),
  )

  it.effect("Grok Build 2.0.25", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const recorded = recording("grok-session.json").toString()
      yield* sql`CREATE TABLE ItemTable AS
        SELECT value ->> 'key' AS key, value ->> 'value' AS value FROM json_each(${recorded}, '$.ItemTable')`
      yield* sql`CREATE TABLE cursorDiskKV AS
        SELECT value ->> 'key' AS key, unhex(value ->> 'value') AS value FROM json_each(${recorded}, '$.cursorDiskKV')`

      const messages = yield* readFrom(grokReader(opened(sql)), "", "a7f5d2e9-5871-4c7d-8daf-8cc70452495b", 0)
      assert.deepStrictEqual(outline(messages), [
        ["user", "The cart asks for the stock of each plant on its own. Ask for all of t"],
        [
          "assistant",
          "reasoning",
          "I'll read the cart first.",
          "read src/cart.js ended",
          "command Run the tests ended",
          "command Check the style failed 1",
          "edit src/cart.js ended",
          "src/cart.js +2-5",
          "edit docs/cart.md ended",
          "docs/cart.md +3-0",
          "search inStock ended",
          "other To-dos · Measure the checkout · 2 of 3 ended",
          "The cart now asks for the stock of all plants at once: - ten plants ta",
        ],
        ["user", "Wait until the warehouse answers."],
        ["assistant", "I'll wait for it.", "command sleep 15 && echo ready failed"],
        ["user", "And tell me how long it took."],
        ["assistant", "It took 15 seconds."],
        ["user", "Then thank the warehouse."],
        ["assistant", "Thank you, warehouse."],
        ["user", "Ask a helper to check the prices."],
        [
          "assistant",
          "command Start a helper ended",
          "session Check the prices",
          "A helper compares the prices. I will tell you what it finds.",
        ],
        ["user", "<vibest-agent-message> <session-id>ses_d51d86308ffeMeOgq2fY9IOLcv</ses"],
        ["assistant", "The helper found no wrong price."],
        ["user", "Look at the logo."],
        ["assistant", "read logo.png ended", "logo.png image/png", "The logo is a green leaf."],
        ["user", "Watch the server."],
        ["assistant", "command sleep 120 failed"],
        ["user", "!git status --short", "command git status --short ended"],
        ["user", "What do we sell?"],
        [
          "assistant",
          "Four plants: Boston fern, Snake plant, Peace lily and String of pearls",
          "The conversation was compacted",
        ],
        ["user", "What do we sell in our shop?"],
        ["assistant", "Four plants: Boston fern, Snake plant, Peace lily and String of pearls"],
      ])
    }).pipe(Effect.provide(memorySqlOnly)),
  )

  it("Copilot CLI 1.0.129", () => {
    const messages = copilotTranscript(linesIn("copilot-session.jsonl").map((line) => copilotLine(line, false)))

    assert.deepStrictEqual(outline(messages), [
      ["user", "CASE tools. Run a shell command, read note.txt, then edit note.txt."],
      [
        "assistant",
        "command echo SHELL-OK ended",
        "read note.txt ended",
        "edit note.txt ended",
        "note.txt +1-1",
        "tools-done",
      ],
      ["user", "CASE deny. Run a shell command."],
      ["assistant", "command echo MARKER-DENY denied", "blocked-ack"],
      ["user", "CASE think. Look at @pic.png and reply with exactly think-ack.", "pic.png image/png"],
      ["assistant", "reasoning", "think-ack"],
      ["user", "!echo BANG-LINE", "command echo BANG-LINE ended"],
      ["user", "WALK_LOOK at it"],
      ["assistant", "read /home/runner/shop/pic.png ended", "pic.png image/png", "PLAN-LINE one PLAN-LINE two"],
    ])

    const lines = linesIn("copilot-session.jsonl")
    const attached = messages.find(({ parts }) => parts.some((part) => part.type === "file"))!

    const [opened] = copilotTranscript(
      lines.slice(lines.findIndex(({ ref }) => ref === attached.id)).map((line) => copilotLine(line, true)),
    )

    const picture = opened!.parts.find((part) => part.type === "file")

    assert.strictEqual(opened!.id, attached.id)
    assert.strictEqual(atob(picture!.url.split(",")[1]!).length, 70)
    assert.notInclude(JSON.stringify(lines.map((line) => copilotLine(line, false))), "diff --git")

    const step = messages.flatMap(({ parts }) => parts).find((part) => part.type === "dynamic-tool")

    assert.deepStrictEqual(
      [step?.callProviderMetadata?.vibest.startedAt, step?.callProviderMetadata?.vibest.endedAt],
      [Date.parse("2027-01-02T07:44:37.654Z"), Date.parse("2027-01-02T07:44:37.903Z")],
    )
  })

  it.effect("a Mistral Vibe step is read once, with its own time, across a new generation of its store", () =>
    Effect.gen(function* () {
      const step = {
        id: "e1",
        type: "effect",
        createdAt: 1000,
        updatedAt: 1000,
        generationStatus: "in_progress",
        toolCallId: "c1",
        detail: { kind: "tool", toolName: "file_system.bash", input: { command: "sleep 5" } },
        state: {},
      }

      const done = { ...step, updatedAt: 6000, generationStatus: "completed", state: { status: "completed" } }

      const generation = (name: string, sequence: number, entries: ReadonlyArray<unknown>) => ({
        CURRENT: JSON.stringify({ generation: name, snapshot_sequence: sequence }),
        [`generations/${name}/manifest.json`]: JSON.stringify({ projection_state: { chunks: [] } }),
        [`generations/${name}/projection-state.json`]: JSON.stringify({ snapshot: { history: { entries } } }),
      })

      const store = new Map<string, string>(
        Object.entries({
          ...generation("a", 1, []),
          "journal/0000000000000002.jsonl": JSON.stringify({
            payload: { delta: [{ op: "append_entry", entry: step }] },
          }),
        }),
      )

      const path = (file: string) => file.slice("/store/".length)

      const files = FileSystem.layerNoop({
        readFileString: (file) => Effect.succeed(store.get(path(file)) ?? ""),
        stat: (file) => Effect.succeed(fileInfo(store.get(path(file))?.length ?? 0)),
      })

      const reader = vibeReader(yield* Effect.provide(Effect.service(FileSystem.FileSystem), files))

      const read = Effect.gen(function* () {
        const { messages } = yield* (yield* reader.open("/store/CURRENT", "key")).earlier(0)

        return messages.flatMap(({ parts }) =>
          parts.flatMap((part) =>
            part.type === "dynamic-tool"
              ? [[part.state, part.callProviderMetadata.vibest.startedAt, part.callProviderMetadata.vibest.endedAt]]
              : [],
          ),
        )
      })

      assert.deepStrictEqual(yield* read, [["input-available", 1000, undefined]])
      const before = yield* reader.version("/store/CURRENT", "key")

      for (const [file, text] of Object.entries(generation("b", 5, [done]))) store.set(file, text)

      assert.notStrictEqual(yield* reader.version("/store/CURRENT", "key"), before)
      assert.deepStrictEqual(yield* read, [["output-available", 1000, 6000]])
    }),
  )

  it.effect("Mistral Vibe 3.2.10, read while it works", () =>
    Effect.gen(function* () {
      const store = JSON.parse(recording("vibe-store.json").toString()) as Record<string, string>
      const path = (file: string) => file.slice("/store/".length)

      const files = FileSystem.layerNoop({
        readFileString: (file) => Effect.succeed(store[path(file)]!),
        stat: (file) => Effect.succeed(fileInfo(store[path(file)]!.length)),
      })

      const reader = vibeReader(yield* Effect.provide(Effect.service(FileSystem.FileSystem), files))
      const opened = yield* reader.open("/store/CURRENT", "key")
      const { messages } = yield* opened.earlier(0)

      assert.deepStrictEqual(outline(messages), [
        ["user", "[[PING]]"],
        ["assistant", "reasoning", "pong"],
        ["user", "[[TOOLS]]"],
        [
          "assistant",
          "command printf RAN_SHELL ended",
          "read /home/runner/shop/hello.txt ended",
          "edit /home/runner/shop/hello.txt ended",
          "/home/runner/shop/hello.txt +1-1",
          "tools-done",
        ],
        ["user", "[[WRITE]]"],
        ["assistant", "edit /home/runner/shop/new.txt ended", "/home/runner/shop/new.txt +2-0", "write-done"],
        ["user", "[[PICTURE]]"],
        ["assistant", "read /home/runner/shop/dot.png ended", "dot.png image/png", "picture-done"],
        ["user", "!echo typed-by-person", "command echo typed-by-person ended"],
        ["user", "[[ASK]]"],
        ["assistant", "other Question ended", "ask-done"],
        ["user", "[[MULTI]] a b"],
        ["assistant", "multi-answer"],
        ["user", "[[SLOW]]"],
      ])

      const step = messages.flatMap(({ parts }) => parts).find((part) => part.type === "dynamic-tool")!

      assert.isAbove(step.callProviderMetadata.vibest.endedAt!, step.callProviderMetadata.vibest.startedAt!)
    }),
  )
})
