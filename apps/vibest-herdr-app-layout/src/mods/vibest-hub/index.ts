import { surfaceOf } from "@vibest/a2ui/surface"
import type { Waiting } from "@vibest/state/asked"
import { groupByProject, issueUpdate, oneLine, projectFinder, type ProjectSection } from "@vibest/state/attention"
import { automationSections, type HubAutomation, runningName, titleOf } from "@vibest/state/automations"
import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import {
  environmentPlace,
  isDisconnected,
  relativeTime,
  sessionKey,
  type SessionRef,
  type VibestState,
} from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, type FocusHandle, View } from "gpui-kit"
import { checking, notify, run, window } from "herdr"

import { agentDetail, NOTIFICATION_SPACE } from "../../shared/agent-questions.ts"
import { askDetail, type AttentionDetail, dismissOrResolveButton } from "../../shared/ask-detail.ts"
import { mountUi, type ShownUi } from "../../shared/attention-card.ts"
import { answerFor, askKey, AttentionSelection } from "../../shared/attention-selection.ts"
import { emptyState, sectionLabel } from "../../shared/card.ts"
import { controlName } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import type { HubPage, HubView } from "../../shared/hub-data.ts"
import { CHROME_ICON, iconButton } from "../../shared/icon-button.ts"
import { Inputs } from "../../shared/inputs.ts"
import { findNode } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { EDGE } from "../../shared/metrics.ts"
import { ProjectTiles } from "../../shared/project-tile.ts"
import type { QuestionAnswer } from "../../shared/question-answer.ts"
import { ShownBodies } from "../../shared/selectable-text.ts"
import { hubPage } from "../../shared/session-ui.ts"
import { type AskContext, type AskIssue, asks } from "../../shared/shared-asks.ts"
import { BAR_HEIGHT, BAR_PAD, barInset, showSidebarButton } from "../../shared/sidebar-toggle.ts"
import { BODY, META, TITLE } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { CARD_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS, SECTION_GAP } from "../../shared/tokens.ts"
import { toolTile } from "../../shared/tool-tile.ts"
import {
  answerSession,
  attentionUi,
  type AutomationStep,
  issueOf,
  linkedSession,
  replyAttention,
  resolveAttention,
  type SessionAnswer,
  SharedVibestState,
  stepAutomation,
} from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import { autoDetail } from "./automation-detail.ts"
import { automationRow, automationSection, LIST_ROW_Y } from "./automation-list.ts"

const PAGE_X = 16
const LIST_WIDTH = 320
const LIST_TITLE_MAX = 40
const PROJECT_TILE = 22
const READ_MAX = 760

interface PageContent {
  readonly open: Element | null
  readonly elements: readonly Element[]
}

const autoKey = (automation: HubAutomation): string => `${automation.environmentId}:${automation.automationId}`

interface PageCopy {
  readonly title: string
  readonly description: string
}

const PAGE_COPY = new Map<HubPage, PageCopy>([
  [
    "attention",
    {
      title: "Attention",
      description: "Decisions, reviews and blockers your agents are waiting on, in every project.",
    },
  ],
  [
    "automation",
    { title: "Automation", description: "Scheduled and event-driven runs your agents set up, in every project." },
  ],
])

const STEP_VERB = new Map<AutomationStep, string>([
  ["pause", "pause"],
  ["resume", "resume"],
  ["run", "run"],
])

const hubData = (): HubView | null => {
  const stored = viewState.hub.get()

  return stored === null ? null : { ...stored, revision: stored.revision ?? 0, attention: viewState.attention.get() }
}

export default class Hub extends View {
  feed: SharedVibestState
  on: boolean
  seen: string | null
  inputs: Inputs
  busy: Set<string>
  tiles: ProjectTiles
  cx: AsyncContext
  card: FocusHandle
  selection: AttentionSelection
  bodies: ShownBodies
  selectedAutomation: string | null
  hovered: string | null
  opened: Set<string>
  names: Map<string, string | null>

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.feed = new SharedVibestState()
    this.busy = new Set()
    this.cx = cx
    this.card = cx.focus_handle()
    this.on = false
    this.seen = null
    this.inputs = new Inputs(cx, () => undefined)
    this.tiles = new ProjectTiles(cx)
    this.selection = new AttentionSelection()
    this.bodies = new ShownBodies()
    this.selectedAutomation = null
    this.hovered = null
    this.opened = new Set()
    this.names = new Map()

    if (checking()) return

