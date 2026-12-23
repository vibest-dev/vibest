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

  it("no status promises a write was never sent or safe to repeat", () => {
    for (const status of ["connecting", "unreachable", "connected"] as const) {
      const error = unavailable(status, "lost the line to mb during the call; it may have happened there")

      assert.equal(error.status, status)
      assert.notInclude(error.action, "nothing was sent")
      assert.match(error.action, /before retrying a write/)
    }
  })

  it("login, upgrade and connectivity keep their own recovery step", () => {
    const connecting = unavailable("connecting", "still connecting to mb; try again in a moment")
    const unreachable = unavailable("unreachable", "mb is unreachable: the connection failed")
    const login = unavailable("needs_login", "mb needs a login typed by a person")
    const upgrade = unavailable("needs_upgrade", "mb runs another vibest generation")

    assert.include(connecting.action, `Retry in a few seconds; ${environmentId} is connecting`)
    assert.include(unreachable.action, `Retry once ${environmentId} is reachable`)
    assert.equal(login.actionBy, "user")
    assert.include(login.action, `vibest environment login ${environmentId}`)
    assert.include(upgrade.action, `vibest environment upgrade ${environmentId}`)
    assert.notInclude(login.action, "nothing was sent")
    assert.notInclude(upgrade.action, "nothing was sent")
  })
})
