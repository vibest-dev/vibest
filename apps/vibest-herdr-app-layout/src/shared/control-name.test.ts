import { describe, expect, it } from "vitest"

import { controlName, environmentName, otherComputer, sessionName, withControlNames } from "./control-name.ts"

describe("accessible control names", () => {
  it("distinguishes repeated actions by target and environment", () => {
    expect(controlName("Add project")).toBe("Add project")
    expect(controlName("New session in", "Shop", null)).toBe("New session in Shop")
    expect(controlName("New session in", "Shop", "Studio")).toBe("New session in Shop on Studio")
    expect(controlName("Rename tab…", "Docs")).toBe("Rename tab Docs")
  })

  it("keeps a session action stable across reordering and activity changes", () => {
    const session = { title: "Review docs", sessionId: "ses_1", environmentId: "remote", status: "working" }
    const name = (row: typeof session) => controlName("Stop session", sessionName(row, "Studio"))

    expect(name(session)).toBe("Stop session Review docs on Studio")

    const rows = [
      { ...session, title: "Plan" },
      { ...session, status: "done" },
    ]

    expect(rows.map(name)).toEqual(["Stop session Plan on Studio", name(session)])
  })

  it("numbers only equal names in display order, including their menu actions", () => {
    const rows = [
      { key: "ses_b", title: "Vibest/shop" },
      { key: "ses_a", title: "Vibest/shop" },
      { key: "ses_c", title: "Plan" },
    ]

    const actions = (tabs: typeof rows) =>
      withControlNames(tabs, (tab) => tab.title).map((tab) => controlName("Stop session", tab.controlName))

    expect(actions(rows)).toEqual(["Stop session Vibest/shop (1)", "Stop session Vibest/shop (2)", "Stop session Plan"])
    expect(actions([...rows].reverse())).toEqual([
      "Stop session Plan",
      "Stop session Vibest/shop (1)",
      "Stop session Vibest/shop (2)",
    ])
  })

  it("never speaks fallback session or environment IDs", () => {
    const entry = { title: "ses_1", sessionId: "ses_1", environmentId: "remote" }

    expect(environmentName({ environmentId: "remote", label: "remote" }, "Local")).toBe("Remote environment")
    expect(otherComputer({ environmentId: "remote", label: "studio" })).toBe("studio")
    expect(otherComputer({ environmentId: "local", label: null })).toBeNull()
    expect(sessionName(entry, entry.environmentId)).toBe("Untitled session")
    expect(sessionName(entry, "Studio (remote)")).toBe("Untitled session on Studio")
  })
})
