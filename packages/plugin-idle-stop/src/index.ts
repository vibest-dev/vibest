import { Plugin, type PluginOptions } from "@vibest/plugin/builtin"
import { Clock, Duration, Effect, Predicate, Schedule } from "effect"

const ID = "vibest.idle-stop"
const DEFAULT_IDLE_MINUTES = 30
const LONGEST_CHECK_GAP_MINUTES = 5

const positive = (value: PluginOptions[string] | undefined) =>
  Predicate.isNumber(value) && value > 0 ? value : undefined

export default Plugin.define({
  id: ID,
  effect: (ctx) => {
    const minutes = positive(ctx.options.idleMinutes) ?? DEFAULT_IDLE_MINUTES
    const idle = Duration.toMillis(Duration.minutes(minutes))
    const hours = positive(ctx.options.archiveHours)
    const archive = hours === undefined ? undefined : Duration.toMillis(Duration.hours(hours))

    const sweep = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const sessions = yield* ctx.session.list({ stopped: archive !== undefined })

      const candidates = sessions.filter(
        (s) =>
          (s.parentSessionId !== null || s.remoteParent !== undefined) &&
          (s.state === "open" || s.state === "stopped") &&
          s.execution?.outcome !== null,
      )

      const candidateIds = candidates.map((s) => s.sessionId)
      const issues = archive === undefined ? undefined : yield* ctx.session.issuesOf(candidateIds)
      const kept = archive === undefined ? undefined : yield* ctx.session.keptByAutomation(candidateIds)

      yield* Effect.forEach(
        candidates,
        (session) =>
          Effect.gen(function* () {
            const { sessionId, activeAt } = session
            const linked = issues?.get(sessionId) ?? []

            const due =
              archive !== undefined &&
              session.remoteParent === undefined &&
              !kept?.has(sessionId) &&
              now - activeAt >= archive &&
              session.needs !== "answer" &&
              linked.every(
                ({ status, updatedAt }) => (status === "done" || status === "canceled") && now - updatedAt >= archive,
              )

            if (!due && (session.state !== "open" || now - activeAt < idle)) return

            if ((yield* ctx.session.workflowStatus(sessionId)) === "running") return

            if (due) yield* ctx.session.archive(sessionId, { idleSinceAt: activeAt })
            else yield* ctx.session.stop(sessionId, { idleSinceAt: activeAt })
          }).pipe(Effect.catch((e) => Effect.logWarning(`${ID}: ${e.message}`))),
        { discard: true },
      )
    })

    return sweep.pipe(
      Effect.repeat(Schedule.spaced(Duration.minutes(Math.min(minutes, LONGEST_CHECK_GAP_MINUTES)))),
      Effect.forkScoped,
      Effect.asVoid,
    )
  },
})
