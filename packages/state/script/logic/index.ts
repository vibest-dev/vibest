import { attention } from "./attention.ts"
import { automations } from "./automations.ts"
import { branch } from "./branch.ts"
import { changes } from "./changes.ts"
import { confirmText } from "./confirm-text.ts"
import { fileMeta } from "./file-meta.ts"
import { gitRefs } from "./git-refs.ts"
import { issues } from "./issues.ts"
import { library } from "./library.ts"
import { machineLinks } from "./machine-links.ts"
import { panelData } from "./panel-data.ts"
import { panelState } from "./panel-state.ts"
import { panelTabs } from "./panel-tabs.ts"
import { projectCards } from "./project-card.ts"
import { projectPage } from "./project-page.ts"
import { projectTabs } from "./project-tabs.ts"
import { pulls } from "./pulls.ts"
import { spaceTabs } from "./space-tabs.ts"
import { spaceTrees } from "./space-tree.ts"
import { start } from "./start.ts"
import { status } from "./status.ts"
import { switcher } from "./switcher.ts"
import { worktrees } from "./worktrees.ts"
import { zoom } from "./zoom.ts"

export const logic = () => ({
  attention: attention(),
  automations: automations(),
  branch: branch(),
  changes: changes(),
  "confirm-text": confirmText(),
  "file-meta": fileMeta(),
  "git-refs": gitRefs(),
  issues: issues(),
  library: library(),
  "machine-links": machineLinks(),
  "panel-data": panelData(),
  "panel-state": panelState(),
  "panel-tabs": panelTabs(),
  "project-card": projectCards(),
  "project-page": projectPage(),
  "project-tabs": projectTabs(),
  pulls: pulls(),
  "space-tabs": spaceTabs(),
  "space-tree": spaceTrees(),
  start: start(),
  status: status(),
  switcher: switcher(),
  worktrees: worktrees(),
  zoom: zoom(),
})
