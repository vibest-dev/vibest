import { Automation } from "@vibest/schema/automation"
import { ProjectNotFound } from "@vibest/schema/project"
import { Session as DomainSession } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Option, Schema } from "effect"

import { AttentionStore } from "../attention/store.ts"
import { archived } from "../database/rows.ts"
import { ProjectStore } from "../project/store.ts"
import { logFailure } from "../reactor.ts"
import { Session } from "../session.ts"
import { SessionStore } from "../session/store.ts"

export * as AutomationNotice from "./notice.ts"

const describeTrigger = (trigger: Automation.Trigger, timeZone: string): string => {
  switch (trigger.type) {
    case "at":
      return `at ${trigger.at} (${timeZone})`
    case "every":
      return `every ${trigger.every}`
    case "cron":
      return `cron "${trigger.cron}" (${timeZone})`
    case "event":
      return `on ${trigger.server} event ${trigger.event}`
  }
}

const repairSteps = (id: string) =>
  [
    `- The tools its code can call now: vibest mcp types`,
    `- Its code and last output: vibest automation get ${id}`,
    `- Put code that fits into a file of your codemode folder and replace it; it is checked, and the automation resumes once it passes: vibest automation update ${id} --code-file <file name>`,
    `- Or remove it if it is no longer wanted: vibest automation remove ${id}`,
  ].join("\n")

const targetSteps = (id: string) =>
  [
    `- Its target and last output: vibest automation get ${id}`,
    `- Point it at a session of this project, then resume it: vibest automation update ${id} --send-to <session>, then vibest automation resume ${id}`,
    `- Or remove it, and create it again from a living session if it is still wanted: vibest automation remove ${id}`,
  ].join("\n")

export type Cause = "run" | "target"

export const pausedText = (info: Automation.Info, reason: string, cause: Cause = "run"): string => {
  const code = cause === "run" && info.action.type === "code"

  return [
    `Automation "${info.name}" (${info.automationId}, ${describeTrigger(info.trigger, info.timeZone)}) is paused and stays paused until ${code ? "its code is fixed" : "it has a target it can reach and is resumed"}:`,
    reason,
    "",
    "To repair it:",
    code ? repairSteps(info.automationId) : targetSteps(info.automationId),
  ].join("\n")
}

export interface Interface {
  readonly paused: (
    info: Automation.Info,
    reason: string,
    at: number,
    cause?: Cause,
    refused?: Automation.Target,
  ) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/AutomationNotice") {}

export const make = Effect.gen(function* () {
  const sessions = yield* Session.Service
  const attention = yield* AttentionStore.Service
  const sessionStore = yield* SessionStore.Service
  const projectStore = yield* ProjectStore.Service

  const projectOf = (info: Automation.Info) =>
    projectStore
      .projectDirectory(info.projectId)
      .pipe(
        Effect.flatMap((directory) =>
          directory === undefined
            ? Effect.fail(new ProjectNotFound({ projectId: info.projectId }))
            : Effect.succeed({ id: info.projectId, directory }),
        ),
      )

  const projectOfSession = (sessionId: string) =>
    sessionStore.resolveSession(sessionId).pipe(
      Effect.flatMap(sessionStore.sessionIdentity),
      Effect.map((identity) =>
        identity === undefined ? undefined : { projectId: identity.projectId, sessionId: identity.id },
      ),
      Effect.orElseSucceed(() => undefined),
    )

  const isArchived = (sessionId: string) =>
    sessionStore.resolveSession(sessionId).pipe(
      Effect.flatMap(sessionStore.getSession),
      Effect.map((session) => session !== undefined && archived(session)),
      Effect.orElseSucceed(() => false),
    )

  const paused = (
    info: Automation.Info,
    reason: string,
    at: number,
    cause: Cause = "run",
    refused = info.target,
  ): Effect.Effect<void> => {
    const text = pausedText(info, reason, cause)

    const askUser = projectOf(info).pipe(
      Effect.flatMap((project) =>
        attention.open(
          project.id,
          undefined,
          {
            summary: `Neither the session that created this automation nor its target can take this; hand it to a session to repair it.\n${text}`,
          },
          { type: "vibest" },
        ),
      ),
      Effect.asVoid,
    )

    const request = `aut:${info.automationId}:paused:${at}`
    const forTarget = `The session that created this automation can no longer be reached, so its target repairs it.\n${text}`

    const tellSession = <E>(id: DomainSession.Id, message: string, otherwise: Effect.Effect<void, E>) =>
      sessions.send(id, message, { type: "vibest" }, request).pipe(
        Effect.asVoid,
        Effect.catchTag("SessionNotFound", () => otherwise),
      )

    const target = info.target
    const creator = Automation.actorSessionId(info.actor)

    const nobodyLeft =
      cause === "target" && creator !== undefined && refused?.type !== "run"
        ? Effect.forEach(new Set([creator, refused?.sessionId ?? creator]), isArchived).pipe(
            Effect.flatMap((gone) => (gone.every(Boolean) ? Effect.void : askUser)),
          )
        : askUser

    const acceptedCreator =
      creator === undefined ? undefined : Option.getOrUndefined(Schema.decodeUnknownOption(DomainSession.Id)(creator))

    const activateTarget =
      target?.type === "send"
        ? projectOfSession(target.sessionId).pipe(
            Effect.flatMap((found) =>
              found !== undefined && found.projectId === info.projectId
                ? tellSession(found.sessionId, forTarget, nobodyLeft)
                : askUser,
            ),
          )
        : nobodyLeft

    const tell = acceptedCreator === undefined ? activateTarget : tellSession(acceptedCreator, text, activateTarget)

    return tell.pipe(logFailure("automation paused notice"))
  }

  return Service.of({ paused })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Session.node, AttentionStore.node, SessionStore.node, ProjectStore.node],
})
