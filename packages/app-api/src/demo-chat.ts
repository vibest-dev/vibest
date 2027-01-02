import type { EventStream } from "@vibest/schema/event-stream"
import { Form } from "@vibest/schema/form"
import { InboxItem } from "@vibest/schema/inbox-item"
import { Permission } from "@vibest/schema/permission"
import type { AgentStatus, Session } from "@vibest/schema/session"
import { SessionModel } from "@vibest/schema/session-model"
import { Transcript } from "@vibest/schema/transcript"
import type { Vcs } from "@vibest/schema/vcs"
import { Predicate, Schema } from "effect"

import { commandsOf, fileAt, modelsOf } from "./demo-stories.ts"
import { type Delivered, endTurn, type Part, type Story, type Storyteller, tellTurn } from "./demo-story.ts"
import { diffOf } from "./diff.ts"

type Wired = typeof EventStream.Item.Encoded

type Untold<E> = E extends Wired ? Omit<E, "eventId" | "createdAt" | "environmentId"> : never

export type DemoEvent = Untold<Wired>

interface Host {
  readonly stories: readonly Story[]
  readonly full: Map<string, Part>
  readonly tell: Storyteller
  readonly statusOf: (sessionId: string) => AgentStatus
  readonly setStatus: (sessionId: string, status: AgentStatus) => void
  readonly setNeeds: (sessionId: string, needs: Session.Needs | null) => void
  readonly push: (sessionId: string, event: DemoEvent) => void
}

export type Answered = readonly [status: number, body: object]

const PAGE = 40

const TAKES = 1500

const WORD_TAKES = 60

const SHORT = { window: { measured: 18_000, limit: 200_000 } }

export const GivenFiles = Schema.Array(Schema.Struct({ name: Schema.String, content: Schema.String }))

type GivenFiles = typeof GivenFiles.Type

const decodeSent = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      text: Schema.optionalKey(Schema.String),
      files: Schema.optionalKey(GivenFiles),
      delivery: Schema.optionalKey(Schema.Literals(["queue", "steer"])),
      requestId: Schema.optionalKey(Schema.String),
    }),
  ),
)

const decodeUpdate = Schema.decodeUnknownSync(Schema.fromJsonString(InboxItem.UpdateInput))

const decodeSwitch = Schema.decodeUnknownSync(Schema.fromJsonString(SessionModel.SwitchInput))

const decodeDecision = Schema.decodeUnknownSync(Schema.fromJsonString(Permission.Reply))

const decodeFilled = Schema.decodeUnknownSync(Schema.fromJsonString(Form.Reply))

const ACK = ({ info: { sessionId, environmentId } }: Story): Answered => [200, { sessionId, environmentId }]

const NOTHING: Answered = [204, {}]

const REFUSED: Answered = [409, {}]

