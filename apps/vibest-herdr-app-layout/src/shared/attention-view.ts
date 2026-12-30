import { layout, surfaceOf } from "@vibest/a2ui/surface"
import type { Project } from "@vibest/schema/project"
import type { Waiting } from "@vibest/state/asked"
import { issueUpdate, oneLine } from "@vibest/state/attention"
import { type AttentionLink, attentionLink } from "@vibest/state/attention-links"
import type { VibestAttention, VibestIssue } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { PullRow } from "@vibest/state/pulls"
import { isDisconnected, sameSession, sessionKey, type SessionRef, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, ScrollHandle, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, type KeyEvent } from "gpui-kit"
import { checking, notify, panes, settings } from "herdr"

import { mountUi, type ShownUi } from "./attention-card.ts"
import { inPlaceAttentionLinks } from "./attention-links-resolve.ts"
import {
  dismissButton,
  LEAD_TILE,
  leadGlyph,
  listContents,
  listHeadBar,
  narrowQuestionBar,
  questionHead,
  questionRow,
  type RowInfo,
} from "./attention-list.ts"
import { firstWordsOf, questionBodyView, questionTexts } from "./attention-question.ts"
import { answerFor, askKey } from "./attention-selection.ts"
import { AttentionStageViewer, headerStatus, stageView } from "./attention-stage.ts"
import { AttentionState, listedForScope, type OpenTarget, SAID_MS } from "./attention-state.ts"
import { emptyState, sectionLabel } from "./card.ts"
import type { HubView } from "./hub-data.ts"
import { Inputs } from "./inputs.ts"
import type { LookupEntry } from "./keyed-lookup.ts"
import { panelMode } from "./layout-tree.ts"
import { liveLayout } from "./live-layout.ts"
import { projectPageKey } from "./project-selection.ts"
import { heldConversation, sessionInFront } from "./project-tabs-store.ts"
import type { QuestionAnswer } from "./question-answer.ts"
import { ShownBodies } from "./selectable-text.ts"
import { openSessionOrStart, takeOverviewAttention } from "./session-ui.ts"
import { type AskContext, asks } from "./shared-asks.ts"
import { BAR_HEIGHT, barInset } from "./sidebar-toggle.ts"
import type { Theme } from "./theme-colors.ts"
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

const LIST_W = 300
const PAIR_MIN = 860
const BODY_MAX_W = 680
const PAGE_SCOPE = "page"

const waitingProjectId = (item: Waiting): string => ("agent" in item ? item.agent.session.projectId : item.projectId)

export interface AttentionViewOptions {
  readonly isPage: boolean
  onFocusChange?(focused: boolean): void
  onFocusContainer?(): void
}

