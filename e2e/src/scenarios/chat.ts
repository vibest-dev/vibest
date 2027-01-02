import fs from "node:fs/promises"
import path from "node:path"
import zlib from "node:zlib"

import type { InboxItem } from "@vibest/schema/inbox-item"
import type { Session } from "@vibest/schema/session"
import type { Transcript } from "@vibest/schema/transcript"
import type { Schema } from "effect"

import type { Check } from "../check.ts"
import { type Message, reply, sseHeaders, text } from "../fake-model.ts"
import { sessionChat } from "../session-chat.ts"
import { expect, needs, row, runId, SESSIONS, until, type World } from "../world.ts"
import { piShadow } from "../world/shadow.ts"
import { isolatedCore } from "./hc.ts"
import { project } from "./inbox.ts"
import { statusCore, type StatusCore, type StatusHarness } from "./terminal-status.ts"

const seesAndThinks = { input: ["text", "image"], reasoning: true, contextWindow: 100_000, maxTokens: 1_000 }

const started: Record<StatusHarness, (w: World, core: StatusCore) => Promise<string>> = {
  claude: (_w, { worker }) => worker("claude"),
  pi: async (w, { model, worker }) => {
    const folder = await piShadow(path.join(w.root, "pi-status"), "first-run", {})
    await fs.writeFile(
      path.join(folder, "models.json"),
      JSON.stringify({
        providers: {
          fake: {
            baseUrl: model.url + "/v1",
            apiKey: "fake",
            api: "openai-completions",
            models: ["m", "m2"].map((id) => ({ id, ...seesAndThinks })),
          },
        },
      }),
    )

    return worker("pi", ["--provider", "fake", "--model", "m", "--env", "PI_CODING_AGENT_DIR=" + folder])
  },
  opencode: (_w, { worker }) => worker("opencode"),
}

const reading: Record<StatusHarness, (file: string) => { tool: string; input: Schema.JsonObject }> = {
  claude: (file) => ({ tool: "Read", input: { file_path: file } }),
  pi: (file) => ({ tool: "read", input: { path: file } }),
  opencode: (file) => ({ tool: "read", input: { path: file } }),
}

const photo = (side: number) => {
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    size.writeUInt32BE(data.length)
    sum.writeUInt32BE(zlib.crc32(body))

    return Buffer.concat([size, body, sum])
  }

  const header = Buffer.alloc(13)
  header.writeUInt32BE(side, 0)
  header.writeUInt32BE(side, 4)
  header.set([8, 2], 8)
  const row = 1 + side * 3
  const pixels = Buffer.alloc(side * row)

  for (let y = 0; y < side; y++) crypto.getRandomValues(pixels.subarray(y * row + 1, (y + 1) * row))

  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

const inboxOf = async (w: World, id: string, at: Parameters<World["json"]>[1]) =>
  (
    await w.json<{ readonly data: ReadonlyArray<InboxItem.Info> }>(
      ["api", "experimental.session.inbox.list", "--session-id", id],
      at,
    )
  ).data

