import { setShared, shared } from "herdr"

export interface PanelFile {
  readonly path: string
  readonly on: string | null
}

const FILE = "vibest.shown-file"
export const OPEN_FILES = "vibest.panel-files"

export const openFilesRaw = (): string => String(shared(OPEN_FILES) ?? "")

const parse = <T>(text: string, empty: T): T => {
  if (text === "") return empty

  const value: T = JSON.parse(text)

  return value
}

export const shownFile = (): PanelFile | null => parse<PanelFile | null>(String(shared(FILE) ?? ""), null)

export const setShownFile = (file: PanelFile | null): void => {
  setShared(FILE, file ? JSON.stringify(file) : null)
}

export const openFiles = (): readonly PanelFile[] => parse<readonly PanelFile[]>(openFilesRaw(), [])

export const setOpenFiles = (files: readonly PanelFile[]): void => {
  setShared(OPEN_FILES, JSON.stringify(files))
}

export const sameFile = (a: PanelFile | null, b: PanelFile | null): boolean =>
  a !== null && b !== null && a.path === b.path && a.on === b.on

export const fileName = (path: string): string => path.split("/").pop() || path
