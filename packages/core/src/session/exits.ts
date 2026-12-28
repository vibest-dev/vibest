import { sessionLabel, type SessionId } from "@vibest/schema/id"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import {
  type SessionRow,
  harnessIdOf,
  runtimeOf,
  terminalOf,
  exitedAt,
  executionStateOf,
  isBot,
} from "../database/rows.ts"
import { Inbox } from "../inbox.ts"
import { InboxStore } from "../inbox/store.ts"
import type { Runtime } from "../runtime/registry.ts"
import { Launcher } from "./launcher.ts"
import { Screen } from "./screen.ts"
import { SessionStore } from "./store.ts"

export * as Exits from "./exits.ts"

export const HARNESS_EXITED = "the harness exited"

export const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const inbox = yield* Inbox.Service
  const { notice, closeWithNotice, inherited, recount } = yield* Launcher.Service
  const screen = yield* Screen.Service

  const lastScreen = (h: Runtime, session: SessionRow, execution: number | undefined) =>
    Effect.gen(function* () {
      const output = yield* screen.lastLines(h, terminalOf(session)?.target, session)
      const beforeWork = execution !== undefined && !(yield* sessionStore.executionTaken(session.id))

      return { how: beforeWork ? " before it started working" : "", output }
    })

  const announceExit = (h: Runtime, session: SessionRow, execution: number | undefined) =>
    Effect.gen(function* () {
      const failed = yield* lastScreen(h, session, execution)
      const lost = yield* inbox.lost(session, yield* inboxStore.pendingInbox(session.id), "it exited")

      const text = (how: string) =>
        `${sessionLabel(session)} (${harnessIdOf(session)}) exited${failed.how}${how}${failed.output}${lost}`

      if (
        execution !== undefined &&
        (yield* sessionStore.executionTaken(session.id)) &&
        (yield* closeWithNotice(
          session,
          execution,
          "failed",
          { message: HARNESS_EXITED },
          text(" during an execution"),
        ))
      )
        return

      if (execution !== undefined) yield* sessionStore.closeExecution(session.id, execution, "not_started")
      const last = yield* sessionStore.latestReply(session.id)
      yield* notice(
        session,
        text(last?.outcome === "failed" ? ` after its execution ended with an error: ${last.failure ?? ""}` : ""),
      )
    })

  const recordExit = Effect.fn("Exits.recordExit")(function* (
    h: Runtime,
    session: SessionRow,
    execution: number | undefined,
  ) {
    const cutOff = (session.process?.placedAt ?? null) === null
    const announce = !cutOff && (executionStateOf(session) === "open" || exitedAt(session) === null)
    const taken = yield* inboxStore.claimed(session.id)

    if (taken.length > 0) yield* inboxStore.returnClaimed(session.id, taken)
    const process = session.process?.id

    const endedWithVibestd =
      isBot(session) &&
      process !== undefined &&
      inherited(session.id, process) &&
      (yield* sessionStore.executionTaken(session.id))

    if (endedWithVibestd) {
      yield* sessionStore.endProcess(session.id, "restart", process)

      return
    }

    if (announce) yield* announceExit(h, session, execution)

    const ended =
      exitedAt(session) === null &&
      (cutOff
        ? yield* sessionStore.endUnstarted(
            session.id,
            `${sessionLabel(session)} never finished starting (vibestd stopped while it started); its worktree is kept and its next input starts it.`,
            session.process?.id,
            "vibestd stopped while it started",
          )
        : yield* sessionStore.endProcess(session.id, "exited", session.process?.id))

    if (ended) yield* recount(runtimeOf(session), session.projectId).pipe(Effect.ignore)

    if (!announce) yield* inbox.dropQueue(session, "it exited; send it again to resume it")
  })

  const settle = Effect.fn("Exits.settle")(function* (h: Runtime, id: SessionId, process: number | undefined) {
    const session = yield* sessionStore.getSession(id)

    if (session === undefined || session.process?.id !== process) return
    const execution = executionStateOf(session) === "open" ? yield* sessionStore.openExecution(session.id) : undefined
    yield* recordExit(h, session, execution)
  })

  return { recordExit, settle }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Exits") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SessionStore.node, InboxStore.node, Inbox.node, Launcher.node, Screen.node],
})
