import { assert, describe, it } from "@effect/vitest"

import { host } from "./host.ts"

describe("Claude plugin in auto mode", () => {
  it("asks the person about what the classifier blocks, and leaves what it allows and what another mod blocks", async () => {
    const h = host()
    await h.start()
    const blocked = { decision: "deny", reason: "Blocked by classifier" }
    assert.deepStrictEqual(await h.judge(blocked), { ...blocked, decision: "ask", classified: 1 })
    assert.deepStrictEqual(await h.judge({ decision: "allow" }), { decision: "allow", classified: 1 })
    const byMod = { ...blocked, plugin: "another" }
    assert.deepStrictEqual(await h.judge(byMod), { ...byMod, classified: 1 })
  })

  it("asks the person, not the classifier, about a removal Claude Code 2.1.358 calls dangerous", async () => {
    const h = host()
    await h.start()

    for (const reason of [
      "Dangerous rm operation detected: '/work/box/*/*'",
      "Claude Code can't be sure it read this command the way the shell will, so it can't rule out a dangerous removal.",
    ])
      assert.deepStrictEqual(await h.judge({ decision: "allow" }, reason), { decision: "ask", reason, classified: 0 })
  })

  it("finds a dangerous removal among the parts Claude Code 2.1.358 lists, and leaves other parts to the classifier", async () => {
    const h = host()
    await h.start()
    const parts = "This Bash command contains multiple operations. The following parts require approval: "
    const reason = "Dangerous rm operation detected: '/work/box/*/*'"
    h.state.reasons = { "touch /out/a": "touch in '/out/a' needs approval.", "rm -rf box/*/*": reason }
    assert.deepStrictEqual(await h.judge({ decision: "allow" }, parts + "touch /out/a, rm -rf box/*/*"), {
      decision: "ask",
      reason,
      classified: 0,
    })
    assert.deepStrictEqual(await h.judge({ decision: "allow" }, parts + "touch /out/a, rm -rf /out/b"), {
      decision: "allow",
      classified: 1,
    })
  })
})
