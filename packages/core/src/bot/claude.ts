import type { SessionId } from "@vibest/schema/id"
import { Json } from "@vibest/schema/json"
import type { InboxSignal } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, DateTime, Effect, FiberMap, Layer, Option, Schema, Stream } from "effect"
import { SecureRandom } from "effect/crypto"

import { Bus } from "../bus.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Integration } from "../harness/integration.ts"
import { Harnesses } from "../harness/registry.ts"
import { Inbox } from "../inbox.ts"
import { AUTOMATION_REQUEST, isInTurn, whoseWords } from "../inbox/sql.ts"
import { InboxStore } from "../inbox/store.ts"
import * as Reactor from "../reactor.ts"
import { Secret } from "../secret/secret.ts"
import { jsonObject } from "../session/replies.ts"
import { SessionStore } from "../session/store.ts"
import { EXECUTION_ENDED } from "../session/transition.ts"
import { CONTINUE, NOBODY_ANSWERED, REFUSED, SIGNED_OUT } from "./text.ts"

export * as BotClaude from "./claude.ts"

const EVERYDAY = [
  "--help",
  "ls",
  "result",
  "read",
  "project ls",
  "agent ls",
  "skill",
  "issue",
  "attention",
  "automation",
  "mcp ls",
  "mcp get",
  "mcp search",
  "mcp types",
]

const AUTOMATION_WITH_CODE = "Bash(vibest automation *--code-*)"

const allowed = (rules: string, id: SessionId, sentFiles: string) =>
  [
    ...[...EVERYDAY, `send ${id}`].map((command) => `Bash(vibest ${command}:*)`),
    ...rules.split(",").filter((rule) => rule !== "Bash"),
    "WebSearch",
    "WebFetch",
    `Read(/${sentFiles}/**)`,
  ].join(",")

const asking = (settings: string) => {
  const given = jsonObject(settings)
  const permissions = given?.permissions

  return JSON.stringify({
    ...given,
    permissions: { ...(Json.isJsonObject(permissions) && permissions), ask: [AUTOMATION_WITH_CODE] },
  })
}

export const argsOf = (args: ReadonlyArray<string>, id: SessionId, sentFiles: string) => [
  ...args.map((arg, n) => {
    if (args[n - 1] === "--settings") return asking(arg)

    return args[n - 1] === "--allowedTools" ? allowed(arg, id, sentFiles) : arg
  }),
  "--strict-mcp-config",
  "--setting-sources",
  "project,local",
  "-p",
  "--input-format",
  "stream-json",
  "--output-format",
  "stream-json",
  "--verbose",
  "--permission-prompt-tool",
  "stdio",
  "--replay-user-messages",
]

export const ENV = { CLAUDE_CODE_ENTRYPOINT: "vibest", VIBEST_BOT: "1" }

export const PROGRAM = "claude"

const READY = "ready"

const PERSON_ANSWERS_WITHIN = "30 minutes"

const Uuids = { user_message_uuids: Schema.optional(Schema.Array(Schema.String)) }

const Line = Schema.Union([
  Schema.Struct({ type: Schema.Literal("control_response"), response: Schema.Struct({ request_id: Schema.String }) }),
  Schema.Struct({
    type: Schema.Literal("control_request"),
    request_id: Schema.String,
    request: Schema.Struct({
      subtype: Schema.Literal("can_use_tool"),
      tool_name: Schema.String,
      input: Schema.Json,
      permission_suggestions: Schema.optional(Schema.Json),
    }),
  }),
  Schema.Struct({ type: Schema.Literal("control_cancel_request"), request_id: Schema.String }),
  Schema.Struct({ type: Schema.Literal("user"), uuid: Schema.String }),
  Schema.Struct({ type: Schema.Literal("system"), ...Uuids }),
  Schema.Struct({
    type: Schema.Literal("assistant"),
    parent_tool_use_id: Schema.optional(Schema.NullOr(Schema.String)),
    error: Schema.optional(Schema.String),
    ...Uuids,
  }),
  Schema.Struct({
    type: Schema.Literal("rate_limit_event"),
    rate_limit_info: Schema.Struct({
      unifiedWindows: Schema.Record(
        Schema.String,
        Schema.Struct({ utilization: Schema.Finite, resetsAt: Schema.Finite, status: Schema.String }),
      ),
    }),
  }),
  Schema.Struct({
    type: Schema.Literal("result"),
    is_error: Schema.Boolean,
    subtype: Schema.String,
    result: Schema.optional(Schema.String),
    errors: Schema.optional(Schema.Array(Schema.String)),
    ...Uuids,
  }),
])

type Line = typeof Line.Type

type Said<T extends Line["type"]> = Extract<Line, { readonly type: T }>

const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(Line))