    cx.spawn(async (task) => {
      for (;;) {
        await asks.changed()
        task.notify()
      }
    })
  }

  close(): void {
    this.inputs.release()
    this.card.release()
  }

  leave(): void {
    if (!this.on) return

    this.on = false
    this.selection.leave()
    this.see(null)
    this.inputs.release()
    asks.questions.retry()
  }

  see(closed: string | null): void {
    if (this.seen !== null && this.seen !== closed) {
      asks.forget(this.seen)

      if (this.selection.selected === this.seen) this.selection.selected = null
    }

    this.seen = closed
  }

  nameOf(group: ProjectGroup | null, ref: SessionRef): string | null {
    const running = runningName(group, ref)
    const key = sessionKey(ref)

    if (running !== null || checking() || this.names.has(key)) return running ?? this.names.get(key) ?? null

    this.names.set(key, null)
    this.cx.spawn(async (task) => {
      const session = await linkedSession(ref).catch((): undefined => undefined)

      if (!session) return

      this.names.set(key, titleOf(session))
      task.notify()
    })

    return null
  }

  step(step: AutomationStep, automation: HubAutomation, cx: Context): void {
    const key = `${automation.environmentId}:${automation.automationId}`

    if (this.busy.has(key)) return

    this.busy.add(key)
    cx.notify()
    this.cx.spawn(async (task) => {
      await stepAutomation(step, automation).catch(() => {
        notify({ title: `Couldn't ${STEP_VERB.get(step)} ${automation.name}`, level: "error" })
      })
      this.busy.delete(key)
      task.notify()
    })
  }

  uiOf(item: VibestAttention): ShownUi | null {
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

  send(item: VibestAttention, message: string | null, cx: Context): void {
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

  answer(draft: QuestionAnswer, payload: SessionAnswer, cx: Context): void {
    const sending = async () => {
      await draft.send(payload, answerSession)
      asks.redraw()
    }

    this.cx.spawn(sending, { owner: null })
    cx.notify()
  }

  quiet(t: Theme, text: string): Element {
    return readable("hub-quiet", text).py(24).text_size(BODY).text_color(t.muted)
  }

  issueOfItem(item: VibestAttention, disconnected: boolean): AskIssue | null | "loading" {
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

  listRow(
    t: Theme,
    state: VibestState,
    group: ProjectGroup | null,
    item: Waiting,
    on: boolean,
    closed = false,
  ): Element {
    const disconnected = isDisconnected(state, item.environmentId)
    const machine = environmentPlace(state, item.environmentId).label
    const key = askKey(item)
    const busy = asks.busy.has(key)
    const resolve = closed || "agent" in item ? null : item

    const liveAsker = "agent" in item ? item.agent.session : (answerFor(group, item, disconnected).context ?? null)

    const when = relativeTime(item.updatedAt, Date.now())

    const facts = h_flex()
      .w_full()
      .gap(INLINE_GAP)
      .items_center()
      .when(liveAsker !== null, (el) =>
        el
          .child(toolTile(harnessVisual(liveAsker!.harness, []).icon, CHROME_ICON))
          .child(div().flex_initial().min_w(0).truncate().text_size(META).text_color(t.muted).child(liveAsker!.title)),
      )
      .child(div().flex_none().text_size(META).text_color(t.muted).child(when))
      .when(machine !== null, (el) => el.child(div().flex_none().text_size(META).text_color(t.muted).child(machine!)))
      .when(disconnected, (el) => el.child(div().flex_none().text_size(META).text_color(t.muted).child("disconnected")))
      .when(closed, (el) => el.child(div().flex_none().text_size(META).text_color(t.muted).child("closed elsewhere")))

    return button(`attention-${key}`, controlName("Show", item.summary))
      .w_full()
      .flex_row()
      .items_start()
      .gap(INLINE_GAP)
      .px(CARD_INSET_X)
      .py(LIST_ROW_Y)
      .rounded(RADIUS)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .on_hover((hovered, cx) => {
        this.hovered = hovered ? key : this.hovered === key ? null : this.hovered
        cx.notify()
      })
      .on_click((_e, cx) => {
        this.selection.selected = key

        if ("agent" in item) asks.questions.retry(item.agent.session)
        cx.notify()
      })
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(INLINE_GAP_TIGHT)
          .child(
            div()
              .max_h(LIST_TITLE_MAX)
              .overflow_hidden()
              .text_size(BODY)
              .text_color(disconnected || closed ? t.muted : t.foreground)
              .child(oneLine(item.summary)),
          )
          .child(facts),
      )
      .when(resolve && (on || this.hovered === key) && !busy && !disconnected, (el) =>
        el.child(dismissOrResolveButton(t, resolve!, (cx) => this.send(resolve!, null, cx))),
      )
  }

  sectionList<T extends { readonly environmentId: string; readonly projectId: string }>(
    t: Theme,
    sections: readonly ProjectSection<T>[],
    row: (item: T, group: ProjectGroup | null) => Element,
  ): Element {
    return v_flex()
      .w_full()
      .gap(SECTION_GAP)
      .children(
        sections.map((section) =>
          v_flex()
            .w_full()
            .gap(2)
            .child(sectionLabel(section.group ? section.group.label : "Unknown project", t.muted))
            .children(section.items.map((item) => row(item, section.group))),
        ),
      )
  }

  linkedAsker({ environmentId, sessionId }: VibestAttention, disconnected: boolean): AskContext | null {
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

  askDetail(
    t: Theme,
    state: VibestState,
    group: ProjectGroup | null,
    item: VibestAttention,
    closed: boolean,
  ): AttentionDetail {
    const disconnected = isDisconnected(state, item.environmentId)
    const key = askKey(item)
    const { context: live, canAnswer, target } = answerFor(group, item, disconnected)
    const shown = closed || disconnected ? asks.uis.get(key) : canAnswer ? this.uiOf(item) : null

    return askDetail(t, state, {
      group,
      item,
      closed,
      issue: this.issueOfItem(item, disconnected),
      context: live ?? (canAnswer ? this.linkedAsker(item, disconnected) : null),
      target,
      shown,
      sending: asks.busy.has(key),
      isBeside: false,
      bodies: this.bodies,
      inputs: this.inputs,
      retry: (cx) => {
        asks.uis.delete(key)
        cx.notify()
      },
      send: (message, cx) => this.send(item, message, cx),
    })
  }

  detail(t: Theme, state: VibestState, group: ProjectGroup | null, item: Waiting, closed: boolean): AttentionDetail {
    const key = askKey(item)

    if ("agent" in item) {
      const draft = asks.questions.drafts.get(key)

      const drawn = agentDetail(
        t,
        state,
        group,
        item,
        draft,
        closed,
        asks.questions.status(state, item.agent.session),
        false,
        this.bodies,
        this.inputs,
        (d, payload, cx) => this.answer(d, payload, cx),
      )

      return { open: drawn.open, content: drawn.content.track_focus(this.card) }
    }

    const drawn = this.askDetail(t, state, group, item, closed)

    return { open: drawn.open, content: drawn.content.track_focus(this.card) }
  }

  attention(t: Theme, data: HubView, state: VibestState, groups: readonly ProjectGroup[]): PageContent {
    const open = asks.questions.rows(state, data, this.cx, () => true)
    asks.unlisted(open)
    const sections = groupByProject(open, groups)
    const items = sections.flatMap((section) => section.items)

    const chosen = this.selection.follow(
      items,
      (key) => asks.filled(key),
      (item) => asks.isClosed(state, item),
    )

    const { closed } = this.selection
    this.see(chosen && closed ? askKey(chosen) : null)

    if (!chosen) return { open: null, elements: [emptyState(t, "hub-quiet", "Nothing needs you right now.")] }

    const shownDetail = this.detail(t, state, projectFinder(groups)(chosen), chosen, closed)

    return {
      open: shownDetail.open,
      elements: [
        h_flex()
          .w_full()
          .flex_1()
          .min_h(0)
          .items_start()
          .child(
            v_flex()
              .id("attention-list")
              .w(LIST_WIDTH)
              .flex_none()
              .h_full()
              .px(CARD_INSET_X)
              .overflow_y_scroll()
              .child(
                this.sectionList(t, sections, (item, group) =>
                  this.listRow(t, state, group, item, askKey(item) === this.selection.selected),
                ).pb(NOTIFICATION_SPACE),
              ),
          )
          .child(
            h_flex()
              .flex_1()
              .min_w(0)
              .h_full()
              .items_start()
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .child(shownDetail.content),
          ),
      ],
    }
  }

  automation(t: Theme, data: HubView, state: VibestState, groups: readonly ProjectGroup[]): PageContent {
    if (data.automations.length === 0) {
      return {
        open: null,
        elements: [emptyState(t, "hub-quiet", "No automations yet.", "Agents create them with vibest automation.")],
      }
    }

    const now = Date.now()
    const projectOf = projectFinder(groups)
    const chosen = data.automations.find((item) => autoKey(item) === this.selectedAutomation) ?? null
    const chosenGroup = chosen && projectOf(chosen)

    return {
      open: null,
      elements: [
        h_flex()
          .w_full()
          .flex_1()
          .min_h(0)
          .items_start()
          .gap(INLINE_GAP)
          .child(
            v_flex()
              .id("automation-list")
              .when(chosen === null, (el) => el.flex_1().min_w(0).px(CARD_INSET_X))
              .when(chosen !== null, (el) => el.w(LIST_WIDTH).flex_none().pl(CARD_INSET_X))
              .h_full()
              .overflow_y_scroll()
              .pb(PAGE_X)
              .child(
                v_flex()
                  .w_full()
                  .gap(SECTION_GAP)
                  .children(
                    automationSections(data.automations, now).map((section) =>
                      automationSection(
                        t,
                        section,
                        this.opened.has(section.title),
                        (cx) => {
                          if (!this.opened.delete(section.title)) this.opened.add(section.title)

                          cx.notify()
                        },
                        (item) => {
                          const group = projectOf(item)
                          const on = item === chosen

                          return automationRow(t, state, {
                            automation: item,
                            group,
                            tile:
                              group === null
                                ? null
                                : this.tiles.tile(group, null, t.background, undefined, PROJECT_TILE),
                            on,
                            now,
                            choose: (cx) => {
                              this.selectedAutomation = on ? null : autoKey(item)
                              cx.notify()
                            },
                          })
                        },
                      ),
                    ),
                  ),
              ),
          )
          .when(chosen !== null, (el) =>
            el.child(
              v_flex()
                .id("automation-detail")
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .flex_1()
                .min_w(0)
                .h_full()
                .pr(PAGE_X)
                .overflow_y_scroll()
                .pb(PAGE_X)
                .child(
                  v_flex()
                    .w_full()
                    .max_w(READ_MAX)
                    .child(
                      autoDetail(t, state, {
                        automation: chosen!,
                        group: chosenGroup,
                        tile: chosenGroup && this.tiles.tile(chosenGroup, null, t.background, undefined, PROJECT_TILE),
                        busy: this.busy.has(autoKey(chosen!)),
                        nameOf: (ref) => this.nameOf(chosenGroup, ref),
                        step: (step, cx) => this.step(step, chosen!, cx),
                        close: (cx) => {
                          this.selectedAutomation = null
                          cx.notify()
                        },
                      }).track_focus(this.card),
                    ),
                ),
            ),
          ),
      ],
    }
  }

  content(t: Theme, page: HubPage, data: HubView | null, state: VibestState): PageContent {
    if (data === null) return { open: null, elements: [this.quiet(t, "Loading…").px(PAGE_X)] }

    const groups = projectGroups(state)

    if (!checking()) this.tiles.find(groups)

    if (page === "attention") return this.attention(t, data, state, groups)

    return this.automation(t, data, state, groups)
  }

  render(): Element {
    const t = themeColors()
    const page = hubPage()

    if (page === "attention") this.on = true
    else this.leave()

    const copy = PAGE_COPY.get(page ?? "attention")!
    const state = this.feed.state
    const shown = page ? this.content(t, page, hubData(), state) : { open: null, elements: [] }

    const heading = div()
      .flex_1()
      .min_w(0)
      .truncate()
      .text_size(TITLE)
      .font_semibold()
      .text_color(t.foreground)
      .child(copy.title)

    const blurb = div().flex_none().px(PAGE_X).text_size(BODY).text_color(t.muted).child(copy.description)

    const body = v_flex()
      .w_full()
      .flex_1()
      .min_h(0)
      .when(page === "automation", (el) => el.gap(SECTION_GAP * 2).child(blurb))
      .children(shown.elements)

    const sidebarHidden = Boolean(findNode(liveLayout(), "sidebar")?.hidden)
    const inset = barInset(sidebarHidden)

    return v_flex()
      .size_full()
      .child(
        h_flex()
          .flex_none()
          .h(BAR_HEIGHT)
          .pl(inset > 0 ? inset : PAGE_X)
          .pr(EDGE)
          .py(BAR_PAD)
          .items_center()
          .gap(INLINE_GAP * 2)
          .when(sidebarHidden, (el) => el.child(showSidebarButton(t, "hub-toggle-sidebar")))
          .child(heading)
          .when(shown.open !== null, (el) => el.child(shown.open!))
          .when(Boolean(window()?.buttons), (el) =>
            el
              .child(iconButton(t, "hub-minimize", "minus", "Minimize window", () => run("window.minimize")))
              .child(iconButton(t, "hub-maximize", "square", "Maximize window", () => run("window.maximize")))
              .child(iconButton(t, "hub-close-window", "x", "Close window", () => run("window.close"))),
          ),
      )
      .child(body)
  }
}
