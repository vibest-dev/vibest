import fs from "node:fs"

import type { Harness } from "@vibest/plugin/effect"
import { Predicate, type Schema } from "effect"

import { agy as agyDefinition, agyExecutionEnd, replyAfterLastUserInput } from "./agy.ts"

const transcriptNamedBy = (event: Schema.JsonObject) => {
  const named = event.transcriptPath

  if (!Predicate.isString(named) || !named.startsWith("/")) return ""

  try {
    return fs.readFileSync(named, "utf8")
  } catch {
    return ""
  }
}

export const agy: Harness.HarnessDefinition = {
  ...agyDefinition,
  executionEnd: (event) => {
    const end = agyExecutionEnd(event)

    return end === undefined ? undefined : { ...end, reply: replyAfterLastUserInput(transcriptNamedBy(event)) }
  },
}
