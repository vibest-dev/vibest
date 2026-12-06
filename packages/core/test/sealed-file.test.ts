import crypto from "node:crypto"

import { assert, describe, it } from "@effect/vitest"
import { SealedFile } from "@vibest/core/effect/sealed-file"
import { Effect } from "effect"

const key = crypto.randomBytes(32)
const standard = key.toString("base64")
const url = key.toString("base64url")

const spellings = {
  standard,
  "base64url without padding": url,
  "missing padding": standard.replace(/=+$/, ""),
  "surrounding and inner whitespace": ` ${standard.slice(0, 20)}\n${standard.slice(20)}\t`,
}

describe("SealedFile.decodeKey", () => {
  for (const [name, text] of Object.entries(spellings))
    it.effect(`decodes a key Node's Buffer accepted: ${name}`, () =>
      Effect.gen(function* () {
        assert.isTrue(Buffer.from(text, "base64").equals(key))
        const decoded = yield* SealedFile.decodeKey(text, "bad key")

        assert.isTrue(Buffer.from(decoded).equals(key))
      }),
    )
})
