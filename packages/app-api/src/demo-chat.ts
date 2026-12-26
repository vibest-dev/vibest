import { Chat } from "@vibest/schema/chat"
import { Request } from "@vibest/schema/request"
import type { AgentStatus, Session } from "@vibest/schema/session"
import { Transcript } from "@vibest/schema/transcript"
import type { Vcs } from "@vibest/schema/vcs"
import { Predicate, Schema, Struct } from "effect"

import { modelsOf } from "./demo-stories.ts"
import { type Delivered, type Part, type Story, type Storyteller, tellTurn } from "./demo-story.ts"
import { diffOf } from "./diff.ts"

type ChatEvent = "session.transcript.changed" | "session.request.changed" | "session.chat.changed"

interface Host {
  readonly stories: readonly Story[]
  readonly full: Map<string, Part>
  readonly tell: Storyteller
  readonly statusOf: (sessionId: string) => AgentStatus
  readonly setStatus: (sessionId: string, status: AgentStatus) => void
  readonly setNeeds: (sessionId: string, needs: Session.Needs | null) => void
  readonly changed: (type: ChatEvent, sessionId: string) => void
}

type Answered = readonly [status: number, body: object]

const PAGE = 40

const TAKES = 1500

const WORD_TAKES = 60

export const GivenFiles = Schema.Array(Schema.Struct({ name: Schema.String, content: Schema.String }))

const decodeSent = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      text: Schema.optionalKey(Schema.String),
      files: Schema.optionalKey(GivenFiles),
      delivery: Schema.optionalKey(Schema.Literals(["queue", "steer"])),
    }),
  ),
)

const decodeControl = Schema.decodeUnknownSync(Schema.fromJsonString(Chat.Control))

const decodeAnswer = Schema.decodeUnknownSync(Schema.fromJsonString(Request.Answer))

const ACK = ({ info: { sessionId, environmentId } }: Story): Answered => [200, { sessionId, environmentId }]

const NOTHING: Answered = [204, {}]

const REFUSED: Answered = [409, {}]

const answerText = ({ asked }: Request.Info, answer: Request.Answer) => {
  if (answer.type === "choices") return answer.choices.map((labels) => labels.join(", ")).join("; ")

  const label = asked.type === "question" ? undefined : asked.options.find((o) => o.optionId === answer.optionId)?.label

  return answer.text ?? label ?? ""
}

