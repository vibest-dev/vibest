import { SessionChat } from "@vibest/core/session/chat"
import { VibestApi } from "@vibest/protocol/api"
import { pageReply } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { PersonSession } from "./person-session.ts"

export const CommandHandler = HttpApiBuilder.group(VibestApi, "server.command", (handlers) =>
  Effect.gen(function* () {
    const chat = yield* SessionChat.Service
    const personSession = yield* PersonSession.Service

    return handlers.handle("experimental.command.list", ({ query: { sessionId } }) =>
      personSession.find("experimental.command.list", sessionId, PersonSession.PERSONS_CHAT).pipe(
        Effect.flatMap(chat.commands),
        Effect.map((data) => pageReply({ data })),
      ),
    )
  }),
)
