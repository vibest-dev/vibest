import { Duration, Option, Schema } from "effect"

import { CodeMode } from "./codemode.ts"
import { GuidedError } from "./error.ts"
import { ephemeral, SessionActor, UserActor } from "./event.ts"
import { generatedId } from "./id.ts"
import { Id as SessionId, Selector as SessionSelector } from "./session-id.ts"

export * as Automation from "./automation.ts"

const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(schema)

export const ID = Schema.String.check(Schema.isPattern(generatedId("aut"))).pipe(
  Schema.brand("Automation.ID"),
  Schema.annotate({ identifier: "AutomationId" }),
)

export type ID = typeof ID.Type

const decodeDuration = Schema.decodeUnknownOption(Schema.DurationFromString)

const SHORTHAND_UNITS = {
  ms: "millis",
  s: "seconds",
  m: "minutes",
  h: "hours",
  d: "days",
} as const

type ShorthandUnit = keyof typeof SHORTHAND_UNITS

const isShorthandUnit = (value: string): value is ShorthandUnit => value in SHORTHAND_UNITS

const normalizeDuration = (value: string): string => {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)\s*$/i.exec(value)

  if (!match) return value
  const key = match[2]!.toLowerCase()

  return isShorthandUnit(key) ? `${match[1]} ${SHORTHAND_UNITS[key]}` : value
}

export const durationMillis = (value: string) =>
  decodeDuration(normalizeDuration(value)).pipe(Option.map(Duration.toMillis))

export const DurationString = Schema.String.annotate({
  identifier: "AutomationDuration",
  description: 'A duration such as "30 seconds", "5 minutes", "2 hours", or shorthand like "30s", "5m", "2h".',
})

const zone = {
  timeZone: optional(Schema.String).annotate({
    description: "IANA time zone. Defaults to the server local time zone.",
  }),
}

export const AtTrigger = Schema.Struct({
  type: Schema.tag("at"),
  at: Schema.String.annotate({
    description:
      'An instant with an offset, a wall-clock time in timeZone such as "2026-10-27T09:00", or "in 10 minutes".',
  }),
  ...zone,
}).annotate({ identifier: "AutomationTriggerAt" })

export type AtTrigger = typeof AtTrigger.Type

export const EveryTrigger = Schema.Struct({
  type: Schema.tag("every"),
  every: DurationString,
  ...zone,
}).annotate({ identifier: "AutomationTriggerEvery" })

export type EveryTrigger = typeof EveryTrigger.Type

export const CronTrigger = Schema.Struct({
  type: Schema.tag("cron"),
  cron: Schema.String,
  ...zone,
}).annotate({ identifier: "AutomationTriggerCron" })

export type CronTrigger = typeof CronTrigger.Type

export const EventTrigger = Schema.Struct({
  type: Schema.tag("event"),
  server: Schema.NonEmptyString,
  event: Schema.NonEmptyString,
  args: optional(Schema.Record(Schema.String, Schema.Json)),
}).annotate({ identifier: "AutomationTriggerEvent" })

export type EventTrigger = typeof EventTrigger.Type

export const Trigger = Schema.Union([AtTrigger, EveryTrigger, CronTrigger, EventTrigger]).pipe(
  Schema.toTaggedUnion("type"),
  Schema.annotate({ identifier: "AutomationTrigger" }),
)

export type Trigger = typeof Trigger.Type

export const SendTarget = Schema.Struct({
  type: Schema.tag("send"),
  sessionId: SessionSelector,
}).annotate({
  identifier: "AutomationTargetSend",
  description: "Each run sends to this session of the automation's project, as vibest send does",
})

export type SendTarget = typeof SendTarget.Type

export const RunSession = Schema.Literals(["same", "new"]).annotate({
  identifier: "AutomationRunSession",
})

export type RunSession = typeof RunSession.Type

export const RunTarget = Schema.Struct({
  type: Schema.tag("run"),
  agent: Schema.NonEmptyString,
  session: optional(RunSession).annotate({
    description:
      'Whether each run wakes the automation\'s own session ("same") or starts a new one ("new"). Defaults to "new" in the API; the CLI always sets it.',
  }),
}).annotate({
  identifier: "AutomationTargetRun",
  description:
    "Each run wakes a session of this agent that belongs to this automation, started as a child of the session that created the automation",
})

export type RunTarget = typeof RunTarget.Type

export const Target = Schema.Union([SendTarget, RunTarget]).pipe(
  Schema.toTaggedUnion("type"),
  Schema.annotate({ identifier: "AutomationTarget" }),
)

export type Target = typeof Target.Type

export const PromptAction = Schema.Struct({
  type: Schema.tag("prompt"),
  prompt: Schema.NonEmptyString,
}).annotate({ identifier: "AutomationActionPrompt" })

export type PromptAction = typeof PromptAction.Type

export const CodeAction = Schema.Struct({
  type: Schema.tag("code"),
  codeFile: CodeMode.CodeFile,
  codeArgs: optional(Schema.Json),
}).annotate({ identifier: "AutomationActionCode" })

