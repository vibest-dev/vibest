import { surfaceOf } from "@vibest/a2ui/surface"
import type { Project } from "@vibest/schema/project"
import type { Waiting } from "@vibest/state/asked"
import { groupByProject, issueUpdate, oneLine } from "@vibest/state/attention"
import type { Evidence } from "@vibest/state/evidence"
import type { FileIssue } from "@vibest/state/panel-file"
import type { VibestAttention, VibestIssue } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { PullRow } from "@vibest/state/pulls"
import {
  environmentPlace,
  isDisconnected,
  sameSession,
  sessionKey,
  type SessionRef,
  type VibestState,
} from "@vibest/state/vibest-model"
import { h_flex } from "gpui-base"
import { type AsyncContext, type Context, type Element, type FocusHandle, type KeyEvent } from "gpui-kit"
import { checking, notify, panes } from "herdr"

import { agentInlineBody } from "./agent-questions.ts"
import { askInlineBody } from "./ask-detail.ts"
import { mountUi, type ShownUi } from "./attention-card.ts"
import { answerFor, askKey } from "./attention-selection.ts"
import { sectionLabel } from "./card.ts"
import { environmentName } from "./control-name.ts"
import { evidenceSection, waitingEvidence } from "./evidence-chips.ts"
import type { HubView } from "./hub-data.ts"
import { foldedAskRow, unfoldedAskCard } from "./inline-attention-row.ts"
import { HeadingPressTracker, InlineAttentionState, type StepDirection } from "./inline-attention-state.ts"
import { Inputs } from "./inputs.ts"
import type { LookupEntry } from "./keyed-lookup.ts"
import { panelMode } from "./layout-tree.ts"
import { liveLayout } from "./live-layout.ts"
import { OverviewEvidence } from "./overview-evidence.ts"
import {
  closeEvidencePanelItem,
  isKeptPanelItem,
  openEvidencePanelItem,
  returnToOverviewPanelItem,
  showsPanelItem,
} from "./panel-tabs.ts"
import { memberKeyOf, projectPageKey } from "./project-selection.ts"
import { heldConversation, sessionInFront } from "./project-tabs-store.ts"
import type { QuestionAnswer } from "./question-answer.ts"
import { ShownBodies } from "./selectable-text.ts"
import { openSessionOrStart, takeOverviewAttention } from "./session-ui.ts"
import { type AskContext, asks } from "./shared-asks.ts"
import type { Theme } from "./theme-colors.ts"
import { CARD_INSET_X, PANEL_INSET, SECTION_GAP } from "./tokens.ts"
import {
  answerSession,
  attentionUi,
  issueOf,
  linkedSession,
  projectFolder,
  replyAttention,
  resolveAttention,
  type SessionAnswer,
  type SharedVibestState,
} from "./vibest-source.ts"
import { hubData } from "./view-state.ts"

const READ_MAX = 760
const PAGE_X = 16
const PAGE_SCOPE = "attention"

const STEP_KEYS = new Map<string, StepDirection>([
  ["up", "up"],
  ["down", "down"],
  ["home", "home"],
  ["end", "end"],
])

const centered = (child: Element): Element =>
  h_flex().flex_none().w_full().justify_center().child(child.w_full().max_w(READ_MAX).min_w(0))

const waitingProjectId = (item: Waiting): string => ("agent" in item ? item.agent.session.projectId : item.projectId)

export interface EvidenceHandler {
  isEvidenceOpen(ownerKey: string, ev: Evidence): boolean
  isIssueOpen(ownerKey: string, issue: FileIssue): boolean
  openEvidence(
    ownerKey: string,
    group: ProjectGroup | null,
    environmentId: string,
    projectId: string,
    ev: Evidence,
    cx: Context,
  ): void
  openIssue(ownerKey: string, group: ProjectGroup | null, issue: FileIssue, projectId: string, cx: Context): void
  onOwnerClosed(ownerKey: string): void
}

