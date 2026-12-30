import { attentionLinksCases } from "./attention-links.ts"
import { attention } from "./attention.ts"
import { automations } from "./automations.ts"
import { branch } from "./branch.ts"
import { changes } from "./changes.ts"
import { confirmText } from "./confirm-text.ts"
import { fileMeta } from "./file-meta.ts"
import { gitRefs } from "./git-refs.ts"
import { library } from "./library.ts"
import { machineLinks } from "./machine-links.ts"
import { panelData } from "./panel-data.ts"
import { panelState } from "./panel-state.ts"
import { panelTabs } from "./panel-tabs.ts"
import { projectCards } from "./project-card.ts"
import { projectPage } from "./project-page.ts"
import { projectTabs } from "./project-tabs.ts"
import { pulls } from "./pulls.ts"
import { start } from "./start.ts"
import { status } from "./status.ts"
import { worktrees } from "./worktrees.ts"
import { zoom } from "./zoom.ts"

export const logic = () => ({
  attention: attention(),
  "attention-links": attentionLinksCases(),
  automations: automations(),
  branch: branch(),
  changes: changes(),
  "confirm-text": confirmText(),
  "file-meta": fileMeta(),
  "git-refs": gitRefs(),
  library: library(),
  "machine-links": machineLinks(),
  "panel-data": panelData(),
  "panel-state": panelState(),
  "panel-tabs": panelTabs(),
  "project-card": projectCards(),
  "project-page": projectPage(),
  "project-tabs": projectTabs(),
  pulls: pulls(),
  start: start(),
  status: status(),
  worktrees: worktrees(),
  zoom: zoom(),
})
