import { Command } from "@vibest/schema/command"
import { type Actor } from "@vibest/schema/event"
import { InboxItem } from "@vibest/schema/inbox-item"
import type { Project } from "@vibest/schema/project"
import { type Delivery, type Session, SessionNotFound } from "@vibest/schema/session"
import { Transcript } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Schema } from "effect"

import { archived, BOT_RUNTIME, isBot } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { type Answered, isInTurn, TAKEN_BACK, whoseWords } from "../inbox/sql.ts"
import { InboxStore } from "../inbox/store.ts"
import { RemoteStore } from "../remote/store.ts"
import { Secret } from "../secret/secret.ts"
import { type Attachment, Attachments, saidIn, withFiles } from "./attachments.ts"
import { commandIn, HarnessStates } from "./harness-state.ts"
import { SessionLocks } from "./locks.ts"
import { SessionStore, requireSession } from "./store.ts"
import { ROOT_FIRST_INPUT } from "./system-prompt.ts"
import { Transcript as Conversation } from "./transcript.ts"

export * as Sends from "./sends.ts"

export class SendRefused extends Schema.TaggedError<SendRefused>()("SendRefused", {
  message: Schema.String,
}) {}

export const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const remoteStore = yield* RemoteStore.Service
  const fs = yield* FileSystem.FileSystem
  const secrets = yield* Secret.Service
  const attachments = yield* Attachments.Service
  const locks = yield* SessionLocks.Service
  const harnessStates = yield* HarnessStates.Service
  const conversation = yield* Conversation.Service

  const send = Effect.fn("Sends.send")(function* (
    id: Session.Id,
    text: string,
    sender: Actor = { type: "user" },
    request?: string,
    delivery?: Delivery,
    answers?: Answered,
    files: ReadonlyArray<Attachment> = [],
  ) {
    const session = yield* requireSession(sessionStore, id)

    if (request !== undefined && (yield* inboxStore.queuedFrom(sender, request))) return false
    const directory = yield* sessionStore.sessionDirectory(id)

    if (
      archived(session) ||
      (directory !== undefined && directory !== "" && !(yield* fs.exists(directory).pipe(Effect.orDie)))
    )
      return yield* new SessionNotFound({ sessionId: id, message: `${id} was archived; run a new session` })

    const sent = yield* inboxStore.sendOnce(
      id,
      withFiles(attachments, session, files)(secrets.redact(text)),
      sender,
      request,
      delivery,
      answers,
    )

    if (!sent?.row)
      return yield* new SessionNotFound({ sessionId: id, message: `${id} was archived; run a new session` })

    return sent.queued
  })

  const command = Effect.fn("Sends.command")(function* (
    id: Session.Id,
    { name, text, files, delivery }: Command.Input,
  ) {
    const known = harnessStates.of(id).commands.find((each) => each.name === name)

    if (known === undefined) return yield* new Command.CommandNotFound({ sessionId: id, command: name })

    if (known.terminal) return yield* new Command.CommandNeedsTerminal({ sessionId: id, command: name })
    yield* send(id, `/${name} ${text}`.trim(), undefined, undefined, delivery, undefined, files).pipe(
      Effect.catchTag("RequestConflict", Effect.die),
    )
  })

  const isBotAt = (id: string) => Effect.map(sessionStore.sessionIdentity(id), (row) => row?.runtime === BOT_RUNTIME)

  const admit = Effect.fn("Sends.admit")(function* (
    sender: { readonly sessionId: Session.Id; readonly projectId: Project.Id },
    input: string,
    raw: string,
    request?: string,
    delivery?: Delivery,
  ) {
    const text = secrets.redact(raw)
    const id = yield* sessionStore.resolveSession(input)

    if (id === sender.sessionId) {
      if (!(yield* isBotAt(id)))
        return yield* new SendRefused({ message: `${id} is you; a session does not send to itself` })
      yield* inboxStore.sayToUser(id, text, request)

      return { sessionId: id }
    }

    const target = yield* sessionStore.sessionIdentity(id)
    const isElsewhere = target?.projectId !== sender.projectId
    const linked = yield* inboxStore.maySend(sender.sessionId, id)
    const toBot = target?.runtime === BOT_RUNTIME

    const fromBot =
      (isElsewhere || !linked) && !toBot && (yield* isBotAt(sender.sessionId)) && (yield* sessionStore.isRoot(id))

    if (isElsewhere && !fromBot && !(toBot && linked))
      return yield* new SendRefused({
        message: `${id} belongs to another project; a message goes only to an agent of your own project`,
      })
    const creator = (yield* sessionStore.creatorOf(sender.sessionId)) ?? undefined
    const mine = creator !== undefined && "local" in creator ? creator.local : undefined

    if (!fromBot && !linked)
      return yield* new SendRefused({
        message: `${id} is not linked from this session; link them with vibest session link${mine === undefined || mine === id ? "" : ` (you may send to ${mine})`}`,
      })
    const session = yield* sessionStore.getSession(id)
    const stopped = !session || archived(session)
    const from = { type: "session" as const, sessionId: sender.sessionId, environmentId: sessionStore.environmentId }

    if (!(stopped && mine === id)) {
      if (stopped) return yield* new SessionNotFound({ sessionId: id, message: `${id} was archived` })

      if (fromBot) yield* sessionStore.linkBot(sender.sessionId, id)

      return { sessionId: id, queued: yield* send(id, text, from, request, delivery) }
    }

    const heir = yield* sessionStore.nearestAlive(sender.sessionId)

    if (heir === undefined)
      return yield* new SessionNotFound({
        sessionId: id,
        message: `${id} has ended and no session above it is running; the user reads your last reply with vibest result`,
      })

    if ("remote" in heir) {
      if (!(yield* remoteStore.sendToRemote(sender.sessionId, heir.remote, heir.session, text, request)))
        return yield* new SessionNotFound({
          sessionId: id,
          message: `${id} has ended and the session above it is in an environment unknown to this vibestd`,
        })

      return { sessionId: heir.session, environmentId: heir.remote }
    }

    yield* send(heir.local, text, from, request)

    return { sessionId: heir.local }
  })

  const relay = Effect.fn("Sends.relay")(function* (to: string, text: string, sender: Actor, request?: string) {
    const target = yield* sessionStore.sessionIdentity(to)

    if (target === undefined) return yield* new SessionNotFound({ sessionId: to, message: `no session ${to}` })
    const session = yield* sessionStore.getSession(target.id)

    if (session !== undefined && !archived(session)) {
      yield* send(target.id, text, sender, request)

      return { sessionId: target.id }
    }

    const heir = yield* sessionStore.nearestAlive(target.id)

    if (heir === undefined)
      return yield* new SessionNotFound({
        sessionId: to,
        message: `${to} has ended and no session above it is running`,
      })

    if ("remote" in heir)
      return yield* new SendRefused({
        message: `${to} has ended and the session above it is in another environment; this send is limited to local sessions`,
      })
    yield* send(heir.local, text, sender, request)

    return { sessionId: heir.local }
  })

  type Waiting = Effect.Success<ReturnType<typeof inboxStore.undeliveredTo>>[number]

  const itemOf = ({ id, delivery, sender, enqueuedAt }: Omit<Waiting, "failed">, failed?: string | null) => ({
    id,
    type: "user" as const,
    delivery,
    sender,
    ...(failed != null && { failed }),
    time: { created: enqueuedAt },
  })

  const unshown = Effect.fnUntraced(function* (id: Session.Id) {
    const facts = harnessStates.of(id)
    const rows = (yield* inboxStore.undeliveredTo(id)).filter(({ text }) => text !== ROOT_FIRST_INPUT)
    const taken = rows.filter((row) => row.status === "delivered" && commandIn(facts, row) === undefined)

    const unread =
      taken.length === 0
        ? []
        : yield* conversation.lacks(
            id,
            taken.map((row) => row.id),
          )

    return rows.filter((row) => row.status !== "delivered" || unread.includes(row.id))
  })

  const waiting = Effect.fn("Sends.waiting")(function* (id: Session.Id) {
    const session = yield* requireSession(sessionStore, id)

    const rows = isBot(session)
      ? (yield* inboxStore.undeliveredTo(id)).filter((row) => whoseWords(row) === "user" && !isInTurn(row))
      : yield* unshown(id)

    return yield* Effect.forEach(rows, (row) =>
      Effect.map(saidIn(attachments, session, row), ({ text, files }): InboxItem.Info => ({
        ...itemOf(row, row.failed),
        payload: {
          text,
          files: files.map(({ name, size }) => ({ name, mediaType: Transcript.mediaTypeOf(name), size })),
        },
      })),
    )
  })

  const update = Effect.fn("Sends.update")(function* (id: Session.Id, inboxId: number, delivery: Delivery) {
    if (!(yield* inboxStore.changeDelivery(id, inboxId, delivery)))
      return yield* new InboxItem.InboxItemNotWaiting({ sessionId: id, inboxId })
  })

  const cancel = Effect.fn("Sends.cancel")(function* (id: Session.Id, inboxId: number) {
    const session = yield* requireSession(sessionStore, id)
    const notWaiting = new InboxItem.InboxItemNotWaiting({ sessionId: id, inboxId })

    return yield* locks.withLock(id)(
      Effect.gen(function* () {
        const row = yield* inboxStore.undelivered(id, inboxId)

        if (row === undefined) return yield* notWaiting
        const { text, files } = yield* saidIn(attachments, session, row)

        const copies = yield* Effect.forEach(files, ({ name, size }) =>
          attachments.read(session, inboxId, name).pipe(
            Effect.map(({ content }) => ({ name, mediaType: Transcript.mediaTypeOf(name), size, content })),
            Effect.orDie,
          ),
        )

        const dropped = yield* inboxStore.setInboxStatus(id, [inboxId], "dropped", row.status, undefined, TAKEN_BACK)

        if (dropped.length === 0) return yield* notWaiting
        yield* attachments.remove(session, inboxId)

        return { ...itemOf(row), payload: { text, files: copies } } satisfies InboxItem.Cancelled
      }),
    )
  })

  return { send, command, admit, relay, waiting, update, cancel }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Sends") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    SessionStore.node,
    InboxStore.node,
    RemoteStore.node,
    PlatformNode.fileSystem,
    Secret.node,
    Attachments.node,
    SessionLocks.node,
    HarnessStates.node,
    Conversation.node,
  ],
})