export type CodeAction = typeof CodeAction.Type

export const Action = Schema.Union([PromptAction, CodeAction]).pipe(
  Schema.toTaggedUnion("type"),
  Schema.annotate({ identifier: "AutomationAction" }),
)

export type Action = typeof Action.Type

export const StoredCodeAction = Schema.Struct({
  type: Schema.tag("code"),
  codeFile: optional(CodeMode.CodeFile),
  code: Schema.NonEmptyString.annotate({ description: "The source text read from codeFile when it was saved" }),
  codeArgs: optional(Schema.Json),
}).annotate({ identifier: "AutomationStoredActionCode" })

export type StoredCodeAction = typeof StoredCodeAction.Type

export const StoredAction = Schema.Union([PromptAction, StoredCodeAction]).pipe(
  Schema.toTaggedUnion("type"),
  Schema.annotate({ identifier: "AutomationStoredAction" }),
)

export type StoredAction = typeof StoredAction.Type

export const CodeSend = Schema.Struct({
  prompt: Schema.String.check(Schema.isPattern(/\S/)),
  target: optional(Target),
}).annotate({ identifier: "AutomationCodeSend" })

export type CodeSend = typeof CodeSend.Type

export const Actor = Schema.Union([SessionActor, UserActor]).annotate({
  identifier: "AutomationActor",
  description: "Who created the automation",
})

export type Actor = typeof Actor.Type

export const actorSessionId = (actor: Actor) => (actor.type === "session" ? actor.sessionId : undefined)

export const CodeResult = Schema.Struct({
  state: optional(Schema.Json),
  done: optional(Schema.Boolean),
  send: optional(CodeSend),
}).annotate({ identifier: "AutomationCodeResult" })

export type CodeResult = typeof CodeResult.Type

export const decodeCodeResult = Schema.decodeUnknownResult(Schema.NullOr(CodeResult), {
  onExcessProperty: "error",
})

export const Status = Schema.Literals(["active", "paused", "done"]).annotate({
  identifier: "AutomationStatus",
})

export type Status = typeof Status.Type

export const Outcome = Schema.Literals(["fired", "late", "skipped", "disabled", "failed", "expired"]).annotate({
  identifier: "AutomationOutcome",
})

export type Outcome = typeof Outcome.Type

export const EventPosition = Schema.Struct({
  cursor: optional(Schema.NullOr(Schema.String)),
  eventId: optional(Schema.String),
}).annotate({ identifier: "AutomationEventPosition" })

export type EventPosition = typeof EventPosition.Type

export const Info = Schema.Struct({
  automationId: ID,
  name: Schema.NonEmptyString,
  projectId: Schema.String,
  actor: Actor,
  trigger: Trigger,
  timeZone: Schema.String,
  action: StoredAction,
  target: optional(Target),
  invalidTarget: optional(Schema.String),
  agentSessionId: optional(SessionId),
  expiresAt: optional(Schema.Number),
  status: Status,
  nextDueAt: optional(Schema.Number),
  runCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  failures: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  lastRunAt: optional(Schema.Number),
  lastOutcome: optional(Outcome),
  lastOutput: optional(Schema.String),
  retryAt: optional(Schema.Number),
  state: optional(Schema.Json),
  eventPosition: optional(EventPosition),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
}).annotate({ identifier: "AutomationInfo" })

export type Info = typeof Info.Type

export const Event = {
  Updated: ephemeral({ type: "automation.updated", schema: { automation: Info } }),
  Removed: ephemeral({ type: "automation.removed", schema: { automationId: ID, projectId: Schema.String } }),
}

export const CreateInput = Schema.Struct({
  name: Schema.NonEmptyString,
  trigger: Trigger,
  action: Action,
  target: optional(Target),
  expiresAt: optional(Schema.String),
}).annotate({ identifier: "AutomationCreateInput" })

export type CreateInput = typeof CreateInput.Type

export const ScheduleTrigger = Schema.Union([AtTrigger, EveryTrigger, CronTrigger]).pipe(
  Schema.toTaggedUnion("type"),
  Schema.annotate({ identifier: "AutomationScheduleTrigger" }),
)

export type ScheduleTrigger = typeof ScheduleTrigger.Type

export const UpdateInput = Schema.Struct({
  trigger: optional(ScheduleTrigger),
  codeFile: optional(CodeMode.CodeFile),
  codeArgs: optional(Schema.Json),
  prompt: optional(Schema.NonEmptyString),
  target: optional(Target),
}).annotate({ identifier: "AutomationUpdateInput" })

export type UpdateInput = typeof UpdateInput.Type

export class AutomationNotFound extends GuidedError<AutomationNotFound>()(
  "AutomationNotFound",
  {
    automationId: Schema.String,
    message: Schema.String,
  },
  404,
  () => ({ action: "Run `vibest automation ls` and use a listed id." }),
) {}

export class InvalidError extends GuidedError<InvalidError>()(
  "InvalidAutomation",
  {
    message: Schema.String,
  },
  400,
  () => ({ action: "" }),
) {}
