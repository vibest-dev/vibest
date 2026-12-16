export interface PanelFile {
  readonly path: string
  readonly on: string | null
  readonly artifactBreadcrumb?: readonly string[]
  readonly shownAt?: number
}
