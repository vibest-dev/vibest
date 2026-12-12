import { assert, describe, it } from "@effect/vitest"

import { MachineUnavailable } from "../src/machine.ts"

describe("MachineUnavailable", () => {
  it("a disconnected in-flight call is not described as never sent or safe to repeat", () => {
    const lost = new MachineUnavailable({
      machine: "mb",
      status: "connected",
      message:
        "lost the line to mb during the call (the connection failed); it may have happened there; check, then retry",
    })

    assert.equal(lost.status, "connected")
    assert.notInclude(lost.action, "nothing was sent")
    assert.match(lost.action, /check its effect there before retrying a write/)
    assert.notMatch(lost.action, /^Retry/)
  })

  it("preflight guidance stays when the call is known not to have left", () => {
    const connecting = new MachineUnavailable({
      machine: "mb",
      status: "connecting",
      message: "still connecting to mb; try again in a moment",
    })

    const unreachable = new MachineUnavailable({
      machine: "mb",
      status: "unreachable",
      message: "mb is unreachable: the connection failed",
    })

    const login = new MachineUnavailable({
      machine: "mb",
      status: "needs_login",
      message: "mb needs a login typed by a person",
    })

    const upgrade = new MachineUnavailable({
      machine: "mb",
      status: "needs_upgrade",
      message: "mb runs another vibest generation",
    })

    assert.include(connecting.action, "nothing was sent")
    assert.match(connecting.action, /connecting/)
    assert.include(unreachable.action, "nothing was sent")
    assert.equal(login.actionBy, "user")
    assert.match(login.action, /vibest machine login mb/)
    assert.match(upgrade.action, /vibest machine upgrade mb/)
  })
})
