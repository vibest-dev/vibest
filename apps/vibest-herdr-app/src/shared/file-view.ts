import type { PanelFile } from "./panel-file.ts"
import { viewState } from "./view-state.ts"

export type { PanelFile } from "./panel-file.ts"

export const shownFile = (): PanelFile | null => viewState.shownFile.get()

export const setShownFile = (file: PanelFile | null): void => {
  viewState.shownFile.set(file)
}

export const openFiles = (): readonly PanelFile[] => viewState.panelFiles.get()

export const setOpenFiles = (files: readonly PanelFile[]): void => {
  viewState.panelFiles.set(files)
}

export const sameFile = (a: PanelFile | null, b: PanelFile | null): boolean =>
  a !== null && b !== null && a.path === b.path && a.on === b.on

export const fileName = (path: string): string => path.split("/").pop() || path