const decodeAnswer = Schema.decodeUnknownOption(
  Schema.Struct({
    hookSpecificOutput: Schema.Struct({
      decision: Schema.Union([
        Schema.Struct({
          behavior: Schema.Literal("allow"),
          updatedInput: Schema.optional(Schema.Json),
          updatedPermissions: Schema.optional(Schema.Json),
        }),
        Schema.Struct({
          behavior: Schema.Literal("deny"),
          message: Schema.optional(Schema.String),
          interrupt: Schema.optional(Schema.Boolean),
        }),
      ]),
    }),
  }),
)

const limitsOf = ({ rate_limit_info: { unifiedWindows } }: Said<"rate_limit_event">) =>
  Object.entries(unifiedWindows).map(([kind, { utilization, resetsAt, status }]) => ({
    kind,
    percentUsed: status === "rejected" ? 100 : Math.round(utilization * 100),
    resetsAt: DateTime.formatIso(DateTime.makeUnsafe(resetsAt * 1000)),
  }))

const failureOf = (error: string | undefined, { result, errors, subtype }: Said<"result">) =>
  error === "authentication_failed"
    ? SIGNED_OUT
    : [error, result || errors?.join("; ") || subtype].filter(Boolean).join(": ")

export interface Talk {
  readonly id: SessionId
  readonly process: number
  readonly pid: number
  readonly first: string | undefined
  readonly write: (line: string) => Effect.Effect<unknown>
}

type Control =
  | { readonly subtype: "initialize" | "interrupt" }
  | { readonly subtype: "set_model"; readonly model: string }

