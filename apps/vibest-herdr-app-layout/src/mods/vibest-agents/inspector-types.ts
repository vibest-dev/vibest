import type { Context, FocusHandle, KeyEvent } from "gpui-kit"

import type { Library } from "./library.ts"
import type { InspectorTab, IssuesView } from "./panel-data.ts"

export interface InspectorUi {
  readonly tab: InspectorTab
  readonly library: Library
  readonly now: number
  readonly issuesView: IssuesView
  toggleIssuesView(cx: Context): void
  readonly flipped: ReadonlySet<string>
  readonly handle: FocusHandle
  focusPanel(cx: Context): void
  onKeyDown(e: KeyEvent, cx: Context): void
  toggleGroup(status: string, cx: Context): void
  openArtifact(rel: string): void
}
