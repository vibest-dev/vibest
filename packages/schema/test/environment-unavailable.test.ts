import { assert, describe, it } from "@effect/vitest"

import {
  Environment,
  EnvironmentIncompatible,
  EnvironmentUnavailable,
  type EnvironmentStatus,
} from "../src/environment.ts"

const environmentId = Environment.Id.make("b962988c-4340-4b58-b90a-e3052eceb1af")

const unavailable = (status: EnvironmentStatus, message: string) =>
  new EnvironmentUnavailable({ environmentId, status, message })

describe("EnvironmentUnavailable", () => {
  it("only an environment added by code gets the next step for codes", () => {
    const adding = (targetType: "ssh" | "iroh") => [
      new EnvironmentUnavailable({ status: "unreachable", targetType, message: "no answer" }).action,
      new EnvironmentIncompatible({ targetType, message: "another generation" }).action,
      new EnvironmentIncompatible({ environmentId, targetType, message: "another generation" }).action,
    ]

    const known = `Update the side the message names (\`vibest upgrade\` here, \`vibest environment upgrade ${environmentId}\` there).`

    assert.deepStrictEqual(adding("ssh"), [
      "Check the SSH destination and try adding the environment again.",
      "Install the same version on the SSH destination and add the environment again.",
      known,
    ])
    assert.include(adding("iroh")[0], "vibest environment invite")
    assert.strictEqual(adding("iroh")[2], known)

    for (const action of adding("iroh")) assert.notMatch(action, /SSH/)
  })

  it("an in-flight failure warns before retrying a write; connecting and unreachable point to vibest environment ls", () => {
    const connected = unavailable("connected", "lost the line to mb during the call; it may have happened there")
    assert.equal(connected.status, "connected")
    assert.notInclude(connected.action, "nothing was sent")
    assert.strictEqual(
      connected.action,
      `The call may already have reached ${environmentId}. Check its effect there before retrying a write; \`vibest ls\` shows each environment's status.`,
    )

    for (const status of ["connecting", "unreachable"] as const) {
      const error = unavailable(status, "mb is unreachable: the connection failed")

      assert.equal(error.status, status)
      assert.strictEqual(error.action, `Run it again once vibest environment ls shows ${environmentId} as connected.`)
    }
  })

  it("login, upgrade and connectivity keep their own recovery step", () => {
    const connecting = unavailable("connecting", "still connecting to mb")
    const unreachable = unavailable("unreachable", "mb is unreachable: the connection failed")
    const login = unavailable("needs_login", "mb needs a login typed by a person")
    const upgrade = unavailable("needs_upgrade", "mb runs another vibest generation")

    assert.strictEqual(
      connecting.action,
      `Run it again once vibest environment ls shows ${environmentId} as connected.`,
    )
    assert.strictEqual(
      unreachable.action,
      `Run it again once vibest environment ls shows ${environmentId} as connected.`,
    )
    assert.equal(login.actionBy, "user")
    assert.include(login.action, `vibest environment login ${environmentId}`)
    assert.include(upgrade.action, `vibest environment upgrade ${environmentId}`)
    assert.notInclude(login.action, "nothing was sent")
    assert.notInclude(upgrade.action, "nothing was sent")
  })
})
