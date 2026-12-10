import { Automation } from "@vibest/schema/automation"
import type { ProjectNotFound } from "@vibest/schema/project"
import { Effect } from "effect"

import type { AttentionStore } from "../attention/store.ts"
import { logFailure } from "../reactor.ts"
import type { Session } from "../session.ts"

export * as AutomationNotice from "./notice.ts"

const describeTrigger = (trigger: Automation.Trigger, tz: string): string => {
  switch (trigger.type) {
    case "at":
      return `at ${trigger.at} (${tz})`
    case "every":
      return `every ${trigger.every}`
    case "cron":
      return `cron "${trigger.cron}" (${tz})`
    case "event":
      return `on ${trigger.server} event ${trigger.event}`
  }
}

const repairSteps = (id: string) =>
  [
    `- The tools its script can call now: vibest mcp types`,
    `- Its script and last output: vibest automation get ${id}`,
    `- Replace the script with one that fits; it is checked, and the automation resumes once it passes: vibest automation update ${id} --code-file <file>`,
    `- Or remove it if it is no longer wanted: vibest automation remove ${id}`,
  ].join("\n")

const retargetSteps = (id: string) =>
  [
    `- Its prompt, target and last output: vibest automation get ${id}`,
    `- Give it a target it may send to, then resume it: vibest automation update ${id} --to <session> (or --to-agent <agent>), then vibest automation resume ${id}`,
    `- Or remove it if it is no longer wanted: vibest automation remove ${id}`,
  ].join("\n")

const quoted = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

const triggerFlags = (trigger: Automation.Trigger, tz: string) => {
  switch (trigger.type) {
    case "at":
      return `--at ${quoted(trigger.at)} --time-zone ${quoted(tz)}`
    case "every":
      return `--every ${quoted(trigger.every)}`
    case "cron":
      return `--cron ${quoted(trigger.cron)} --time-zone ${quoted(tz)}`
    case "event":
      return `--event-server ${quoted(trigger.server)} --event ${quoted(trigger.event)}`
  }
}

const recreateCommand = (info: Automation.Info) => {
  const to = info.action.to
  const target = to === undefined ? "" : "sessionId" in to ? ` --to ${to.sessionId}` : ` --to-agent ${quoted(to.agent)}`

  const action =
    info.action.type === "code" ? "--code-file <file with its script>" : `--prompt ${quoted(info.action.prompt)}`

  return `vibest automation create ${quoted(info.name)} ${triggerFlags(info.trigger, info.tz)} ${action}${target}`
}

export const orphanedText = (info: Automation.Info, reason: string): string =>
  [
    `Automation "${info.name}" (${info.id}, ${describeTrigger(info.trigger, info.tz)}) is paused and cannot be repaired:`,
    reason,
    "",
    "It acts only as the session that created it, which is archived, so no update or resume makes it run again. To keep it, remove it and create it again from a live session (or as the user):",
    `- Its script or prompt and target: vibest automation get ${info.id}`,
    `- vibest automation remove ${info.id}`,
    `- ${recreateCommand(info)}`,
  ].join("\n")

export const pausedText = (info: Automation.Info, reason: string): string =>
  [
    `Automation "${info.name}" (${info.id}, ${describeTrigger(info.trigger, info.tz)}) is paused and stays paused until ${info.action.type === "code" ? "its script is fixed" : "it is resumed"}:`,
    reason,
    "",
    "To repair it:",
    info.action.type === "code" ? repairSteps(info.id) : retargetSteps(info.id),
  ].join("\n")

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
  (info: Automation.Info, reason: string, at: number, orphaned = false): Effect.Effect<void> => {
    const text = orphaned ? orphanedText(info, reason) : pausedText(info, reason)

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

    const request = `aut:${info.id}:paused:${at}`
    const forTarget = `The session that created this automation can no longer be reached, and only the user can change it now; pass this on to the user.\n${text}`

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
            "automation.id": info.id,
            cause: error,
          }),
        ),
        Effect.catch(() => askUser),
      )

    const target = info.action.to

    const activateTarget =
      target === undefined
        ? askUser
        : "sessionId" in target
          ? projectOfSession(target.sessionId).pipe(
              Effect.flatMap((projectId) =>
                projectId === info.projectId ? tellSession(target.sessionId, forTarget, askUser) : askUser,
              ),
            )
          : info.action.type === "code"
            ? startAgent(target.agent)
            : askUser

    const tell = info.sessionId === undefined ? activateTarget : tellSession(info.sessionId, text, activateTarget)

    return tell.pipe(logFailure("automation paused notice"))
  }
