import { Identifier } from "@vibest/schema/identifier"
import { Effect } from "effect"
import { SecureRandom } from "effect/crypto"

export const identifierSequence = Effect.fn("Identifier.sequence")(function* (order: "ascending" | "descending") {
  const random = yield* SecureRandom.SecureRandom
  let lastTimestamp = 0
  let counter = 0

  return (timestamp: number) =>
    Effect.suspend(() => {
      if (timestamp !== lastTimestamp) {
        lastTimestamp = timestamp
        counter = 0
      }

      const prefix = Identifier.encode(order === "descending", timestamp, ++counter, "")

      return Effect.map(random.randomBytes(Identifier.SUFFIX_LENGTH), (bytes) => prefix + Identifier.suffixOf(bytes))
    })
})