const sent = (id: string, harness: StatusHarness, title: string): Check => ({
  id,
  covers: ["S95"],
  title,
  run: (w, evidence) =>
    statusCore(w, evidence, id, harness, async (core) => {
      const { env, model } = core
      const agent = await started[harness](w, core)
      const at = { cwd: w.repository, env, timeoutMs: 60_000 }
      const given = path.join(w.root, "given.json")
      const known: Record<string, Schema.Json> = {}

      const keep = async (name: string, value: Schema.Json) => {
        known[name] = value
        await w.writeEvidence(path.join(evidence, `${id}-files.json`), JSON.stringify(known, null, 2))
      }

      const send = async (input: Schema.JsonObject) => {
        await fs.writeFile(given, JSON.stringify(input))
        await w.ok(["api", "session.send", "--session-id", agent, "--data", "@" + given], at)
      }

      const conversationOf = async () =>
        (
          await w.json<typeof Transcript.MessagePage.Encoded>(
            ["api", "experimental.session.message.list", "--session-id", agent],
            at,
          )
        ).data

      const picture = photo(1_500)
      const notes = Buffer.from("NOTES-OF-THE-PERSON")
      const files = { photo: picture.toString("base64"), notes: notes.toString("base64") }
      const { directory } = (await w.json<typeof Session.Result.Encoded>(["result", agent], at)).session

      await until("the agent at work", () => model.waiting.length > 0, 60_000)
      await send({
        text: "SEND-ME-NOW",
        files: [
          { name: "photo.png", content: files.photo },
          { name: "notes.txt", content: files.notes },
        ],
      })

      const [waiting] = await inboxOf(w, agent, at)
      const now = ["--session-id", agent, "--inbox-id", String(waiting!.id), "--delivery", "steer"]
      await w.ok(["api", "experimental.session.inbox.update", ...now], at)

      await fs.writeFile(path.join(directory, "own.txt"), "OWN-FILE")
      await until(
        "the message sent now at the model",
        async () => {
          if (model.waiting.length === 0) return false

          if (model.requests.at(-1)!.includes("SEND-ME-NOW")) return true
          await model.next(reading[harness](path.join(directory, "own.txt")))

          return false
        },
        60_000,
      )

      const told = (name: string) =>
        new RegExp(`/[^"\\\\\\s]+/files/\\d+/${name}`).exec(model.requests.at(-1)!)?.[0] ?? ""

      const paths = { photo: told("photo\\.png"), notes: told("notes\\.txt") }
      await keep("paths", { ...paths, bytes: picture.length })
      expect(picture.equals(await fs.readFile(paths.photo)), "the photo is where the agent was told")

      const asked = model.requests.length
      await model.next(reading[harness](paths.notes))
      await until("the notes read", () => model.requests.length > asked && model.waiting.length > 0, 60_000)
      expect(model.requests.at(-1)!.includes("NOTES-OF-THE-PERSON"), "the model got the text file")
      await model.next(reading[harness](paths.photo))
      await until("the photo read", () => model.requests.length > asked + 1 && model.waiting.length > 0, 60_000)
      expect(/"type": ?"image(_url)?"/.test(model.requests.at(-1)!), "the model got the picture")
      await model.next("READ-THEM")

      let sent: typeof Transcript.Delivered.Encoded | undefined
      await until(
        "the message in the conversation",
        async () => {
          sent = (await conversationOf())
            .flatMap(({ metadata }) => metadata.delivered ?? [])
            .find(({ text }) => text === "SEND-ME-NOW")

          return sent !== undefined
        },
        60_000,
      )

      const names = (sent?.files ?? []).map(({ filename }) => filename).join()
      const left = await inboxOf(w, agent, at)
      await keep("delivered", { names, left })
      expect(names === "photo.png,notes.txt" && left.length === 0, "the conversation names the files")
    }),
})

const grokModel = () => {
  const asked: Array<{ readonly text: string; readonly answer: (words: string) => void }> = []

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      if (req.method !== "POST") return new Response(null, { status: 404 })
      const body = (await req.json()) as { messages?: Array<Message>; tools?: Array<Schema.JsonObject> }

      if ((body.tools?.length ?? 0) < 2) return new Response(reply("ok"), { headers: sseHeaders })
      const words = await new Promise<string>((answer) => asked.push({ text: text(body.messages?.at(-1)), answer }))

      return new Response(reply(words), { headers: sseHeaders })
    },
  })

  const works = (on: string) => until(`Grok at work on ${on}`, () => asked.at(-1)?.text.includes(on) === true, 60_000)

  return {
    config: `[models]
default = "local"
[model.local]
model = "local"
name = "Local"
base_url = "http://127.0.0.1:${server.port}/v1"
api_key = "none"
api_backend = "chat_completions"
`,
    works,
    answers: async (on: string) => {
      await works(on)
      asked.at(-1)!.answer(`ANSWER-TO-${on}`)
    },
    stop: () => server.stop(true),
  }
}

