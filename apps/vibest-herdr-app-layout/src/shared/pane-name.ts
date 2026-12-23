import type { PaneInfo } from "herdr"

export const paneName = (p: PaneInfo): string =>
  ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "shell"
