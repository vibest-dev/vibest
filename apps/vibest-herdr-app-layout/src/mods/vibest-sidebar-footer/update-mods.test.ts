import { describe, expect, it } from "vitest"

import { RELEASES, type UpdateHost, updateMods, type UpdateOffer, updateOffer } from "./update-mods.ts"

interface Call {
  readonly command: string
  readonly args: readonly string[]
}

const fakeHost = (answers: {
  install?: { code: number; stdout: string; stderr: string }
  files?: Record<string, string>
}) => {
  const calls: Call[] = []
  const written: Record<string, string> = {}
  const files = { ...answers.files }

  const host: UpdateHost = {
    exec: async (command, args) => {
      calls.push({ command, args })

      if (command === "sh") return answers.install ?? { code: 0, stdout: "/tmp/u1\nvibest-sidebar\n", stderr: "" }

      return { code: 0, stdout: "", stderr: "" }
    },
    readTextFile: async (path) => files[path] ?? null,
    writeTextFile: async (path, text, expected) => {
      expect(expected).toBe(files[path] ?? null)
      written[path] = text

      return null
    },
    appHome: () => "/home/app",
  }

  return { host, calls, written }
}

const shipped = JSON.stringify({ app: { "cmd-b": "vibest-sidebar.toggle" } })

describe("updateOffer", () => {
  it("offers an accepted layout older than vibestd its update and names both versions", () => {
    expect(updateOffer(false, "0.0.5", "0.0.6")).toEqual({ shown: true, versions: "Layout 0.0.5, vibest 0.0.6" })
    expect(updateOffer(false, "0.0.6-beta.2", "0.0.6").shown).toBe(true)
  })

  it("offers nothing to an accepted layout as new as vibestd or newer, or when a version is not known", () => {
    const nothing: UpdateOffer = { shown: false, versions: null }

    expect(updateOffer(false, "0.0.6", "0.0.6")).toEqual(nothing)
    expect(updateOffer(false, "0.0.6", "0.0.6-beta.2")).toEqual(nothing)
    expect(updateOffer(false, "0.0.7", "0.0.6")).toEqual(nothing)
    expect(updateOffer(false, undefined, "0.0.6")).toEqual(nothing)
    expect(updateOffer(false, "0.0.6", "")).toEqual(nothing)
  })

  it("offers a refused layout the update whatever its version", () => {
    expect(updateOffer(true, undefined, "0.0.6")).toEqual({ shown: true, versions: null })
    expect(updateOffer(true, "0.0.7", "0.0.6")).toEqual({ shown: true, versions: null })
    expect(updateOffer(true, "0.0.5", "0.0.6").shown).toBe(true)
  })
})

describe("updateMods", () => {
  it("installs the release asset of the running vibestd into the app home and merges keys.json keeping the person's bindings", async () => {
    const mine = JSON.stringify({ app: { "cmd-b": "my-mod.toggle", "cmd-k": "other.thing" } })

    const { host, calls, written } = fakeHost({
      files: { "/tmp/u1/tree/keys.json": shipped, "/home/app/keys.json": mine },
    })

    expect(await updateMods(host, "1.2.3")).toEqual({ step: "done", error: "" })

    const install = calls.find((c) => c.command === "sh")!

    expect(install.args.slice(3)).toEqual([`${RELEASES}/v1.2.3`, "vibest-herdr-app-layout-1.2.3.tar.gz", "/home/app"])
    expect(calls.at(-1)).toEqual({ command: "rm", args: ["-rf", "/tmp/u1"] })
    expect(written).toEqual({})
  })

  it("adds the archive's bindings the person does not have", async () => {
    const { host, written } = fakeHost({
      files: { "/tmp/u1/tree/keys.json": shipped, "/home/app/keys.json": JSON.stringify({ app: {} }) },
    })

    expect(await updateMods(host, "1.2.3")).toEqual({ step: "done", error: "" })
    expect(JSON.parse(written["/home/app/keys.json"]!)).toEqual({ app: { "cmd-b": "vibest-sidebar.toggle" } })
  })

  it("fails with one short line and runs nothing when vibestd's version is not known", async () => {
    const { host, calls } = fakeHost({})

    expect(await updateMods(host, "")).toEqual({ step: "failed", error: "vibest did not report its version" })
    expect(calls).toEqual([])
  })

  it("fails with the install script's first error line and writes no keys", async () => {
    const { host, written } = fakeHost({
      install: { code: 1, stdout: "", stderr: "the checksum does not match\nmore\n" },
      files: { "/home/app/keys.json": "{}" },
    })

    expect(await updateMods(host, "1.2.3")).toEqual({ step: "failed", error: "the checksum does not match…" })
    expect(written).toEqual({})
  })
})
