import { layout } from "@vibest/a2ui/surface"
import type { Project } from "@vibest/schema/project"
import type { Waiting } from "@vibest/state/asked"
import { oneLine } from "@vibest/state/attention"
import { type AttentionLink, attentionLink } from "@vibest/state/attention-links"
import type { SavedQuestion } from "@vibest/state/panel-state"
import type { VibestAttention, VibestIssue } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { PullRow } from "@vibest/state/pulls"
import { isDisconnected, sameSession, sessionKey, type SessionRef, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, ScrollHandle, v_flex } from "gpui-base"
import { type AsyncContext, type Context, type Element, type KeyEvent } from "gpui-kit"
import { checking, notify, panes, settings } from "herdr"

import { inPlaceAttentionLinks } from "./attention-links-resolve.ts"
import {
  LEAD_TILE,
  leadGlyph,
  listContents,
  listHeadBar,
  questionRow,
  questionTitle,
  type RowInfo,
  topBar,
} from "./attention-list.ts"
import { questionBodyView, questionTexts } from "./attention-question.ts"
import {
  answerFor,
  askKey,
  plainTitleOf,
  sameSavedQuestion,
  savedQuestionOf,
  subagentOf,
} from "./attention-selection.ts"
import { AttentionStageViewer, openThingBack, stageView } from "./attention-stage.ts"
import { AttentionState, listedForScope, type OpenTarget, showsSidebarList } from "./attention-state.ts"
import { emptyState, sectionLabel } from "./card.ts"
import type { HubView } from "./hub-data.ts"
import { Inputs } from "./inputs.ts"
import { panelMode } from "./layout-tree.ts"
import { liveLayout } from "./live-layout.ts"
import { showPanelAttention, updatePanel } from "./panel-tabs.ts"
import { projectPageKey } from "./project-selection.ts"
import { heldConversation, sessionInFront } from "./project-tabs-store.ts"
import type { QuestionAnswer } from "./question-answer.ts"
import { ShownBodies } from "./selectable-text.ts"
import { openSessionOrStart } from "./session-ui.ts"
import { asks } from "./shared-asks.ts"
import { BAR_HEIGHT, barInset } from "./sidebar-toggle.ts"
import type { Theme } from "./theme-colors.ts"
import { SIZE_READ } from "./tokens.ts"
import {
  answerSession,
  replyAttention,
  resolveAttention,
  type SessionAnswer,
  type SharedVibestState,
} from "./vibest-source.ts"
import { hubData } from "./view-state.ts"

const LIST_W = 300
const BODY_MAX_W = SIZE_READ + 32
const PAGE_SCOPE = "page"

const waitingProjectId = (item: Waiting): string => ("agent" in item ? item.agent.session.projectId : item.projectId)

const sentBody = (agentName: string | null): string => (agentName ? `Sent to ${agentName}` : "Sent")

export interface AttentionViewOptions {
  readonly isPage: boolean
  onFocusChange?(focused: boolean): void
  onFocusContainer?(): void
}

export interface ProjectRenderContext {
  readonly folder: Project.Folder | null
  readonly folderMemberKey: string | null
  readonly issues: readonly VibestIssue[]
  readonly pulls: readonly PullRow[]
  readonly panelKey: string
  readonly savedQuestion: SavedQuestion | null
}

interface ScopedItems {
  readonly listed: Waiting[]
  readonly closedKeys: Set<string>
}

export class AttentionView {
  readonly state = new AttentionState()
  readonly inputs: Inputs
  readonly bodies = new ShownBodies()
  readonly stage: AttentionStageViewer
  readonly listScroll = ScrollHandle.new()
  readonly bodyScroll = ScrollHandle.new()
  private viewWidth: number
  private viewHeight = 720
  private stageHeight = 520
  private inputFocused = false
  private beside: SessionRef | null = null
  private on = false
  private lastScope: string | null = null
  private lastOrder: readonly string[] = []
  private lastLinks: readonly AttentionLink[] = []
  private lastItems = new Map<string, Waiting>()

