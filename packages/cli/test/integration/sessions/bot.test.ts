import { assert } from "@effect/vitest"
import { asCli, asSession, client, test } from "@vibest/cli/fakes/rpc-helpers"
import { restartWithRuntimePlugin } from "@vibest/cli/fakes/session"
import { latestSend, runWorking } from "@vibest/cli/fakes/sessions-helpers"
import { BotHome } from "@vibest/core/bot/home"
import { CONTINUE, NOBODY_ANSWERED, REFUSED, SIGNED_OUT } from "@vibest/core/bot/text"
import { isBot } from "@vibest/core/database/rows"
import { PlatformNode } from "@vibest/core/effect/platform"
import { FakeProcesses } from "@vibest/core/fakes/fake-processes"
import { HARNESSES } from "@vibest/core/fakes/harnesses"
import { joinVirtual, untilVirtual } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { AUTOMATION_REQUEST } from "@vibest/core/inbox/sql"
import { InboxStore } from "@vibest/core/inbox/store"
import { ProjectStore } from "@vibest/core/project/store"
import { SessionStore } from "@vibest/core/session/store"
import { claude } from "@vibest/plugin-harnesses"
import { claudeRequest } from "@vibest/plugin-harnesses/claude-request"
import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Effect, FileSystem, Layer, Path, Queue, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"

const FIRST_PID = 7000

const Heard = Schema.Struct({
  type: Schema.String,
  uuid: Schema.optional(Schema.String),
  message: Schema.optional(Schema.Struct({ content: Schema.String })),
  request_id: Schema.optional(Schema.String),
  request: Schema.optional(Schema.Struct({ subtype: Schema.String })),
  response: Schema.optional(Schema.Json),
})

const decodeHeard = Schema.decodeUnknownSync(Schema.fromJsonString(Heard))

const decodeSettings = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      permissions: Schema.Struct({
        additionalDirectories: Schema.Array(Schema.String),
        ask: Schema.Array(Schema.String),
      }),
      autoMemoryDirectory: Schema.String,
    }),
  ),
)

const scriptedClaude = (unconfirmed: number | undefined) => {
  const runs: Array<{
    readonly call: FakeSpawner.Call
    readonly heard: Array<typeof Heard.Type>
    readonly say: (line: Schema.Json) => Effect.Effect<unknown>
    readonly confirm: (uuid: string) => Effect.Effect<unknown>
  }> = []

  const { spawner } = FakeSpawner.make((call) =>
    Effect.gen(function* () {
      if (!call.args.includes("stream-json")) return {}
      const lines = yield* Queue.unbounded<string>()
      const heard: Array<typeof Heard.Type> = []
      const say = (line: Schema.Json) => Queue.offer(lines, `${JSON.stringify(line)}\n`)

      const confirm = (uuid: string) =>
        Effect.andThen(
          say({ type: "system", subtype: "init", user_message_uuids: [uuid] }),
          say({ type: "user", uuid, isReplay: true }),
        )

      const hear = Effect.fnUntraced(function* (text: string) {
        const line = decodeHeard(text)
        heard.push(line)

        if (line.type === "control_request" && line.request_id !== undefined)
          yield* say({ type: "control_response", response: { subtype: "success", request_id: line.request_id } })

        if (line.uuid !== undefined && heard.filter(({ uuid }) => uuid !== undefined).length !== unconfirmed)
          yield* confirm(line.uuid)
      })

      runs.push({ call, heard, say, confirm })

      return {
        pid: FIRST_PID + runs.length,
        serve: (stdin) =>
          Stream.merge(
            Stream.encodeText(Stream.fromQueue(lines)),
            stdin.pipe(Stream.decodeText(), Stream.splitLines, Stream.mapEffect(hear), Stream.drain),
          ),
      }
    }),
  )

  return { runs, spawner }
}

