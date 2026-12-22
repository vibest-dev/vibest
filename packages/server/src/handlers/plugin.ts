import { Plugins } from "@vibest/core/plugin"
import { VibestApi } from "@vibest/protocol/api"
import { pageReply } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const PluginHandler = HttpApiBuilder.group(VibestApi, "server.plugin", (handlers) =>
  Effect.gen(function* () {
    const plugins = yield* Plugins.Service

    return handlers.handle("plugin.list", () =>
      plugins.settled.pipe(
        Effect.andThen(Effect.all({ data: plugins.list, problems: plugins.configProblems })),
        Effect.map(({ data, problems }) => ({ ...pageReply({ data }), problems })),
      ),
    )
  }),
)
