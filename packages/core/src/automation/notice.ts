import { Automation } from "@vibest/schema/automation"
import type { ProjectNotFound } from "@vibest/schema/project"
import { Effect } from "effect"

import type { AttentionStore } from "../attention/store.ts"
import { logFailure } from "../reactor.ts"
import type { Session } from "../session.ts"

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

export interface Deps {
  readonly sessions: Session.Interface
  readonly attention: AttentionStore.Interface
  readonly projectOf: (info: Automation.Info) => Effect.Effect<Project, ProjectNotFound>
  readonly entryOf: (projectId: string) => Effect.Effect<string | undefined>
  readonly projectOfSession: (sessionId: string) => Effect.Effect<string | undefined>
}

export interface Project {
  readonly id: string
  readonly directory: string
}

export const make =
  ({ sessions, attention, projectOf, entryOf, projectOfSession }: Deps) =>
  (info: Automation.Info, reason: string, at: number, cause: Cause = "run"): Effect.Effect<void> => {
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

    const tellSession = <E>(id: string, message: string, otherwise: Effect.Effect<void, E>) =>
      sessions.send(id, message, { type: "vibest" }, request).pipe(
        Effect.asVoid,
        Effect.catchTag("SessionNotFound", () => otherwise),
      )

    const startAgent = (agent: string) =>
      Effect.gen(function* () {
        const project = yield* projectOf(info)
        const entry = yield* entryOf(project.id)

        if (entry === undefined) return yield* askUser

        yield* sessions.run({
          machine: { id: "local" },
          root: project.directory,
          projectId: project.id,
          name: info.name,
          prompt: forTarget,
          agent,
          parentSessionId: entry,
          request,
        })
      }).pipe(
        Effect.asVoid,
        Effect.tapError((error) =>
          Effect.logWarning("automation paused notice: the target agent did not start", {
            "automation.id": info.automationId,
            cause: error,
          }),
        ),
        Effect.catch(() => askUser),
      )

    const target = info.target
    const creator = Automation.actorSessionId(info.actor)

    const activateTarget =
      target === undefined
        ? askUser
        : target.type === "send"
          ? projectOfSession(target.sessionId).pipe(
              Effect.flatMap((projectId) =>
                projectId === info.projectId ? tellSession(target.sessionId, forTarget, askUser) : askUser,
              ),
            )
          : info.action.type === "code"
            ? startAgent(target.agent)
            : askUser

    const tell = creator === undefined ? activateTarget : tellSession(creator, text, activateTarget)

    return tell.pipe(logFailure("automation paused notice"))
  }
