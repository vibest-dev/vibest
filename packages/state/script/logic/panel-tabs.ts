import type { PanelFile } from "../../src/panel-file.ts"
import {
  activePanelTab,
  closeTab,
  moveTab,
  openTabs,
  type PanelTab,
  panelTabControls,
  panelTabSize,
  panelTabStrip,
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

const size = answers("panelTabSize", (i: { room: number }) => panelTabSize(i.room))

const controls = answers("panelTabControls", (i: { badge: number; hovered: boolean }) =>
  panelTabControls(i.badge, i.hovered),
)

const strip = answers(
  "panelTabStrip",
  (i: { room: number; count: number; offset: number; reveal: number | null; pointer: number | null }) =>
    panelTabStrip(i.room, i.count, i.offset, i.reveal, i.pointer),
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
  size("tabs have one width", { room: 932 }),
  size("a panel narrower than one tab shows icons only", { room: 139 }),
  controls("a tab shows its number", { badge: 24, hovered: false }),
  controls("under the pointer the close button takes the place of the number", { badge: 24, hovered: true }),
  strip("tabs that do not fit fade at the edge", { room: 302, count: 9, offset: 0, reveal: null, pointer: null }),
  strip("the strip scrolls just far enough to show the selected tab", {
    room: 302,
    count: 9,
    offset: 0,
    reveal: 8,
    pointer: null,
  }),
  strip("the pointer is over the tab that scrolled under it", {
    room: 302,
    count: 9,
    offset: 248,
    reveal: null,
    pointer: 40,
  }),
  strip("between two tabs it is over none", { room: 302, count: 9, offset: 100, reveal: null, pointer: 40 }),
  strip("tabs that fit do not scroll", { room: 600, count: 4, offset: 20, reveal: null, pointer: 40 }),
]
