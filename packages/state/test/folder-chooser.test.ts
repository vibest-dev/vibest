import { describe, expect, it } from "vitest"

import { environmentOf, LOCAL, MINI } from "../fakes/vibest-mock.ts"
import {
  chooserHosts,
  ChooserState,
  cloneErrorLine,
  isGitUrl,
  listRows,
  projectParents,
  repoNameFromUrl,
} from "../src/folder-chooser.ts"
import { emptyState } from "../src/watch-state.ts"

const localHost = (isMac = true) => ({
  environmentId: LOCAL,
  label: isMac ? "This Mac" : "This computer",
  isLocal: true,
  iconMachine: null,
  offline: null,
})

const remoteHost = () => ({
  environmentId: MINI,
  label: "devbox",
  isLocal: false,
  iconMachine: MINI,
  offline: null,
})

describe("folder-chooser paths & URLs", () => {
  it("recognizes https, ssh, and scp Git URLs and extracts repository names", () => {
    expect(isGitUrl("https://github.com/vibest-dev/kiln.git")).toBe(true)
    expect(isGitUrl("git@github.com:vibest-dev/kiln.git")).toBe(true)
    expect(isGitUrl("/Users/sam/code")).toBe(false)
    expect(isGitUrl("kiln")).toBe(false)
    expect(repoNameFromUrl("https://github.com/vibest-dev/kiln.git")).toBe("kiln")
    expect(repoNameFromUrl("git@github.com:vibest-dev/shop/")).toBe("shop")
    expect(cloneErrorLine("event stream failed: git clone https://x/y: fatal: repo not found\n", "https://x/y")).toBe(
      "fatal: repo not found",
    )
    expect(projectParents(["/Users/sam/code/a", "/Users/sam/code/b", "/Users/sam/work/c"])).toEqual([
      "/Users/sam/code",
      "/Users/sam/work",
    ])
  })
})