export interface OverviewRenderContext {
  readonly folder: Project.Folder | null
  readonly folderMemberKey: string | null
  readonly issues: readonly VibestIssue[]
  readonly pulls: readonly PullRow[]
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
    this.lastScope = null
    this.lastOrder = []
    this.lastLinks = []
    this.lastItems.clear()
    this.inputs.release()
    this.stage.reset()
    asks.questions.retry()
  }

  onKeyDown(e: KeyEvent, cx: Context): boolean {
    if (this.lastScope === null) return false

    const scope = this.lastScope
    const isPage = this.options.isPage

    if (!isPage && !this.state.isInside(scope)) return false

    const plainMods = !e.modifiers.control && !e.modifiers.alt && !e.modifiers.shift && !e.modifiers.platform

    if (e.modifiers.alt && !e.modifiers.control && !e.modifiers.shift && !e.modifiers.platform) {
      if (e.key !== "up" && e.key !== "down") return false

      return this.stepQuestion(scope, e.key === "up" ? -1 : 1, cx)
    }

    if (!plainMods) return false

    if (e.key === "escape") {
      const outcome = this.state.handleEscape(scope, isPage)

      if (outcome !== null) {
        if (outcome === "close" || outcome === "back") this.stage.reset()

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

  private afterQuestionSwitch(key: string): void {
    this.stage.reset()
    const item = this.lastItems.get(key)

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

  private readFolderEntry(
    environmentId: string,
    projectId: string,
    ctx?: OverviewRenderContext,
  ): LookupEntry<Project.Folder> {
    const key = `${environmentId}:${projectId}`

    if (ctx?.folder && ctx.folderMemberKey === key) return { loading: false, value: ctx.folder }

    if (checking()) return { loading: false, value: null }

    return asks.folders.read(key, (finish) => {
      this.cx.spawn(
        async () => {
          finish(await projectFolder(projectId, environmentId).catch((): null => null))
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
    this.cx.spawn(
      async () => {
        const result = await attentionUi(item.projectId, item.environmentId, item.attentionId).then(
          (answer): ShownUi => {
            if (answer === null) return { state: "failed", why: "No response from vibest." }

            const surface = surfaceOf(answer.messages)

            return surface === null ? { state: "summary" } : mountUi(surface)
          },
          (cause: unknown): ShownUi => ({
            state: "failed",
            why: cause instanceof Error ? cause.message : String(cause),
          }),
        )

        if (asks.uis.get(key) !== loading) return

        asks.uis.set(key, result)
        asks.redraw()
      },
      { owner: null },
    )

    return loading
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
          finish(await linkedSession(ref).catch((): null => null))
          asks.redraw()
        },
        { owner: null },
      )
    })

    return entry.loading ? null : entry.value
  }

  private issueOfItem(
    item: VibestAttention,
    disconnected: boolean,
    projectIssuesList: readonly VibestIssue[],
  ): VibestIssue | null {
    if (item.issueId === null || checking()) return null

    const update = issueUpdate(this.feed.issues, item)

    if (update !== null) return update

    const inProject = projectIssuesList.find(
      (issue) => issue.issueId === item.issueId && issue.projectId === item.projectId,
    )

    if (inProject !== undefined) return inProject

    const key = `${item.environmentId}:${item.issueId}`

    if (disconnected) {
      const known = asks.issues.peek(key)

      return known && !known.loading ? known.value : null
    }

    const entry = asks.issues.read(key, (finish) => {
      this.cx.spawn(
        async () => {
          finish(await issueOf(item.projectId, item.environmentId, item.issueId!).catch((): null => null))
          asks.redraw()
        },
        { owner: null },
      )
    })

    return entry.loading ? null : entry.value
  }

  private resolveItem(item: VibestAttention, message: string | null, saidText: string, cx: Context): void {
    const key = askKey(item)
    const now = Date.now()

    if (asks.busy.has(key) || this.state.isHeld(now)) return

    this.state.startHold(now)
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
          this.state.setSaid(saidText, Date.now())
          this.state.startHold(Date.now())
          this.cx.timer.after(SAID_MS, (later) => later.notify())
          asks.redraw()
        } catch {
          asks.busy.delete(key)
          this.state.clearHold()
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

  private sendOwnAnswer(item: VibestAttention, cx: Context): void {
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

    this.resolveItem(item, trimmed, `Sent: ${trimmed}`, cx)
  }

  private answerAgent(draft: QuestionAnswer, payload: SessionAnswer, cx: Context): void {
    const key = askKey(draft.ref)

    this.cx.spawn(
      async () => {
        await draft.send(payload, answerSession)

        if (draft.status === "sent") {
          asks.forget(key)
          this.state.setSaid("Sent", Date.now())
          this.cx.timer.after(SAID_MS, (later) => later.notify())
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
    ctx: OverviewRenderContext | undefined,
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
        (env, proj) => this.readFolderEntry(env, proj, ctx),
        cx,
      )

      return
    }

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
    const asker = liveAsker ?? (!("agent" in item) && info?.canAnswer ? this.linkedAsker(item, disconnected) : null)

    return {
      key,
      id,
      title: oneLine(item.summary) || "Attention",
      asker,
      askerName: asker?.title.trim() ? asker.title : "Attention",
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
    from: string | null,
    state: VibestState,
    groups: readonly ProjectGroup[],
    listed: readonly Waiting[],
    closedKeys: ReadonlySet<string>,
    now: number,
    sidebarHidden: boolean,
    windowButtons: Element | null,
    ctx?: OverviewRenderContext,
  ): Element {
    this.on = true
    this.lastScope = scopeKey
    this.lastOrder = listed.map(askKey)
    this.lastItems = new Map(listed.map((item) => [askKey(item), item]))

    const shown = this.state.sync(scopeKey, isPage, listed)
    const isPair = this.viewWidth >= PAIR_MIN
    const inset = isPage ? barInset(sidebarHidden) : 0

    const goBack = (cx: Context): void => {
      this.state.goBack(scopeKey)
      this.stage.reset()
      this.options.onFocusContainer?.()
      cx.notify()
    }

    const wrap = (child: Element): Element =>
      v_flex()
        .id(isPage ? "attention-view" : "overview-attention-view")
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

    const leftHead = (): Element => listHeadBar(t, { isPage, from, sidebarHidden, inset, onBack: goBack })

    if (shown === null) {
      this.lastLinks = []

      return wrap(
        v_flex()
          .size_full()
          .min_h(0)
          .child(leftHead().when(windowButtons !== null, (el) => el.child(div().flex_1()).child(windowButtons!)))
          .child(emptyState(t, "hub-quiet", "Nothing needs you right now.")),
      )
    }

    const selectedKey = askKey(shown)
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
    const info = this.rowInfo(state, group, shown, closed)
    const draft = "agent" in shown ? asks.questions.drafts.get(selectedKey) : undefined

    const shownUi =
      "agent" in shown
        ? null
        : closed || info.disconnected
          ? asks.uis.get(selectedKey)
          : info.canAnswer
            ? this.uiOf(shown)
            : null

    const tree = shownUi?.state === "drawn" ? layout(shownUi.surface, shownUi.data) : null
    const links = inPlaceAttentionLinks(questionTexts(shown, tree, draft))
    const pulls = ctx?.pulls ?? []
    const knownIssues = this.stage.allKnownIssues(shown.environmentId, projectId, ctx?.issues ?? [], this.feed.issues)
    const readFolder = (env: string, proj: string) => this.readFolderEntry(env, proj, ctx)

    this.lastLinks = links

    const body = questionBodyView(t, {
      state,
      group,
      item: shown,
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
        if (!("agent" in shown)) this.resolveItem(shown, message, "Sent", cx)
      },
      writeOwn: (text) => {
        asks.ownDrafts.set(selectedKey, { text, error: null })
      },
      sendOwn: (cx) => {
        if (!("agent" in shown)) this.sendOwnAnswer(shown, cx)
      },
      answerAgent: (d, payload, cx) => this.answerAgent(d, payload, cx),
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

    const head = questionHead(t, {
      state,
      item: shown,
      info,
      isPair,
      open,
      linkedIssue: "agent" in shown ? null : this.issueOfItem(shown, info.disconnected, knownIssues),
      openSession,
      statusRight: headerStatus(t, {
        open,
        said: this.state.activeSaid(now),
        environmentId: shown.environmentId,
        projectId,
        pulls,
        issues: knownIssues,
        feedIssues: this.feed.issues,
        issueLookup: (issueId) =>
          this.stage.lookupIssueById(shown.environmentId, projectId, issueId, knownIssues, this.feed.issues),
        onClose: (cx) => {
          this.state.closeOpen(scopeKey)
          this.stage.reset()
          this.options.onFocusContainer?.()
          cx.notify()
        },
      }),
      now,
      windowButtons,
      onDismiss: (item, cx) => this.resolveItem(item, null, "Dismissed", cx),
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
            askerName: info.askerName,
            title: info.title,
            preview: firstWordsOf(shown, tree, draft),
            drafted: info.drafted,
            questionBody: body,
            thumbPath: (link) => this.stage.thumbPathFor(state, group, shown, info.sessionDir, link, readFolder),
            onSelectLink: (link, cx) => this.openTarget(scopeKey, selectedKey, { kind: "link", link }, cx),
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
            .child(v_flex().w_full().max_w(BODY_MAX_W).px(16).pt(8).pb(24).child(body))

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
              .child(leftHead())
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
          .child(v_flex().id("attention-question").flex_1().min_w(0).h_full().min_h(0).child(head).child(contentArea)),
      )
    }

    const narrowBar = narrowQuestionBar(t, {
      isPage,
      from,
      sidebarHidden,
      inset,
      index,
      total: listed.length,
      flyoutOpen: scope.flyoutOpen,
      listWidth: LIST_W,
      flyoutMaxH: Math.max(160, Math.min(480, this.viewHeight - BAR_HEIGHT - 16)),
      listContent: () => drawList(true),
      dismiss: dismissButton(t, shown, info, (item, cx) => this.resolveItem(item, null, "Dismissed", cx)),
      windowButtons,
      onBack: goBack,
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
    })

    return wrap(
      v_flex().id("attention-question").size_full().min_w(0).min_h(0).child(narrowBar).child(head).child(contentArea),
    )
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
      null,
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
  ): Element | null {
    if (!group) return null

    const data = hubData()

    if (data === null) return null

    const scopeKey = `overview:${group.key}`

    if (!checking()) takeOverviewAttention()

    this.beside = this.conversationBeside(groups, state)
    const { listed, closedKeys } = this.projectItems(state, data, groups, group, visible)

    this.state.sync(scopeKey, false, listed)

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
            this.state.enterQuestion(scopeKey, key)
            this.afterQuestionSwitch(key)
            this.options.onFocusContainer?.()
            cx.notify()
          })
        }),
      )
  }

  renderOverviewView(
    t: Theme,
    state: VibestState,
    groups: readonly ProjectGroup[],
    group: ProjectGroup,
    now: number,
    visible: boolean,
    ctx: OverviewRenderContext,
  ): Element | null {
    const scopeKey = `overview:${group.key}`

    if (!checking() && takeOverviewAttention()) {
      this.state.goBack(scopeKey)
      this.stage.reset()

      return null
    }

    if (!this.state.isInside(scopeKey)) return null

    const data = hubData()

    if (data === null) return null

    this.beside = this.conversationBeside(groups, state)
    const { listed, closedKeys } = this.projectItems(state, data, groups, group, visible)

    return this.renderSharedView(
      t,
      scopeKey,
      false,
      "Overview",
      state,
      groups,
      listed,
      closedKeys,
      now,
      false,
      null,
      ctx,
    )
  }
}