const grokSent: Check = {
  id: "S95-grok",
  covers: ["S95"],
  title:
    "a real Grok Build (fake model) works longer than vibest waits for a start, twice: what was sent stands in its conversation and waits no more, a message sent now stops it and is answered, and the messages after that arrive too",
  run: async (w, evidence) => {
    needs("hc", "grok", "pi")
    const model = grokModel()
    const home = path.join(w.root, "grok-home")
    await fs.mkdir(home, { recursive: true })
    await fs.writeFile(path.join(home, "config.toml"), model.config)
    const repo = await project(w, "grok-sending")
    await w.stopServer()
    const core = await isolatedCore(w, w.config.pi, "groksend")
    w.ownRuntimes.add("hc")
    const seen: Array<Schema.Json> = []

    try {
      await w.entry({
        cwd: repo,
        runtime: "hc",
        extra: ["--runtime", "hc"],
        hc: { run: core.hc },
        name: "groksend-entry",
      })

      const id = await runId(
        w,
        {
          harness: "grok",
          flags: ["--runtime", "hc", "--env", `GROK_HOME=${home}`, "--env", "GROK_DISABLE_AUTOUPDATER=1"],
          prompt: "BEGIN-HERE",
        },
        { cwd: repo, timeoutMs: 120_000 },
      )

      const at = { cwd: repo, env: {} }

      const send = (words: string, delivery: "queue" | "steer") =>
        w.ok(["api", "session.send", "--session-id", id, "--text", words, "--delivery", delivery], at)

      const waits = async () => {
        const waiting = await inboxOf(w, id, at)
        seen.push({ at: Date.now(), waiting, screen: await core.screens() })

        return waiting
      }

      const settled = async (words: string) => {
        await model.answers(words)
        await until(`nothing waits after ${words}`, async () => (await waits()).length === 0, 30_000)
      }

      await settled("BEGIN-HERE")

      for (const round of ["ONE", "TWO"]) {
        await send(`WORK-LONG-${round}`, "queue")
        await model.works(`WORK-LONG-${round}`)
        await Bun.sleep(12_000)
        await send(`AND-THIS-${round}`, "queue")
        const next = (await waits()).at(-1)!
        const now = ["--session-id", id, "--inbox-id", String(next.id), "--delivery", "steer"]
        await w.ok(["api", "experimental.session.inbox.update", ...now], at)
        await settled(`AND-THIS-${round}`)
      }

      await send("ONE-MORE", "queue")
      await settled("ONE-MORE")

      const missed = row<{ n: number }>(
        w,
        "SELECT count(*) AS n FROM execution WHERE session_id = ? AND started_at IS NULL AND typed IS NULL",
        id,
      )

      expect(missed?.n === 0, `${missed?.n} messages Grok took were not recorded as taken`)
    } finally {
      await w.writeEvidence(path.join(evidence, "S95-grok-waiting.json"), JSON.stringify(seen, null, 2))
      await w.writeEvidence(
        path.join(evidence, "S95-grok-vibestd.log"),
        await fs.readFile(path.join(w.vibestHome, "vibestd.log"), "utf8").catch(String),
      )
      await w.stopServer()
      await core.stop()
      model.stop()
    }
  },
}

const requestOf = (body: string | undefined) =>
  JSON.parse(body ?? "{}") as {
    readonly model?: string
    readonly reasoning_effort?: string
    readonly output_config?: { readonly effort?: string }
  }

const controlled = (w: World, { env, model }: StatusCore, agent: string, file: string) => {
  const at = { cwd: w.repository, env }
  const chat = sessionChat(w, agent, at)

  return {
    at,
    chat,
    record: chat.recorder(file),
    works: async (text: string) => {
      await w.ok(["send", agent, "--", text], at)
      await until("the agent at work", () => model.waiting.length > 0, 60_000)

      return requestOf(model.requests.at(-1))
    },
  }
}

