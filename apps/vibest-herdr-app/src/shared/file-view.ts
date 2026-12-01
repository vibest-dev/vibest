import { setShared, shared } from "herdr"

export interface ShownFile {
  readonly projectKey: string
  readonly machine: string
  readonly path: string
  readonly on: string | null
}

const FILE = "vibest.shown-file"

export const shownFile = (): ShownFile | null => {
  const raw = String(shared(FILE) ?? "")

  if (raw === "") return null

  const file: ShownFile = JSON.parse(raw)

  return file
}

export const setShownFile = (file: ShownFile | null): void => {
  setShared(FILE, file ? JSON.stringify(file) : null)
}

export const fileName = (path: string): string => path.split("/").pop() || path
