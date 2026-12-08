import crypto from "node:crypto"

import { Effect } from "effect"
import { describe, expect, it } from "vitest"

import { verifySkillDigest } from "../src/helpers.ts"

const body = "# Skill\n"
const digest = `sha256:${crypto.createHash("sha256").update(body, "utf8").digest("hex")}`
const uri = "skill://pdf/SKILL.md"

const refusal = (expected: string, text: string) =>
  Effect.runPromise(Effect.flip(verifySkillDigest("srv", uri, expected, [{ uri, text }]))).then(
    (error) => error.message,
  )

describe("verifySkillDigest", () => {
  it("accepts content whose SHA-256 matches, in either case", async () => {
    await expect(
      Effect.runPromise(verifySkillDigest("srv", uri, digest.toUpperCase(), [{ uri, text: body }])),
    ).resolves.toBeUndefined()
  })

  it("refuses tampered content and a digest that is not sha256", async () => {
    expect(await refusal(digest, `${body}evil`)).toMatch(/^SHA-256 digest mismatch for "skill:\/\/pdf\/SKILL.md"/)
    expect(await refusal("md5:abc", body)).toMatch(/^Unsupported skill resource digest format/)
  })
})