export const demoChat = ({ stories, full, tell, statusOf, setStatus, setNeeds, changed }: Host) => {
  const chats = new Map<string, Chat.Info>()
  const written = new Map(stories.map(({ info, writing }) => [info.sessionId, writing]))
  const readers = new Map<string, Set<(live: Transcript.Live) => void>>()
  const contents = new Map<string, typeof GivenFiles.Type>()
  const answers = new Map<string, number>()
  let count = 100

  const nextId = () => {
    count += 1

    return count
  }

  const later = (task: () => void) => setTimeout(task, TAKES)

  const write = (sessionId: string, parts: Transcript.Live["parts"]) => {
    written.set(sessionId, parts)

    for (const read of readers.get(sessionId) ?? []) read({ parts })
  }

  const watch = (sessionId: string, read: (live: Transcript.Live) => void) => {
    const all = readers.get(sessionId) ?? new Set()

    readers.set(sessionId, all.add(read))
    read({ parts: written.get(sessionId) ?? [] })

    return () => all.delete(read)
  }

  const writeOut = (story: Story, text: string, goesOn: () => boolean, done: () => void, words = 1) => {
    const all = text.split(" ")

    if (!goesOn()) return

    if (words > all.length) return done()
    write(story.info.sessionId, [{ type: "text", text: all.slice(0, words).join(" ") }])
    setTimeout(() => writeOut(story, text, goesOn, done, words + 1), WORD_TAKES)
  }

  const busy = ({ info }: Story) => statusOf(info.sessionId) === "working" || statusOf(info.sessionId) === "blocked"

  const ended = (part: Part): Part => {
    if (part.type !== "dynamic-tool" || part.state !== "input-available") return part
    const known = full.get(part.callProviderMetadata.vibest.ref)

    return known?.type === "dynamic-tool"
      ? tell.remember(Transcript.toolResult(known, { output: "Done" }, { endedAt: Date.now(), exitCode: 0 }))
      : part
  }

  const settle = (story: Story, outcome: "completed" | "interrupted") => {
    const turn = story.turns.at(-1)

    if (turn === undefined || turn.endedAt !== null) return
    turn.endedAt = Date.now()
    turn.outcome = outcome
    story.requests.length = 0

    if (outcome === "interrupted") return

    for (const [n, message] of story.messages.entries())
      story.messages[n] = { ...message, parts: message.parts.map(ended) }
  }

  const end = (story: Story, outcome: "completed" | "interrupted", needs: Session.Needs | null) => {
    const { sessionId } = story.info

    settle(story, outcome)

    const { executionId } = story.turns.at(-1)!

    story.info.execution = {
      executionId,
      outcome,
      summary: outcome === "completed" ? "Done" : "Stopped",
      endedAt: Date.now(),
    }
    write(sessionId, [])
    setStatus(sessionId, "idle")
    setNeeds(sessionId, needs)
    changed("session.request.changed", sessionId)
    changed("session.transcript.changed", sessionId)

    if (story.waiting.some(({ failed }) => failed === undefined)) later(() => takeWaiting(story))
  }

  const begin = (story: Story, said: readonly Delivered[]) => {
    const { sessionId } = story.info
    const prompt = said.map(({ text }) => text).join("\n\n")

    tellTurn(story, { startedAt: Date.now(), said, runs: true }, [])
    setNeeds(sessionId, null)
    setStatus(sessionId, "working")
    changed("session.transcript.changed", sessionId)
    finishLater(story, prompt)
  }

  const add = (story: Story, block: ReturnType<Storyteller["say"]>) => {
    const turn = story.turns.at(-1)!

    story.messages.push({
      id: `${story.info.sessionId}-${story.messages.length + 1}`,
      role: "assistant",
      metadata: { harness: story.info.harness, time: Date.now(), executionId: turn.executionId },
      parts: [...block(turn.allocatedAt).parts],
    })
  }

  const finish = (story: Story, prompt: string, goesOn: () => boolean) => {
    const turn = story.turns.at(-1)
    const answer = `Done: ${prompt}`

    if (turn === undefined || !goesOn()) return
    add(story, tell.run("pnpm check"))
    turn.commands = { ...turn.commands, total: turn.commands.total + 1 }
    changed("session.transcript.changed", story.info.sessionId)
    writeOut(story, answer, goesOn, () => {
      add(story, tell.say(answer))
      end(story, "completed", "look")
    })
  }

  const finishLater = (story: Story, prompt: string) => {
    const { sessionId } = story.info
    const answer = nextId()

    answers.set(sessionId, answer)
    later(() => finish(story, prompt, () => answers.get(sessionId) === answer && story.turns.at(-1)?.endedAt === null))
  }

  const takeWaiting = (story: Story) => {
    const next = story.waiting.filter(({ failed }) => failed === undefined)

    if (busy(story) || next.length === 0) return
    story.waiting.length = 0
    begin(
      story,
      next.map((message) => Struct.omit(message, ["delivery"])),
    )
  }

  const messageOf = (sessionId: string, text: string, files: typeof GivenFiles.Type = []): Delivered => {
    const messageId = nextId()

    contents.set(`${sessionId}/${messageId}`, files)

    return {
      messageId,
      text,
      ...(files.length > 0 && {
        files: files.flatMap(({ name, content }) =>
          tell.file(name, Transcript.mediaTypeOf(name), `data:${Transcript.mediaTypeOf(name)};base64,${content}`),
        ),
      }),
    }
  }

  const deliver = (sessionId: string, text: string, files?: typeof GivenFiles.Type) => {
    const story = stories.find(({ info }) => info.sessionId === sessionId)

    if (story !== undefined) begin(story, [messageOf(sessionId, text, files)])
  }

  const send = (story: Story, body: string): Answered => {
    const { text = "", files, delivery = "queue" } = decodeSent(body)
    const { sessionId } = story.info
    const message = messageOf(sessionId, text, files)

    if (!busy(story)) begin(story, [message])
    else if (delivery === "steer") {
      const { executionId } = story.turns.at(-1)!

      story.messages.push({
        id: `${sessionId}-${story.messages.length + 1}`,
        role: "user",
        metadata: { harness: story.info.harness, time: Date.now(), executionId, delivered: [message] },
        parts: [{ type: "text", text }],
      })
      changed("session.transcript.changed", sessionId)
      finishLater(story, text)
    } else {
      story.waiting.push({ ...message, delivery })
      changed("session.transcript.changed", sessionId)
      finishLater(story, "the work before your message")
    }

    return ACK(story)
  }

  const takeBack = (story: Story, messageId: number): Answered => {
    const at = story.waiting.findIndex((each) => each.messageId === messageId && each.delivery !== undefined)

    if (at === -1) return REFUSED
    const [message] = story.waiting.splice(at, 1)

    changed("session.transcript.changed", story.info.sessionId)

    return [200, { text: message?.text ?? "", files: contents.get(`${story.info.sessionId}/${messageId}`) ?? [] }]
  }

  const reply = (story: Story, requestId: string, body: string): Answered => {
    const at = story.requests.findIndex((each) => each.requestId === requestId)
    const [request] = at === -1 ? [] : story.requests.splice(at, 1)

    if (request === undefined) return REFUSED
    const answer = decodeAnswer(body)

    const stops =
      answer.type === "option" &&
      answer.text === undefined &&
      request.asked.type !== "question" &&
      request.asked.options.some(({ optionId, effect }) => optionId === answer.optionId && effect === "deny")

    if (request.asked.type === "question" && answer.type === "choices")
      add(story, tell.ask(request.asked.questions, answer.choices))

    if (request.asked.type === "plan" && !stops) add(story, tell.plan(request.asked.plan))

    if (stops) end(story, "interrupted", null)
    else if (story.requests.length === 0) {
      setNeeds(story.info.sessionId, null)
      setStatus(story.info.sessionId, "working")
      finishLater(story, answerText(request, answer))
    }

    changed("session.request.changed", story.info.sessionId)

    return NOTHING
  }

  const control = (story: Story, body: string): Answered => {
    const { sessionId } = story.info
    const given = decodeControl(body)
    const chat = chats.get(sessionId) ?? story.chat

    const asked: Chat.Asked = { controlId: `control-${nextId()}`, control: given, status: "done", text: null }

    chats.set(sessionId, {
      ...chat,
      controls: [asked],
      ...(given.type === "model" && { model: given }),
      ...(given.type === "effort" && { effort: given.effort }),
      ...(given.type === "command" && chat.context !== null && { context: { ...chat.context, tokens: 18_000 } }),
    })
    changed("session.chat.changed", sessionId)

    return [200, asked]
  }

  const pageOf = ({ messages, turns, waiting }: Story, query: URLSearchParams): Answered => {
    const [before, after] = [query.get("before"), query.get("after")]
    const last = turns.at(-1)
    const runs = last !== undefined && last.endedAt === null
    const settled = runs ? messages.findIndex((m) => m.metadata.executionId === last.executionId) : messages.length
    const to = before === null ? messages.length : Number(before)
    const from = after === null ? Math.max(0, to - PAGE) : Number(after)
    const shown = messages.slice(from, to)
    const executions = new Set(shown.map(({ metadata }) => metadata.executionId))

    return [
      200,
      {
        messages: shown,
        turns: turns.filter(({ executionId }) => executions.has(executionId)),
        ...(before === null && { waiting }),
        cursor: { before: after === null && from > 0 ? String(from) : null, after: String(settled) },
        replaced: false,
      },
    ]
  }

  const changesOf = ({ messages }: Story): readonly Vcs.FileDiff[] => {
    const files = new Map<string, Vcs.FileDiff>()

    for (const part of messages.flatMap(({ parts }) => parts)) {
      if (part.type !== "dynamic-tool" || part.callProviderMetadata.vibest.kind !== "edit") continue
      const read = full.get(part.callProviderMetadata.vibest.ref)

      if (read?.type !== "dynamic-tool" || read.state !== "output-available" || !Predicate.isString(read.output))
        continue

      for (const { path, added, removed } of diffOf(read.output))
        files.set(path, { file: path, patch: read.output, additions: added, deletions: removed, status: "modified" })
    }

    return [...files.values()]
  }

  const route = (method: string, path: string, query: URLSearchParams, body: string): Answered | null => {
    if (path === "/api/vcs/diff") {
      const asked = stories.find(({ info }) => info.sessionId === query.get("location[session]"))

      if (asked === undefined) return [404, {}]
      const { sessionId, directory } = asked.info

      return [200, { location: { type: "session", sessionId, directory }, data: changesOf(asked), cursor: {} }]
    }

    const [, sessionId = "", action = "", key = ""] =
      /^\/api\/(?:experimental\/)?session\/([^/]+)\/([^/]+)(?:\/([^/]+))?/.exec(path) ?? []

    const story = stories.find(({ info }) => info.sessionId === sessionId)

    if (story === undefined) {
      const [, harness] = /^\/api\/harness\/([^/]+)\/model$/.exec(path) ?? []

      return harness === undefined ? null : [200, { data: modelsOf(harness), cursor: {} }]
    }

    switch (`${method} ${action}`) {
      case "GET transcript": {
        const part = query.get("part")

        return part === null ? pageOf(story, query) : [200, { part: full.get(part) ?? {} }]
      }

      case "GET request":
        return [200, { data: story.requests, cursor: {} }]
      case "POST request":
        return reply(story, key, body)
      case "GET chat":
        return [200, chats.get(sessionId) ?? story.chat]
      case "POST chat":
        return control(story, body)
      case "DELETE message":
        return takeBack(story, Number(key))
      case "GET read":
        return [200, { text: story.screen }]
      case "POST send":
        return send(story, body)
      case "POST interrupt":
        end(story, "interrupted", null)

        return ACK(story)
      default:
        return null
    }
  }

  return { deliver, route, watch }
}
