import { surfaceOf } from "@vibest/a2ui/surface"
import type { Waiting } from "@vibest/state/asked"
import { groupByProject, issueUpdate, oneLine } from "@vibest/state/attention"
import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { lastActiveProjectTab } from "@vibest/state/project-tabs"
import {
  environmentPlace,
  isDisconnected,
  relativeTime,
  sameSession,
  sessionKey,
  type SessionRef,
  type VibestState,
} from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, type FocusHandle, type KeyEvent, svg } from "gpui-kit"
import { checking, notify, panes } from "herdr"

import { agentInlineBody } from "./agent-questions.ts"
import { askInlineBody, dismissOrResolveButton } from "./ask-detail.ts"
import { mountUi, type ShownUi } from "./attention-card.ts"
import { answerFor, askKey, showAttentionIssue } from "./attention-selection.ts"
import { sectionLabel } from "./card.ts"
import { environmentName } from "./control-name.ts"
import { button, oneLine as oneLineText } from "./controls.ts"
import { harnessVisual } from "./harness-visual.ts"
import type { HubView } from "./hub-data.ts"
import { CHROME_ICON, icon, INLINE_HIT_BOX } from "./icon-button.ts"
import { HeadingPressTracker, InlineAttentionState, type StepDirection } from "./inline-attention-state.ts"
import { Inputs } from "./inputs.ts"
import { panelMode } from "./layout-tree.ts"
import { liveLayout } from "./live-layout.ts"
import { showPanelIssue } from "./panel-tabs.ts"
import { memberKeyOf, projectPageKey } from "./project-selection.ts"
import { heldConversation, readProjectTabs, sessionInFront } from "./project-tabs-store.ts"
import type { QuestionAnswer } from "./question-answer.ts"
import { plain, ShownBodies } from "./selectable-text.ts"
import { openSessionOrStart, openTop, showProjectHome, takeOverviewAttention } from "./session-ui.ts"
import { type AskContext, type AskIssue, asks } from "./shared-asks.ts"
import { BODY, BODY_LINE, BODY_LINE_PX, META } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_PART_GAP,
  HEADING_HEIGHT,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  MENU_ITEM_RADIUS,
  RADIUS,
  raisedSurface,
  SECTION_GAP,
} from "./tokens.ts"
import { toolTile } from "./tool-tile.ts"
import {
  answerSession,
  attentionUi,
  issueOf,
  linkedSession,
  replyAttention,
  resolveAttention,
  type SessionAnswer,
  type SharedVibestState,
} from "./vibest-source.ts"
import { hubData } from "./view-state.ts"

const WAIT_ROW_H = 32
const LEAD_TILE = 18
const AGE_MIN = 28
const SENDER_MAX_W = 140
const READ_MAX = 760
const PAGE_SCOPE = "attention"

const STEP_KEYS = new Map<string, StepDirection>([
  ["up", "up"],
  ["down", "down"],
  ["home", "home"],
  ["end", "end"],
])

const centered = (child: Element): Element =>
  h_flex().flex_none().w_full().justify_center().child(child.w_full().max_w(READ_MAX).min_w(0))

export interface InlineAttentionOptions {
  readonly isPage: boolean
  onInputFocus?(focused: boolean): void
  onRowFocus?(): void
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

export class InlineAttention {
  readonly selection = new InlineAttentionState()
  readonly inputs: Inputs
  readonly bodies = new ShownBodies()
  hovered: string | null = null
  inputFocused = false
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

    if (forgotten) asks.forget(forgotten)

    this.inputs.release()
    asks.questions.retry()
  }

  isFormLoading(key: string): boolean {
    return asks.uis.get(key)?.state === "loading"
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
      const { target, forgotten } = this.selection.step(scope, this.lastOrder, direction, this.options.isPage)

      if (forgotten) asks.forget(forgotten)

      if (target === null) return false

      this.hovered = null
      this.headingPress.clear()
      const item = this.lastItems.get(target)

      if (item && "agent" in item) asks.questions.retry(item.agent.session)

      cx.stop_propagation()
      cx.notify()

      return true
    }

    if (key === "escape") {
      if (this.selection.openKey(scope) === null) return false

      this.hovered = null
      this.headingPress.clear()
      const forgotten = this.selection.fold(scope)

      if (forgotten) asks.forget(forgotten)

      this.inputs.release()
      cx.stop_propagation()
      cx.notify()

      return true
    }

