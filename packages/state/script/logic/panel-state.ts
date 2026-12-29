import type { PullState } from "../../src/github-pull.ts"
import type { PanelFile } from "../../src/panel-file.ts"
import {
  closeItem,
  keepOnly,
  openItem,
  panelChild,
  type PanelItem,
  type PanelState,
  projectPanel,
  withPullStates,
} from "../../src/panel-state.ts"
import { answers } from "./case.ts"

const saved = answers("projectPanel", (i: { panels: Readonly<Record<string, PanelState>>; project: string }) =>
  projectPanel(i.panels, i.project),
)

const child = answers("panelChild", (i: { item: PanelItem }) => panelChild(i.item))

const open = answers("openItem", (i: { panel: PanelState; item: PanelItem; keep: boolean }) =>
  openItem(i.panel, i.item, i.keep),
)

const close = answers("closeItem", (i: { panel: PanelState; item: PanelItem }) => closeItem(i.panel, i.item))

const only = answers("keepOnly", (i: { panel: PanelState; item: PanelItem }) => keepOnly(i.panel, i.item))

const refreshed = answers("withPullStates", (i: { panel: PanelState; states: Readonly<Record<string, PullState>> }) =>
  withPullStates(i.panel, new Map(Object.entries(i.states))),
)

const a: PanelFile = { path: "/repo/a.md", on: null }
const b: PanelFile = { path: "/repo/b.md", on: null }
const linked: PanelFile = { ...a, project: { directory: "/repo", label: "Demo" }, shownAt: 100 }
const pull: PanelFile = { path: "https://github.com/shop/web/pull/25", on: null, pull: { number: 25, state: "open" } }

const empty = projectPanel({}, "a")
const files = openItem(empty, "files")
const previewed = openItem(files, a)
const kept = openItem(files, a, true)
const both = openItem(kept, b)
const pulls = openItem(openItem(empty, "prs"), pull, true)

export const panelState = () => [
  saved("a project the panel never showed starts on Overview", { panels: {}, project: "a" }),
  saved("a project shows its own tabs and files again", { panels: { a: both, b: pulls }, project: "a" }),
  child("Issues is a page of the project", { item: "issues" }),
  child("a file is shown by Files", { item: a }),
  child("a pull request is shown by PRs", { item: pull }),
  open("selecting a tab that is not open opens it", { panel: empty, item: "changes", keep: false }),
  open("one click on a file shows it as a preview", { panel: files, item: a, keep: false }),
  open("the next file takes the place of the preview", { panel: previewed, item: b, keep: false }),
  open("a double click keeps the preview", { panel: previewed, item: a, keep: true }),
  open("a kept file stays when another is opened", { panel: kept, item: b, keep: false }),
  open("a document opened again from the library points at the place that was asked for", {
    panel: previewed,
    item: linked,
    keep: true,
  }),
  close("closing a file shows the file that takes its place", { panel: both, item: b }),
  close("closing the last file goes back to Files", { panel: kept, item: a }),
  close("closing the last document of the library goes back to Library", {
    panel: openItem(openItem(empty, "library"), linked, true),
    item: linked,
  }),
  close("closing the last pull request goes back to PRs", { panel: pulls, item: pull }),
  close("closing a tab that is not shown keeps what is shown", { panel: kept, item: "issues" }),
  only("Close others keeps Overview and this one", { panel: both, item: a }),
  refreshed("an open pull request follows its state on GitHub", { panel: pulls, states: { [pull.path]: "merged" } }),
]