export interface InlineAttentionOptions {
  readonly isPage: boolean
  readonly evidence?: EvidenceHandler
  onInputFocus?(focused: boolean): void
  onRowFocus?(): void
}

export interface OverviewAttentionContext {
  readonly panelKey: string | undefined
  readonly width: number
  readonly folder: Project.Folder | null
  readonly folderMemberKey: string | null
  readonly issues: readonly VibestIssue[]
  readonly pulls: readonly PullRow[]
}

export interface RenderedOverviewAttention {
  readonly elements: readonly Element[]
  readonly headingOffset: number | null
  readonly cardOffsets: ReadonlyMap<string, number>
}

export interface RenderedAttentionPage {
  readonly empty: boolean
  readonly elements: readonly Element[]
  readonly scrollTarget: number | null
}

interface RowRenderContext {
  readonly widthPx: number
  readonly panelKey: string | undefined
  readonly folder: Project.Folder | null
  readonly folderMemberKey: string | null
  readonly projectIssues: readonly VibestIssue[]
  readonly pulls: readonly PullRow[]
}

export class InlineAttention {
  readonly selection = new InlineAttentionState()
  readonly inputs: Inputs
  readonly bodies = new ShownBodies()
  readonly overviewEvidence = new OverviewEvidence({
    openEvidence: openEvidencePanelItem,
    isKept: isKeptPanelItem,
    shows: showsPanelItem,
    closeEvidence: closeEvidencePanelItem,
    returnToOverview: returnToOverviewPanelItem,
    error: (title) => notify({ title, level: "error" }),
  })
  hovered: string | null = null
  inputFocused = false
  private readonly expanded = new Set<string>()
  private readonly cardFocus: FocusHandle
  private readonly headingPress = new HeadingPressTracker()
  private beside: SessionRef | null = null
  private on = false
  private lastScope: string | null = null
  private lastOrder: readonly string[] = []
  private lastItems = new Map<string, Waiting>()

  constructor(
    private readonly cx: AsyncContext,
    private readonly feed: SharedVibestState,
    private readonly options: InlineAttentionOptions,
  ) {
    this.cardFocus = cx.focus_handle()
    this.inputs = new Inputs(cx, (focused) => {
      this.inputFocused = focused
      this.options.onInputFocus?.(focused)
    })

    if (!checking()) {
      cx.spawn(async (task) => {
        for (;;) {
          await asks.changed()
          task.notify()
        }
      })
    }
  }

  get cardFocused(): boolean {
    return this.cardFocus.is_focused()
  }

  close(): void {
    this.inputs.release()
    this.cardFocus.release()
  }

  leave(): void {
    if (!this.on) return

    this.on = false
    this.lastScope = null
    this.lastOrder = []
    this.lastItems.clear()
    this.headingPress.clear()
    const forgotten = this.selection.leave()

    if (forgotten) {
      asks.forget(forgotten)
      this.expanded.delete(forgotten)
    }

    this.inputs.release()
    asks.questions.retry()
  }

  revealOpen(): void {
    this.selection.reveal(PAGE_SCOPE)
  }

  isFormLoading(key: string): boolean {
    return asks.uis.get(key)?.state === "loading"
  }

  private onOwnerClosed(ownerKey: string): void {
    if (this.options.evidence) this.options.evidence.onOwnerClosed(ownerKey)
    else if (!this.options.isPage) this.overviewEvidence.closeOwner(ownerKey)
  }

  private notifyIfOwnerChanged(prev: string | null, next: string | null): void {
    if (prev !== null && prev !== next) this.onOwnerClosed(prev)
  }

