import { describe, expect, it } from "vitest"

import { threadTitle, type TitledPane, type TitledTab } from "../src/thread-title.ts"

const shell = { key: "shell", name: "zsh", agent: false }
const claude = { key: "claude", name: "Claude Code", agent: true }

const tab = (over: Partial<TitledTab> = {}): TitledTab => ({ index: 1, name: "1", named: false, ...over })

const pane = (over: Partial<TitledPane> = {}): TitledPane => ({ terminal: "t1", title: "", program: shell, ...over })

describe("threadTitle", () => {
  it("keeps a name someone gave the tab", () => {
    expect(threadTitle(tab({ name: "fix login", named: true }), [pane({ title: "vim" })])).toBe("fix login")
  })

  it("names an unnamed tab after its agent's live title, else the agent", () => {
    expect(threadTitle(tab(), [pane({ program: claude, title: "✳ Refactor auth" })])).toBe("Refactor auth")
    expect(threadTitle(tab(), [pane({ program: claude, title: "~/src/app" })])).toBe("Claude Code")
  })

  it("falls back to Terminal and the tab's place for a bare shell", () => {
    expect(threadTitle(tab({ index: 2 }), [pane({ title: "dinq@mac: ~" })])).toBe("Terminal 2")
    expect(threadTitle(tab({ index: 3 }), [])).toBe("Terminal 3")
    expect(threadTitle(tab({ index: 4 }), [pane({ terminal: "t7", title: "t7" })])).toBe("Terminal 4")
  })
})
