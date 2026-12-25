import { Plugin, type Session } from "@vibest/plugin/builtin"
import { Effect, Stream } from "effect"

const ID = "vibest.report-reminder"

export default Plugin.define({
  id: ID,
  effect: (ctx) => {
    const remind = (session: Session.Info, execution: number) =>
      ctx.session
        .send(session.parentSessionId!, {
          text: `${session.title} (${session.sessionId}) completed execution ${execution} without sending a message.`,
          requestId: `${ID}:${session.sessionId}:${execution}`,
        })
        .pipe(Effect.catch((e) => Effect.logWarning(`${ID}: ${e.message}`)))

    const ended = (session: Session.Info | undefined, execution: number) =>
      Effect.gen(function* () {
        if (session === undefined || session.parentSessionId === null) return

        if ((yield* ctx.session.workflowStatus(session.sessionId)) !== undefined) return

        if ((yield* ctx.session.sentIn(session.sessionId, execution)) === 0) yield* remind(session, execution)
      })

    return Effect.gen(function* () {
      yield* ctx.event.subscribe({ types: ["session.execution.completed"] }).pipe(
        Stream.runForEach((event) =>
          event.type !== "session.execution.completed"
            ? Effect.void
            : ctx.session
                .get(event.data.sessionId)
                .pipe(Effect.flatMap((session) => ended(session, event.data.executionId))),
        ),
        Effect.forkScoped,
      )
      yield* ctx.session.list().pipe(
        Effect.flatMap((sessions) =>
          Effect.forEach(
            sessions,
            (session) =>
              session.execution?.outcome === "completed" ? ended(session, session.execution.executionId) : Effect.void,
            { discard: true },
          ),
        ),
        Effect.forkScoped,
      )
    })
  },
})