  onKeyDown(e: KeyEvent, cx: Context, listFocused: boolean): boolean {
    if (this.lastScope === null || this.lastOrder.length === 0) return false

    if (e.modifiers.control || e.modifiers.alt || e.modifiers.shift || e.modifiers.platform) return false

    const key = e.key

    if (this.inputFocused) {
      if (key !== "escape") return false

      this.options.onRowFocus?.()
      cx.stop_propagation()
      cx.notify()

      return true
    }

    const scope = this.lastScope
    const direction = STEP_KEYS.get(key)

    if (direction !== undefined) {
      const prev = this.selection.openKey(scope)
      const { target, forgotten } = this.selection.step(scope, this.lastOrder, direction, this.options.isPage)

      if (forgotten) {
        asks.forget(forgotten)
        this.expanded.delete(forgotten)
      }

      if (target === null) return false

      this.notifyIfOwnerChanged(prev, target)
      this.hovered = null
      this.headingPress.clear()
      const item = this.lastItems.get(target)

      if (item && "agent" in item) asks.questions.retry(item.agent.session)

      cx.stop_propagation()
      cx.notify()

      return true
    }

    if (key === "escape") {
      const prev = this.selection.openKey(scope)

      if (prev === null) return false

      this.hovered = null
      this.headingPress.clear()
      const forgotten = this.selection.fold(scope)

      if (forgotten) {
        asks.forget(forgotten)
        this.expanded.delete(forgotten)
      }

      this.notifyIfOwnerChanged(prev, null)
      this.inputs.release()
      cx.stop_propagation()
      cx.notify()

      return true
    }

    if (listFocused && (key === "enter" || key === "space")) {
      const prev = this.selection.openKey(scope)
      const current = prev ?? this.selection.anchorKey(scope)

      if (current === null || !this.lastOrder.includes(current)) return false

      this.hovered = null
      const forgotten = this.selection.toggle(scope, current)

      if (forgotten) {
        asks.forget(forgotten)
        this.expanded.delete(forgotten)
      }

      const next = this.selection.openKey(scope)

      this.notifyIfOwnerChanged(prev, next)
      const item = this.lastItems.get(current)

      if (item && "agent" in item && next === current) asks.questions.retry(item.agent.session)

      cx.stop_propagation()
      cx.notify()

      return true
    }

    return false
  }

  private conversationBeside(groups: readonly ProjectGroup[], state: VibestState): SessionRef | null {
    if (
      this.options.isPage ||
      checking() ||
      panelMode(liveLayout()) === "panel" ||
      (projectPageKey() !== null && heldConversation() === null)
    )
      return null

    return sessionInFront(groups, state.sessions, panes())?.session.session ?? null
  }

  private isBeside(ref: SessionRef): boolean {
    return this.beside !== null && sameSession(this.beside, ref)
  }

  private readFolderEntry(
    environmentId: string,
    projectId: string,
    folder: Project.Folder | null,
    folderMemberKey: string | null,
    retry = false,
  ): LookupEntry<Project.Folder> {
    const key = `${environmentId}:${projectId}`

    if (folder !== null && folderMemberKey === key) return { loading: false, value: folder }

    if (retry) {
      const existing = asks.folders.peek(key)

      if (existing !== undefined && !existing.loading && existing.value === null) asks.folders.forget(key)
    }

    if (checking()) return { loading: false, value: null }

    return asks.folders.read(key, (finish) => {
      this.cx.spawn(
        async () => {
          const found = await projectFolder(projectId, environmentId).catch((): null => null)

          finish(found)
          asks.redraw()
        },
        { owner: null },
      )
    })
  }

  private uiOf(item: VibestAttention): ShownUi | null {
    if (item.ui?.type !== "a2ui" || checking()) return null

    const key = askKey(item)
    const known = asks.uis.get(key)

    if (known) return known

    const loading: ShownUi = { state: "loading" }

    asks.uis.set(key, loading)

    const reading = async () => {
      const result = await attentionUi(item.projectId, item.environmentId, item.attentionId).then(
        (answer): ShownUi => {
          if (answer === null) return { state: "failed", why: "No response from vibest." }
          const surface = surfaceOf(answer.messages)

          return surface === null ? { state: "summary" } : mountUi(surface)
        },
        (cause: unknown): ShownUi => ({ state: "failed", why: cause instanceof Error ? cause.message : String(cause) }),
      )

      if (asks.uis.get(key) !== loading) return

      asks.uis.set(key, result)
      asks.redraw()
    }

    this.cx.spawn(reading, { owner: null })

    return loading
  }

