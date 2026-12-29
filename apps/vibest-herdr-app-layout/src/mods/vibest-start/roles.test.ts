import { expect, it } from "vitest"

import { chosenRole, isSoleHarness, isSoleRole } from "./roles.ts"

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

it("identifies sole role and sole installed harness choices", () => {
  expect(isSoleRole([{ agentId: "general" }], { agentId: "general" })).toBe(true)
  expect(isSoleRole(roles, { agentId: "coordinator" })).toBe(false)
  expect(isSoleRole([], null)).toBe(false)

  expect(
    isSoleHarness(
      [
        { id: "pi", availability: "available" },
        { id: "claude", availability: "missing" },
      ],
      { id: "pi" },
    ),
  ).toBe(true)

  expect(
    isSoleHarness(
      [
        { id: "pi", availability: "available" },
        { id: "claude", availability: "setup" },
      ],
      { id: "pi" },
    ),
  ).toBe(false)

  expect(isSoleHarness([{ id: "pi", availability: "available" }], null)).toBe(false)
})