describe("ChooserState", () => {
  it("lists local host first and reports offline reasons for disconnected environments", () => {
    const state = {
      ...emptyState(""),
      localEnvironmentId: LOCAL,
      environments: [
        environmentOf(MINI, "mini", "needs_login"),
        environmentOf("env_up", "cloud", "connected"),
        environmentOf("env_old", "oldbox", "needs_upgrade"),
      ],
    }

    const hosts = chooserHosts(state, true)
    expect(hosts.map((h) => [h.label, h.offline])).toEqual([
      ["This Mac", null],
      ["mini", "Needs a login"],
      ["cloud", null],
      ["oldbox", "Runs another vibest version"],
    ])
  })

  it("loads home, opens last project ancestors, filters likely repos, and cascades single-child folders", () => {
    const chooser = new ChooserState(true)
    const projects = new Set(["/Users/sam/code/shop"])

    expect(chooser.beginHost(localHost(), "/Users/sam/code/shop")).toEqual({
      suggestions: true,
      home: true,
      dirs: [],
    })

    const toFetch = chooser.onHomeLoaded(
      LOCAL,
      {
        directory: "/Users/sam",
        userHome: "/Users/sam",
        data: [
          { name: "code", repository: false },
          { name: "deep", repository: false },
          { name: ".hidden", repository: false },
        ],
      },
      "/Users/sam/code/shop",
      projects,
      "",
    )

    expect(toFetch).toEqual(["/Users/sam/code"])

    chooser.onSuggestions(LOCAL, {
      kind: "loaded",
      dirs: ["/Users/sam/code/shop", "/Users/sam/code/kiln", "/Users/sam/work/api"],
    })

    chooser.onDirLoaded(
      LOCAL,
      "/Users/sam/code",
      {
        kind: "loaded",
        entries: [
          { name: "kiln", repository: true },
          { name: "shop", repository: true },
        ],
      },
      projects,
      "",
    )

    const listed = chooser.list("", projects, ["/Users/sam/code"])
    expect(listed.near.map((r) => [r.name, r.sub])).toEqual([
      ["kiln", "~/code"],
      ["api", "~/work"],
    ])
    expect(listRows(listed).map((r) => r.name)).toEqual(["kiln", "api", "/", "~", "code", "kiln", "shop", "deep"])

    expect(chooser.openTreeRow("h:/Users/sam/deep", projects)).toEqual(["/Users/sam/deep"])

    const next = chooser.onDirLoaded(
      LOCAL,
      "/Users/sam/deep",
      { kind: "loaded", entries: [{ name: "only", repository: false }] },
      projects,
      "",
    )

    expect(next).toEqual(["/Users/sam/deep/only"])

    chooser.onDirLoaded(
      LOCAL,
      "/Users/sam/deep/only",
      { kind: "loaded", entries: [{ name: "leaf", repository: true }] },
      projects,
      "",
    )

    expect(listRows(chooser.list("", projects, [])).map((r) => r.name)).toContain("leaf")
  })

  it("walks a typed path, reveals dotfiles when typed, supports Tab completion, and notes subpaths inside repos", () => {
    const chooser = new ChooserState(true)
    const projects = new Set<string>()

    chooser.beginHost(localHost(), null)
    chooser.onHomeLoaded(
      LOCAL,
      {
        directory: "/Users/sam",
        userHome: "/Users/sam",
        data: [
          { name: ".config", repository: false },
          { name: "code", repository: false },
        ],
      },
      null,
      projects,
      "",
    )
    chooser.onDirLoaded(
      LOCAL,
      "/Users/sam/code",
      { kind: "loaded", entries: [{ name: "kiln", repository: true }] },
      projects,
      "",
    )

    expect(chooser.onTextChanged("~/.con", projects, [])).toEqual([])
    expect(chooser.mark).toBe("h:/Users/sam/.config")

    const completed = chooser.tabComplete("~/co", projects, [])
    expect(completed?.next).toBe("~/code/")

    chooser.onTextChanged("~/code/kiln/src", projects, [])
    expect(chooser.mark).toBe("h:/Users/sam/code/kiln")
    expect(chooser.say).toBe("~/code/kiln/src is part of kiln.")
  })

  it("handles search matches, URL clone destinations, and collisions", () => {
    const chooser = new ChooserState(true)
    const projects = new Set(["/Users/sam/code/shop"])

    chooser.beginHost(localHost(), "/Users/sam/code/shop")
    chooser.onHomeLoaded(
      LOCAL,
      { directory: "/Users/sam", userHome: "/Users/sam", data: [{ name: "code", repository: false }] },
      "/Users/sam/code/shop",
      projects,
      "",
    )
    chooser.onDirLoaded(
      LOCAL,
      "/Users/sam/code",
      { kind: "loaded", entries: [{ name: "kiln", repository: true }] },
      projects,
      "",
    )
    chooser.onSuggestions(LOCAL, { kind: "loaded", dirs: ["/Users/sam/code/kiln"] })

    chooser.onTextChanged("kil", projects, ["/Users/sam/code"])
    const found = chooser.list("kil", projects, ["/Users/sam/code"])
    expect(found.matches.map((m) => m.name)).toEqual(["kiln"])
    expect(found.action).toMatchObject({ verb: "Add", name: "kiln", enterActs: true })

    chooser.onTextChanged("https://github.com/org/kiln.git", projects, ["/Users/sam/code"])
    const collided = chooser.list("https://github.com/org/kiln.git", projects, ["/Users/sam/code"])
    expect(collided.action).toMatchObject({
      verb: "Clone",
      refused: true,
      target: null,
      note: "There is a folder with this name already.",
    })

    chooser.onTextChanged("https://github.com/org/fresh.git", projects, ["/Users/sam/code"])
    const ready = chooser.list("https://github.com/org/fresh.git", projects, ["/Users/sam/code"])
    expect(ready.action).toMatchObject({
      verb: "Clone",
      name: "fresh",
      enterActs: true,
      target: { kind: "dir", path: "/Users/sam/code/fresh" },
    })
  })

  it("falls back to one note plus typed path and Git URL when Vibest is too old to browse folders", () => {
    const chooser = new ChooserState(true)
    const projects = new Set(["/srv/existing"])

    chooser.beginHost(remoteHost(), null)
    chooser.onBrowseUnsupported(MINI, "there", null)

    expect(chooser.browseUnsupportedNote()).toBe("Update Vibest on devbox to browse its folders.")

    const tilde = chooser.list("~/repo", projects, [])
    expect(tilde.action).toMatchObject({
      refused: true,
      target: null,
      note: "Enter the full path on devbox, starting with /.",
    })

    const abs = chooser.list("/srv/fresh", projects, [])
    expect(abs.action).toMatchObject({
      verb: "Add",
      name: "fresh",
      enterActs: true,
      target: { kind: "dir", path: "/srv/fresh" },
    })

    const existing = chooser.list("/srv/existing", projects, [])
    expect(existing.action).toMatchObject({
      verb: "Open",
      name: "existing",
      note: "Already a project.",
    })

    const url = chooser.list("https://github.com/org/fresh.git", projects, [])
    expect(url.action).toMatchObject({
      verb: "Clone",
      name: "fresh",
      enterActs: true,
      target: { kind: "default_clone" },
    })
  })

  it("hides the near-projects section when there is nothing to suggest", () => {
    const chooser = new ChooserState(true)
    const empty = new Set<string>()
    const one = new Set(["/Users/sam/code/shop"])

    chooser.beginHost(localHost(), null)
    chooser.onHomeLoaded(
      LOCAL,
      { directory: "/Users/sam", userHome: "/Users/sam", data: [{ name: "code", repository: false }] },
      null,
      empty,
      "",
    )

    expect(chooser.list("", one, []).showsNear).toBe(false)

    chooser.onSuggestions(LOCAL, { kind: "loaded", dirs: [] })
    expect(chooser.list("", empty, []).showsNear).toBe(false)
    expect(chooser.list("", one, []).showsNear).toBe(false)
    expect(chooser.list("https://github.com/org/repo.git", empty, []).showsNear).toBe(true)

    chooser.onSuggestions(LOCAL, { kind: "loaded", dirs: ["/Users/sam/code/shop"] })
    expect(chooser.list("", one, []).showsNear).toBe(false)

    chooser.onSuggestions(LOCAL, { kind: "loaded", dirs: ["/Users/sam/code/kiln"] })
    expect(chooser.list("", empty, []).showsNear).toBe(false)
    expect(chooser.list("", one, []).showsNear).toBe(true)
  })
})