const claudeControls: Check = {
  id: "S98",
  title:
    "a real Claude (fake model) reports its model, how full its context is and its commands; a new effort and a new model given through the api are what it goes on with, and Claude keeps the model as the person's default; a model the person's own hook refuses fails with that reason; a command given while Claude works runs after the turn",
  run: (w, evidence) =>
    statusCore(w, evidence, "S98", "claude", async (core) => {
      const { model } = core
      const settings = path.join(w.config.claude, "settings.json")
      const kept = async () => JSON.parse(await fs.readFile(settings, "utf8")) as Schema.JsonObject

      const refusal = {
        type: "command",
        command: `grep -q '"requested_model": *"sonnet"' || exit 0; echo 'not on this machine' >&2; exit 2`,
      }

      await fs.writeFile(
        settings,
        JSON.stringify({ ...(await kept()), hooks: { PreModelSwitch: [{ hooks: [refusal] }] } }),
      )
      await fs.mkdir(path.join(w.config.claude, "commands"), { recursive: true })
      await fs.writeFile(path.join(w.config.claude, "commands/again.md"), "Say it again.")

      const claude = await started.claude(w, core)
      const { at, chat, record, works } = controlled(w, core, claude, path.join(evidence, "S98-changes.json"))
      await model.next("ready")

      const first = await chat.until(
        "what Claude runs with",
        (known) => known.model !== null && known.usage !== null && known.commands.length > 0,
      )

      const listed = await w.json<{ data: ReadonlyArray<{ modelId: string }> }>(
        ["api", "harness.models", "--harness", "claude"],
        at,
      )

      await w.writeEvidence(path.join(evidence, "S98-chat.json"), JSON.stringify({ first, listed }, null, 2))
      const inChat = (name: string) => first.commands.find((each) => each.name === name)?.terminal === false
      expect(inChat("again") && !inChat("model"), "the chat offers the person's command and leaves /model to its menu")

      const pick = (name: string) =>
        chat.switchModel(null, listed.data.find(({ modelId }) => modelId.includes(name))?.modelId ?? name)

      const effort = await record("effort", chat.switchModel(null, first.model!, "low"))
      await chat.until("the new effort", (now) => now.variant === "low")
      const calmer = await works("Go on with less effort.")
      await model.next("with less effort")

      const haiku = await record("haiku", pick("haiku"))
      await chat.until("the new model", (now) => now.model?.includes("haiku") === true)
      const sonnet = await record("sonnet", pick("sonnet"))
      const after = await chat.until("the model Claude stays on", (now) => now.model !== null)
      const saved = await record("saved", kept())
      const asked = await works("Go on.")

      const command = await record(
        "command",
        chat.afterTurn("again", async () => {
          await model.next("on the new model")
          await model.next("the command ran")
        }),
      )

      await record("asked", Promise.resolve({ calmer: { ...calmer.output_config }, model: asked.model ?? null }))
      expect(effort.refused === null && haiku.refused === null, "the changes are done")
      expect(calmer.output_config?.effort === "low", `the effort asked for: ${JSON.stringify(calmer.output_config)}`)
      expect(sonnet.refused?.includes("not on this machine") === true, `the refused model: ${JSON.stringify(sonnet)}`)
      expect(after.model?.includes("haiku") === true, `Claude left its model: ${after.model}`)
      expect(JSON.stringify(saved.model).includes("haiku"), "Claude did not keep the model as the default")
      expect(asked.model?.includes("haiku") === true, `the next turn: ${asked.model}`)
      expect(command.outcome === "completed", `the command after the turn: ${JSON.stringify(command)}`)
    }),
}

const startScreen = async ({ hc, terminal }: StatusCore, left: RegExp) => {
  await hc("send", terminal(), "/new")
  await until(
    "the start screen after /new",
    async () => {
      if (!left.test(await hc("read", terminal()))) return true
      await hc("keys", terminal(), "enter")
      await Bun.sleep(1_000)

      return false
    },
    30_000,
  )
  await Bun.sleep(1_000)
}

