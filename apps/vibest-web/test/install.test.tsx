import fs from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

const app = path.resolve(import.meta.dirname, "..")
const read = (name: string) => fs.readFileSync(path.join(app, name), "utf8")

const pngSize = (name: string) => {
  const bytes = fs.readFileSync(path.join(app, "public", name))

  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`
}

describe("Installing the web UI as an app", () => {
  it("has a standalone manifest whose icons exist in the sizes they claim", () => {
    const manifest = JSON.parse(read("public/manifest.webmanifest"))

    expect(manifest).toMatchObject({ name: "vibest", start_url: "/", scope: "/", display: "standalone" })

    const icons: { src: string; sizes: string; purpose: string }[] = manifest.icons

    expect(icons.map((i) => `${i.sizes} ${i.purpose}`)).toEqual(["192x192 any", "512x512 any", "512x512 maskable"])

    for (const icon of icons) expect(pngSize(icon.src.slice(1))).toBe(icon.sizes)
  })

  it("links the manifest, the home screen icon and the notch-aware viewport from the page", () => {
    const page = read("index.html")

    expect(page).toContain('<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials" />')
    expect(page).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />')
    expect(page).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />')
    expect(page).toContain("viewport-fit=cover")
    expect(pngSize("apple-touch-icon.png")).toBe("180x180")
  })

  it("keeps the service worker out of API traffic", () => {
    const worker = read("public/sw.js")

    expect(worker).toContain('addEventListener("notificationclick"')
    expect(worker).not.toContain('addEventListener("fetch"')
    expect(worker).not.toContain("caches.")
  })
})
