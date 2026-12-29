import type { Waiting } from "@vibest/state/asked"
import { issueUpdate, oneLine } from "@vibest/state/attention"
import { ago } from "@vibest/state/automations"
import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { lastActiveProjectTab } from "@vibest/state/project-tabs"
import {
  environmentPlace,
  isDisconnected,
  sameSession,
  sessionKey,
  type SessionRef,
  type VibestState,
} from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, svg } from "gpui-kit"
import { checking, notify, panes } from "herdr"

import { agentInlineBody } from "../../shared/agent-questions.ts"
import { askInlineBody } from "../../shared/ask-detail.ts"
import { mountUi, type ShownUi } from "../../shared/attention-card.ts"
import { answerFor, askKey, showAttentionIssue } from "../../shared/attention-selection.ts"
import { surfaceOf } from "../../shared/attention-ui.ts"
import { chevron, sectionLabel } from "../../shared/card.ts"
import { controlName } from "../../shared/control-name.ts"
import { button } from "../../shared/controls.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import type { HubView } from "../../shared/hub-data.ts"
import { icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { Inputs } from "../../shared/inputs.ts"
import { panelMode } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { setPanelFocus } from "../../shared/panel-focus.ts"
import { showPanelIssue } from "../../shared/panel-tabs.ts"
import { memberKeyOf, projectPageKey } from "../../shared/project-selection.ts"
import { heldConversation, readProjectTabs, sessionInFront } from "../../shared/project-tabs-store.ts"
import type { QuestionAnswer } from "../../shared/question-answer.ts"
import { ShownBodies } from "../../shared/selectable-text.ts"
import { openSessionOrStart, openTop, showProjectHome, takeHubTarget } from "../../shared/session-ui.ts"
import { type AskContext, type AskedIssue, type Asker, type AskIssue, asks } from "../../shared/shared-asks.ts"
import { BODY, META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_INSET_Y,
  CARD_PART_GAP,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  RADIUS,
  raisedSurface,
  SECTION_GAP,
} from "../../shared/tokens.ts"
import {
  answerSession,
  attentionUi,
  issueOf,
  linkedSession,
  replyAttention,
  resolveAttention,
  type SessionAnswer,
  type SharedVibestState,
} from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import { OverviewAttentionState } from "./overview-attention-state.ts"

const LIST_TITLE_MAX = 40

const hubData = (): HubView | null => {
  const stored = viewState.hub.get()

  return stored === null ? null : { ...stored, revision: stored.revision ?? 0, attention: viewState.attention.get() }
}

export interface RenderedOverviewAttention {
  readonly elements: readonly Element[]
  readonly headingOffset: number | null
  readonly cardOffsets: ReadonlyMap<string, number>
}

export class OverviewAttention {
  readonly selection = new OverviewAttentionState()
  readonly inputs: Inputs
  readonly bodies = new ShownBodies()
  hovered: string | null = null
  inputFocused = false
  private beside: SessionRef | null = null
  private on = false

  constructor(
    private readonly cx: AsyncContext,
    private readonly feed: SharedVibestState,
  ) {
    this.inputs = new Inputs(cx, (focused) => {
      this.inputFocused = focused
      setPanelFocus("agents", focused)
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

  close(): void {
    this.inputs.release()
  }

  leave(): void {
    if (!this.on) return

    this.on = false
    const forgotten = this.selection.leave()

    if (forgotten) asks.forget(forgotten)

    this.inputs.release()
    asks.questions.retry()
  }

  isFormLoading(key: string): boolean {
    return asks.uis.get(key)?.state === "loading"
  }

  private conversationBeside(groups: readonly ProjectGroup[], state: VibestState): SessionRef | null {
    if (checking() || panelMode(liveLayout()) === "panel" || (projectPageKey() !== null && heldConversation() === null))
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

    if (known) {
      asks.hydrateAsk(key, known)

      return known
    }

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
      asks.hydrateAsk(key, result)
      asks.redraw()
    }

    this.cx.spawn(reading, { owner: null })

    return loading
  }

  private issueOfItem(item: VibestAttention, disconnected: boolean): AskIssue | null | "loading" {
    if (item.issueId === null || checking()) return null

    const update = issueUpdate(this.feed.issues, item)

    if (update !== null) return { number: update.number, title: update.title, status: update.status }

    const key = askKey(item)

    if (asks.issue?.key === key) return asks.issue.value

    if (disconnected) return null

    const pending: AskedIssue = { key, value: "loading" }

    asks.issue = pending

    const reading = async () => {
      const found = await issueOf(item.projectId, item.environmentId, item.issueId!).then(
        (issue): AskIssue | null =>
          issue === null ? null : { number: issue.number, title: issue.title, status: issue.status },
        (): AskIssue | null => null,
      )

      if (asks.issue !== pending) return

      pending.value = found
      asks.redraw()
    }

    this.cx.spawn(reading, { owner: null })

    return "loading"
  }

  private linkedAsker({ environmentId, sessionId }: VibestAttention): AskContext | null {
    if (sessionId === null || checking()) return null
    const ref = { environmentId, sessionId }
    const key = sessionKey(ref)

    if (asks.asker?.key === key) return asks.asker.session

    const asker: Asker = { key, session: null }

    asks.asker = asker

    const reading = async () => {
      const session = await linkedSession(ref).catch((): null => null)

      if (!session || asks.asker !== asker) return

      asker.session = session
      asks.redraw()
    }

    this.cx.spawn(reading, { owner: null })

    return null
  }

  private send(projectKey: string, item: VibestAttention, message: string | null, cx: Context): void {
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
        asks.clearDraft(key)
        this.selection.answered(projectKey, key)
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

  private answer(projectKey: string, draft: QuestionAnswer, payload: SessionAnswer, cx: Context): void {
    const key = askKey(draft.ref)

    const sending = async () => {
      await draft.send(payload, answerSession)

      if (draft.status === "sent") {
        asks.clearDraft(key)
        this.selection.answered(projectKey, key)
      }

      asks.redraw()
    }

    this.cx.spawn(sending, { owner: null })
    cx.notify()
  }

  private card(
    t: Theme,
    state: VibestState,
    group: ProjectGroup,
    item: Waiting,
    isOpen: boolean,
    closed: boolean,
    now: number,
  ): Element {
    const key = askKey(item)
    const id = "agent" in item ? `${sessionKey(item.agent.session)}-${item.requestId ?? "wait"}` : item.attentionId
    const disconnected = isDisconnected(state, item.environmentId)
    const machine = environmentPlace(state, item.environmentId).label
    const busy = asks.busy.has(key)
    const tone = disconnected || closed ? t.muted : t.foreground

    const resolve = closed || "agent" in item ? null : item
    const info = "agent" in item ? null : answerFor(group, item, disconnected)
    const liveAsker = "agent" in item ? item.agent.session : (info?.context ?? null)
    const asker = liveAsker ?? (!("agent" in item) && info?.canAnswer ? this.linkedAsker(item) : null)
    const issue = "agent" in item ? null : this.issueOfItem(item, disconnected)
    const issueKnown = issue !== null && issue !== "loading" ? issue : null
    const draft = "agent" in item ? asks.questions.drafts.get(key) : undefined

    if (draft) asks.hydrateAgent(key, draft)

    const request = draft?.request
    const agentForm = request && "fields" in request ? request : null
    const fullSummary = "agent" in item ? (agentForm?.title ?? item.summary) : item.summary
    const headSummary = oneLine(fullSummary)

    const openLink = (() => {
      if (!isOpen || disconnected) return null

      if ("agent" in item) {
        if (this.isBeside(item.agent.session) || !item.agent.address) return null

        return button(`attention-open-${id}`, "Open session")
          .text_size(META)
          .text_color(t.muted)
          .hover((el) => el.text_color(t.foreground))
          .cursor_pointer()
          .on_click((_e, cx) => {
            cx.stop_propagation()
            openSessionOrStart(group, { session: item.agent, environmentId: item.environmentId, fresh: false }, cx)
          })
          .child("Open session")
      }

      if (!info?.target?.session || this.isBeside(info.target.session.session)) return null

      const target = info.target

      return button(`attention-open-${item.attentionId}`, "Open session")
        .text_size(META)
        .text_color(t.muted)
        .hover((el) => el.text_color(t.foreground))
        .cursor_pointer()
        .on_click((_e, cx) => {
          cx.stop_propagation()
          openSessionOrStart(group, target, cx)
        })
        .child("Open session")
    })()

    const issueLink =
      !("agent" in item) && issueKnown !== null
        ? disconnected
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
                  conversation: (shown, top) => openTop(shown, top, cx),
                  home: showProjectHome,
                  issue: showPanelIssue,
                })
              })
              .child(`I-${issueKnown.number}`)
        : null

    const body = (() => {
      if (!isOpen) return null

      if ("agent" in item) {
        return agentInlineBody(t, {
          group,
          item,
          draft,
          isClosed: closed,
          status: asks.questions.status(state, item.agent.session),
          isBeside: this.isBeside(item.agent.session),
          inline: true,
          bodies: this.bodies,
          inputs: this.inputs,
          onDraftChange: () => asks.syncAgentDraft(key),
          answer: (d, payload, cx) => this.answer(group.key, d, payload, cx),
        })
      }

      const shown = closed || disconnected ? asks.uis.get(key) : info!.canAnswer ? this.uiOf(item) : null

      if (shown) asks.hydrateAsk(key, shown)

      return askInlineBody(t, state, {
        group,
        tile: null,
        item,
        closed,
        issue,
        context: asker,
        target: info!.target,
        shown,
        sending: busy,
        isBeside: Boolean(info!.target?.session && this.isBeside(info!.target.session.session)),
        bodies: this.bodies,
        inputs: this.inputs,
        onDraftChange: () => asks.syncAskDraft(key),
        retry: (cx) => {
          asks.uis.delete(key)
          cx.notify()
        },
        send: (message, cx) => this.send(group.key, item, message, cx),
      })
    })()

    const facts = h_flex()
      .w_full()
      .flex_wrap()
      .items_center()
      .gap(INLINE_GAP)
      .when(asker !== null, (el) =>
        el
          .child(
            svg(icon(harnessVisual(asker!.harness, []).icon))
              .size(INLINE_ICON)
              .flex_none()
              .text_color(t.muted),
          )
          .child(div().text_size(META).text_color(t.muted).child(asker!.title)),
      )
      .child(div().text_size(META).text_color(t.muted).child(ago(item.updatedAt, now)))
      .when(machine !== null, (el) => el.child(div().text_size(META).text_color(t.muted).child(`on ${machine}`)))
      .when(issueLink !== null, (el) => el.child(issueLink!))
      .when(openLink !== null, (el) => el.child(openLink!))
      .when(disconnected, (el) => el.child(div().text_size(META).text_color(t.muted).child("disconnected")))
      .when(closed, (el) => el.child(div().text_size(META).text_color(t.muted).child("closed elsewhere")))

    const head = button(`ask-${id}`, headSummary || "Attention")
      .flex_col()
      .items_stretch()
      .w_full()
      .gap(CARD_PART_GAP)
      .px(CARD_INSET_X)
      .py(CARD_INSET_Y)
      .rounded(RADIUS)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_hover((hovered, cx) => {
        this.hovered = hovered ? key : this.hovered === key ? null : this.hovered
        cx.notify()
      })
      .on_click((_e, cx) => {
        const forgotten = this.selection.toggle(group.key, key)

        if (forgotten) asks.forget(forgotten)

        if ("agent" in item && this.selection.openKey(group.key) === key) asks.questions.retry(item.agent.session)

        cx.notify()
      })
      .child(
        h_flex()
          .w_full()
          .items_start()
          .gap(INLINE_GAP)
          .child(
            div()
              .flex_1()
              .min_w(0)
              .text_size(BODY)
              .font_medium()
              .text_color(tone)
              .when(isOpen, (el) => el.whitespace_normal().child(fullSummary))
              .when(!isOpen, (el) => el.max_h(LIST_TITLE_MAX).overflow_hidden().child(headSummary)),
          )
          .child(
            h_flex()
              .flex_none()
              .items_center()
              .gap(INLINE_GAP_TIGHT)
              .when(resolve !== null && (isOpen || this.hovered === key) && !busy && !disconnected, (el) =>
                el.child(
                  iconButton(
                    t,
                    `attention-resolve-${resolve!.attentionId}`,
                    "check",
                    controlName("Resolve", item.summary),
                    (cx) => this.send(group.key, resolve!, null, cx),
                  ),
                ),
              )
              .child(chevron(isOpen).text_color(t.dim)),
          ),
      )
      .child(facts)

    return raisedSurface(t, v_flex().id(`overview-ask-${id}`).flex_none().w_full())
      .child(head)
      .when(body !== null, (el) =>
        el.child(div().w_full().h(1).bg(t.border)).child(
          v_flex()
            .id(`attention-open-body-${id}`)
            .w_full()
            .px(CARD_INSET_X)
            .py(SECTION_GAP)
            .gap(SECTION_GAP)
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .child(body!),
        ),
      )
  }

  render(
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

    const requested = checking() ? null : takeHubTarget()

    if (requested !== null) {
      if ("section" in requested) this.selection.requestSection()
      else {
        const forgotten = this.selection.requestItem(group.key, askKey(requested))

        if (forgotten) asks.forget(forgotten)
      }
    }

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

    if (items.length === 0) return empty

    const openCount = openHere.length
    const title = openCount === 0 ? "Waiting for you" : `${openCount} waiting for you`
    const elements: Element[] = [sectionLabel(title, t.blocked)]
    const cardOffsets = new Map<string, number>()

    items.forEach((item, index) => {
      const key = askKey(item)

      cardOffsets.set(key, index + 1)
      elements.push(this.card(t, state, group, item, openKey === key, gone(item), now))
    })

    return { elements, headingOffset: 0, cardOffsets }
  }
}
