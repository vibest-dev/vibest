import type { PanelFile } from "./panel-file.ts"

export type { PanelFile } from "./panel-file.ts"

export const sameFile = (a: PanelFile | null, b: PanelFile | null): boolean =>
  a !== null && b !== null && a.path === b.path && a.on === b.on

export const fileName = (path: string): string => path.split("/").pop() || path
