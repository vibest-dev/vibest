import type { InputState } from "gpui-base"
import type { Context, FocusHandle, KeyEvent } from "gpui-kit"

import type { InspectorTab, IssuesView } from "./panel-data.ts"

export interface InspectorUi {
  readonly tab: InspectorTab
  readonly now: number
  readonly issuesView: IssuesView
  toggleIssuesView(cx: Context): void
  readonly flipped: ReadonlySet<string>
  readonly replyingId: string | null
  readonly replySending: boolean
  readonly replyInput: InputState
  readonly handle: FocusHandle
  focusPanel(cx: Context): void
  onKeyDown(e: KeyEvent, cx: Context): void
  toggleGroup(status: string, cx: Context): void
  toggleReply(id: string, cx: Context): void
  submitReply(id: string, cx: Context): void
  dismissAttention(id: string, cx: Context): void
  openArtifact(rel: string): void
}
