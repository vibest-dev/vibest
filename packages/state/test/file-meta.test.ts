import { describe, expect, it } from "vitest"

import {
  breadcrumbMenus,
  dirtyFolderMarks,
  fileBreadcrumb,
  fileVisual,
  filterRepoFiles,
  isImageFile,
  isMutedTreeEntry,
  relativeFilePath,
  treeRoot,
} from "../src/file-meta.ts"

describe("fileVisual and isImageFile", () => {
  it("classifies code, config, shell, markup, and image files with semantic colors", () => {
    expect(fileVisual("src/index.ts")).toEqual({ kind: "badge", badge: "TS", color: "ansi4" })
    expect(fileVisual("App.tsx")).toEqual({ kind: "badge", badge: "TS", color: "ansi4" })
    expect(fileVisual("main.js")).toEqual({ kind: "badge", badge: "JS", color: "ansi3" })
    expect(fileVisual("script.py")).toEqual({ kind: "badge", badge: "PY", color: "ansi4" })
    expect(fileVisual("lib.rs")).toEqual({ kind: "badge", badge: "RS", color: "ansi1" })
    expect(fileVisual("server.go")).toEqual({ kind: "badge", badge: "GO", color: "ansi6" })
    expect(fileVisual("tsconfig.jsonc")).toEqual({ kind: "badge", badge: "{}", color: "ansi3" })
    expect(fileVisual("README.md")).toEqual({ kind: "badge", badge: "MD", color: "ansi5" })
    expect(fileVisual(".zshrc")).toEqual({ kind: "badge", badge: "$_", color: "ansi2" })
    expect(fileVisual(".zprofile")).toEqual({ kind: "badge", badge: "$_", color: "ansi2" })
    expect(fileVisual("deploy.sh")).toEqual({ kind: "badge", badge: "$_", color: "ansi2" })
    expect(fileVisual("Cargo.toml")).toEqual({ kind: "badge", badge: "CFG", color: "ansi6" })
    expect(fileVisual("ci.yml")).toEqual({ kind: "badge", badge: "CFG", color: "ansi6" })
    expect(fileVisual("styles.scss")).toEqual({ kind: "badge", badge: "UI", color: "ansi5" })
    expect(fileVisual("logo.svg")).toEqual({ kind: "image", badge: null, color: "ansi5" })
    expect(fileVisual("shot.PNG")).toEqual({ kind: "image", badge: null, color: "ansi5" })
    expect(fileVisual("LICENSE")).toEqual({ kind: "file", badge: null, color: "muted" })
  })

  it("identifies image extensions case-insensitively", () => {
    expect(isImageFile("/tmp/a.png")).toBe(true)
    expect(isImageFile("/tmp/a.JPG")).toBe(true)
    expect(isImageFile("/tmp/a.jpeg")).toBe(true)
    expect(isImageFile("/tmp/a.gif")).toBe(true)
    expect(isImageFile("/tmp/a.webp")).toBe(true)
    expect(isImageFile("/tmp/a.svg")).toBe(true)
    expect(isImageFile("/tmp/a.ts")).toBe(false)
    expect(isImageFile("/tmp/png")).toBe(false)
  })
})

describe("treeRoot", () => {
  const repo = { key: "repo", cwd: "/repo", on: "mini" }

  it("roots a project-folder file at its project folder", () => {
    const project = { label: "Demo", directory: "/store" }
    const root = treeRoot({ path: "/store/notes.md", on: "mini", project }, () => repo)

    expect(root).toMatchObject({ cwd: "/store", on: "mini", project })
    expect(root.key).not.toBe(repo.key)
  })

  it("keeps the repository root for repository files and no file", () => {
    expect(treeRoot({ path: "/repo/src/main.ts", on: "mini" }, () => repo)).toBe(repo)
    expect(treeRoot(null, () => repo)).toBe(repo)
  })
})