const withBot = (unconfirmed?: number) => {
  const { runs, spawner } = scriptedClaude(unconfirmed)

  const options = {
    spawner,
    harnesses: [
      { ...claude, request: (event) => Effect.succeed(claudeRequest(event)) },
      ...HARNESSES.filter(({ id }) => id !== claude.id),
    ],
  } satisfies Parameters<typeof test>[2]

  const takenUp = Effect.gen(function* () {
    const layout = yield* Layout
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const processes = yield* FakeProcesses
    const projectStore = yield* ProjectStore.Service
    const sessionStore = yield* SessionStore.Service
    const folder = layout.bot("juno")
    yield* fs.makeDirectory(folder, { recursive: true })
    yield* fs.writeFileString(
      path.join(folder, "soul.md"),
      "---\nname: Juno\nmodel: opus\n---\nYou are dry and kind.\n",
    )

    for (let n = 1; n < 4; n++) yield* processes.trackRunning(FIRST_PID + n)

    const start = Layer.build(
      Layer.fresh(
        LayerNode.compile(BotHome.node, {
          replacements: [
            ProjectStore.node.replace(Layer.succeed(ProjectStore.Service, projectStore)),
            SessionStore.node.replace(Layer.succeed(SessionStore.Service, sessionStore)),
            PlatformNode.layout.replace(Layer.succeed(Layout, layout)),
            PlatformNode.fileSystem.replace(Layer.succeed(FileSystem.FileSystem, fs)),
            PlatformNode.path.replace(Layer.succeed(Path.Path, path)),
          ],
        }),
      ),
    )

    yield* start
    yield* start
    const bots = (yield* sessionStore.listSessions({ stopped: true })).filter(isBot)
    assert.strictEqual(bots.length, 1, "a second start finds the bot it has")
    const { id } = bots[0]!
    const api = yield* client
    const user = yield* asCli(api, folder)
    const session = user["server.session"]
    const params = { sessionId: id }

    const run = (n: number) =>
      Effect.map(
        untilVirtual(
          Effect.sync(() => runs.length),
          (count) => count >= n,
        ),
        () => runs[n - 1]!,
      )

    const told = (n: number, count: number) =>
      Effect.gen(function* () {
        const { heard } = yield* run(n)

        return yield* untilVirtual(
          Effect.sync(() => heard.flatMap(({ message }) => message?.content ?? [])),
          (texts) => texts.length >= count,
        )
      })

    const finish = (n: number, text: string) =>
      Effect.gen(function* () {
        const { heard, say } = yield* run(n)
        const user_message_uuids = heard.flatMap(({ uuid }) => uuid ?? [])
        yield* say({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text }] } })
        yield* say({ type: "result", subtype: "success", is_error: false, result: text, user_message_uuids })
      })

    const page = Effect.map(session["experimental.session.message.list"]({ params, query: {} }), ({ data }) =>
      data.map(({ role, parts: [part] }) => {
        if (part?.type === "text") return `${role}: ${part.text}`

        return part?.type === "data-vibest-idle" ? part.data.outcome : role
      }),
    )

    return {
      id,
      api,
      user,
      session,
      params,
      run,
      told,
      finish,
      page,
      write: (text: string) => session["session.send"]({ headers: {}, params, payload: { text, delivery: "steer" } }),
      info: Effect.map(session["session.get"]({ params }), (got) => got.session),
    }
  })

  return { options, takenUp }
}

const oneTurn = withBot()

