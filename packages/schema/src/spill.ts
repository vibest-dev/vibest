import { Schema } from "effect"

export const SPILL_BYTES = 20 * 1024

export const Spilled = Schema.Struct({
  truncated: Schema.Literal(true).annotate({ description: "The answer was too large to return; the file holds it" }),
  outputFile: Schema.String.annotate({ description: "Absolute path of the file that holds the whole answer as JSON" }),
  byteCount: Schema.Int.annotate({ description: "Size of the file in bytes" }),
  outputType: Schema.String.annotate({ description: "The TypeScript type of the JSON in the file" }),
  itemCount: Schema.optionalKey(
    Schema.Int.annotate({ description: "How many items the answer's list holds: a page's data, or the array itself" }),
  ),
})

export type Spilled = typeof Spilled.Type
