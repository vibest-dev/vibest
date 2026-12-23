import { expect, it } from "vitest"

import { isProjectSpace, isProjectTab, projectSpace } from "../src/project-space.ts"

it("knows a project's space, the old shared space and the session tabs on any machine", () => {
  expect(projectSpace("prj_01af")).toBe("vibest-prj_01af")
  expect(isProjectSpace("vibest-prj_01af")).toBe(true)
  expect(isProjectSpace("mac-mini/vibest-prj_01af")).toBe(true)
  expect(isProjectSpace("vibest-projects")).toBe(true)
  expect(isProjectSpace("mac-mini/vibest-projects")).toBe(true)
  expect(isProjectSpace("sp123")).toBe(false)
  expect(isProjectTab("mac-mini/vibest-01af")).toBe(true)
  expect(isProjectTab("tb123")).toBe(false)
  expect(isProjectTab(null)).toBe(false)
})
