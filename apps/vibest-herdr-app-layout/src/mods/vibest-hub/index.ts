import type { Waiting } from "@vibest/state/asked"
import { groupByProject, oneLine, projectFinder, type ProjectSection } from "@vibest/state/attention"
import { automationSections, type HubAutomation, runningName, titleOf } from "@vibest/state/automations"
import type { Evidence } from "@vibest/state/evidence"
import type { FileIssue } from "@vibest/state/panel-file"
import { fullName, type ProjectGroup } from "@vibest/state/project-groups"
import {
  EMPTY_CHOICE,
  followQueue,
  nextEvidence,
  putAwayInQueue,
  type QueueChoice,
  selectInQueue,
} from "@vibest/state/question-queue"
import { isDisconnected, sessionKey, type SessionRef, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, type FocusHandle, View } from "gpui-kit"
import { checking, notify, run, settings, window } from "herdr"

import { NOTIFICATION_SPACE } from "../../shared/agent-questions.ts"
import { answerFor, askKey } from "../../shared/attention-selection.ts"
import { readable } from "../../shared/controls.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import type { HubPage, HubView } from "../../shared/hub-data.ts"
import { iconButton } from "../../shared/icon-button.ts"
import { Inputs } from "../../shared/inputs.ts"
import { findNode } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { EDGE } from "../../shared/metrics.ts"
import { ProjectTiles } from "../../shared/project-tile.ts"
import {
  buildQuestionPane,
  readLinkedAsker,
  sendAttentionAnswer,
  waitingEvidenceKey,
  waitingProjectId,
} from "../../shared/question-model.ts"
import {
  dismissOrResolveButton,
  emptyMeasurements,
  pinnedPaneHeight,
  type QuestionMeasurements,
  questionPane,
  surfaceCard,
  waitRow,
} from "../../shared/question-pane.ts"
import { maxQuestionHeight, shouldScrollAll } from "../../shared/question-sizing.ts"
import { ShownBodies } from "../../shared/selectable-text.ts"
import { hubPage } from "../../shared/session-ui.ts"
import { asks } from "../../shared/shared-asks.ts"
import { BAR_HEIGHT, BAR_PAD, barInset, showSidebarButton } from "../../shared/sidebar-toggle.ts"
import { BODY, META, TITLE } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { INLINE_GAP, INLINE_GAP_TIGHT, PANE_GAP, PANE_DIVIDER, SECTION_GAP } from "../../shared/tokens.ts"
import { type AutomationStep, linkedSession, SharedVibestState, stepAutomation } from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import { autoDetail } from "./automation-detail.ts"
import { automationRow, automationSection } from "./automation-list.ts"
import { HubEvidenceViewer, type HubTarget, sameHubTarget } from "./hub-evidence.ts"

