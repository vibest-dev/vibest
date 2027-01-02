import { Schema } from "effect"

import { Command } from "./command.ts"
import { SessionModel } from "./session-model.ts"

export * as HarnessState from "./harness-state.ts"

const Facts = Schema.Struct({
  model: Schema.optionalKey(SessionModel.InUse),
  usage: Schema.optionalKey(Schema.NullOr(SessionModel.ContextUsage)).annotateKey({
    description: "Null while the harness has not measured it",
  }),
  commands: Schema.optionalKey(Schema.Array(Command.Info)),
  variants: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        providerId: Schema.String,
        id: Schema.String,
        name: Schema.String,
        variants: Schema.Array(Schema.String),
      }),
    ),
  ).annotateKey({
    description: "The name and the efforts of each model, from a harness whose list of models leaves them out",
  }),
})

export type Facts = typeof Facts.Type

export const Report = Schema.Struct({
  ...Facts.fields,
  switched: Schema.optionalKey(
    Schema.Struct({
      switchId: Schema.String,
      failure: Schema.NullOr(Schema.String).annotate({ description: "Why the harness did not change it" }),
    }),
  ).annotateKey({ description: "What became of a switchModel that inbox.wait or inbox.subscribe handed over" }),
  rewound: Schema.optionalKey(
    Schema.Struct({
      rewindId: Schema.String,
      failure: Schema.NullOr(Schema.String).annotate({ description: "Why the harness did not go back" }),
    }),
  ).annotateKey({ description: "What became of a rewind that inbox.wait or inbox.subscribe handed over" }),
}).annotate({ identifier: "HookState", description: "What changed since the last report of this process" })

export type Report = typeof Report.Type

const FACTS = ["model", "usage", "commands", "variants"] as const

export const changedFacts = (before: Facts, now: Facts): Facts =>
  Object.fromEntries(
    FACTS.flatMap((fact) =>
      now[fact] === undefined || JSON.stringify(now[fact]) === JSON.stringify(before[fact]) ? [] : [[fact, now[fact]]],
    ),
  )
