import { Plugin } from "@vibest/plugin/builtin"
import type { Harness } from "@vibest/plugin/builtin"
import { Effect } from "effect"

export const harnessPlugin = (definition: Harness.HarnessDefinition) =>
  Plugin.define({
    id: `vibest.harness-${definition.id}`,
    effect: (ctx) => ctx.harness.transform((editor) => editor.add(definition)).pipe(Effect.asVoid),
  })