test(
  "a message during a turn joins it, and the last text answers both",
  Effect.gen(function* () {
    const { id, run, told, finish, page, write } = yield* oneTurn.takenUp
    yield* write("What is going on?")
    assert.deepStrictEqual(yield* told(1, 1), ["What is going on?"])
    yield* write("In the shop, I mean.")
    assert.deepStrictEqual(yield* told(1, 2), [
      "What is going on?",
      "Steer: arrived while you worked.\n\nIn the shop, I mean.",
    ])
    yield* finish(1, "Nothing waits for you.")

    assert.deepStrictEqual(yield* untilVirtual(page, ([newest]) => newest === "completed"), [
      "completed",
      "assistant: Nothing waits for you.",
      "user: In the shop, I mean.",
      "user: What is going on?",
    ])

    const { call } = yield* run(1)
    const valueOf = (flag: string) => call.args[call.args.indexOf(flag) + 1]!
    const prompt = valueOf("--append-system-prompt")
    assert.match(prompt, /^You are Juno\. The user texts with you\./)
    assert.match(prompt, /You are dry and kind\.$/)
    assert.include(call.args, "-p")
    assert.strictEqual(valueOf("--model"), "opus")
    assert.include(call.args, "--strict-mcp-config")
    assert.strictEqual(valueOf("--setting-sources"), "project,local")
    const rules = valueOf("--allowedTools").split(",")
    assert.deepStrictEqual(
      rules.filter((rule) => rule.startsWith("Bash")),
      [
        "Bash(vibest --help:*)",
        "Bash(vibest ls:*)",
        "Bash(vibest result:*)",
        "Bash(vibest read:*)",
        "Bash(vibest project ls:*)",
        "Bash(vibest agent ls:*)",
        "Bash(vibest skill:*)",
        "Bash(vibest issue:*)",
        "Bash(vibest attention:*)",
        "Bash(vibest automation:*)",
        "Bash(vibest mcp ls:*)",
        "Bash(vibest mcp get:*)",
        "Bash(vibest mcp search:*)",
        "Bash(vibest mcp types:*)",
        `Bash(vibest send ${id}:*)`,
      ],
    )
    assert.deepStrictEqual(rules.slice(-3, -1), ["WebSearch", "WebFetch"])
    const { permissions, autoMemoryDirectory } = decodeSettings(valueOf("--settings"))
    assert.deepStrictEqual(permissions.ask, ["Bash(vibest automation *--code-*)"])
    assert.isNotEmpty(permissions.additionalDirectories)
    assert.match(autoMemoryDirectory, /\/bots\/juno\/memory$/)
    assert.match(rules.at(-1)!, new RegExp(`^Read\\(//.*/sessions/${id}/files/\\*\\*\\)$`))
    assert.strictEqual(call.env?.VIBEST_BOT, "1")
  }),
  oneTurn.options,
)

const inARow = withBot(1)

test(
  "a second message sent before the program has confirmed the first joins the same turn",
  Effect.gen(function* () {
    const { run, told, finish, page, write } = yield* inARow.takenUp
    yield* write("What is going on?")
    yield* told(1, 1)
    yield* write("In the shop, I mean.")
    const { heard, confirm } = yield* run(1)
    yield* confirm(heard.findLast(({ uuid }) => uuid !== undefined)!.uuid!)
    yield* told(1, 2)
    yield* finish(1, "Nothing waits for you.")
    assert.deepStrictEqual(yield* untilVirtual(page, ([newest]) => newest === "completed"), [
      "completed",
      "assistant: Nothing waits for you.",
      "user: In the shop, I mean.",
      "user: What is going on?",
    ])
  }),
  inARow.options,
)

const crossing = withBot(2)

test(
  "an answer sent before the program read a second message does not stand for the answer to it",
  Effect.gen(function* () {
    const { id, api, params, run, told, finish, page, write } = yield* crossing.takenUp
    yield* write("What is going on?")
    yield* told(1, 1)
    yield* write("And in the shop?")
    yield* told(1, 2)
    const bot = (yield* asSession(api, id))["server.session"]
    yield* bot["session.send"]({ headers: {}, params, payload: { text: "One thing waits for you." } })
    const { heard, confirm } = yield* run(1)
    yield* confirm(heard.findLast(({ uuid }) => uuid !== undefined)!.uuid!)
    yield* finish(1, "The shop is fine.")
    const shown = yield* untilVirtual(page, ([newest]) => newest === "completed")
    assert.strictEqual(shown[1], "assistant: The shop is fine.")
    assert.include(shown, "assistant: One thing waits for you.")
  }),
  crossing.options,
)

