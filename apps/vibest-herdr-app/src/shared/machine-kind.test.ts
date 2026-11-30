import { expect, test } from "vitest"

import { machineKind } from "./machine-kind.ts"

test("reads the kind of machine from what it reports about itself", () => {
  expect(machineKind("product=Mac mini\nmodel=Mac16,10\nkernel=\nchassis=\nvendor=\ndmi=")).toBe("mac-mini")
  expect(machineKind("product=\nmodel=MacBookPro18,3\nkernel=")).toBe("laptop")
  expect(machineKind("product=\nmodel=\nkernel=5.10\nchassis=1\nvendor=Alibaba Cloud\ndmi=Alibaba Cloud ECS")).toBe(
    "cloud",
  )
  expect(machineKind("product=\nmodel=\nkernel=5.15-microsoft-standard-WSL2\nvendor=Microsoft")).toBe("linux")
  expect(machineKind("product=\nmodel=\nkernel=6.1\nchassis=23\nvendor=Dell Inc.\ndmi=PowerEdge")).toBe("server")
  expect(machineKind("product=\nmodel=\nkernel=6.1\nchassis=\nvendor=\ndmi=")).toBeNull()
})