describe("fileBreadcrumb", () => {
  it("names workspace and Library files relative to their own roots", () => {
    const file = { path: "/private/tmp/shop/src/app.ts", on: "mini" }
    const doc = { path: "/store/artifacts/spec.md", on: "mini", project: { label: "Demo", directory: "/store" } }

    expect(relativeFilePath(file, "/private/tmp/shop/")).toBe("src/app.ts")
    expect(relativeFilePath(doc, "/private/tmp/shop")).toBe("artifacts/spec.md")
    expect(relativeFilePath(file, "/other")).toBeNull()
  })

  it("lists siblings within the project store instead of the workspace", () => {
    const file = { path: "/store/artifacts/summary.md", on: "mini", project: { label: "Demo", directory: "/store" } }
    expect(breadcrumbMenus(file, "/repo").map((c) => [c.label, c.directory])).toEqual([
      ["Demo", "/store"],
      ["artifacts", "/store/artifacts"],
      ["summary.md", "/store/artifacts"],
    ])
    expect(breadcrumbMenus({ path: "/repo/src/main.ts", on: null }, "/repo").map((c) => c.directory)).toEqual([
      "/repo",
      "/repo/src",
      "/repo/src",
    ])
  })
  it("builds root-relative clickable segments for files inside rootCwd", () => {
    expect(fileBreadcrumb("/Users/me/vibest/src/shared/index.ts", "/Users/me/vibest")).toEqual([
      { label: "vibest", relPath: "", isFile: false },
      { label: "src", relPath: "src", isFile: false },
      { label: "shared", relPath: "src/shared", isFile: false },
      { label: "index.ts", relPath: "src/shared/index.ts", isFile: true },
    ])

    expect(fileBreadcrumb("/Users/me/vibest/README.md", "/Users/me/vibest/")).toEqual([
      { label: "vibest", relPath: "", isFile: false },
      { label: "README.md", relPath: "README.md", isFile: true },
    ])
  })

  it("shows the artifact's project label instead of its storage directory", () => {
    const file = {
      path: "/projects/prj_1/artifacts/docs/report.md",
      on: "mini",
      project: { directory: "/projects/prj_1", label: "vibest" },
    }

    expect(breadcrumbMenus(file, "/projects").map((part) => part.label)).toEqual([
      "vibest",
      "artifacts",
      "docs",
      "report.md",
    ])
  })

  it("handles files outside rootCwd or without rootCwd cleanly", () => {
    expect(fileBreadcrumb("/var/folders/tmp/report.md", "/Users/me/vibest")).toEqual([
      { label: "folders", relPath: "", isFile: false },
      { label: "tmp", relPath: "", isFile: false },
      { label: "report.md", relPath: "", isFile: true },
    ])

    expect(fileBreadcrumb("/etc/hosts", null)).toEqual([
      { label: "etc", relPath: "", isFile: false },
      { label: "hosts", relPath: "", isFile: true },
    ])
  })
})

describe("dirtyFolderMarks", () => {
  it("propagates highest-priority git marks upward (U > D > M > A) and ignores outside paths", () => {
    const marks = {
      "/repo/src/a/new.ts": "A",
      "/repo/src/a/mod.ts": "M",
      "/repo/src/b/del.ts": "D",
      "/repo/src/c/conflict.ts": "U",
      "/repo/docs/guide.md": "A",
      "/other/src/file.ts": "U",
    }

    expect(dirtyFolderMarks(marks, "/repo")).toEqual({
      src: "U",
      "src/a": "M",
      "src/b": "D",
      "src/c": "U",
      docs: "A",
    })
  })
})

describe("isMutedTreeEntry", () => {
  it("flags generated/cache directories and macOS metadata files", () => {
    for (const name of ["node_modules", "dist", "build", "target", ".turbo", ".next", ".cache", ".DS_Store"]) {
      expect(isMutedTreeEntry(name)).toBe(true)
    }

    expect(isMutedTreeEntry("src")).toBe(false)
    expect(isMutedTreeEntry("package.json")).toBe(false)
  })
})

describe("filterRepoFiles", () => {
  it("ranks filename prefix > filename substring > relative path substring > subsequence and respects limit", () => {
    const paths = ["src/m/e/t/a.ts", "src/meta/index.ts", "src/shared/file-meta.ts", "src/shared/meta.ts", "README.md"]

    expect(filterRepoFiles(paths, "meta")).toEqual([
      "src/shared/meta.ts",
      "src/shared/file-meta.ts",
      "src/meta/index.ts",
      "src/m/e/t/a.ts",
    ])

    expect(filterRepoFiles(paths, "META", 2)).toEqual(["src/shared/meta.ts", "src/shared/file-meta.ts"])
    expect(filterRepoFiles(paths, "nonexistent")).toEqual([])
  })
})