const afterNew = async (core: StatusCore, { chat, record, works }: ReturnType<typeof controlled>) => {
  const { model } = core
  await startScreen(core, /Go on|on the new model/)
  const back = await record("after /new", chat.switchModel("fake", "m"))
  await chat.until("the model of the new conversation", (known) => known.model === "m")
  const asked = await works("A fresh start.")
  const request = model.requests.at(-1) ?? ""
  await model.next("a new conversation")
  expect(back.refused === null, `a change after /new: ${back.refused}`)
  expect(
    asked.model === "m" && request.includes("A fresh start.") && !request.includes("Go on."),
    `the turn after /new: ${request.slice(0, 2_000)}`,
  )
}

const whileAnotherAnswers = async (
  w: World,
  agent: string,
  core: StatusCore,
  { at, chat, record, works }: ReturnType<typeof controlled>,
) => {
  const { model } = core
  const answering = await works("Keep at it.")
  await startScreen(core, /Keep at it/)
  const chosen = await record("while another answers", chat.switchModel("fake", "m2"))
  await chat.until("the model of the conversation on the screen", (known) => known.model === "m2")
  await w.ok(["send", agent, "--", "Somewhere else."], at)
  await model.next("kept at it")
  await until("the message in the new conversation", () => model.requests.at(-1)!.includes("Somewhere else."), 60_000)
  const request = model.requests.at(-1)!
  await model.next("somewhere else")

  const ended = row<{ outcome: string }>(
    w,
    "SELECT outcome FROM execution WHERE session_id = ? AND reply = ?",
    agent,
    "kept at it",
  )

  expect(answering.model === "m" && chosen.refused === null, `the choice: ${chosen.refused}`)
  expect(ended?.outcome === "completed", `the turn that was left: ${JSON.stringify(ended)}`)
  expect(
    requestOf(request).model === "m2" && !request.includes("Keep at it."),
    `the turn in the conversation opened meanwhile: ${request.slice(0, 2_000)}`,
  )
}

const otherControls = (harness: "pi" | "opencode", title: string, tooShort: string): Check => ({
  id: `S98-${harness}`,
  covers: ["S98"],
  title,
  run: (w, evidence) =>
    statusCore(w, evidence, `S98-${harness}`, harness, async (core) => {
      const { model } = core
      const agent = await started[harness](w, core)

      const control = controlled(w, core, agent, path.join(evidence, `S98-${harness}-changes.json`))
      const { chat, record, works } = control

      await model.next("ready")

      const first = await chat.until(
        "what the agent runs with",
        (known) => known.model === "m" && known.commands.length > 1,
      )

      await w.writeEvidence(path.join(evidence, `S98-${harness}-chat.json`), JSON.stringify(first, null, 2))

      const refused = await record("refused", chat.command("compact", tooShort))
      const changed = await record("changed", chat.switchModel("fake", "m2"))
      await chat.until("the new model", (known) => known.model === "m2")
      const effort = await record("effort", chat.switchModel("fake", "m2", "high"))
      await chat.until("the new effort", (known) => known.variant === "high")
      const asked = await works("Go on.")

      const command =
        harness === "opencode" ? "compact" : first.commands.find(({ name }) => name.startsWith("skill:"))!.name

      const ran = await record(
        "command",
        chat.afterTurn(command, async () => {
          await model.next("on the new model")
          await model.next(harness === "opencode" ? "## Objective\n- Go on" : "the skill is read")
        }),
      )

      await record("asked", Promise.resolve({ model: asked.model ?? null, effort: asked.reasoning_effort ?? null }))
      expect(refused.outcome === "failed" && refused.failure !== null, `what is refused: ${JSON.stringify(refused)}`)
      expect(changed.refused === null && effort.refused === null, "the changes are done")
      expect(
        asked.model === "m2" && asked.reasoning_effort === "high",
        `the next turn: ${asked.model} ${asked.reasoning_effort}`,
      )
      expect(ran.outcome === "completed", `the command after the turn: ${JSON.stringify(ran)}`)

      if (harness === "opencode") {
        await afterNew(core, control)
        await whileAnotherAnswers(w, agent, core, control)
      }
    }),
})

const FILES =
  "(fake model) gets a photo of several megabytes and a text file of the person while it works: sent now, they reach the model in the same turn with the paths of the files, which the agent reads, and the conversation names both"

