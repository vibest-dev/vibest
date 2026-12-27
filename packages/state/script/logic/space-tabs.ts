import { type OpenSpace, spaceTabsState } from "../../src/space-tabs.ts"
import type { TitledPane } from "../../src/thread-title.ts"
import { answers } from "./case.ts"

const tabs = answers(
  "spaceTabsState",
  (i: { spaces: readonly OpenSpace[]; panes: readonly (TitledPane & { readonly tab: string })[] }) =>
    spaceTabsState(i.spaces, i.panes),
)

const project: OpenSpace = {
  id: "mini-hc/vibest-prj_1",
  active: false,
  tabs: [{ id: "tb9", index: 1, name: "Plan the release", named: true, active: true, status: "working" }],
}

const work: OpenSpace = {
  id: "sp1",
  active: false,
  tabs: [
    { id: "tb1", index: 1, name: "server", named: true, active: false, status: "done" },
    { id: "tb2", index: 2, name: "2", named: false, active: true, status: "working" },
    { id: "tb3", index: 3, name: "3", named: false, active: false, status: null },
  ],
}

const claude = { key: "claude", name: "Claude Code", agent: true }
const shell = { key: "shell", name: "zsh", agent: false }

const panes = [
  { tab: "tb1", terminal: "t1", title: "bun dev", program: shell },
  { tab: "tb2", terminal: "t2", title: "✳ Refactor auth", program: claude },
  { tab: "tb3", terminal: "t3", title: "~/src/app", program: shell },
]

export const spaceTabs = () => [
  tabs("the tabs of the open space, each with its title and state", {
    spaces: [project, { ...work, active: true }],
    panes,
  }),
  tabs("a space that holds the sessions of a project shows the tabs of the project instead", {
    spaces: [{ ...project, active: true }, work],
    panes,
  }),
]
