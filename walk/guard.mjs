import { Plugin, ToolRefused } from "@vibest/plugin"
import { Effect } from "effect"

export default Plugin.define({
  id: "walk-guard",
  effect: (ctx) =>
    ctx.tool
      .hook("experimental.execute.before", (event) => {
        console.log("walk-guard asked", event.tool, JSON.stringify(event.input).slice(0, 200))

        return String(event.input.path ?? "").endsWith("secret.md")
          ? Effect.fail(new ToolRefused({ reason: "walk-guard: secret.md is off limits" }))
          : Effect.void
      })
      .pipe(Effect.asVoid),
})
