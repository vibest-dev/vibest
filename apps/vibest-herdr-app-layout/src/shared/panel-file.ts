import type { PullState } from "@vibest/state/github-pull"

export interface PanelFile {
  readonly path: string
  readonly on: string | null
  readonly project?: { readonly directory: string; readonly label: string }
  readonly shownAt?: number
  readonly pull?: { readonly number: number; readonly state: PullState }
}