  constructor(
    private readonly cx: AsyncContext,
    private readonly feed: SharedVibestState,
    private readonly options: AttentionViewOptions,
  ) {
    this.viewWidth = options.isPage ? 1040 : 600
    this.inputs = new Inputs(cx, (focused) => {
      this.inputFocused = focused
      this.notifyFocus()
    })
    this.stage = new AttentionStageViewer(cx, () => this.notifyFocus())

    if (!checking()) {
      cx.spawn(async (task) => {
        for (;;) {
          await asks.changed()
          task.notify()
        }
      })
    }
  }

  get focused(): boolean {
    return this.inputFocused || this.stage.focused
  }

  private notifyFocus(): void {
    this.options.onFocusChange?.(this.focused)
  }

  close(): void {
    this.inputs.release()
    this.stage.close()
    this.listScroll.release()
    this.bodyScroll.release()
  }

  leave(): void {
    if (!this.on) return

    this.on = false
    this.forgetSeenClosed(null)
    this.lastScope = null
    this.lastOrder = []
    this.lastLinks = []
    this.lastItems.clear()
    this.inputs.release()
    this.stage.reset()
    asks.questions.retry()
  }

  clearProjectScope(groupKey: string): void {
    const scopeKey = `project:${groupKey}`

    if (this.state.clearScope(scopeKey) && this.lastScope === scopeKey) {
      this.lastScope = null
      this.stage.reset()
    }
  }

  onKeyDown(e: KeyEvent, cx: Context): boolean {
    if (this.lastScope === null) return false

    const scope = this.lastScope
    const plainMods = !e.modifiers.control && !e.modifiers.alt && !e.modifiers.shift && !e.modifiers.platform

    if (e.modifiers.alt && !e.modifiers.control && !e.modifiers.shift && !e.modifiers.platform) {
      if (e.key !== "up" && e.key !== "down") return false

      return this.stepQuestion(scope, e.key === "up" ? -1 : 1, cx)
    }

    if (!plainMods) return false

    if (e.key === "escape") {
      const outcome = this.state.handleEscape(scope)

      if (outcome !== null) {
        if (outcome === "close") this.stage.reset()

        this.options.onFocusContainer?.()
        cx.stop_propagation()
        cx.notify()

        return true
      }

      if (this.focused) {
        this.options.onFocusContainer?.()
        cx.stop_propagation()
        cx.notify()

        return true
      }

      return false
    }

    if (this.focused) return false

    if (e.key === "enter") {
      if (!this.state.unfoldCard(scope)) return false

      cx.stop_propagation()
      cx.notify()

      return true
    }

    if (e.key === "left" || e.key === "right") {
      if (this.state.stepLink(scope, this.lastLinks, e.key === "left" ? -1 : 1) === null) return false

      const selectedKey = this.state.peek(scope)?.selected
      const activeItem = selectedKey ? this.lastItems.get(selectedKey) : undefined

      if (activeItem) asks.retryFolder(activeItem.environmentId, waitingProjectId(activeItem))

      this.stage.clearLookup()
      cx.stop_propagation()
      cx.notify()

      return true
    }

    if (e.key === "up" || e.key === "down") return this.stepQuestion(scope, e.key === "up" ? -1 : 1, cx)

    return false
  }

  private stepQuestion(scopeKey: string, delta: -1 | 1, cx: Context): boolean {
    const next = this.state.stepQuestion(scopeKey, this.lastOrder, delta)

    if (next === null) return false

    this.afterQuestionSwitch(next)
    cx.stop_propagation()
    cx.notify()

    return true
  }

  private forgetSeenClosed(keeping: string | null): void {
    const dropped = this.state.forgetSeenClosed(keeping)

    if (dropped !== null) asks.forget(dropped)
  }

