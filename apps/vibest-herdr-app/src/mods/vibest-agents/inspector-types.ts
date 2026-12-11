import type { InputState, TextareaState } from "gpui-base"
import type { Context, FocusHandle, KeyEvent } from "gpui-kit"

import type { VibestAttention } from "../../shared/vibest-source.ts"
import type { Json, Surface } from "./attention-ui.ts"
import type { InspectorTab, IssuesView } from "./panel-data.ts"

export type UiField = { readonly input: InputState } | { readonly area: TextareaState }

export type ShownUi =
  | { readonly state: "loading" | "summary"; readonly memberKey: string }
  | {
      readonly state: "drawn"
      readonly memberKey: string
      readonly surface: Surface
      readonly data: { [key: string]: Json }
      readonly fields: ReadonlyMap<string, UiField>
      readonly answered: boolean
    }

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
  uiOf(item: VibestAttention): ShownUi | null
  answer(id: string, message: string, cx: Context): void
  openArtifact(rel: string): void
}
