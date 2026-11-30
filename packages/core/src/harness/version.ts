import type { Harness } from "@vibest/plugin/effect"

export const tooOld = (id: string, installed: string, version: Harness.HarnessVersion) => {
  const yourself = version.update === undefined ? (version.hint ?? `update ${id} yourself`) : version.update.join(" ")

  return `${id} ${installed} is too old (requires >= ${version.min}). Run vibest harness update ${id} (or ${yourself})`
}
