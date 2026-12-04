import { Automation } from "@vibest/schema/automation"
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
    `- The tools its script can call now: vibest mcp ls --types`,
    `- Its script and last output: vibest automation get ${id}`,
    `- Replace the script with one that fits; it is checked, and the automation resumes once it passes: vibest automation update ${id} --code-file <file>`,
    `- Or remove it if it is no longer wanted: vibest automation remove ${id}`,
  ].join("\n")

export const pausedText = (info: Automation.Info, reason: string): string =>
  [
    `Automation "${info.name}" (${info.id}, ${describeTrigger(info.trigger, info.tz)}) is paused and stays paused until its script is fixed:`,
    reason,
    "",
    "To repair it:",
    repairSteps(info.id),
  ].join("\n")

export interface Deps {
  readonly sessions: Session.Interface
  readonly attention: AttentionStore.Interface
  readonly projectOf: (info: Automation.Info) => Effect.Effect<string>
}

export const make =
  ({ sessions, attention, projectOf }: Deps) =>
  (info: Automation.Info, reason: string, at: number): Effect.Effect<void> => {
    const text = pausedText(info, reason)

    const askUser = projectOf(info).pipe(
      Effect.flatMap((projectId) =>
        attention.open(
          projectId,
          undefined,
          {
            summary: `No session that created this automation can take this; hand it to a session to repair it.\n${text}`,
          },
          { type: "vibest" },
        ),
      ),
      Effect.asVoid,
    )

    const tellCreator =
      info.sessionId === undefined
        ? askUser
        : sessions.send(info.sessionId, text, { type: "vibest" }, `aut:${info.id}:paused:${at}`).pipe(
            Effect.asVoid,
            Effect.catchTag("NoSuchSession", () => askUser),
          )

    return tellCreator.pipe(logFailure("automation paused notice"))
  }