  private issueOfItem(
    item: VibestAttention,
    disconnected: boolean,
    projectIssues: readonly VibestIssue[],
  ): VibestIssue | null | "loading" {
    if (item.issueId === null || checking()) return null

    const update = issueUpdate(this.feed.issues, item)

    if (update !== null) return update

    const inProject = projectIssues.find(
      (issue) => issue.issueId === item.issueId && issue.projectId === item.projectId,
    )

    if (inProject !== undefined) return inProject

    const key = `${item.environmentId}:${item.issueId}`

    if (disconnected) {
      const known = asks.issues.peek(key)

      return known === undefined ? null : known.loading ? "loading" : known.value
    }

    const entry = asks.issues.read(key, (finish) => {
      this.cx.spawn(
        async () => {
          const found = await issueOf(item.projectId, item.environmentId, item.issueId!).catch((): null => null)

          finish(found)
          asks.redraw()
        },
        { owner: null },
      )
    })

    return entry.loading ? "loading" : entry.value
  }

  private linkedAsker({ environmentId, sessionId }: VibestAttention, disconnected: boolean): AskContext | null {
    if (sessionId === null || checking()) return null
    const ref = { environmentId, sessionId }
    const key = sessionKey(ref)

    if (disconnected) {
      const known = asks.askers.peek(key)

      return known && !known.loading ? known.value : null
    }

    const entry = asks.askers.read(key, (finish) => {
      this.cx.spawn(
        async () => {
          const session = await linkedSession(ref).catch((): null => null)

          finish(session)
          asks.redraw()
        },
        { owner: null },
      )
    })

    return entry.loading ? null : entry.value
  }

  private send(scope: string, item: VibestAttention, message: string | null, cx: Context): void {
    const key = askKey(item)

    if (asks.busy.has(key)) return

    asks.busy.add(key)
    cx.notify()

    const sending = async () => {
      try {
        if (message === null) await resolveAttention(item.projectId, item.environmentId, item.attentionId)
        else await replyAttention(item.projectId, item.environmentId, item.attentionId, message)

        asks.uis.set(key, { state: "summary" })
        asks.busy.delete(key)
        this.selection.answered(scope, key)
        this.expanded.delete(key)
        this.onOwnerClosed(key)
        asks.redraw()
      } catch {
        asks.busy.delete(key)
        asks.redraw()
        notify({
          title: `Couldn't ${message === null ? "resolve" : "answer"} ${oneLine(item.summary)}`,
          level: "error",
        })
      }
    }

    this.cx.spawn(sending, { owner: null })
  }

  private answer(scope: string, draft: QuestionAnswer, payload: SessionAnswer, cx: Context): void {
    const key = askKey(draft.ref)

    const sending = async () => {
      await draft.send(payload, answerSession)

      if (draft.status === "sent") {
        this.selection.answered(scope, key)
        this.expanded.delete(key)
        this.onOwnerClosed(key)
      }

      asks.redraw()
    }

    this.cx.spawn(sending, { owner: null })
    cx.notify()
  }

  private isEvidenceOpen(ownerKey: string, ev: Evidence): boolean {
    return this.options.evidence
      ? this.options.evidence.isEvidenceOpen(ownerKey, ev)
      : !this.options.isPage && this.overviewEvidence.isEvidenceOpen(ownerKey, ev)
  }

  private isIssueOpen(ownerKey: string, issue: FileIssue): boolean {
    return this.options.evidence
      ? this.options.evidence.isIssueOpen(ownerKey, issue)
      : !this.options.isPage && this.overviewEvidence.isIssueOpen(ownerKey, issue)
  }

