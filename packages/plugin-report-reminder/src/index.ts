import { Plugin, type PluginSession } from "@vibest/plugin/effect"
import { Effect, Stream } from "effect"

const ID = "vibest.report-reminder"

export default Plugin.define({
  id: ID,
  effect: (ctx) => {
    const remind = (session: PluginSession, execution: number) =>
      ctx.session
        .send({
          to: session.parentSessionId!,
          message: `${session.title} (${session.sessionId}) completed execution ${execution} without sending a message.`,
          request: `${ID}:${session.sessionId}:${execution}`,
        })
        .pipe(Effect.catch((e) => Effect.logWarning(`${ID}: ${e.message}`)))

    const sentNothing = (session: PluginSession) =>
      session.parentSessionId !== null && session.latest?.outcome === "succeeded" && session.latest.sentCount === 0

    const ended = (sessionId: string, execution: number) =>
      Effect.gen(function* () {
        const session = yield* ctx.session.get(sessionId)

        if (session === undefined || session.parentSessionId === null) return

        if ((yield* ctx.session.sentIn(sessionId, execution)) === 0) yield* remind(session, execution)
      })

    return Effect.gen(function* () {
      yield* ctx.event.subscribe({ types: ["session.execution.succeeded"] }).pipe(
        Stream.runForEach((event) =>
          event.type !== "session.execution.succeeded"
            ? Effect.void
            : ended(event.data.sessionId, event.data.executionId),
        ),
        Effect.forkScoped,
      )
      yield* ctx.session.list().pipe(
        Effect.flatMap((sessions) =>
          Effect.forEach(sessions, (s) => (sentNothing(s) ? remind(s, s.latest!.executionId) : Effect.void), {
            discard: true,
          }),
        ),
        Effect.forkScoped,
      )
    })
  },
})
