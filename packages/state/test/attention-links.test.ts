import { describe, expect, it } from "vitest"

import { attentionLink, attentionLinks, plainLinks, plainPreview, sameAttentionLink } from "../src/attention-links.ts"

describe("attentionLink", () => {
  it("classifies local pages, pictures, and documents", () => {
    expect(attentionLink("artifacts/first-screen.html")).toEqual({
      kind: "page",
      target: "artifacts/first-screen.html",
      name: "first-screen.html",
    })
    expect(attentionLink("./artifacts/PREVIEW.HTM#top")).toEqual({
      kind: "page",
      target: "artifacts/PREVIEW.HTM",
      name: "PREVIEW.HTM",
    })
    expect(attentionLink("file:///work/my%20shot.png")).toEqual({
      kind: "picture",
      target: "/work/my shot.png",
      name: "my shot.png",
    })
    expect(attentionLink("doc:artifacts/notes.md#heading")).toEqual({
      kind: "document",
      target: "artifacts/notes.md",
      name: "notes.md",
    })
    expect(attentionLink("src/app.rs#L12-L20")).toEqual({
      kind: "document",
      target: "src/app.rs#L12-L20",
      name: "app.rs",
    })
    expect(attentionLink("src/app.rs:12:5")).toEqual({
      kind: "document",
      target: "src/app.rs:12:5",
      name: "app.rs",
    })
  })

  it("classifies pull requests, issues, and web addresses", () => {
    expect(attentionLink("https://github.com/Acme/Vibest/pull/218/files")).toEqual({
      kind: "pull",
      target: "https://github.com/Acme/Vibest/pull/218/files",
      name: "#218",
      repository: "acme/vibest",
      number: 218,
    })
    expect(attentionLink("i-31")).toEqual({ kind: "issue", target: "I-31", name: "I-31", number: 31 })
    expect(attentionLink("issue:I-31")).toEqual({ kind: "issue", target: "I-31", name: "I-31", number: 31 })
    expect(attentionLink("issue:iss_abc123")).toEqual({ kind: "issue", target: "iss_abc123", name: "iss_abc123" })
    expect(attentionLink("https://example.com/docs/install/")).toEqual({
      kind: "web",
      target: "https://example.com/docs/install/",
      name: "example.com/docs/install",
    })
  })

  it("ignores empty, anchor-only, and unsupported schemes", () => {
    expect(attentionLink("")).toBeNull()
    expect(attentionLink("#section")).toBeNull()
    expect(attentionLink("mailto:a@b.com")).toBeNull()
    expect(attentionLink("javascript:void(0)")).toBeNull()
    expect(attentionLink("issue:")).toBeNull()
    expect(attentionLink("https://")).toBeNull()
  })
})

describe("attentionLinks", () => {
  it("extracts links in order, deduplicating equivalent targets and skipping images and code", () => {
    const links = attentionLinks([
      'See [v1](artifacts/first-screen.html) and [notes](<artifacts/my notes.md> "Notes") and ![shot](artifacts/raw.png).',
      "Code `[x](a.md)` and ```[z](c.md)```.\n\n```\n[y](b.md)\n```\n\nPlus [pr](https://github.com/acme/vibest/pull/7) and [pr files](https://github.com/Acme/Vibest/pull/7/files) and [again](./artifacts/first-screen.html#hero).",
    ])

    expect(links.map((l) => [l.kind, l.target, l.name])).toEqual([
      ["page", "artifacts/first-screen.html", "first-screen.html"],
      ["document", "artifacts/my notes.md", "my notes.md"],
      ["pull", "https://github.com/acme/vibest/pull/7", "#7"],
    ])
    expect(
      sameAttentionLink(
        attentionLink("https://github.com/acme/vibest/pull/7")!,
        attentionLink("https://github.com/Acme/Vibest/pull/7/files")!,
      ),
    ).toBe(true)
  })
})

describe("plainPreview", () => {
  it("strips link destinations, formatting, and block prefixes onto one line", () => {
    expect(
      plainPreview(
        "# Review\n\nCheck **[the design](artifacts/first-screen.html)** and `src/app.ts`.\n\n- Second item",
      ),
    ).toBe("Review Check the design and src/app.ts. Second item")
    expect(plainPreview("One two three four", 7)).toBe("One two")
    expect(
      plainPreview("Check [README.md](README.md) and _emphasis_ for v2_stock_cache", Number.POSITIVE_INFINITY),
    ).toBe("Check README.md and emphasis for v2_stock_cache")
    expect(plainPreview("Delete ~/Downloads/*.zip and ~/tmp/*.tar?", Number.POSITIVE_INFINITY)).toBe(
      "Delete ~/Downloads/*.zip and ~/tmp/*.tar?",
    )
    expect(plainPreview("Delete *.zip and *.tar?", Number.POSITIVE_INFINITY)).toBe("Delete *.zip and *.tar?")
  })
})

describe("plainLinks", () => {
  it("replaces only Markdown links with their words and leaves paths, globs, and punctuation intact", () => {
    expect(plainLinks("Delete ~/Downloads/*.zip? Check [README.md](README.md) before deciding.")).toBe(
      "Delete ~/Downloads/*.zip? Check README.md before deciding.",
    )
    expect(plainLinks("Keep **bold**, _v2_stock_cache_, and `[x](y.md)` literal")).toBe(
      "Keep **bold**, _v2_stock_cache_, and `[x](y.md)` literal",
    )
  })
})