const quiet = withBot()

test(
  "what it sends is what the person sees, and a turn nobody asked for stays silent",
  Effect.gen(function* () {
    const { id, api, session, params, told, finish, page, write, info } = yield* quiet.takenUp
    const inboxStore = yield* InboxStore.Service
    yield* write("What is going on?")
    yield* told(1, 1)
    const bot = (yield* asSession(api, id))["server.session"]
    yield* bot["session.send"]({ headers: {}, params, payload: { text: "One thing waits for you." } })
    yield* finish(1, "I have answered.")
    const answered = ["completed", "assistant: One thing waits for you.", "user: What is going on?"]
    assert.deepStrictEqual(yield* untilVirtual(page, ([newest]) => newest === "completed"), answered)
    yield* untilVirtual(info, ({ needs }) => needs === "look")
    yield* session["session.markSeen"]({ params })

    const { environmentId } = yield* SessionStore.Service

    yield* inboxStore.sendOnce(
      id,
      "Tell the user what happened over night.",
      { type: "session", sessionId: id, environmentId },
      `${AUTOMATION_REQUEST}aut_1:1`,
    )
    yield* told(1, 2)
    yield* finish(1, "Nothing to tell.")
    assert.deepStrictEqual(yield* untilVirtual(page, ({ length }) => length > 3), ["completed", ...answered])
    assert.isNull((yield* info).needs)
  }),
  quiet.options,
)

const signedOut = withBot()

test(
  "a bot that cannot sign in says so in its page",
  Effect.gen(function* () {
    const { session, params, run, told, page, write } = yield* signedOut.takenUp
    yield* write("What is going on?")
    yield* told(1, 1)
    const { heard, say } = yield* run(1)
    const result = "Not logged in · Please run /login"
    yield* say({
      type: "assistant",
      parent_tool_use_id: null,
      error: "authentication_failed",
      message: { content: [{ type: "text", text: result }] },
    })
    yield* say({
      type: "result",
      subtype: "success",
      is_error: true,
      result,
      user_message_uuids: heard.flatMap(({ uuid }) => uuid ?? []),
    })
    assert.deepStrictEqual(yield* untilVirtual(page, ({ length }) => length === 2), [
      "failed",
      "user: What is going on?",
    ])
    const { data } = yield* session["experimental.session.message.list"]({ params, query: {} })
    const [end] = data[0]!.parts
    assert.strictEqual(end?.type === "data-vibest-idle" && end.data.error?.message, SIGNED_OUT)
  }),
  signedOut.options,
)

const asking = withBot()

test(
  "a permission waits for the person, and the program gets the answer",
  Effect.gen(function* () {
    const { session, params, run, told, page, write, info } = yield* asking.takenUp
    yield* write("Look at the disk.")
    yield* told(1, 1)
    const { heard, say } = yield* run(1)
    const input = { command: "df -h", description: "Look at the disk" }

    const ask = (request_id: string) =>
      say({
        type: "control_request",
        request_id,
        request: { subtype: "can_use_tool", tool_name: "Bash", input, permission_suggestions: [] },
      })

    const open = Effect.map(session["experimental.session.permission.list"]({ params }), ({ data }) => data)

    const answers = Effect.sync(() =>
      heard.flatMap((line) => (line.type === "control_response" ? [line.response] : [])),
    )

    yield* ask("one")
    const [first] = yield* untilVirtual(open, ({ length }) => length === 1)
    assert.strictEqual((yield* info).needs, "answer")
    yield* session["experimental.session.permission.reply"]({
      params: { ...params, requestId: first!.id },
      payload: { decision: "once" },
    })
    assert.deepStrictEqual(yield* untilVirtual(answers, ({ length }) => length === 1), [
      { subtype: "success", request_id: "one", response: { behavior: "allow", updatedInput: input } },
    ])

    yield* ask("two")
    const [second] = yield* untilVirtual(open, ({ length }) => length === 1)
    yield* session["experimental.session.permission.reply"]({
      params: { ...params, requestId: second!.id },
      payload: { decision: "reject", message: "Not now" },
    })
    assert.deepStrictEqual((yield* untilVirtual(answers, ({ length }) => length === 2))[1], {
      subtype: "success",
      request_id: "two",
      response: { behavior: "deny", message: "Not now" },
    })

    yield* ask("three")
    const [third] = yield* untilVirtual(open, ({ length }) => length === 1)
    yield* session["experimental.session.permission.reply"]({
      params: { ...params, requestId: third!.id },
      payload: { decision: "reject" },
    })
    assert.deepStrictEqual((yield* untilVirtual(answers, ({ length }) => length === 3))[2], {
      subtype: "success",
      request_id: "three",
      response: { behavior: "deny", message: REFUSED, interrupt: true },
    })
    yield* say({
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      user_message_uuids: heard.flatMap(({ uuid }) => uuid ?? []),
    })
    assert.deepStrictEqual(yield* untilVirtual(page, ({ length }) => length === 2), [
      "interrupted",
      "user: Look at the disk.",
    ])
  }),
  asking.options,
)

