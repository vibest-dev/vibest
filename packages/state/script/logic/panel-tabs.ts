import type { PanelFile } from "../../src/panel-file.ts"
import {
  activePanelTab,
  closeTab,
  moveTab,
  openTabs,
  type PanelTab,
  panelTabControls,
  tabClosable,
} from "../../src/panel-tabs.ts"
import { answers } from "./case.ts"

const saved = answers("openTabs", (i: { saved: readonly string[] }) => openTabs(i.saved))

const move = answers("moveTab", (i: { open: readonly PanelTab[]; tab: PanelTab; onto: PanelTab }) =>
  moveTab(i.open, i.tab, i.onto),
)

const close = answers("closeTab", (i: { open: readonly PanelTab[]; tab: PanelTab }) => closeTab(i.open, i.tab))

const closable = answers("tabClosable", (i: { open: readonly PanelTab[]; tab: PanelTab }) => tabClosable(i.tab, i.open))

const active = answers(
  "activePanelTab",
  (i: { open: readonly PanelTab[]; files: readonly PanelFile[]; shown: PanelTab | null; file: PanelFile | null }) =>
    activePanelTab(i.open, i.files, i.shown, i.file),
)

const controls = answers("panelTabControls", (i: { badge: number; hovered: boolean }) =>
  panelTabControls(i.badge, i.hovered),
)

const here: PanelFile = { path: "/repo/a.ts", on: null }
const there: PanelFile = { path: "/repo/a.ts", on: "mini" }

export const panelTabs = () => [
  saved("a project that saved nothing shows Overview, Agents and Issues", { saved: [] }),
  saved("Overview is always first, and a name that is no tab is left out", {
    saved: ["files", "bogus", "agents", "files"],
  }),
  move("a dragged tab takes the place of the tab it is dropped on", {
    open: ["overview", "agents", "files", "changes"],
    tab: "agents",
    onto: "changes",
  }),
  move("nothing goes before Overview", { open: ["overview", "agents", "files"], tab: "files", onto: "overview" }),
  close("closing a tab shows the tab that takes its place", { open: ["overview", "agents", "issues"], tab: "agents" }),
  close("closing the last one in the row shows the one before it", {
    open: ["overview", "agents", "issues"],
    tab: "issues",
  }),
  closable("Overview has no close button", { open: ["overview", "agents"], tab: "overview" }),
  closable("the others have one", { open: ["overview", "agents"], tab: "agents" }),
  active("a selected tab", { open: ["overview", "agents"], files: [here], shown: "agents", file: null }),
  active("a selected file comes after the tabs; the same path on another machine is another file", {
    open: ["overview", "agents"],
    files: [here, there],
    shown: "agents",
    file: there,
  }),
  active("a file that is not open selects nothing", { open: ["overview"], files: [here], shown: null, file: there }),
  controls("a tab shows its number", { badge: 24, hovered: false }),
  controls("under the pointer the close button takes the place of the number", { badge: 24, hovered: true }),
]
