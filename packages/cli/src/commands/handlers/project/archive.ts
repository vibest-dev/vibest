import { ProjectPrefix } from "@vibest/schema/id"
import { Console, Effect, Option, Path } from "effect"

import { json, userOnly, vibest } from "../../../caller.ts"
import { Runtime } from "../../../framework/runtime.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.project.commands.archive, (o) =>
  Effect.gen(function* () {
    yield* userOnly("project archive")
    const raw = Option.getOrUndefined(o.project)

    const target =
      raw === undefined
        ? {}
        : ProjectPrefix.test(raw)
          ? { project: raw }
          : { directory: (yield* Path.Path).resolve(raw) }

    const archived = yield* vibest((client) =>
      client["server.project"]["project.archive"]({ payload: { ...target, force: o.force } }),
    )

    for (const worktree of archived.keptWorktrees)
      yield* Console.error(`kept ${worktree}: it has changes; remove it yourself once you no longer need them`)
    yield* json(archived)
  }),
)