const edited = (harness: StatusHarness): Check => ({
  id: `S101-${harness}`,
  covers: ["S101"],
  title: `a real ${harness} (fake model) goes back to an earlier message with other words: the model gets neither the old one nor what followed, a file changed since stays changed, the conversation is the same one and the chat shows what is left`,
  run: (w, evidence) =>
    statusCore(w, evidence, `S101-${harness}`, harness, async (core) => {
      const { env, model } = core
      const agent = await started[harness](w, core)
      const at = { cwd: w.repository, env, timeoutMs: 60_000 }
      const { directory } = (await w.json<typeof Session.Result.Encoded>(["result", agent], at)).session
      const file = path.join(directory, "dropped.txt")
      await fs.writeFile(file, "before")

      const conversationId = () =>
        row<{ c: string | null }>(w, `SELECT s.harness_session_id AS c FROM ${SESSIONS} s WHERE id = ?`, agent)?.c

      const messages = async () =>
        (
          await w.json<typeof Transcript.MessagePage.Encoded>(
            ["api", "experimental.session.message.list", "--session-id", agent],
            at,
          )
        ).data

      const said = (page: Awaited<ReturnType<typeof messages>>, words: string) =>
        page.find(({ metadata }) => metadata.delivered?.some(({ text }) => text === words) === true)

      const ended = (n: number) =>
        until(
          `execution ${n} ended`,
          () =>
            (row<{ n: number }>(
              w,
              "SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome IS NOT NULL",
              agent,
            )?.n ?? 0) >= n,
          60_000,
        ).then(() => Bun.sleep(1500))

      await model.next("ANSWER-ONE")
      await ended(1)
      await w.ok(["send", agent, "--", "word-two-old"], at)
      await until("the second request", () => model.waiting.length > 0, 60_000)
      await fs.writeFile(file, "changed")
      await model.next("ANSWER-TWO")
      await ended(2)
      await w.ok(["send", agent, "--", "word-three"], at)
      await model.next("ANSWER-THREE")
      await ended(3)
      let turns = 3

      if (harness === "claude") {
        for (const words of ["!touch bang.txt", "/clear"]) {
          await w.ok(["send", agent, "--", words], at)
          await model.next("ANSWER-AS-WRITTEN")
          await ended(++turns)
          const asked = model.requests.at(-1)!
          await w.writeEvidence(path.join(evidence, `S101-${harness}-${turns}.json`), asked)
          expect(asked.includes(words) && asked.includes("word-two-old"), `${words} did not reach the model as words`)
        }

        expect(!(await Bun.file(path.join(directory, "bang.txt")).exists()), "a message starting with ! ran")
      }

      const before = { id: conversationId(), messages: await messages() }
      await w.writeEvidence(path.join(evidence, `S101-${harness}-before.json`), JSON.stringify(before, null, 2))
      const target = said(before.messages, "word-two-old")
      expect(target?.metadata.editable === true, "the chat does not offer to change the second message")

      const resend = (messageId: string, text: string) => [
        "api",
        "experimental.session.message.resend",
        "--session-id",
        agent,
        "--message-id",
        messageId,
        "--data",
        JSON.stringify({ text }),
      ]

      const first = before.messages.findLast(({ role }) => role === "user")!
      expect(first.metadata.editable !== true, "the chat offers to change the first message")
      const asked = model.requests.length
      const refused = await w.vibest(resend(first.id, "word-refused"), at)
      expect(refused.code !== 0 && refused.stderr.includes("MessageNotEdited"), `refused: ${JSON.stringify(refused)}`)
      expect(model.requests.length === asked, "a refused change reached the model")
      expect((await inboxOf(w, agent, at)).length === 0, "the words of a refused change wait")
      expect((await messages()).length === before.messages.length, "a refused change changed the chat")
      await w.ok(["stop", agent], at)

      await until(
        "the session stopped",
        async () => (await w.json<typeof Session.Result.Encoded>(["result", agent], at)).session.state === "stopped",
        60_000,
      )

      await w.ok(resend(target!.id, "word-two-new"), at)
      await model.next("ANSWER-NEW")
      await ended(turns + 1)
      const request = model.requests.at(-1)!
      const after = { id: conversationId(), messages: await messages() }
      await w.writeEvidence(
        path.join(evidence, `S101-${harness}-after.json`),
        JSON.stringify({ ...after, request: JSON.parse(request) }, null, 2),
      )
      const shown = JSON.stringify(after.messages)

      expect(
        request.includes("word-two-new") && !request.includes("word-two-old") && !request.includes("word-three"),
        "the request still has the old turns, or not the new words",
      )
      expect((await fs.readFile(file, "utf8")) === "changed", "the file was restored")
      expect(before.id === after.id, "the conversation has another id")
      const turnEnds = after.messages.filter(({ role }) => role === "system").length
      expect(turnEnds === 2, `${turnEnds} turns are shown as ended, not the first and the new one`)
      expect(
        said(after.messages, "word-two-new")?.metadata.editable === true,
        "the chat does not show the new message as delivered",
      )
      expect(!shown.includes("word-two-old") && !shown.includes("word-three"), "the chat still shows the old turns")
      const screen = await w.ok(["read", agent], at)
      await w.writeEvidence(path.join(evidence, `S101-${harness}-screen.txt`), screen)
      expect(harness !== "pi" || !screen.includes("word-two-old"), "the old words are back in Pi's input box")
      expect((await inboxOf(w, agent, at)).length === 0, "a message still waits")
      const turnsSeen = row<{ n: number }>(w, "SELECT count(*) AS n FROM execution WHERE session_id = ?", agent)
      expect(turnsSeen?.n === turns + 1, `${turnsSeen?.n} turns for ${turns + 1} messages`)

      await w.ok(["send", agent, "--", "word-fails"], at)

      let isOver = false

      const over = ended(turns + 2).finally(() => {
        isOver = true
      })

      while (!isOver) {
        if (model.waiting.length > 0) await model.next({ error: "REFUSED-BY-MODEL", status: 400 })
        else await Bun.sleep(200)
      }

      await over
      const failed = await messages()
      await w.writeEvidence(path.join(evidence, `S101-${harness}-failed.json`), JSON.stringify(failed, null, 2))
      expect(JSON.stringify(failed).includes("REFUSED-BY-MODEL"), "the failed turn does not show its error")
      await w.ok(resend(said(failed, "word-fails")!.id, "word-works"), at)
      await model.next("ANSWER-WORKS")
      await ended(turns + 3)
      const fixed = await messages()
      await w.writeEvidence(path.join(evidence, `S101-${harness}-fixed.json`), JSON.stringify(fixed, null, 2))
      const left = JSON.stringify(fixed)
      expect(!left.includes("word-fails") && !left.includes("REFUSED-BY-MODEL"), "the failed turn is still shown")
      expect(left.includes("word-works"), "the new words are not shown")
    }),
})

const checks: ReadonlyArray<Check> = [
  edited("claude"),
  edited("pi"),
  edited("opencode"),
  sent("S95", "claude", `a real Claude ${FILES}`),
  sent("S95-pi", "pi", `a real Pi ${FILES}`),
  sent("S95-opencode", "opencode", `a real OpenCode ${FILES}`),
  grokSent,
  claudeControls,
  otherControls(
    "pi",
    "a real Pi (fake model) reports its model, its efforts and its commands; compacting a conversation that is too short fails with Pi's reason; a model and an effort given through the api are what it goes on with, and a skill given while Pi works reaches the model after the turn",
    "",
  ),
  otherControls(
    "opencode",
    "a real OpenCode (fake model) reports its model, its efforts and its commands; what OpenCode does not take fails with the reason; a model and an effort given through the api are what it goes on with, and compacting asked for while it works waits for the end of the turn; after /new in its terminal a new model and the next message go to a new conversation, also while the one that was left still answers",
    "the plan",
  ),
]

export default { source: import.meta.filename, checks }
