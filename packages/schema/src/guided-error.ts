import { Effect, Schema } from "effect"
import type { Cause } from "effect"

export const ActionBy = Schema.Literals(["caller", "user"]).annotate({ identifier: "Error.ActionBy" })

export type ActionBy = typeof ActionBy.Type

export interface Guide {
  readonly message?: string
  readonly action: string
  readonly actionBy?: ActionBy
}

const guidance = {
  message: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(""))),
  action: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(""))),
  actionBy: ActionBy.pipe(Schema.withDecodingDefaultKey(Effect.succeed("caller"))),
}

type Guidance = typeof guidance

type Merged<Fields extends Schema.Struct.Fields> = Omit<Guidance, keyof Fields> & Fields

type Own<Fields extends Schema.Struct.Fields> = Omit<Fields, "action" | "actionBy">

type Erased = new (input: Given<Schema.Struct.Fields>, options?: Schema.MakeOptions) => Cause.YieldableError

type Given<Fields extends Schema.Struct.Fields> = Schema.Struct.Type<Own<Fields>> & { readonly actionBy?: ActionBy }

type Input<Fields extends Schema.Struct.Fields, Cases> = ([Cases] extends [never]
  ? Schema.Struct.MakeIn<Own<Fields>>
  : Cases) & { readonly message?: string; readonly action?: string; readonly actionBy?: ActionBy }

export const GuidedError =
  <Self, Cases = never>() =>
  <const Tag extends string, const Fields extends Schema.Struct.Fields>(
    tag: Tag,
    fields: Fields,
    httpApiStatus: number,
    guide: (error: Given<Fields>) => "message" extends keyof Fields ? Guide : Guide & { readonly message: string },
  ): Omit<Schema.Class<Self, Schema.TaggedStruct<Tag, Merged<Fields>>, Cause.YieldableError>, never> &
    (new (
      input: Input<Fields, Cases>,
      options?: Schema.MakeOptions,
    ) => Schema.TaggedStruct<Tag, Merged<Fields>>["Type"] & Cause.YieldableError) => {
    const Base: Erased = Schema.TaggedError<never>()(tag, { ...guidance, ...fields }, { httpApiStatus }) as never

    return class extends Base {
      constructor(input: Given<Fields>, options?: Schema.MakeOptions) {
        super({ actionBy: "caller", ...guide(input), ...input }, options)
      }
    } as never
  }

export const Rendered = Schema.Struct({
  _tag: Schema.String,
  message: Schema.optional(Schema.String),
  action: Schema.optional(Schema.String),
  actionBy: Schema.optional(ActionBy),
})

export const renderError = (error: typeof Rendered.Type) => {
  const message = error.message ?? ""
  const line = message === "" || message === error._tag ? error._tag : `${error._tag}: ${message}`

  if (!error.action) return line

  return `${line}\n${error.actionBy === "user" ? "Next (the user)" : "Next"}: ${error.action}`
}
