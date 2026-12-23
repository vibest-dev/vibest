import type { PullState } from "./github-pull.ts"

export interface PanelFile {
  readonly path: string
  readonly on: string | null
  readonly project?: { readonly directory: string; readonly label: string }
  readonly shownAt?: number
  readonly pull?: { readonly number: number; readonly state: PullState }
}

export const sameFile = (a: PanelFile | null, b: PanelFile | null): boolean =>
  a !== null && b !== null && a.path === b.path && a.on === b.on

export const fileName = (path: string): string => path.split("/").pop() || path
