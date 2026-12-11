import { describe, expect, it } from "vitest"

import { isProjectSpace, isProjectTab, tabSessionKey } from "./project-space.ts"

describe("project space", () => {
  it("knows the project space and tabs on any machine", () => {
    expect(isProjectSpace("vibest-projects")).toBe(true)
    expect(isProjectSpace("mac-mini/vibest-projects")).toBe(true)
    expect(isProjectSpace("sp123")).toBe(false)
    expect(isProjectTab("mac-mini/vibest-01af")).toBe(true)
    expect(isProjectTab("mac-mini/vibest-mac-mini/ses_01af")).toBe(true)
    expect(isProjectTab("tb123")).toBe(false)
    expect(isProjectTab(null)).toBe(false)
  })

  it("reads the session of a tab, whose remote id carries its machine", () => {
    expect(tabSessionKey("vibest-ses_1")).toBe("local:ses_1")
    expect(tabSessionKey("mac-mini/vibest-mac-mini/ses_1")).toBe("mac-mini:mac-mini/ses_1")
    expect(tabSessionKey("mac-mini/tb1")).toBeNull()
  })
})