  private row(
    t: Theme,
    state: VibestState,
    scope: string,
    group: ProjectGroup | null,
    item: Waiting,
    isOpen: boolean,
    closed: boolean,
    now: number,
    ctx: RowRenderContext,
  ): Element {
    const key = askKey(item)
    const disconnected = isDisconnected(state, item.environmentId)
    const machine = environmentName(environmentPlace(state, item.environmentId))
    const busy = asks.busy.has(key)

    const info = "agent" in item ? null : answerFor(group, item, disconnected)
    const liveAsker = "agent" in item ? item.agent.session : (info?.context ?? null)
    const asker = liveAsker ?? (!("agent" in item) && info?.canAnswer ? this.linkedAsker(item, disconnected) : null)
    const draft = "agent" in item ? asks.questions.drafts.get(key) : undefined

    if (isOpen && this.hovered === key) this.hovered = null

    const onToggle = (cx: Context): void => {
      const prev = this.selection.openKey(scope)

      this.hovered = null
      this.headingPress.clear()
      const forgotten = this.selection.toggle(scope, key)

      if (forgotten) {
        asks.forget(forgotten)
        this.expanded.delete(forgotten)
      }

      const next = this.selection.openKey(scope)

      this.notifyIfOwnerChanged(prev, next)

      if ("agent" in item && next === key) asks.questions.retry(item.agent.session)

      this.options.onRowFocus?.()
      cx.notify()
    }

    if (!isOpen) {
      return foldedAskRow(t, {
        item,
        asker,
        isPage: this.options.isPage,
        disconnected,
        closed,
        busy,
        hovered: this.hovered === key,
        now,
        onHover: (hovered, cx) => {
          this.hovered = hovered ? key : this.hovered === key ? null : this.hovered
          cx.notify()
        },
        onToggle,
        onResolve: (target, cx) => this.send(scope, target, null, cx),
      })
    }

    const projectId = waitingProjectId(item)
    const issue = "agent" in item ? null : this.issueOfItem(item, disconnected, ctx.projectIssues)
    const issueKnown = issue !== null && issue !== "loading" ? issue : null

    const shown =
      "agent" in item ? null : closed || disconnected ? asks.uis.get(key) : info!.canAnswer ? this.uiOf(item) : null

    const linkedIssues =
      "agent" in item
        ? [
            ...ctx.projectIssues,
            ...this.feed.issues.filter((each) => each.environmentId === item.environmentId),
          ].filter(
            (each, index, list) =>
              each.projectId === projectId &&
              each.sessions.some((s) => sameSession(s, item.agent.session)) &&
              list.findIndex((other) => other.issueId === each.issueId) === index,
          )
        : []

    const evidenceItems = waitingEvidence({
      item,
      shown,
      draft,
      asker,
      issue: issueKnown,
      linkedIssues,
      pulls: ctx.pulls,
    })

    const evidenceEl = evidenceSection(
      t,
      evidenceItems,
      ctx.pulls,
      (ev) => this.isEvidenceOpen(key, ev),
      (ev, cx) => {
        if (this.options.evidence) {
          this.options.evidence.openEvidence(key, group, item.environmentId, projectId, ev, cx)
        } else if (!this.options.isPage) {
          this.overviewEvidence.toggleEvidence(
            key,
            ctx.panelKey,
            state,
            group,
            item.environmentId,
            projectId,
            ev,
            (retry) => this.readFolderEntry(item.environmentId, projectId, ctx.folder, ctx.folderMemberKey, retry),
            (url) => cx.open_url(url),
          )
          cx.notify()
        }
      },
    )

    const request = draft?.request
    const agentForm = request && "fields" in request ? request : null

    const subagent =
      "agent" in item
        ? agentForm
          ? agentForm.metadata.subagent
          : request && "subagent" in request
            ? request.subagent
            : null
        : null

    const openSession = ((): ((cx: Context) => void) | null => {
      if (disconnected || group === null) return null

      if ("agent" in item) {
        if (draft === undefined || this.isBeside(item.agent.session) || !item.agent.address) return null

        return (cx) =>
          openSessionOrStart(group, { session: item.agent, environmentId: item.environmentId, fresh: false }, cx)
      }

      const hasFormView = shown?.state === "drawn" || shown?.state === "loading" || shown?.state === "failed"

      if (!hasFormView || !info?.target?.session || this.isBeside(info.target.session.session)) return null

      const target = info.target

      return (cx) => openSessionOrStart(group, target, cx)
    })()

    const body =
      "agent" in item
        ? agentInlineBody(
            t,
            {
              group,
              item,
              draft,
              isClosed: closed,
              status: asks.questions.status(state, item.agent.session),
              isBeside: this.isBeside(item.agent.session),
              bodies: this.bodies,
              inputs: this.inputs,
              answer: (d, payload, cx) => this.answer(scope, d, payload, cx),
            },
            evidenceEl,
          )
        : askInlineBody(t, state, {
            group,
            item,
            closed,
            context: asker,
            target: info!.target,
            shown,
            sending: busy,
            isBeside: Boolean(info!.target?.session && this.isBeside(info!.target.session.session)),
            widthPx: ctx.widthPx,
            expanded: this.expanded.has(key),
            evidence: evidenceEl,
            bodies: this.bodies,
            inputs: this.inputs,
            toggleExpanded: (cx) => {
              if (!this.expanded.delete(key)) this.expanded.add(key)
              cx.notify()
            },
            retry: (cx) => {
              asks.uis.delete(key)
              cx.notify()
            },
            send: (message, cx) => this.send(scope, item, message, cx),
          })

    const issueRef: FileIssue | null =
      !("agent" in item) && issueKnown !== null
        ? { issueId: issueKnown.issueId, number: issueKnown.number, environmentId: item.environmentId }
        : null

    return unfoldedAskCard(t, {
      key,
      item,
      asker,
      subagent,
      machine,
      issue: issueKnown,
      issueActive: issueRef !== null && this.isIssueOpen(key, issueRef),
      issueDisabled: group === null || disconnected,
      disconnected,
      closed,
      busy,
      now,
      cardFocus: this.cardFocus,
      headingPress: this.headingPress,
      body,
      openSession,
      onToggle,
      onOpenIssue: (ref, cx) => {
        if (this.options.evidence) {
          this.options.evidence.openIssue(key, group, ref, projectId, cx)
        } else if (!this.options.isPage) {
          this.overviewEvidence.toggleIssue(key, ctx.panelKey, ref)
          cx.notify()
        }
      },
      onResolve: (target, cx) => this.send(scope, target, null, cx),
    })
  }