export const make = Effect.gen(function* () {
  const bus = yield* Bus.Service
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const inbox = yield* Inbox.Service
  const integration = yield* Integration.Service
  const harnesses = yield* Harnesses.Service
  const secrets = yield* Secret.Service
  const random = yield* SecureRandom.SecureRandom

  const replyOf = Effect.fn("BotClaude.replyOf")(function* (id: SessionId, execution: number, lastText: string) {
    const rows = new Map(
      (yield* inboxStore.handedIn(id, execution))
        .filter((row) => isInTurn(row) && whoseWords(row) !== "nobody")
        .map((row) => [row.id, row]),
    )

    const turnBefore = yield* bus.sequenceOf(id, EXECUTION_ENDED)

    const moves = yield* bus.storedOf(id, [SessionEvent.InboxDeliveryStarted, SessionEvent.InboxDelivered], turnBefore)

    const messages = [...new Set(moves.map(({ data }) => data.messageId).toReversed())]
      .toReversed()
      .flatMap((messageId) => rows.get(messageId) ?? [])

    const last = messages.at(-1)

    if (last !== undefined && whoseWords(last) === "user" && lastText !== "") {
      yield* inboxStore.sayToUser(id, lastText)

      return lastText
    }

    const sent = messages.filter((row) => whoseWords(row) === "bot")

    if (lastText !== "")
      yield* Effect.logInfo("the last text of a bot stayed hidden", {
        "session.id": id,
        "execution.id": execution,
        sent: sent.length,
      })

    return sent.at(-1)?.text ?? ""
  })

  const onlyScheduled = Effect.fn("BotClaude.onlyScheduled")(function* (id: SessionId, execution: number) {
    const said = (yield* inboxStore.handedIn(id, execution)).filter((row) => isInTurn(row) && whoseWords(row) !== "bot")

    return said.length > 0 && said.every(({ requestId }) => requestId?.startsWith(AUTOMATION_REQUEST) === true)
  })

  const converse = Effect.fn("BotClaude.converse")(function* ({ id, process, pid, first, write }: Talk) {
    const who = { id, harness: PROGRAM, process }
    const unheard = new Map<string, Effect.Effect<number | undefined>>()
    const asked = yield* FiberMap.make<string>()
    let running: number | undefined
    let interrupted: number | undefined
    let error: string | undefined
    let rateLimits: ReturnType<typeof limitsOf> = []

    const control = (request: Control, request_id: string) =>
      write(JSON.stringify({ type: "control_request", request_id, request }))

    const say = Effect.fnUntraced(function* (content: string, onHeard: Effect.Effect<number | undefined>) {
      const uuid = yield* random.uuidV4()
      unheard.set(uuid, onHeard)
      yield* write(JSON.stringify({ type: "user", uuid, message: { role: "user", content } }))
    })

    const hear = (uuids: ReadonlyArray<string> = []) =>
      Effect.forEach(
        uuids,
        Effect.fnUntraced(function* (uuid) {
          const onHeard = unheard.get(uuid)

          if (onHeard === undefined) return
          unheard.delete(uuid)
          running = (yield* onHeard) ?? running
        }),
        { discard: true },
      )

    const sayNext: Effect.Effect<void> = Effect.gen(function* () {
      const taken = (yield* inbox.take(id, process)) ?? (yield* inbox.take(id, process, true))

      if (taken === undefined) return
      const accepted = JSON.stringify({ type: "accepted", messageIds: taken.messageIds })

      yield* say(
        taken.content,
        integration.prompt(who, accepted).pipe(
          Effect.map((turn) => turn?.executionId),
          Effect.tap(() => sayNext),
        ),
      )
    })

    const onSignal = Effect.fnUntraced(function* (signal: InboxSignal) {
      if (signal.type === "interrupt") {
        interrupted = signal.executionId
        yield* control({ subtype: "interrupt" }, yield* random.uuidV4())

        return
      }

      if (signal.switchModel != null && signal.switchModel.model !== null)
        yield* control({ subtype: "set_model", model: signal.switchModel.model.id }, signal.switchModel.switchId)
      yield* sayNext
    })

    const begin = Effect.gen(function* () {
      yield* integration.ready(id, pid, undefined, process)
      const open = yield* sessionStore.openExecution(id)

      if (open !== undefined)
        yield* say(
          first ?? CONTINUE,
          sessionStore.acceptExecution(id, open).pipe(
            Effect.as(open),
            Effect.tap(() => sayNext),
          ),
        )
      yield* inbox
        .stream(id, process)
        .pipe(Stream.runForEach(onSignal), Reactor.logFailure(`messages of the bot ${id}`), Effect.forkScoped)
    })

    const ask = Effect.fnUntraced(function* ({ request_id, request }: Said<"control_request">) {
      const adapter = yield* harnesses.get(PROGRAM)

      const answer =
        running !== undefined && (yield* onlyScheduled(id, running))
          ? Option.none()
          : yield* integration
              .request(
                id,
                process,
                adapter,
                JSON.stringify({
                  type: "asked",
                  hook_event_name: "PermissionRequest",
                  tool_name: request.tool_name,
                  tool_input: request.input,
                  permission_suggestions: request.permission_suggestions,
                }),
              )
              .pipe(Effect.timeoutOption(PERSON_ANSWERS_WITHIN))

      const decision = Option.getOrUndefined(Option.flatMap(answer, decodeAnswer))?.hookSpecificOutput.decision
      const message = Option.isNone(answer) ? NOBODY_ANSWERED : REFUSED

      if (decision?.behavior === "deny" && decision.interrupt === true) interrupted = running

      const response =
        decision?.behavior === "allow"
          ? { ...decision, updatedInput: decision.updatedInput ?? request.input }
          : { behavior: "deny", message, ...decision }

      yield* write(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id, response } }))
    })

    const end = Effect.fnUntraced(function* (line: Said<"result">) {
      yield* hear(line.user_message_uuids)
      const executionId = running
      const failure = line.is_error || line.subtype !== "success" ? failureOf(error, line) : undefined
      running = undefined
      error = undefined

      if (executionId === undefined) return

      const outcome =
        executionId === interrupted ? { interrupted: true } : failure === undefined ? undefined : { failure }

      const lastText = outcome === undefined ? secrets.redact(line.result ?? "").trim() : ""

      yield* bus.transaction(
        Effect.gen(function* () {
          const reply = yield* replyOf(id, executionId, lastText)
          yield* integration.executionEnd(
            who,
            JSON.stringify({ type: "execution.end", executionId, reply, rateLimits, ...outcome }),
          )
        }),
      )
    })

    const onLine = Effect.fnUntraced(function* (line: Line) {
      switch (line.type) {
        case "control_response":
          return line.response.request_id === READY ? yield* begin : undefined
        case "control_request":
          return yield* FiberMap.run(asked, line.request_id, ask(line))
        case "control_cancel_request":
          return yield* FiberMap.remove(asked, line.request_id)
        case "user":
          return yield* hear([line.uuid])
        case "system":
          return yield* hear(line.user_message_uuids)
        case "rate_limit_event":
          rateLimits = limitsOf(line)

          return
        case "assistant":
          yield* hear(line.user_message_uuids)

          if (line.parent_tool_use_id != null) return
          error = line.error

          if (running === undefined)
            running = (yield* integration.prompt(who, JSON.stringify({ type: "started" })))?.executionId

          return
        case "result":
          return yield* end(line)
      }
    })

    yield* control({ subtype: "initialize" }, READY)

    return (text: string) =>
      Option.match(decodeLine(text), {
        onNone: () => Effect.void,
        onSome: (line) => onLine(line).pipe(Reactor.logFailure(`a line of the bot ${id}`)),
      })
  })

  return { converse }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/BotClaude") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Bus.node,
    SessionStore.node,
    InboxStore.node,
    Inbox.node,
    Integration.node,
    Harnesses.node,
    Secret.node,
    PlatformNode.secureRandom,
  ],
})