export const demoChat = ({ stories, full, tell, statusOf, setStatus, setNeeds, push }: Host) => {
  const contents = new Map<number, GivenFiles>()
  const answers = new Map<string, number>()

  const writing = new Map(
    stories.flatMap(({ info, writing: text }) => (text === "" ? [] : [[info.sessionId, { ordinal: 1, text }]])),
  )

  let count = 100

  const nextId = () => {
    count += 1

    return count
  }

  const later = (task: () => void) => setTimeout(task, TAKES)

  const changed = (sessionId: string) => push(sessionId, { type: "session.message.updated", data: { sessionId } })

  const written = (sessionId: string): readonly DemoEvent[] => {
    const { ordinal, text } = writing.get(sessionId) ?? { ordinal: 0, text: "" }

    return text === ""
      ? []
      : [
          { type: "session.text.started", data: { sessionId, ordinal } },
          { type: "session.text.delta", data: { sessionId, ordinal, delta: text } },
        ]
  }

  const write = (sessionId: string, text: string) => {
    const before = writing.get(sessionId)
    const ordinal = before?.ordinal ?? nextId()

    if (before === undefined) push(sessionId, { type: "session.text.started", data: { sessionId, ordinal } })
    push(sessionId, {
      type: "session.text.delta",
      data: { sessionId, ordinal, delta: text.slice(before?.text.length ?? 0) },
    })
    writing.set(sessionId, { ordinal, text })
  }

  const stopWriting = (sessionId: string) => {
    const now = writing.get(sessionId)

    if (now === undefined) return
    writing.delete(sessionId)
    push(sessionId, { type: "session.text.ended", data: { sessionId, ordinal: now.ordinal } })
  }

  const writeOut = (story: Story, text: string, goesOn: () => boolean, done: () => void, words = 1) => {
    const all = text.split(" ")

    if (!goesOn()) return

    if (words > all.length) return done()
    write(story.info.sessionId, all.slice(0, words).join(" "))
    setTimeout(() => writeOut(story, text, goesOn, done, words + 1), WORD_TAKES)
  }

  const busy = ({ info }: Story) => statusOf(info.sessionId) === "working" || statusOf(info.sessionId) === "blocked"

  const ended = (part: Part): Part => {
    if (part.type !== "dynamic-tool" || part.state !== "input-available") return part
    const known = full.get(part.callProviderMetadata.vibest.ref)

    return known?.type === "dynamic-tool"
      ? tell.remember(Transcript.toolResult(known, { failed: false, endedAt: Date.now(), exitCode: 0 }))
      : part
  }

  const asksNothing = ({ permissions, forms, info: { sessionId } }: Story) => {
    for (const { id } of permissions.splice(0))
      push(sessionId, { type: "permission.replied", data: { sessionId, requestId: id } })

    for (const { id } of forms.splice(0)) push(sessionId, { type: "form.cancelled", data: { sessionId, formId: id } })
  }

  const end = (story: Story, outcome: "completed" | "interrupted", needs: Session.Needs | null) => {
    const { info, messages, turn, waiting } = story
    const { sessionId } = info
    const endedAt = Date.now()

    if (outcome === "completed")
      for (const [n, message] of messages.entries()) messages[n] = { ...message, parts: message.parts.map(ended) }

    if (turn.runs) endTurn(story, endedAt, { outcome })
    info.execution = {
      executionId: turn.executionId,
      outcome,
      summary: outcome === "completed" ? "Done" : "Stopped",
      endedAt,
    }
    stopWriting(sessionId)
    asksNothing(story)
    setStatus(sessionId, "idle")
    setNeeds(sessionId, needs)
    changed(sessionId)

    if (waiting.some(({ failed }) => failed === undefined)) later(() => takeWaiting(story))
  }

  const begin = (story: Story, said: readonly Delivered[]) => {
    const { sessionId } = story.info
    const prompt = said.map(({ text }) => text).join("\n\n")

    tellTurn(story, { startedAt: Date.now(), said, runs: true }, [])
    setNeeds(sessionId, null)
    setStatus(sessionId, "working")
    changed(sessionId)
    finishLater(story, prompt)
  }

  const add = (story: Story, block: ReturnType<Storyteller["say"]>) => {
    const { info, messages, turn } = story

    messages.push({
      id: `${info.sessionId}-${messages.length + 1}`,
      role: "assistant",
      metadata: { harness: info.harness, time: Date.now(), executionId: turn.executionId },
      parts: [...block(turn.startedAt).parts],
    })
  }

  const finish = (story: Story, prompt: string, goesOn: () => boolean) => {
    const answer = `Done: ${prompt}`

    if (!goesOn()) return
    add(story, tell.run("pnpm check"))
    changed(story.info.sessionId)
    writeOut(story, answer, goesOn, () => {
      add(story, tell.say(answer))
      end(story, "completed", "look")
    })
  }

  const finishLater = (story: Story, prompt: string) => {
    const { sessionId } = story.info
    const answer = nextId()

    answers.set(sessionId, answer)
    later(() => finish(story, prompt, () => answers.get(sessionId) === answer && story.turn.runs))
  }

  const deliveredOf = (item: Story["waiting"][number]): Delivered => {
    const { id, payload, sender } = item

    const files = (contents.get(id) ?? []).flatMap(({ name, content }) =>
      tell.file(name, Transcript.mediaTypeOf(name), `data:${Transcript.mediaTypeOf(name)};base64,${content}`),
    )

    return {
      messageId: id,
      text: payload.text,
      ...(sender.type !== "user" && { sender }),
      ...(files.length > 0 && { files }),
    }
  }

  const takeWaiting = (story: Story) => {
    const next = story.waiting.filter(({ failed }) => failed === undefined)

    if (busy(story) || next.length === 0) return
    story.waiting.length = 0
    begin(story, next.map(deliveredOf))
  }

  const itemOf = (text: string, files: GivenFiles = []): Story["waiting"][number] => {
    const id = nextId()

    contents.set(id, files)

    return {
      id,
      type: "user",
      payload: {
        text,
        files: files.map(({ name, content }) => ({
          name,
          mediaType: Transcript.mediaTypeOf(name),
          size: Transcript.bytesIn(content),
        })),
      },
      delivery: "queue",
      sender: { type: "user" },
      time: { created: Date.now() },
    }
  }

  const deliver = (sessionId: string, text: string, files?: GivenFiles) => {
    const story = stories.find(({ info }) => info.sessionId === sessionId)

    if (story !== undefined) begin(story, [deliveredOf(itemOf(text, files))])
  }

  const giveNow = (story: Story, item: Story["waiting"][number]) => {
    const { info, messages, turn } = story

    messages.push({
      id: `${info.sessionId}-${messages.length + 1}`,
      role: "user",
      metadata: {
        harness: info.harness,
        time: Date.now(),
        executionId: turn.executionId,
        delivered: [deliveredOf(item)],
      },
      parts: [{ type: "text", text: item.payload.text }],
    })
    changed(info.sessionId)
    finishLater(story, item.payload.text)
  }

  const compact = (story: Story) => {
    const { sessionId } = story.info

    story.usage = SHORT
    add(story, tell.note("The conversation was compacted"))
    push(sessionId, { type: "session.usage.updated", data: { sessionId, usage: SHORT } })
    changed(sessionId)
  }

  const send = (story: Story, body: string): Answered => {
    const { text = "", files, delivery = "queue", requestId } = decodeSent(body)
    const { sessionId, environmentId } = story.info

    if (text === "/compact") {
      compact(story)

      return ACK(story)
    }

    const item = itemOf(text, files)

    push(sessionId, {
      type: "session.inbox.enqueued",
      durable: { aggregateId: sessionId, seq: item.id, version: 4 },
      data: {
        sessionId,
        messageId: item.id,
        sender: { type: "user" },
        sourceEnvironmentId: environmentId,
        text,
        delivery,
        ...(requestId !== undefined && { requestId }),
      },
    })

    if (!busy(story)) begin(story, [deliveredOf(item)])
    else if (delivery === "steer") giveNow(story, item)
    else {
      story.waiting.push(item)
      changed(sessionId)
      finishLater(story, "the work before your message")
    }

    return ACK(story)
  }

  const takeOut = ({ waiting }: Story, inboxId: number) => {
    const at = waiting.findIndex(({ id }) => id === inboxId)

    return at === -1 ? undefined : waiting.splice(at, 1)[0]
  }

  const sendNow = (story: Story, inboxId: number, body: string): Answered => {
    const item = takeOut(story, inboxId)

    if (item === undefined) return REFUSED

    if (decodeUpdate(body).delivery === "steer") giveNow(story, item)
    else story.waiting.push(item)

    return NOTHING
  }

  const takeBack = (story: Story, inboxId: number): Answered => {
    const item = takeOut(story, inboxId)

    if (item === undefined) return REFUSED
    const given = contents.get(inboxId) ?? []
    const files = item.payload.files.map((file, n) => ({ ...file, content: given[n]?.content ?? "" }))

    changed(story.info.sessionId)

    return [200, { data: { ...item, payload: { ...item.payload, files } } }]
  }

  const goOn = (story: Story, words: string) => {
    const { sessionId } = story.info

    if (story.permissions.length + story.forms.length > 0) return
    setNeeds(sessionId, null)
    setStatus(sessionId, "working")
    finishLater(story, words)
  }

  const decide = (story: Story, requestId: string, body: string): Answered => {
    const { permissions, info } = story
    const at = permissions.findIndex(({ id }) => id === requestId)

    if (at === -1) return [404, {}]
    const { decision, message } = decodeDecision(body)

    permissions.splice(at, 1)
    push(info.sessionId, {
      type: "permission.replied",
      data: { sessionId: info.sessionId, requestId, reply: decision },
    })

    if (decision === "reject" && message === undefined) end(story, "interrupted", null)
    else goOn(story, message ?? "Yes")

    return NOTHING
  }

  const fillIn = (story: Story, formId: string, body: string): Answered => {
    const { forms, info } = story
    const at = forms.findIndex(({ id }) => id === formId)
    const [form] = at === -1 ? [] : forms.splice(at, 1)

    if (form === undefined) return [404, {}]
    const { answer } = decodeFilled(body)
    const saidTo = (key: string) => [answer[key] ?? []].flat().map(String)

    push(info.sessionId, { type: "form.replied", data: { sessionId: info.sessionId, formId, answer } })

    if (form.metadata.kind === "question") {
      const questions = form.fields.map(({ key, title = "", description = key, options = [] }) => ({
        question: description,
        header: title,
        options: options.map((option) => ({ label: option.label, description: option.description ?? "" })),
      }))

      const answers = form.fields.map(({ key }) => saidTo(key))

      add(story, tell.ask(questions, answers))
      goOn(story, answers.map((said) => said.join(", ")).join("; "))
    } else if (answer["choice"] !== "deny") {
      add(story, tell.plan(form.description ?? ""))
      goOn(story, "the plan")
    } else if (answer["message"] === undefined) end(story, "interrupted", null)
    else goOn(story, saidTo("message").join(", "))

    return NOTHING
  }

  const switchModel = ({ info }: Story, body: string): Answered => {
    const { model } = decodeSwitch(body)
    const { sessionId } = info
    const inUse = { providerId: model.providerId, id: model.id, variant: model.variant ?? info.variant ?? null }

    Object.assign(info, { provider: inUse.providerId, model: inUse.id, variant: inUse.variant })
    push(sessionId, { type: "session.model.selected", data: { sessionId, model: inUse } })

    return NOTHING
  }

  const pageOf = ({ messages, turn }: Story, cursor: string | null): Answered => {
    const runsFrom = messages.findIndex(({ metadata }) => metadata.executionId === turn.executionId)
    const [way, at = String(messages.length)] = cursor?.split(":") ?? []
    const from = way === "newer" ? Number(at) : Math.max(0, Number(at) - PAGE)
    const to = way === "newer" ? messages.length : Number(at)

    return [
      200,
      {
        data: messages
          .slice(from, to)
          .map((message) =>
            message.role === "user" && message !== messages.find(({ role }) => role === "user")
              ? { ...message, metadata: { ...message.metadata, editable: true } }
              : message,
          )
          .reverse(),
        cursor: {
          ...(way !== "older" && { previous: `newer:${turn.runs ? runsFrom : messages.length}` }),
          ...(way !== "newer" && from > 0 && { next: `older:${from}` }),
        },
      },
    ]
  }

  const messageOf = ({ messages }: Story, messageId: string, ref: string | null): Answered => {
    const message = messages.find(({ id }) => id === messageId)
    const part = full.get(ref ?? "")

    return message === undefined ? [404, {}] : [200, { data: { ...message, parts: part === undefined ? [] : [part] } }]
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

  const page = (data: readonly unknown[]): Answered => [200, { data, cursor: {} }]

  const route = (method: string, path: string, query: URLSearchParams, body: string): Answered | null => {
    const located = stories.find(({ info }) => info.sessionId === query.get("location[session]"))

    if (path === "/api/fs/read") {
      const file = located && fileAt(query.get("path") ?? "")

      return file ? [200, file] : [404, {}]
    }

    if (path === "/api/vcs/diff") {
      if (located === undefined) return [404, {}]
      const { sessionId, directory } = located.info

      return [200, { location: { type: "session", sessionId, directory }, data: changesOf(located), cursor: {} }]
    }

    if (path === "/api/experimental/command")
      return page(commandsOf(stories.find(({ info }) => info.sessionId === query.get("sessionId"))?.info.harness ?? ""))

    const [, sessionId = "", action = "", key = ""] =
      /^\/api\/(?:experimental\/)?session\/([^/]+)\/([^/]+)(?:\/([^/]+))?/.exec(path) ?? []

    const story = stories.find(({ info }) => info.sessionId === sessionId)

    if (story === undefined) {
      const [, harness] = /^\/api\/harness\/([^/]+)\/model$/.exec(path) ?? []

      return harness === undefined ? null : page(modelsOf(harness))
    }

    if (method === "POST" && path.endsWith("/resend")) {
      story.messages.splice(story.messages.findIndex(({ id }) => id === decodeURIComponent(key)))
      changed(sessionId)
      send(story, body)

      return NOTHING
    }

    switch (`${method} ${action}`) {
      case "GET message":
        return key === ""
          ? pageOf(story, query.get("cursor"))
          : messageOf(story, decodeURIComponent(key), query.get("part"))
      case "GET inbox":
        return page(story.waiting)
      case "PATCH inbox":
        return sendNow(story, Number(key), body)
      case "DELETE inbox":
        return takeBack(story, Number(key))
      case "GET permission":
        return page(story.permissions)
      case "POST permission":
        return decide(story, key, body)
      case "GET form":
        return page(story.forms)
      case "POST form":
        return fillIn(story, key, body)
      case "POST model":
        return switchModel(story, body)
      case "GET context":
        return [200, { data: story.usage }]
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

  return { deliver, route, written }
}
