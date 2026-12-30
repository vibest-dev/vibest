import type { HostOption } from "@vibest/state/folder-chooser"
import { describe, expect, it } from "vitest"

import { edgeHostMark, hostIndex, hostMenuKeyAction, initialHostMark, orderHosts, stepHostMark } from "./hosts.ts"

const PLAIN = { control: false, platform: false, alt: false }

const host = (
  environmentId: string,
  label: string,
  opts: { isLocal?: boolean; offline?: string | null } = {},
): HostOption => ({
  environmentId,
  label,
  isLocal: opts.isLocal ?? false,
  iconMachine: opts.isLocal ? null : environmentId,
  offline: opts.offline ?? null,
})

describe("vibest-add-project computer menu", () => {
  const unordered: readonly HostOption[] = [
    host("west", "west-gpu", { offline: "Cannot be reached" }),
    host("zebra", "zebra-box"),
    host("ant6", "ant6", { offline: "Cannot be reached" }),
    host("beta", "Beta-Mac"),
    host("local", "This Mac", { isLocal: true }),
    host("alpha", "alpha-vm"),
    host("cloud", "cloud-dev", { offline: "Connecting…" }),
    host("mini", "mini-lab"),
  ]

  it("orders this computer first, then reachable computers by name, then unreachable by name", () => {
    const ordered = orderHosts(unordered)

    expect(ordered.map((h) => h.label)).toEqual([
      "This Mac",
      "alpha-vm",
      "Beta-Mac",
      "mini-lab",
      "zebra-box",
      "ant6",
      "cloud-dev",
      "west-gpu",
    ])
  })

  it("navigates and picks only reachable computers with keyboard keys", () => {
    const ordered = orderHosts(unordered)

    expect(initialHostMark(ordered, "mini")).toBe("mini")
    expect(initialHostMark(ordered, "ant6")).toBe("local")

    expect(stepHostMark(ordered, "local", "down")).toBe("alpha")
    expect(stepHostMark(ordered, "zebra", "down")).toBe("local")
    expect(stepHostMark(ordered, "local", "up")).toBe("zebra")

    expect(edgeHostMark(ordered, true)).toBe("local")
    expect(edgeHostMark(ordered, false)).toBe("zebra")

    expect(hostIndex(ordered, "zebra")).toBe(4)
    expect(hostIndex(ordered, null)).toBe(-1)

    expect(hostMenuKeyAction(ordered, "local", { key: "down", modifiers: PLAIN })).toEqual({
      kind: "mark",
      hostId: "alpha",
    })
    expect(hostMenuKeyAction(ordered, "alpha", { key: "enter", modifiers: PLAIN })).toEqual({
      kind: "pick",
      host: ordered[1],
    })
    expect(hostMenuKeyAction(ordered, "ant6", { key: "enter", modifiers: PLAIN })).toEqual({
      kind: "close",
      focusTrigger: false,
    })
    expect(hostMenuKeyAction(ordered, "local", { key: "escape", modifiers: PLAIN })).toEqual({
      kind: "close",
      focusTrigger: true,
    })
    expect(hostMenuKeyAction(ordered, "local", { key: "tab", modifiers: PLAIN })).toEqual({
      kind: "close",
      focusTrigger: false,
    })
  })
})
