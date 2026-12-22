import { assert, describe, it } from "@effect/vitest"
import { InviteCode } from "@vibest/core/environment/invite-code"
import { Environment } from "@vibest/schema/environment"

const invite = {
  publicKey: "0a".repeat(32),
  environmentId: Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
  secret: "f1".repeat(32),
  relay: "https://relay.example./",
}

describe("invite code", () => {
  it("reads back what it was made of and refuses a damaged one", () => {
    const code = InviteCode.encode(invite)
    assert.match(code, /^vbi1_[A-Za-z0-9_-]+$/)
    assert.deepStrictEqual(InviteCode.decode(code), invite)
    assert.isUndefined(InviteCode.decode(code.slice(0, 100)))
    assert.isUndefined(InviteCode.decode("root@host"))
  })
})
