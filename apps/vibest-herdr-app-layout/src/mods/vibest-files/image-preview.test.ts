import type { exec } from "herdr"
import { expect, it } from "vitest"

import { copyPreview, previewCachePath } from "../../shared/image-preview.ts"

it("keeps the same path on two machines in two cache files", () => {
  const path = `/${"deep/".repeat(30)}shot.PNG`

  const cached = [null, "mac-mini", "vps"].map((on) => previewCachePath({ path, on }))

  expect(new Set(cached).size).toBe(3)
  expect(cached.every((file) => file.endsWith(".png"))).toBe(true)
})

it("copies through hc only for a file on another machine", async () => {
  const calls: (readonly string[])[] = []

  const run: typeof exec = async (_command, args = []) => {
    calls.push(args)

    return { code: calls.length - 1, stdout: "", stderr: "" }
  }

  expect(await copyPreview(run, { path: "/a.png", on: null }, "/cache/a.png")).toBe("")
  expect(await copyPreview(run, { path: "/a.png", on: "vps" }, "/cache/b.png")).toBe("Unable to load image preview")
  expect(await copyPreview(run, { path: "/a.png", on: "vps" }, "/cache/b.png")).toContain("too large")
  expect(calls[0]?.[1]).not.toContain("hc exec")
  expect(calls[1]?.[1]).toContain("hc exec")
  expect(calls[1]?.slice(3)).toEqual(["/a.png", "/cache/b.png", "vps", "8388608"])
})