const PAGE_X = 16
const LIST_WIDTH = 320
const READ_MAX = 760
const PROJECT_TILE = 22
const CARD_GAP = PANE_GAP - PANE_DIVIDER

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
  feed!: SharedVibestState
  on = false
  seen: string | null = null
  inputs!: Inputs
  busy!: Set<string>
  tiles!: ProjectTiles
  cx!: AsyncContext
  card!: FocusHandle
  bodies!: ShownBodies
  evidence!: HubEvidenceViewer
  choice: QueueChoice = EMPTY_CHOICE
  expanded = new Set<string>()
  frontByQuestion = new Map<string, HubTarget>()
  lastEvKey: string | null = null
  measured: QuestionMeasurements = emptyMeasurements()
  measuredKey = ""
  pageW = 1040
  pageH = 760
  selectedAutomation: string | null = null
  hovered: string | null = null
  opened!: Set<string>
  names!: Map<string, string | null>

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.feed = new SharedVibestState()
    this.busy = new Set()
    this.cx = cx
    this.card = cx.focus_handle()
    this.on = false
    this.seen = null
    this.inputs = new Inputs(cx, () => undefined)
    this.tiles = new ProjectTiles(cx)
    this.bodies = new ShownBodies()
    this.evidence = new HubEvidenceViewer(cx)
    this.evidence.init()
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
    this.evidence.close()
    this.inputs.release()
    this.card.release()
  }

  leave(): void {
    if (!this.on) return

    this.on = false
    this.choice = { ...this.choice, dismissed: false }
    this.see(null)
    this.frontByQuestion.clear()
    this.lastEvKey = null
    this.evidence.reset()
    this.inputs.release()
    asks.questions.retry()
  }

  see(closed: string | null): void {
    if (this.seen !== null && this.seen !== closed) {
      asks.forget(this.seen)

      if (this.choice.key === this.seen) this.choice = { ...this.choice, key: null }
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

  quiet(t: Theme, text: string): Element {
    return readable("hub-quiet", text).py(24).text_size(BODY).text_color(t.muted)
  }

  private topBar(t: Theme, title: string): Element {
    const sidebarHidden = Boolean(findNode(liveLayout(), "sidebar")?.hidden)
    const inset = barInset(sidebarHidden)

    return h_flex()
      .flex_none()
      .h(BAR_HEIGHT)
      .pl(inset > 0 ? inset : PAGE_X)
      .pr(EDGE)
      .py(BAR_PAD)
      .items_center()
      .gap(INLINE_GAP * 2)
      .when(sidebarHidden, (el) => el.child(showSidebarButton(t, "hub-toggle-sidebar")))
      .child(div().flex_1().min_w(0).truncate().text_size(TITLE).font_semibold().text_color(t.foreground).child(title))
      .when(Boolean(window()?.buttons), (el) =>
        el
          .child(iconButton(t, "hub-minimize", "minus", "Minimize window", () => run("window.minimize")))
          .child(iconButton(t, "hub-maximize", "square", "Maximize window", () => run("window.maximize")))
          .child(iconButton(t, "hub-close-window", "x", "Close window", () => run("window.close"))),
      )
  }

  private listRow(
    t: Theme,
    state: VibestState,
    group: ProjectGroup | null,
    item: Waiting,
    selected: boolean,
    closed: boolean,
    now: number,
  ): Element {
    const key = askKey(item)
    const disconnected = isDisconnected(state, item.environmentId)
    const busy = asks.busy.has(key)

    const id = "agent" in item ? `${sessionKey(item.agent.session)}-${item.requestId ?? "wait"}` : item.attentionId

    const info = "agent" in item ? null : answerFor(group, item, disconnected)
    const liveAsker = "agent" in item ? item.agent.session : (info?.context ?? null)

    const asker =
      liveAsker ?? (!("agent" in item) && info?.canAnswer ? readLinkedAsker(this.cx, item, disconnected) : null)

    const draft = "agent" in item ? asks.questions.drafts.get(key) : undefined
    const request = draft?.request
    const agentForm = request && "fields" in request ? request : null
    const summary = oneLine("agent" in item ? (agentForm?.title ?? item.summary) : item.summary)
    const status = disconnected ? "disconnected" : closed ? "closed elsewhere" : null

    const resolveBtn =
      !("agent" in item) && !closed && !disconnected && !busy && (selected || this.hovered === key)
        ? dismissOrResolveButton(t, item, (cx) => {
            sendAttentionAnswer(this.cx, item, null)
            cx.notify()
          })
        : null

    return waitRow(t, {
      id,
      summary,
      harness: asker?.harness ?? null,
      sender: asker?.title ?? null,
      status,
      updatedAt: item.updatedAt,
      now,
      selected,
      muted: disconnected || closed,
      resolveButton: resolveBtn,
      onHover: (over, cx) => {
        this.hovered = over ? key : this.hovered === key ? null : this.hovered
        cx.notify()
      },
      onPress: (cx) => {
        if (this.choice.key !== key && this.lastEvKey !== null) this.frontByQuestion.delete(this.lastEvKey)

        this.choice = selectInQueue(this.choice, key)

        if ("agent" in item) asks.questions.retry(item.agent.session)

        cx.notify()
      },
    })
  }

  private sectionList(
    t: Theme,
    sections: readonly ProjectSection<Waiting>[],
    row: (group: ProjectGroup | null, item: Waiting) => Element,
  ): Element {
    return v_flex()
      .w_full()
      .gap(SECTION_GAP)
      .children(
        sections.map((section) =>
          v_flex()
            .gap(2)
            .child(
              h_flex()
                .gap(INLINE_GAP)
                .items_center()
                .px(INLINE_GAP_TIGHT)
                .pb(INLINE_GAP_TIGHT)
                .when(section.group !== null, (el) => el.child(this.tiles.tile(section.group!, null, t.background)))
                .child(
                  div()
                    .flex_1()
                    .min_w(0)
                    .truncate()
                    .text_size(META)
                    .font_medium()
                    .text_color(t.muted)
                    .child(section.group ? fullName(section.group) : "Unknown project"),
                )
                .child(div().text_size(META).text_color(t.muted).child(String(section.items.length))),
            )
            .children(section.items.map((item) => row(section.group, item))),
        ),
      )
  }

  private toggleTarget(evKey: string, target: HubTarget, cx: Context): void {
    const current = this.frontByQuestion.get(evKey) ?? null

    if (sameHubTarget(current, target)) this.frontByQuestion.delete(evKey)
    else this.frontByQuestion.set(evKey, target)

    cx.notify()
  }

  private attentionView(t: Theme, data: HubView | null, state: VibestState): Element {
    if (data === null) {
      return surfaceCard(t, v_flex().size_full())
        .child(this.topBar(t, "Attention"))
        .child(div().px(PAGE_X).child(this.quiet(t, "Loading…")))
    }

    const groups = projectGroups(state)

    if (!checking()) this.tiles.find(groups)

    const now = Date.now()
    const open = asks.questions.rows(state, data, this.cx, () => true)
    const unlisted = new Set(asks.unlisted(open))
    const all = [...unlisted, ...open].sort((a, b) => b.updatedAt - a.updatedAt)
    const sections = groupByProject(all, groups)
    const listed = sections.flatMap((section) => section.items)
    const listedKeys = listed.map(askKey)
    const step = followQueue(this.choice, listedKeys, true)

    this.choice = step.choice

    const currentItem = step.current !== null ? (listed.find((each) => askKey(each) === step.current) ?? null) : null
    const currentKey = currentItem ? askKey(currentItem) : null
    const closed = currentItem !== null && unlisted.has(currentItem) && asks.isClosed(state, currentItem)

    this.see(closed ? currentKey : null)

    const evKey = currentItem ? waitingEvidenceKey(currentItem) : null

    if (this.lastEvKey !== null && this.lastEvKey !== evKey) {
      this.frontByQuestion.delete(this.lastEvKey)
      this.evidence.reset()
    }

    this.lastEvKey = evKey

    const projectOf = projectFinder(groups)
    const currentGroup = currentItem ? projectOf(currentItem) : null
    const front = evKey !== null ? (this.frontByQuestion.get(evKey) ?? null) : null

    const topCard = surfaceCard(t, v_flex().flex_1().min_h(0).w_full().overflow_hidden()).child(
      front !== null && currentItem !== null && evKey !== null
        ? this.evidence.render(
            t,
            state,
            groups,
            currentGroup,
            this.feed.issues,
            front,
            (cx) => {
              this.frontByQuestion.delete(evKey)
              cx.notify()
            },
            (nextTarget, cx) => {
              this.frontByQuestion.set(evKey, nextTarget)
              cx.notify()
            },
          )
        : v_flex()
            .size_full()
            .min_h(0)
            .child(this.topBar(t, "Attention"))
            .child(
              v_flex()
                .id("attention-list")
                .flex_1()
                .min_h(0)
                .w_full()
                .overflow_y_scrollbar()
                .px(PAGE_X)
                .pb(PAGE_X)
                .child(
                  h_flex()
                    .w_full()
                    .justify_center()
                    .child(
                      v_flex()
                        .w_full()
                        .max_w(READ_MAX)
                        .child(
                          listed.length === 0
                            ? this.quiet(t, "Nothing needs you right now.")
                            : this.sectionList(t, sections, (group, item) =>
                                this.listRow(
                                  t,
                                  state,
                                  group,
                                  item,
                                  askKey(item) === currentKey,
                                  unlisted.has(item) && asks.isClosed(state, item),
                                  now,
                                ),
                              ).pb(NOTIFICATION_SPACE),
                        ),
                    ),
                ),
            ),
    )

    if (currentItem === null || currentKey === null || evKey === null) {
      this.inputs.release()

      return v_flex().size_full().min_h(0).child(topCard)
    }

    const expanded = this.expanded.has(currentKey)
    const measureId = `${currentKey}:${expanded ? 1 : 0}`

    if (measureId !== this.measuredKey) {
      this.measuredKey = measureId
      this.measured = emptyMeasurements()
    }

    const targetOf = (ev: Evidence): HubTarget => ({
      kind: "evidence",
      evidence: ev,
      environmentId: currentItem.environmentId,
      projectId: waitingProjectId(currentItem),
    })

    const issueTargetOf = (ref: FileIssue): HubTarget => ({
      kind: "issue",
      issue: ref,
      projectId: waitingProjectId(currentItem),
    })

    const built = buildQuestionPane(t, {
      cx: this.cx,
      feed: this.feed,
      state,
      group: currentGroup,
      item: currentItem,
      closed,
      isPage: true,
      beside: null,
      total: step.total,
      hasPrev: step.prev !== null,
      hasNext: step.next !== null,
      expanded,
      widthPx: Math.min(READ_MAX, Math.max(240, this.pageW - 48)),
      scrollAll: false,
      maxHeight: null,
      pulls: [],
      now,
      bodies: this.bodies,
      inputs: this.inputs,
      isEvidenceActive: (ev) => sameHubTarget(front, targetOf(ev)),
      isIssueActive: (ref) => sameHubTarget(front, issueTargetOf(ref)),
      onPrev: (cx) => {
        if (step.prev === null) return

        this.frontByQuestion.delete(evKey)
        this.choice = selectInQueue(this.choice, step.prev)
        cx.notify()
      },
      onNext: (cx) => {
        if (step.next === null) return

        this.frontByQuestion.delete(evKey)
        this.choice = selectInQueue(this.choice, step.next)
        cx.notify()
      },
      onPutAway: (cx) => {
        this.frontByQuestion.delete(evKey)
        this.choice = putAwayInQueue(this.choice, true)
        this.inputs.release()
        cx.notify()
      },
      onToggleExpanded: (cx) => {
        if (!this.expanded.delete(currentKey)) this.expanded.add(currentKey)

        cx.notify()
      },
      onToggleEvidence: (ev, cx) => this.toggleTarget(evKey, targetOf(ev), cx),
      onStepEvidence: (delta, cx) => {
        const active = built.evidence.find((ev) => sameHubTarget(front, targetOf(ev))) ?? null
        const target = nextEvidence(built.evidence, active, delta)

        if (target !== null) {
          this.frontByQuestion.set(evKey, targetOf(target))
          cx.notify()
        }
      },
      onToggleIssue: (ref, cx) => this.toggleTarget(evKey, issueTargetOf(ref), cx),
      onAnswered: () => {
        this.frontByQuestion.delete(evKey)
      },
      onMeasure: (part, height, cx) => {
        if (Math.abs(this.measured[part] - height) < 1) return

        this.measured[part] = height
        cx.notify()
      },
    })

    const maxPaneH = maxQuestionHeight(this.pageH, expanded, built.hasControls)
    const pinnedH = pinnedPaneHeight(this.measured)
    const hasMiddle = built.props.words !== null || built.props.wordsCut || built.props.controls.length > 0
    const scrollAll = shouldScrollAll(maxPaneH, pinnedH, this.measured.controls, hasMiddle)

    return v_flex()
      .size_full()
      .min_h(0)
      .gap(CARD_GAP)
      .child(topCard)
      .child(questionPane(t, { ...built.props, scrollAll, maxHeight: maxPaneH }).track_focus(this.card))
  }

  private automation(t: Theme, data: HubView, state: VibestState, groups: readonly ProjectGroup[]): Element[] {
    if (data.automations.length === 0)
      return [this.quiet(t, "No automations yet. Agents create them with vibest automation.")]

    const now = Date.now()
    const projectOf = projectFinder(groups)
    const chosen = data.automations.find((item) => autoKey(item) === this.selectedAutomation) ?? null
    const chosenGroup = chosen && projectOf(chosen)

    return [
      h_flex()
        .w_full()
        .flex_1()
        .min_h(0)
        .items_start()
        .gap(INLINE_GAP)
        .child(
          v_flex()
            .id("automation-list")
            .when(chosen === null, (el) => el.flex_1().min_w(0))
            .when(chosen !== null, (el) => el.w(LIST_WIDTH).flex_none())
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
                            group === null ? null : this.tiles.tile(group, null, t.background, undefined, PROJECT_TILE),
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
              .overflow_y_scroll()
              .pb(PAGE_X)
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
    ]
  }

  private automationView(t: Theme, data: HubView | null, state: VibestState): Element {
    const copy = PAGE_COPY.get("automation")!
    const blurb = div().flex_none().text_size(BODY).text_color(t.muted).child(copy.description)

    const content = (() => {
      if (data === null) return [this.quiet(t, "Loading…")]

      const groups = projectGroups(state)

      if (!checking()) this.tiles.find(groups)

      return this.automation(t, data, state, groups)
    })()

    return surfaceCard(t, v_flex().size_full())
      .child(this.topBar(t, copy.title))
      .child(
        h_flex()
          .flex_1()
          .min_h(0)
          .justify_center()
          .px(PAGE_X)
          .child(
            v_flex()
              .w_full()
              .h_full()
              .gap(SECTION_GAP * 2)
              .child(blurb)
              .children(content),
          ),
      )
  }

  render(): Element {
    const t = themeColors()
    const page = hubPage()

    if (page === "attention") this.on = true
    else this.leave()

    const state = this.feed.state
    const data = hubData()

    return v_flex()
      .size_full()
      .min_h(0)
      .on_size_change((size, cx) => {
        const zoom = Number(settings().zoom ?? 1)
        const w = size.width / zoom
        const h = size.height / zoom

        if (Math.abs(w - this.pageW) < 1 && Math.abs(h - this.pageH) < 1) return

        this.pageW = w
        this.pageH = h
        cx.notify()
      })
      .child(page === "automation" ? this.automationView(t, data, state) : this.attentionView(t, data, state))
  }
}