const alone = withBot()

test(
  "a question is refused at once while only a schedule has spoken, and after 30 minutes otherwise",
  Effect.gen(function* () {
    const { id, session, params, run, told, write, info } = yield* alone.takenUp
    const inboxStore = yield* InboxStore.Service
    const { environmentId } = yield* SessionStore.Service

    yield* inboxStore.sendOnce(
      id,
      "Tell the user what happened over night.",
      { type: "session", sessionId: id, environmentId },
      `${AUTOMATION_REQUEST}aut_1:1`,
    )
    yield* told(1, 1)
    const { heard, say } = yield* run(1)

    const ask = (request_id: string) =>
      say({
        type: "control_request",
        request_id,
        request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "gh pr list" } },
      })

    const open = Effect.map(session["experimental.session.permission.list"]({ params }), ({ data }) => data)

    const answers = Effect.sync(() =>
      heard.flatMap((line) => (line.type === "control_response" ? [line.response] : [])),
    )

    const refused = (request_id: string) => ({
      subtype: "success",
      request_id,
      response: { behavior: "deny", message: NOBODY_ANSWERED },
    })

    yield* ask("at night")
    assert.deepStrictEqual(yield* untilVirtual(answers, ({ length }) => length === 1), [refused("at night")])
    assert.deepStrictEqual(yield* open, [])

    yield* write("What is going on?")
    yield* told(1, 2)
    yield* ask("by day")
    yield* untilVirtual(open, ({ length }) => length === 1)
    yield* TestClock.adjust("29 minutes")
    assert.strictEqual((yield* info).needs, "answer")
    assert.deepStrictEqual(
      (yield* untilVirtual(answers, ({ length }) => length === 2, "10 seconds"))[1],
      refused("by day"),
    )
    assert.deepStrictEqual(yield* open, [])
  }),
  alone.options,
)

const resting = withBot()

test(
  "after a rest the next message goes on in the same conversation",
  Effect.gen(function* () {
    const { session, params, run, told, finish, page, write, info } = yield* resting.takenUp
    yield* write("Remember the milk.")
    yield* told(1, 1)
    yield* finish(1, "Noted.")
    yield* untilVirtual(page, ([newest]) => newest === "completed")
    yield* joinVirtual(session["session.stop"]({ params }))
    yield* untilVirtual(info, ({ state }) => state === "stopped")

    yield* write("What was it?")
    assert.deepStrictEqual(yield* told(2, 1), ["What was it?"])
    const own = (yield* run(1)).call.args
    const { args } = (yield* run(2)).call
    assert.strictEqual(args[args.indexOf("--resume") + 1], own[own.indexOf("--session-id") + 1])
    yield* finish(2, "The milk.")
    assert.deepStrictEqual((yield* untilVirtual(page, ({ length }) => length === 6)).slice(0, 3), [
      "completed",
      "assistant: The milk.",
      "user: What was it?",
    ])
  }),
  resting.options,
)