  private rememberVisible(scope: string, ordered: readonly Waiting[]): void {
    this.lastScope = scope
    this.lastOrder = ordered.map(askKey)
    this.lastItems = new Map(ordered.map((item) => [askKey(item), item]))
  }

  renderOverview(
    t: Theme,
    state: VibestState,
    groups: readonly ProjectGroup[],
    group: ProjectGroup | undefined,
    now: number,
    visible: boolean,
    context: OverviewAttentionContext,
  ): RenderedOverviewAttention {
    const empty: RenderedOverviewAttention = { elements: [], headingOffset: null, cardOffsets: new Map() }

    if (!group || !visible) {
      this.leave()

      return empty
    }

    const data = hubData()

    if (data === null) return empty

    this.on = true
    this.beside = this.conversationBeside(groups, state)

    if (!checking() && takeOverviewAttention()) this.selection.requestSection()

    const members = new Set(group.members.map(memberKeyOf))

    const here = ({ environmentId, projectId }: { readonly environmentId: string; readonly projectId: string }) =>
      members.has(`${environmentId}:${projectId}`)

    const open = asks.questions.rows(state, data, this.cx, here)
    const unlisted = new Set(asks.unlisted(open).filter(here))
    const openHere = open.filter(here)
    const items = [...unlisted, ...openHere]

    const gone = (item: Waiting): boolean => unlisted.has(item) && asks.isClosed(state, item)
    const prevOpen = this.selection.openKey(group.key)
    const { openKey, forgotten } = this.selection.syncVisible(group.key, items, gone)

    if (forgotten) {
      asks.forget(forgotten)
      this.expanded.delete(forgotten)
    }

    this.notifyIfOwnerChanged(prevOpen, openKey)

    if (openKey === null) this.inputs.release()

    this.overviewEvidence.resolvePending(openKey, state, group, (envId, projId) =>
      this.readFolderEntry(envId, projId, context.folder, context.folderMemberKey),
    )

    this.rememberVisible(group.key, items)

    if (items.length === 0) return empty

    const widthPx = Math.max(
      160,
      Math.min(READ_MAX, (context.width > 0 ? context.width : 460) - 2 * PANEL_INSET - 2 * CARD_INSET_X - 2),
    )

    const rowContext: RowRenderContext = {
      widthPx,
      panelKey: context.panelKey,
      folder: context.folder,
      folderMemberKey: context.folderMemberKey,
      projectIssues: context.issues,
      pulls: context.pulls,
    }

    const openCount = openHere.length
    const title = openCount === 0 ? "Waiting for you" : `${openCount} waiting for you`
    const elements: Element[] = [sectionLabel(title, t.blocked)]
    const cardOffsets = new Map<string, number>()

    items.forEach((item, index) => {
      const key = askKey(item)

      cardOffsets.set(key, index + 1)
      elements.push(this.row(t, state, group.key, group, item, openKey === key, gone(item), now, rowContext))
    })

    return { elements, headingOffset: 0, cardOffsets }
  }

