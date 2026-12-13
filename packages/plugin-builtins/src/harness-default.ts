import { Plugin } from "@vibest/plugin/builtin"
import { Effect } from "effect"

export const DEFAULT_HARNESS = "claude"

export const harnessDefaultPlugin = (configured: Effect.Effect<string | undefined> = Effect.undefined) =>
  Plugin.define({
    id: "vibest.harness-default",
    startPhase: "fallback",
    effect: (context) =>
      context.session.hook("start.before", (event) =>
        Effect.gen(function* () {
          if (event.harness !== undefined) return

          const available = (harness: string | undefined) =>
            event.harnesses.some((h) => h.harnessId === harness && h.status.type === "available")

          const saved = yield* configured

          if (available(saved)) event.harness = saved
          else if (available(DEFAULT_HARNESS)) event.harness = DEFAULT_HARNESS
        }),
      ),
  })