    if (listFocused && (key === "enter" || key === "space")) {
      const current = this.selection.openKey(scope) ?? this.selection.anchorKey(scope)

      if (current === null || !this.lastOrder.includes(current)) return false

      this.hovered = null
      const forgotten = this.selection.toggle(scope, current)

      if (forgotten) asks.forget(forgotten)

      const item = this.lastItems.get(current)

      if (item && "agent" in item && this.selection.openKey(scope) === current) asks.questions.retry(item.agent.session)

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

  private issueOfItem(item: VibestAttention, disconnected: boolean): AskIssue | null | "loading" {
    if (item.issueId === null || checking()) return null

    const update = issueUpdate(this.feed.issues, item)

    if (update !== null) return { number: update.number, title: update.title, status: update.status }

    const key = `${item.environmentId}:${item.issueId}`

    if (disconnected) {
      const known = asks.issues.peek(key)

      return known === undefined ? null : known.loading ? "loading" : known.value
    }

    const entry = asks.issues.read(key, (finish) => {
      this.cx.spawn(
        async () => {
          const found = await issueOf(item.projectId, item.environmentId, item.issueId!).then(
            (issue): AskIssue | null =>
              issue === null ? null : { number: issue.number, title: issue.title, status: issue.status },
            (): AskIssue | null => null,
          )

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

      if (draft.status === "sent") this.selection.answered(scope, key)

      asks.redraw()
    }

    this.cx.spawn(sending, { owner: null })
    cx.notify()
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
  ): Element {
    const key = askKey(item)
    const id = "agent" in item ? `${sessionKey(item.agent.session)}-${item.requestId ?? "wait"}` : item.attentionId
    const disconnected = isDisconnected(state, item.environmentId)
    const machine = environmentName(environmentPlace(state, item.environmentId))
    const busy = asks.busy.has(key)
    const tone = disconnected || closed ? t.muted : t.foreground

    const resolve = closed || "agent" in item ? null : item
    const info = "agent" in item ? null : answerFor(group, item, disconnected)
    const liveAsker = "agent" in item ? item.agent.session : (info?.context ?? null)
    const asker = liveAsker ?? (!("agent" in item) && info?.canAnswer ? this.linkedAsker(item, disconnected) : null)
    const draft = "agent" in item ? asks.questions.drafts.get(key) : undefined

    const request = draft?.request
    const agentForm = request && "fields" in request ? request : null
    const fullSummary = item.summary
    const headSummary = oneLine(fullSummary)
    const status = disconnected ? "disconnected" : closed ? "closed elsewhere" : null
    const age = relativeTime(item.updatedAt, now)

    if (isOpen && this.hovered === key) this.hovered = null

    const lead = h_flex()
      .w(LEAD_TILE)
      .h(BODY_LINE_PX)
      .flex_none()
      .items_center()
      .justify_center()
      .child(
        asker !== null
          ? toolTile(harnessVisual(asker.harness, []).icon, LEAD_TILE)
          : svg(icon("attention")).size(CHROME_ICON).flex_none().text_color(t.blocked),
      )

    const onToggle = (cx: Context): void => {
      this.hovered = null
      this.headingPress.clear()
      const forgotten = this.selection.toggle(scope, key)

      if (forgotten) asks.forget(forgotten)

      if ("agent" in item && this.selection.openKey(scope) === key) asks.questions.retry(item.agent.session)

      this.options.onRowFocus?.()
      cx.notify()
    }

    if (!isOpen) {
      return button(`ask-${id}`, headSummary || "Attention")
        .w_full()
        .h(WAIT_ROW_H)
        .px(CARD_INSET_X)
        .gap(INLINE_GAP)
        .items_center()
        .rounded(RADIUS)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_hover((hovered, cx) => {
          this.hovered = hovered ? key : this.hovered === key ? null : this.hovered
          cx.notify()
        })
        .on_click((_e, cx) => onToggle(cx))
        .child(lead)
        .child(oneLineText(headSummary).flex_1().min_w(0).text_size(BODY).text_color(tone))
        .when(this.options.isPage && asker !== null && asker.title !== "", (el) =>
          el.child(
            div()
              .flex_initial()
              .min_w(0)
              .max_w(SENDER_MAX_W)
              .truncate()
              .text_size(META)
              .text_color(t.muted)
              .child(asker!.title),
          ),
        )
        .when(status !== null, (el) => el.child(div().flex_none().text_size(META).text_color(t.muted).child(status!)))
        .when(resolve !== null && this.hovered === key && !busy && !disconnected, (el) =>
          el.child(dismissOrResolveButton(t, resolve!, (cx) => this.send(scope, resolve!, null, cx))),
        )
        .child(
          h_flex().min_w(AGE_MIN).flex_none().justify_end().child(div().text_size(META).text_color(t.muted).child(age)),
        )
    }

    const issue = "agent" in item ? null : this.issueOfItem(item, disconnected)
    const issueKnown = issue !== null && issue !== "loading" ? issue : null

    const shown =
      "agent" in item ? null : closed || disconnected ? asks.uis.get(key) : info!.canAnswer ? this.uiOf(item) : null

    const subagent =
      "agent" in item
        ? agentForm
          ? agentForm.metadata.subagent
          : request && "subagent" in request
            ? request.subagent
            : null
        : null

    const openAction = ((): ((cx: Context) => void) | null => {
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

    const who = ((): Element | null => {
      if (asker !== null && openAction !== null) {
        const label = asker.title || "Open session"

        return button(`attention-open-${id}`, label)
          .min_w(0)
          .max_w_full()
          .text_size(META)
          .font_medium()
          .text_color(t.foreground)
          .cursor_pointer()
          .tooltip("Open session")
          .on_click((_e, cx) => {
            cx.stop_propagation()
            openAction(cx)
          })
          .child(oneLineText(label))
      }

      if (asker !== null && asker.title !== "") {
        return div().min_w(0).max_w_full().truncate().text_size(META).text_color(t.muted).child(asker.title)
      }

      if (openAction !== null) {
        return button(`attention-open-${id}`, "Open session")
          .text_size(META)
          .text_color(t.muted)
          .hover((el) => el.text_color(t.foreground))
          .cursor_pointer()
          .on_click((_e, cx) => {
            cx.stop_propagation()
            openAction(cx)
          })
          .child("Open session")
      }

      return null
    })()

    const issueLink =
      !("agent" in item) && issueKnown !== null
        ? group === null || disconnected
          ? div().text_size(META).text_color(t.muted).child(`I-${issueKnown.number}`)
          : button(`attention-issue-${item.attentionId}`, `I-${issueKnown.number}`)
              .text_size(META)
              .text_color(t.muted)
              .hover((el) => el.text_color(t.foreground))
              .cursor_pointer()
              .tooltip(`I-${issueKnown.number} ${issueKnown.title}`)
              .on_click((_e, cx) => {
                cx.stop_propagation()
                showAttentionIssue(group, item, lastActiveProjectTab(readProjectTabs(), group.key), {
                  conversation: (shownGroup, top) => openTop(shownGroup, top, cx),
                  home: showProjectHome,
                  issue: showPanelIssue,
                })
              })
              .child(`I-${issueKnown.number}`)
        : null

    const resolveButton =
      resolve !== null && !busy && !disconnected
        ? dismissOrResolveButton(t, resolve, (cx) => this.send(scope, resolve, null, cx))
        : null

    const facts = h_flex()
      .w_full()
      .items_start()
      .gap(INLINE_GAP)
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .min_h(resolveButton !== null ? INLINE_HIT_BOX : 0)
          .flex_wrap()
          .items_center()
          .gap(INLINE_GAP)
          .when(who !== null, (el) => el.child(who!))
          .when(subagent !== null && subagent !== "", (el) =>
            el.child(div().text_size(META).text_color(t.muted).child(subagent!)),
          )
          .child(div().text_size(META).text_color(t.muted).child(`on ${machine}`))
          .when(issueLink !== null, (el) => el.child(issueLink!)),
      )
      .when(resolveButton !== null, (el) => el.child(resolveButton!))

    const body =
      "agent" in item
        ? agentInlineBody(t, {
            group,
            item,
            draft,
            isClosed: closed,
            status: asks.questions.status(state, item.agent.session),
            isBeside: this.isBeside(item.agent.session),
            bodies: this.bodies,
            inputs: this.inputs,
            answer: (d, payload, cx) => this.answer(scope, d, payload, cx),
          })
        : askInlineBody(t, state, {
            group,
            item,
            closed,
            context: asker,
            target: info!.target,
            shown,
            sending: busy,
            isBeside: Boolean(info!.target?.session && this.isBeside(info!.target.session.session)),
            bodies: this.bodies,
            inputs: this.inputs,
            retry: (cx) => {
              asks.uis.delete(key)
              cx.notify()
            },
            send: (message, cx) => this.send(scope, item, message, cx),
          })

    const head = button(`ask-${id}`, headSummary || "Attention")
      .w_full()
      .min_h(HEADING_HEIGHT)
      .px(CARD_PART_GAP)
      .py(CARD_PART_GAP)
      .gap(INLINE_GAP)
      .items_start()
      .rounded(MENU_ITEM_RADIUS)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (e) => {
        this.headingPress.start(key, e.position.x, e.position.y, e.click_count)
      })
      .on_mouse_move((e) => {
        if (e.pressed_button === "left") this.headingPress.move(key, e.position.x, e.position.y)
      })
      .on_mouse_up("left", (e) => {
        this.headingPress.release(key, e.position.x, e.position.y, e.click_count)
      })
      .on_click((e, cx) => {
        if (this.headingPress.takeFold(key, e.click_count)) onToggle(cx)
      })
      .child(lead)
      .child(
        div()
          .flex_1()
          .min_w(0)
          .whitespace_normal()
          .text_size(BODY)
          .line_height(BODY_LINE)
          .font_medium()
          .text_color(tone)
          .child(
            plain(`attention-summary-${id}`, fullSummary).on_selection_change((selection) => {
              if (selection !== null && selection.text.trim() !== "") this.headingPress.selected(key)
            }),
          ),
      )
      .child(
        h_flex()
          .flex_none()
          .h(BODY_LINE_PX)
          .items_center()
          .gap(INLINE_GAP_TIGHT)
          .when(status !== null, (el) => el.child(div().flex_none().text_size(META).text_color(t.muted).child(status!)))
          .child(
            h_flex()
              .min_w(AGE_MIN)
              .flex_none()
              .justify_end()
              .child(div().text_size(META).text_color(t.muted).child(age)),
          ),
      )

    return div()
      .flex_none()
      .w_full()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(
        raisedSurface(t, v_flex().id(`overview-ask-${id}`).flex_none().w_full())
          .track_focus(this.cardFocus)
          .my(2)
          .child(v_flex().w_full().p(CARD_PART_GAP).child(head))
          .child(div().w_full().h(1).bg(t.border))
          .child(
            v_flex().id(`attention-open-body-${id}`).w_full().p(CARD_INSET_X).gap(INLINE_GAP).child(facts).child(body),
          ),
      )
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
    const { openKey, forgotten } = this.selection.syncVisible(group.key, items, gone)

    if (forgotten) asks.forget(forgotten)

    if (openKey === null) this.inputs.release()

    this.rememberVisible(group.key, items)

    if (items.length === 0) return empty

    const openCount = openHere.length
    const title = openCount === 0 ? "Waiting for you" : `${openCount} waiting for you`
    const elements: Element[] = [sectionLabel(title, t.blocked)]
    const cardOffsets = new Map<string, number>()

    items.forEach((item, index) => {
      const key = askKey(item)

      cardOffsets.set(key, index + 1)
      elements.push(this.row(t, state, group.key, group, item, openKey === key, gone(item), now))
    })

    return { elements, headingOffset: 0, cardOffsets }
  }

  renderPage(
    t: Theme,
    data: HubView,
    state: VibestState,
    groups: readonly ProjectGroup[],
    now: number,
  ): RenderedAttentionPage {
    this.on = true
    this.beside = null

    const open = asks.questions.rows(state, data, this.cx, () => true)
    const unlisted = new Set(asks.unlisted(open))
    const items = [...unlisted, ...open]
    const sections = groupByProject(items, groups)
    const ordered = sections.flatMap((section) => section.items)

    const gone = (item: Waiting): boolean => unlisted.has(item) && asks.isClosed(state, item)
    const { openKey, forgotten } = this.selection.syncVisible(PAGE_SCOPE, ordered, gone)

    if (forgotten) asks.forget(forgotten)

    if (openKey === null) this.inputs.release()

    this.rememberVisible(PAGE_SCOPE, ordered)

    if (ordered.length === 0) return { empty: true, elements: [], scrollTarget: null }

    const elements: Element[] = []
    const cardIndexes = new Map<string, number>()

    sections.forEach((section, sectionIndex) => {
      const heading = centered(sectionLabel(section.group ? section.group.label : "Unknown project", t.muted))

      elements.push(sectionIndex === 0 ? heading : heading.mt(SECTION_GAP))

      for (const item of section.items) {
        const key = askKey(item)

        cardIndexes.set(key, elements.length)
        elements.push(
          centered(this.row(t, state, PAGE_SCOPE, section.group, item, openKey === key, gone(item), now)).mt(2),
        )
      }
    })

    const scrollTarget = this.selection.takeScrollIndex(null, cardIndexes, (key) => this.isFormLoading(key))

    return { empty: false, elements, scrollTarget }
  }
}