  renderPage(
    t: Theme,
    data: HubView,
    state: VibestState,
    groups: readonly ProjectGroup[],
    now: number,
    width: number,
  ): RenderedAttentionPage {
    this.on = true
    this.beside = null

    const open = asks.questions.rows(state, data, this.cx, () => true)
    const unlisted = new Set(asks.unlisted(open))
    const items = [...unlisted, ...open]
    const sections = groupByProject(items, groups)
    const ordered = sections.flatMap((section) => section.items)

    const gone = (item: Waiting): boolean => unlisted.has(item) && asks.isClosed(state, item)
    const prevOpen = this.selection.openKey(PAGE_SCOPE)
    const { openKey, forgotten } = this.selection.syncVisible(PAGE_SCOPE, ordered, gone)

    if (forgotten) {
      asks.forget(forgotten)
      this.expanded.delete(forgotten)
    }

    this.notifyIfOwnerChanged(prevOpen, openKey)

    if (openKey === null) this.inputs.release()

    this.rememberVisible(PAGE_SCOPE, ordered)

    if (ordered.length === 0) return { empty: true, elements: [], scrollTarget: null }

    const widthPx = Math.max(
      160,
      Math.min(READ_MAX, (width > 0 ? width : READ_MAX) - 2 * PAGE_X - 2 * CARD_INSET_X - 2),
    )

    const rowContext: RowRenderContext = {
      widthPx,
      panelKey: undefined,
      folder: null,
      folderMemberKey: null,
      projectIssues: [],
      pulls: [],
    }

    const elements: Element[] = []
    const cardIndexes = new Map<string, number>()

    sections.forEach((section, sectionIndex) => {
      const heading = centered(sectionLabel(section.group ? section.group.label : "Unknown project", t.muted))

      elements.push(sectionIndex === 0 ? heading : heading.mt(SECTION_GAP))

      for (const item of section.items) {
        const key = askKey(item)

        cardIndexes.set(key, elements.length)
        elements.push(
          centered(
            this.row(t, state, PAGE_SCOPE, section.group, item, openKey === key, gone(item), now, rowContext),
          ).mt(2),
        )
      }
    })

    const scrollTarget = this.selection.takeScrollIndex(null, cardIndexes, (key) => this.isFormLoading(key))

    return { empty: false, elements, scrollTarget }
  }
}