  private afterQuestionSwitch(key: string, picked?: Waiting): void {
    this.forgetSeenClosed(key)
    this.stage.reset()
    const item = picked ?? this.lastItems.get(key)

    if (item && "agent" in item) asks.questions.retry(item.agent.session)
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

  private resolveItem(
    item: VibestAttention,
    title: string,
    agentName: string | null,
    message: string | null,
    cx: Context,
  ): void {
    const key = askKey(item)
    const now = Date.now()

    if (asks.busy.has(key) || !this.state.beginAnswer(now)) return

    asks.busy.add(key)
    cx.notify()

    this.cx.spawn(
      async () => {
        try {
          if (message === null) await resolveAttention(item.projectId, item.environmentId, item.attentionId)
          else await replyAttention(item.projectId, item.environmentId, item.attentionId, message)

          asks.uis.delete(key)
          asks.ownDrafts.delete(key)
          asks.forget(key)
          asks.busy.delete(key)
          this.state.startHold(Date.now())
          notify({ title, body: message === null ? "Dismissed" : sentBody(agentName), level: "success" })
          asks.redraw()
        } catch {
          asks.busy.delete(key)
          asks.redraw()
          notify({
            title: `Couldn't ${message === null ? "dismiss" : "answer"} ${oneLine(item.summary)}`,
            level: "error",
          })
        }
      },
      { owner: null },
    )
  }

  private sendOwnAnswer(item: VibestAttention, title: string, agentName: string | null, cx: Context): void {
    if (this.state.isHeld(Date.now())) return

    const key = askKey(item)
    const draft = asks.ownDrafts.get(key)
    const trimmed = draft?.text.trim() ?? ""

    if (trimmed === "") {
      if (draft) draft.error = "Write an answer first."
      else asks.ownDrafts.set(key, { text: "", error: "Write an answer first." })

      cx.notify()

      return
    }

    this.resolveItem(item, title, agentName, trimmed, cx)
  }

  private answerAgent(
    draft: QuestionAnswer,
    title: string,
    agentName: string | null,
    payload: SessionAnswer,
    cx: Context,
  ): void {
    const key = askKey(draft.ref)
    const now = Date.now()

    if (asks.sending(key) || !this.state.beginAnswer(now)) return

    this.cx.spawn(
      async () => {
        await draft.send(payload, answerSession)

        if (draft.status === "sent") {
          asks.forget(key)
          this.state.startHold(Date.now())
          notify({ title, body: sentBody(agentName), level: "success" })
        }

        asks.redraw()
      },
      { owner: null },
    )
    cx.notify()
  }

  private openLink(
    scopeKey: string,
    item: Waiting,
    group: ProjectGroup | null,
    state: VibestState,
    sessionDir: string | null,
    link: AttentionLink,
    ctx: ProjectRenderContext | undefined,
    cx: Context,
  ): void {
    if (link.kind === "web") {
      cx.open_url(link.target)

      return
    }

    if (link.kind === "page") {
      this.stage.openHtmlInBrowser(
        state,
        group,
        item,
        sessionDir,
        link.target,
        ctx && { folder: ctx.folder, memberKey: ctx.folderMemberKey },
        cx,
      )

      return
    }

    asks.retryFolder(item.environmentId, waitingProjectId(item))
    this.openTarget(scopeKey, askKey(item), { kind: "link", link }, cx)
  }

  private openTarget(scopeKey: string, key: string, target: OpenTarget, cx: Context): void {
    this.stage.clearLookup()
    this.state.openTarget(scopeKey, key, target)
    this.options.onFocusContainer?.()
    cx.notify()
  }

  private rowInfo(state: VibestState, group: ProjectGroup | null, item: Waiting, closed: boolean): RowInfo {
    const key = askKey(item)
    const id = "agent" in item ? `${sessionKey(item.agent.session)}-${item.requestId ?? "wait"}` : item.attentionId
    const disconnected = isDisconnected(state, item.environmentId)
    const busy = asks.busy.has(key)
    const info = "agent" in item ? null : answerFor(group, item, disconnected)
    const liveAsker = "agent" in item ? item.agent.session : (info?.context ?? null)

    const asker =
      liveAsker ?? (!("agent" in item) && info?.canAnswer ? asks.readAsker(this.cx, item, disconnected) : null)

    const request = "agent" in item ? asks.questions.drafts.get(key)?.request : undefined

    return {
      key,
      id,
      title: plainTitleOf(item),
      asker,
      askerName: asker?.title.trim() ? asker.title : null,
      subagent: subagentOf(item, request),
      sessionDir: asker?.directory ?? null,
      disconnected,
      closed,
      busy,
      status: disconnected ? "disconnected" : closed ? "closed elsewhere" : null,
      drafted: asks.filled(key),
      target: info?.target ?? null,
      canAnswer: info?.canAnswer ?? false,
    }
  }

  private renderSharedView(
    t: Theme,
    scopeKey: string,
    isPage: boolean,
    state: VibestState,
    groups: readonly ProjectGroup[],
    listed: readonly Waiting[],
    closedKeys: ReadonlySet<string>,
    now: number,
    sidebarHidden: boolean,
    windowButtons: Element | null,
    ctx?: ProjectRenderContext,
  ): Element {
    this.on = true
    this.lastScope = scopeKey
    this.lastOrder = listed.map(askKey)
    this.lastItems = new Map(listed.map((item) => [askKey(item), item]))

    const shown = this.state.sync(scopeKey, listed, ctx?.savedQuestion ?? null)
    const isPair = showsSidebarList(isPage, this.viewWidth)
    const inset = isPage ? barInset(sidebarHidden) : 0

    const wrap = (child: Element): Element =>
      v_flex()
        .id("attention-view")
        .size_full()
        .min_w(0)
        .min_h(0)
        .on_size_change((size, cx) => {
          const zoom = Number(settings().zoom ?? 1)
          const w = size.width / zoom
          const h = size.height / zoom

          if (Math.abs(w - this.viewWidth) < 1 && Math.abs(h - this.viewHeight) < 1) return

          this.viewWidth = w
          this.viewHeight = h
          cx.notify()
        })
        .child(child)

    if (shown === null) {
      this.lastLinks = []

      return wrap(
        v_flex()
          .size_full()
          .min_h(0)
          .when(isPage, (el) =>
            el.child(
              listHeadBar(t, { sidebarHidden, inset }).when(windowButtons !== null, (bar) => bar.child(windowButtons!)),
            ),
          )
          .child(emptyState(t, "hub-quiet", "Nothing needs you right now.")),
      )
    }

    const selectedKey = askKey(shown)
    const saved = savedQuestionOf(shown)

    if (!checking() && ctx && ctx.panelKey !== "" && !sameSavedQuestion(saved, ctx.savedQuestion)) {
      updatePanel({ openQuestion: saved }, ctx.panelKey)
    }

    const scope = this.state.scopeOf(scopeKey)
    const open = scope.open

    const index = Math.max(
      0,
      listed.findIndex((item) => askKey(item) === selectedKey),
    )

    const projectId = waitingProjectId(shown)

    const findGroup = (item: Waiting): ProjectGroup | null =>
      groups.find((g) =>
        g.members.some(
          (m) => m.environmentId === item.environmentId && m.project.project.projectId === waitingProjectId(item),
        ),
      ) ?? null

    const group = findGroup(shown)
    const closed = closedKeys.has(selectedKey)
    const droppedClosed = this.state.trackClosed(scopeKey, selectedKey, closed)

    if (droppedClosed !== null) asks.forget(droppedClosed)

    const info = this.rowInfo(state, group, shown, closed)
    const agentName = info.askerName
    const draft = "agent" in shown ? asks.questions.drafts.get(selectedKey) : undefined

    const shownUi =
      "agent" in shown
        ? null
        : closed || info.disconnected
          ? asks.uis.get(selectedKey)
          : info.canAnswer
            ? asks.readUi(this.cx, shown)
            : null

    const tree = shownUi?.state === "drawn" ? layout(shownUi.surface, shownUi.data) : null
    const links = inPlaceAttentionLinks(questionTexts(shown, tree, draft))
    const pulls = ctx?.pulls ?? []
    const knownIssues = this.stage.allKnownIssues(shown.environmentId, projectId, ctx?.issues ?? [], this.feed.issues)

    const readFolder = (env: string, proj: string) =>
      asks.readFolder(this.cx, env, proj, ctx && { folder: ctx.folder, memberKey: ctx.folderMemberKey })

    this.lastLinks = links

    const body = questionBodyView(t, {
      state,
      group,
      item: shown,
      title: info.title,
      closed,
      target: info.target,
      shown: shownUi,
      tree,
      ownDraft: asks.ownDrafts.get(selectedKey),
      agentDraft: draft,
      agentStatus: "agent" in shown ? asks.questions.status(state, shown.agent.session) : "ready",
      sending: asks.sending(selectedKey),
      isBeside:
        "agent" in shown
          ? this.isBeside(shown.agent.session)
          : Boolean(info.target?.session && this.isBeside(info.target.session.session)),
      bodies: this.bodies,
      inputs: this.inputs,
      isHeld: () => this.state.isHeld(Date.now()),
      onLinkClick: (url, cx) => {
        const parsed = attentionLink(url)

        if (parsed !== null) this.openLink(scopeKey, shown, group, state, info.sessionDir, parsed, ctx, cx)
        else if (/^https?:\/\//i.test(url)) cx.open_url(url)
      },
      retryForm: (cx) => {
        asks.uis.delete(selectedKey)
        cx.notify()
      },
      sendForm: (message, cx) => {
        if (!("agent" in shown)) this.resolveItem(shown, info.title, agentName, message, cx)
      },
      writeOwn: (text) => {
        asks.ownDrafts.set(selectedKey, { text, error: null })
      },
      sendOwn: (cx) => {
        if (!("agent" in shown)) this.sendOwnAnswer(shown, info.title, agentName, cx)
      },
      answerAgent: (d, payload, cx) => this.answerAgent(d, info.title, agentName, payload, cx),
    })

    const openSession = ((): ((cx: Context) => void) | null => {
      if (info.disconnected || group === null) return null

      if ("agent" in shown) {
        if (this.isBeside(shown.agent.session) || !shown.agent.address) return null

        return (cx) =>
          openSessionOrStart(group, { session: shown.agent, environmentId: shown.environmentId, fresh: false }, cx)
      }

      if (!info.target?.session || this.isBeside(info.target.session.session)) return null

      const target = info.target

      return (cx) => openSessionOrStart(group, target, cx)
    })()

    const drawList = (closeFlyout: boolean): Element =>
      listContents(t, {
        isPage,
        groups,
        listed,
        selectedKey,
        now,
        infoOf: (item, itemGroup) =>
          this.rowInfo(state, itemGroup ?? findGroup(item), item, closedKeys.has(askKey(item))),
        onPick: (key, cx) => {
          if (this.state.pickQuestion(scopeKey, key, closeFlyout)) this.afterQuestionSwitch(key)

          this.options.onFocusContainer?.()
          cx.notify()
        },
      })

    const bar = topBar(t, {
      state,
      item: shown,
      info,
      isPage,
      isPair,
      sidebarHidden,
      inset,
      index,
      total: listed.length,
      flyoutOpen: scope.flyoutOpen,
      listWidth: LIST_W,
      flyoutMaxH: Math.max(160, Math.min(480, this.viewHeight - BAR_HEIGHT - 16)),
      listContent: () => drawList(true),
      openLeft:
        open !== null
          ? openThingBack(t, {
              open,
              environmentId: shown.environmentId,
              projectId,
              pulls,
              issues: knownIssues,
              feedIssues: this.feed.issues,
              pullLookup: (url) => this.stage.loadedPull(shown.environmentId, projectId, url),
              issueLookup: (issueId) =>
                this.stage.lookupIssueById(shown.environmentId, projectId, issueId, knownIssues, this.feed.issues),
              onClose: (cx) => {
                this.state.closeOpen(scopeKey)
                this.stage.reset()
                this.options.onFocusContainer?.()
                cx.notify()
              },
            })
          : null,
      linkedIssue:
        "agent" in shown ? null : asks.readIssue(this.cx, shown, info.disconnected, this.feed.issues, knownIssues),
      openSession,
      now,
      windowButtons,
      onToggleFlyout: (cx) => {
        this.state.toggleFlyout(scopeKey)
        cx.notify()
      },
      onSetFlyout: (next, cx) => {
        if (next || this.state.scopeOf(scopeKey).flyoutOpen) {
          this.state.setFlyout(scopeKey, next)
          cx.notify()
        }
      },
      onStep: (delta, cx) => {
        this.stepQuestion(scopeKey, delta, cx)
      },
      onDismiss: (item, cx) => this.resolveItem(item, info.title, agentName, null, cx),
      onOpenIssue: (ref, cx) => this.openTarget(scopeKey, info.key, { kind: "issue", issue: ref }, cx),
    })

    const contentArea =
      open !== null
        ? stageView(t, {
            open,
            stageHeight: this.stageHeight,
            content: this.stage.renderContent(t, {
              state,
              groups,
              group,
              item: shown,
              sessionDir: info.sessionDir,
              disconnected: info.disconnected,
              target: open.target,
              knownIssues,
              feedIssues: this.feed.issues,
              pulls,
              now,
              readFolder,
              onOpenLink: (link, cx) => this.openLink(scopeKey, shown, group, state, info.sessionDir, link, ctx, cx),
            }),
            links,
            pulls,
            issues: knownIssues,
            feedIssues: this.feed.issues,
            lead: leadGlyph(t, info, LEAD_TILE),
            title: info.title,
            drafted: info.drafted,
            questionBody: body,
            thumbPath: (link) => this.stage.thumbPathFor(state, group, shown, info.sessionDir, link, readFolder),
            onSelectLink: (link, cx) => {
              asks.retryFolder(shown.environmentId, projectId)
              this.openTarget(scopeKey, selectedKey, { kind: "link", link }, cx)
            },
            onToggleCard: (cx) => {
              this.state.toggleCard(scopeKey)
              cx.notify()
            },
            onStageResize: (height, cx) => {
              const room = height / Number(settings().zoom ?? 1)

              if (Math.abs(room - this.stageHeight) < 1) return

              this.stageHeight = room
              cx.notify()
            },
          })
        : v_flex()
            .id(`attention-body-${info.id}`)
            .w_full()
            .flex_1()
            .min_h(0)
            .overflow_y_scrollbar()
            .track_scroll(this.bodyScroll)
            .child(
              v_flex()
                .w_full()
                .items_center()
                .child(
                  v_flex()
                    .w_full()
                    .max_w(BODY_MAX_W)
                    .px(16)
                    .pt(8)
                    .pb(24)
                    .gap(12)
                    .child(questionTitle(t, info.id, info.title))
                    .child(body),
                ),
            )

    const questionPane = v_flex()
      .id("attention-question")
      .flex_1()
      .min_w(0)
      .h_full()
      .min_h(0)
      .child(bar)
      .child(contentArea)

    if (isPair) {
      return wrap(
        h_flex()
          .size_full()
          .min_w(0)
          .min_h(0)
          .child(
            v_flex()
              .id("attention-sidebar-list")
              .w(LIST_W)
              .h_full()
              .flex_none()
              .border_r(1)
              .border_color(t.border)
              .child(listHeadBar(t, { sidebarHidden, inset }))
              .child(
                v_flex()
                  .id("attention-list")
                  .w_full()
                  .flex_1()
                  .min_h(0)
                  .px(8)
                  .pb(16)
                  .overflow_y_scrollbar()
                  .track_scroll(this.listScroll)
                  .child(drawList(false)),
              ),
          )
          .child(questionPane),
      )
    }

    return wrap(questionPane.w_full())
  }

  private projectItems(
    state: VibestState,
    data: HubView,
    groups: readonly ProjectGroup[],
    group: ProjectGroup,
    visible: boolean,
  ): ScopedItems {
    const projectSet = new Set(group.members.map((m) => `${m.environmentId}:${m.project.project.projectId}`))

    const open = asks.questions.rows(
      state,
      data,
      this.cx,
      (at) => visible && projectSet.has(`${at.environmentId}:${at.projectId}`),
    )

    const unlisted = asks.unlisted(open)
    const closedKeys = new Set(unlisted.filter((item) => asks.isClosed(state, item)).map(askKey))

    return { listed: listedForScope(group.key, [...open, ...unlisted], groups), closedKeys }
  }

  renderPage(
    t: Theme,
    data: HubView,
    state: VibestState,
    groups: readonly ProjectGroup[],
    now: number,
    sidebarHidden: boolean,
    windowButtons: Element | null,
  ): Element {
    this.beside = null
    const open = asks.questions.rows(state, data, this.cx, () => true)
    const unlisted = asks.unlisted(open)
    const closedKeys = new Set(unlisted.filter((item) => asks.isClosed(state, item)).map(askKey))
    const listed = listedForScope(null, [...open, ...unlisted], groups)

    return this.renderSharedView(
      t,
      PAGE_SCOPE,
      true,
      state,
      groups,
      listed,
      closedKeys,
      now,
      sidebarHidden,
      windowButtons,
    )
  }

  renderOverviewLanding(
    t: Theme,
    state: VibestState,
    groups: readonly ProjectGroup[],
    group: ProjectGroup | undefined,
    now: number,
    visible: boolean,
    panelKey: string,
  ): Element | null {
    if (!group) return null

    const data = hubData()

    if (data === null) return null

    const scopeKey = `project:${group.key}`

    this.beside = this.conversationBeside(groups, state)
    const { listed, closedKeys } = this.projectItems(state, data, groups, group, visible)

    if (listed.length === 0) return null

    return v_flex()
      .id("overview-needs-you")
      .w_full()
      .gap(2)
      .child(sectionLabel(`${listed.length} waiting for you`, t.blocked))
      .children(
        listed.map((item) => {
          const key = askKey(item)

          return questionRow(t, item, this.rowInfo(state, group, item, closedKeys.has(key)), false, now, (cx) => {
            this.state.pickQuestion(scopeKey, key, true)
            this.afterQuestionSwitch(key, item)
            showPanelAttention(savedQuestionOf(item), panelKey)
            this.options.onFocusContainer?.()
            cx.notify()
          })
        }),
      )
  }

  renderProjectView(
    t: Theme,
    state: VibestState,
    groups: readonly ProjectGroup[],
    group: ProjectGroup,
    now: number,
    visible: boolean,
    ctx: ProjectRenderContext,
  ): Element {
    const data = hubData()

    if (data === null) return emptyState(t, "hub-quiet", "Loading…")

    const scopeKey = `project:${group.key}`

    this.beside = this.conversationBeside(groups, state)
    const { listed, closedKeys } = this.projectItems(state, data, groups, group, visible)

    return this.renderSharedView(t, scopeKey, false, state, groups, listed, closedKeys, now, false, null, ctx)
  }
}
