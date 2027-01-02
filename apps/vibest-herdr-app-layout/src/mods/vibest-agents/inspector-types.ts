import type { IssueFilter } from "@vibest/state/issues"
import type { PanelAgent } from "@vibest/state/panel-data"
import type { FileIssue, PanelFile } from "@vibest/state/panel-file"
import type { SavedQuestion } from "@vibest/state/panel-state"
import type { InspectorTab } from "@vibest/state/panel-tabs"
import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { PullRow } from "@vibest/state/pulls"
import type { VibestSession } from "@vibest/state/vibest-model"
import type { ScrollHandle } from "gpui-base"
import type { Context, Element, FocusHandle, KeyEvent, MouseButtonEvent } from "gpui-kit"

import type { AttentionView } from "../../shared/attention-view.ts"
import type { ChangesTarget } from "../../shared/changes-target.ts"
import type { WorkContextState } from "./context.ts"
import type { IssueState } from "./issue-state.ts"
import type { Library } from "./library.ts"

export type ListedSession = VibestSession["session"]

export interface InspectorUi {
  readonly tab: InspectorTab
  readonly agents: readonly PanelAgent[]
  readonly earlier: readonly ListedSession[]
  readonly earlierShown: number
  toggleEarlier(cx: Context): void
  moreEarlier(cx: Context): void
  openEarlier(session: ListedSession): void
  changesTargetOf(session: VibestSession): ChangesTarget | null
  readonly library: Library
  readonly work: WorkContextState
  readonly attention: readonly VibestAttention[]
  readonly groups: readonly ProjectGroup[]
  readonly projectTile: Element | null
  readonly attentionView: AttentionView
  readonly overviewScroll: ScrollHandle
  readonly overviewVisible: boolean
  readonly attentionVisible: boolean
  readonly savedAttentionQuestion: SavedQuestion | null
  readonly panelKey: string
  readonly knownPulls: readonly PullRow[]
  readonly now: number
  readonly issueFilter: IssueFilter
  readonly issues: IssueState
  readonly openIssue: FileIssue | null
  readonly keptIssue: FileIssue | null
  readonly issuesListShown: boolean
  readonly openLibraryDoc: PanelFile | null
  readonly libraryListShown: boolean
  readonly onDocFocus: (focused: boolean) => void
  openListIssue(issue: { readonly issueId: string; readonly number: number }, keep: boolean): void
  openListDoc(file: PanelFile, keep: boolean): void
  onMouseDown(event: MouseButtonEvent, cx: Context): boolean
  toggleIssuesView(columns: number, cx: Context): void
  readonly issueColumns: number
  readonly flipped: ReadonlySet<string>
  readonly handle: FocusHandle
  onKeyDown(e: KeyEvent, cx: Context): void
  readonly width: number
  resize(width: number, cx: Context): void
  toggleGroup(status: string, cx: Context): void
  openArtifact(rel: string): void
}
