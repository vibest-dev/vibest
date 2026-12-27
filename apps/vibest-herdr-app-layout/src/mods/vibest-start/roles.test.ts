import { expect, it } from "vitest"

import { chosenRole } from "./roles.ts"

const roles = [{ agentId: "coordinator" }, { agentId: "general" }, { agentId: "my-reviewer" }]

it("shows the role vibestd lists first, which the session gets when none is picked", () => {
  expect(chosenRole(roles, null)?.agentId).toBe("coordinator")
})

it("shows the picked role, also one the person wrote", () => {
  expect(chosenRole(roles, "my-reviewer")?.agentId).toBe("my-reviewer")
})

it("shows no role before the list is there", () => {
  expect(chosenRole([], null)).toBeNull()
})