const cutOff = withBot()

test(
  "a turn that a restart of vibestd cut off goes on",
  Effect.gen(function* () {
    const { told, finish, page, write } = yield* cutOff.takenUp
    yield* write("What is going on?")
    yield* told(1, 1)
    yield* (yield* FakeProcesses).set(FIRST_PID + 1, "exited")
    yield* restartWithRuntimePlugin(Effect.void)
    assert.deepStrictEqual(yield* told(2, 1), [CONTINUE])
    yield* finish(2, "Nothing waits for you.")
    assert.deepStrictEqual(yield* untilVirtual(page, ([newest]) => newest === "completed"), [
      "completed",
      "assistant: Nothing waits for you.",
      "user: What is going on?",
    ])
  }),
  cutOff.options,
)

const reading = withBot()

test(
  "a bot reads the main conversations of every project and starts no agents",
  Effect.gen(function* () {
    const { id, api, user } = yield* reading.takenUp
    const { id: agent, entryId } = yield* runWorking(yield* makeRepository)
    const bot = yield* asSession(api, id)
    const { data } = yield* bot["server.session"]["session.list"]({ headers: {}, query: {} })
    assert.deepStrictEqual(
      data.map(({ sessionId }) => sessionId),
      [entryId],
    )
    const known = yield* bot["server.project"]["project.list"]({ query: {} })
    assert.deepStrictEqual(known, yield* user["server.project"]["project.list"]({ query: {} }))
    assert.strictEqual(known.data.length, 2)
    const other = yield* (yield* asSession(api, agent))["server.project"]["project.list"]({ query: {} })
    assert.strictEqual(other.data.length, 1, "another agent sees its own project only")

    const refused = yield* Effect.flip(
      bot["server.session"]["session.run"]({ payload: { prompt: "do it", agent: "general", callerEnv: {} } }),
    )

    assert.include(refused.message, "a bot starts no agents")

    const place = yield* Effect.flip(
      user["server.session"]["session.launch"]({ headers: {}, payload: { runtime: "none", harness: "claude" } }),
    )

    assert.include(place.message, 'the runtime "none" is not loaded')
  }),
  reading.options,
)

const writing = withBot()

test(
  "a bot writes to the main conversation of another project, and it writes back",
  Effect.gen(function* () {
    const { id, api, params, told } = yield* writing.takenUp
    const { id: agent, entryId } = yield* runWorking(yield* makeRepository)
    const bot = (yield* asSession(api, id))["server.session"]
    const entry = (yield* asSession(api, entryId))["server.session"]
    const send = (to: string, text: string) => ({ headers: {}, params: { sessionId: to }, payload: { text } })

    const early = yield* Effect.flip(entry["session.send"](send(id, "Hello?")))
    assert.include(early.message, "belongs to another project")
    const inside = yield* Effect.flip(bot["session.send"](send(agent, "Stop that.")))
    assert.include(inside.message, "belongs to another project")

    yield* bot["session.send"](send(entryId, "The product pages load slowly."))
    assert.strictEqual(
      (yield* latestSend(entryId))?.text,
      [
        "<vibest-agent-message>",
        `<session-id>${id}</session-id>`,
        `<bot>Juno. It does not see your replies; report with \`vibest send ${id} -- '…'\`.</bot>`,
        "<message>",
        "The product pages load slowly.",
        "</message>",
        "</vibest-agent-message>",
      ].join("\n"),
    )

    yield* entry["session.send"]({ headers: {}, params, payload: { text: "Fixed: #218." } })
    const [report] = yield* told(1, 1)
    assert.include(report, `<session-id>${entryId}</session-id>`)
    assert.include(report, "Fixed: #218.")
  }),
  writing.options,
)
