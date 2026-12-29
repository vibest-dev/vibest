import type { Waiting } from "@vibest/state/asked"
import { groupByProject, issueUpdate, oneLine, projectFinder, type ProjectSection } from "@vibest/state/attention"
import { ago, automationSections, type HubAutomation, runningName, titleOf } from "@vibest/state/automations"
import { NO_PROJECT } from "@vibest/state/panel-data"
import type { VibestAttention } from "@vibest/state/project-focus"
import { fullName, type ProjectGroup } from "@vibest/state/project-groups"
import { lastActiveProjectTab } from "@vibest/state/project-tabs"
import {
  environmentPlace,
  cannotWatch,
  isDisconnected,
  sessionKey,
  type SessionRef,
  type VibestState,
} from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, type FocusHandle, svg, View } from "gpui-kit"
import { checking, notify, props, run, window } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { controlName, environmentName } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import type { HubView, HubPage } from "../../shared/hub-data.ts"
import { icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { findNode } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { EDGE } from "../../shared/metrics.ts"
import { setPanelFocus } from "../../shared/panel-focus.ts"
import { panelOpen, showPanelIssue } from "../../shared/panel-tabs.ts"
import { memberKeyOf, panelProject } from "../../shared/project-selection.ts"
import { readProjectTabs } from "../../shared/project-tabs-store.ts"
import { ProjectTiles } from "../../shared/project-tile.ts"
import { hubPage, openSessionOrStart, openTop, showProjectHome, takeHubItem } from "../../shared/session-ui.ts"
import { BAR_HEIGHT, BAR_PAD, barInset, showSidebarButton } from "../../shared/sidebar-toggle.ts"
import { BODY, META, SECTION, TITLE } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CLEAR,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  PANEL_INSET,
  RADIUS,
  raisedSurface,
  SECTION_GAP,
} from "../../shared/tokens.ts"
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
import { agentDetail, NOTIFICATION_SPACE, scrolledDetail } from "./agent-questions.ts"
import { drawnUi, mountUi, type ShownUi } from "./attention-card.ts"
import { answerFor, askKey, AttentionSelection, chosenOf, showAttentionIssue } from "./attention-selection.ts"
import { hasForm, layout, surfaceOf } from "./attention-ui.ts"
import { autoDetail } from "./automation-detail.ts"
import { automationRow, automationSection, LIST_ROW_Y } from "./automation-list.ts"
import { Inputs } from "./inputs.ts"
import { part } from "./part.ts"
import type { QuestionAnswer } from "./question-answer.ts"
import { markdown, plain, ShownBodies } from "./selectable-text.ts"
import { type AskContext, type AskedIssue, type Asker, type AskIssue, asks } from "./shared-asks.ts"

const PANEL_CHILD = "attention"
const PAGE_TOP = 2
const PAGE_X = 16
const LIST_WIDTH = 320
const LIST_TITLE_MAX = 40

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
  panel: boolean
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
    this.panel = props()?.panel === true
    this.on = false
    this.seen = null
    this.inputs = new Inputs(cx, (focused) => {
      if (this.panel) setPanelFocus(PANEL_CHILD, focused)
    })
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

  answered(key: string): void {
    if (this.panel && this.selection.selected === key) this.selection.selected = null

    asks.redraw()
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
        this.answered(key)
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

      if (draft.status === "sent") this.answered(askKey(draft.ref))
      else asks.redraw()
    }

    this.cx.spawn(sending, { owner: null })
    cx.notify()
  }

  quiet(t: Theme, text: string): Element {
    return readable("hub-quiet", text).py(24).text_size(BODY).text_color(t.dim)
  }

  issueOfItem(item: VibestAttention, disconnected: boolean): AskIssue | null | "loading" {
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

  listRow(t: Theme, state: VibestState, item: Waiting, on: boolean, closed = false): Element {
    const disconnected = isDisconnected(state, item.environmentId)
    const machine = environmentPlace(state, item.environmentId).label
    const key = askKey(item)
    const busy = asks.busy.has(key)

    const facts = [
      ...(closed ? ["Closed elsewhere"] : []),
      ...(disconnected ? ["disconnected"] : []),
      ...("agent" in item ? [item.agent.session.title] : item.ui ? ["Form"] : []),
      ago(item.updatedAt, Date.now()),
      ...(machine === null ? [] : [machine]),
    ]

    const resolve = closed || "agent" in item ? null : item

    return button(`attention-${key}`, controlName("Show", item.summary))
      .flex_row()
      .items_start()
      .gap(INLINE_GAP)
      .px(CARD_INSET_X)
      .py(LIST_ROW_Y)
      .rounded(RADIUS)
      .border(1)
      .border_color(on ? t.border : CLEAR)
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
          .gap(2)
          .child(
            div()
              .max_h(LIST_TITLE_MAX)
              .overflow_hidden()
              .text_size(BODY)
              .text_color(disconnected ? t.dim : t.foreground)
              .child(oneLine(item.summary)),
          )
          .child(div().truncate().text_size(META).text_color(t.dim).child(facts.join(" · "))),
      )
      .when(resolve && (on || this.hovered === key) && !busy && !disconnected, (el) =>
        el.child(
          iconButton(
            t,
            `attention-resolve-${resolve!.attentionId}`,
            "check",
            controlName("Resolve", item.summary),
            (cx) => this.send(resolve!, null, cx),
          ),
        ),
      )
  }

  sectionList<T extends { readonly environmentId: string; readonly projectId: string }>(
    t: Theme,
    sections: readonly ProjectSection<T>[],
    row: (item: T) => Element,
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
                    .text_size(SECTION)
                    .font_semibold()
                    .text_color(t.muted)
                    .child(section.group ? fullName(section.group) : "Unknown project"),
                )
                .child(div().text_size(META).text_color(t.dim).child(String(section.items.length))),
            )
            .children(section.items.map(row)),
        ),
      )
  }

  linkedAsker({ environmentId, sessionId }: VibestAttention): AskContext | null {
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

  askerPart(
    t: Theme,
    item: VibestAttention,
    context: AskContext | null,
    open: Element | null,
    withForm: boolean,
    prose: (id: string, text: string) => Element,
  ): Element | null {
    if (context === null) return null

    const asked = v_flex()
      .gap(SECTION_GAP)
      .child(
        part(
          t,
          "Asked by",
          h_flex()
            .gap(INLINE_GAP)
            .items_center()
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(BODY)
                .text_color(t.foreground)
                .child(`${harnessVisual(context.harness, []).label} · ${context.title}`),
            )
            .when(open !== null, (el) => el.child(open!)),
        ),
      )

    if (withForm) return asked

    return asked.when(!!context.task, (el) =>
      el.child(part(t, "Working on", prose(`attention-task-${item.attentionId}`, context.task))),
    )
  }

  askDetail(t: Theme, state: VibestState, group: ProjectGroup | null, item: VibestAttention, closed: boolean): Element {
    const machine = environmentName(environmentPlace(state, item.environmentId))
    const disconnected = isDisconnected(state, item.environmentId)
    const issue = this.issueOfItem(item, disconnected)

    const issueLine =
      issue === null || issue === "loading"
        ? null
        : `I-${issue.number} · ${issue.title} · ${issue.status.replaceAll("_", " ")}`

    const key = askKey(item)

    const { context: live, canAnswer, target } = answerFor(group, item, disconnected)
    const context = live ?? (canAnswer ? this.linkedAsker(item) : null)
    const shown = closed ? asks.uis.get(key) : canAnswer ? this.uiOf(item) : null
    const tree = shown?.state === "drawn" ? layout(shown.surface, shown.data) : null
    const withForm = hasForm(shown?.state ?? null, tree)
    const sending = asks.busy.has(key)

    const prose = (id: string, text: string): Element =>
      div()
        .text_size(BODY)
        .text_color(t.foreground)
        .child(markdown(t, this.bodies, item.attentionId, id, text))

    const open =
      group === null || target === null
        ? null
        : actionPill(
            t,
            `attention-open-${item.attentionId}`,
            controlName("Open session for", item.summary),
            "Open session",
            false,
            false,
            (cx) => openSessionOrStart(group, target, cx),
          )

    const asker = this.askerPart(t, item, context, open, withForm, prose)

    const parts =
      shown?.state === "drawn" && tree
        ? drawnUi(t, item, shown, tree, {
            sending,
            closed,
            bodies: this.bodies,
            inputs: this.inputs,
            answer: (message, cx) => this.send(item, message, cx),
          })
        : null

    const answer = parts
      ? parts.body
      : shown?.state === "failed"
        ? h_flex()
            .gap(INLINE_GAP)
            .items_center()
            .child(
              div()
                .flex_1()
                .min_w(0)
                .text_size(META)
                .text_color(t.muted)
                .child(plain("attention-failed-" + key, "Couldn't load the form: " + shown.why)),
            )
            .child(
              actionPill(t, "attention-retry", "Try again", "Try again", false, false, (cx) => {
                asks.uis.delete(key)
                cx.notify()
              }),
            )
        : shown?.state === "loading"
          ? div().text_size(META).text_color(t.dim).child("Loading the form…")
          : h_flex()
              .gap(INLINE_GAP)
              .items_center()
              .child(
                div()
                  .flex_1()
                  .text_size(BODY)
                  .text_color(t.muted)
                  .child(
                    disconnected
                      ? `${cannotWatch(state.note) ? state.note : `${machine} is disconnected`}. Answer when it is back.`
                      : item.sessionId === null
                        ? "No session asked this, so there is no one to answer. Resolve it when it is done."
                        : "No form for this one. Answer in the session, in your own words.",
                  ),
              )

    const content = v_flex()
      .flex_none()
      .gap(SECTION_GAP * 2)
      .child(
        v_flex()
          .gap(INLINE_GAP)
          .child(
            h_flex()
              .gap(INLINE_GAP)
              .items_center()
              .text_size(META)
              .text_color(t.dim)
              .when(group !== null, (el) => el.child(this.tiles.tile(group!, null, t.background)))
              .child(`${group?.label ?? "Unknown project"} · ${machine} · ${ago(item.updatedAt, Date.now())}`),
          )
          .child(
            div()
              .text_size(SECTION)
              .font_semibold()
              .text_color(disconnected ? t.dim : t.foreground)
              .child(plain("attention-summary-" + key, item.summary)),
          ),
      )
      .when(issueLine !== null, (el) =>
        el.child(
          part(
            t,
            "Issue",
            group === null || disconnected
              ? div().text_size(BODY).text_color(t.muted).child(issueLine!)
              : button("attention-issue-" + item.issueId, "Open", issueLine!)
                  .text_size(BODY)
                  .text_color(t.foreground)
                  .cursor_pointer()
                  .hover((row) => row.text_color(t.accent))
                  .on_click((_, cx) =>
                    showAttentionIssue(group, item, lastActiveProjectTab(readProjectTabs(), group.key), {
                      conversation: (shown, top) => openTop(shown, top, cx),
                      home: showProjectHome,
                      issue: showPanelIssue,
                    }),
                  )
                  .child(issueLine!),
          ),
        ),
      )
      .when(asker !== null, (el) => el.child(asker!))
      .child(part(t, "Your answer", answer))

    return raisedSurface(t, v_flex().flex_1().min_w(0).h_full())
      .p(CARD_INSET_X * 2)
      .gap(SECTION_GAP)
      .child(scrolledDetail("attention-detail-" + key, content))
      .when(closed, (el) =>
        el.child(
          div().flex_none().text_size(META).text_color(t.blocked).child("Closed elsewhere. Your answer was not sent."),
        ),
      )
      .when(!!parts?.dock, (el) => el.child(v_flex().flex_none().child(parts.dock)))
  }

  detail(t: Theme, state: VibestState, group: ProjectGroup | null, item: Waiting, closed: boolean): Element {
    const card =
      "agent" in item
        ? agentDetail(
            t,
            group,
            item,
            asks.questions.drafts.get(askKey(item)),
            closed,
            asks.questions.status(state, item.agent.session),
            this.bodies,
            this.inputs,
            (draft, payload, cx) => this.answer(draft, payload, cx),
          )
        : this.askDetail(t, state, group, item, closed)

    return card.track_focus(this.card)
  }

  attention(t: Theme, data: HubView, state: VibestState, groups: readonly ProjectGroup[]): Element[] {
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

    if (!chosen) return [this.quiet(t, "Nothing needs you right now.")]

    return [
      h_flex()
        .w_full()
        .flex_1()
        .min_h(0)
        .items_start()
        .gap(SECTION_GAP * 2)
        .child(
          v_flex()
            .id("attention-list")
            .w(LIST_WIDTH)
            .flex_none()
            .h_full()
            .overflow_y_scroll()
            .child(
              this.sectionList(t, sections, (item) =>
                this.listRow(t, state, item, askKey(item) === this.selection.selected),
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
            .child(this.detail(t, state, projectFinder(groups)(chosen), chosen, closed)),
        ),
    ]
  }

  projectAttention(t: Theme): Element {
    const page = v_flex().size_full().bg(t.background)

    if (!checking() && !panelOpen(PANEL_CHILD)) {
      this.leave()

      return page
    }

    this.on = true

    const state = this.feed.state
    const data = hubData()
    const { chosen: place } = panelProject(state)
    const requested = checking() ? null : takeHubItem()

    if (requested) this.selection.selected = askKey(requested)

    if (place === null || data === null)
      return page.child(this.quiet(t, place === null ? NO_PROJECT : "Loading…").px(PAGE_X))

    if (!checking()) this.tiles.find([place.group])

    const { group } = place
    const members = new Set(group.members.map(memberKeyOf))

    const here = ({ environmentId, projectId }: { readonly environmentId: string; readonly projectId: string }) =>
      members.has(`${environmentId}:${projectId}`)

    const open = asks.questions.rows(state, data, this.cx, here)
    const unlisted = new Set(asks.unlisted(open).filter(here))
    const items = [...unlisted, ...open.filter(here)]
    const chosen = chosenOf(items, this.selection.selected)
    const key = chosen && askKey(chosen)
    const gone = (item: Waiting): boolean => unlisted.has(item) && asks.isClosed(state, item)

    this.see(chosen && gone(chosen) ? key : null)
    this.selection.selected = key

    if (!chosen) {
      this.inputs.release()

      if (items.length === 0) return page.child(this.quiet(t, "Nothing needs you in this project.").px(PAGE_X))

      return page.child(
        v_flex()
          .id("attention-list")
          .size_full()
          .overflow_y_scroll()
          .p(PANEL_INSET)
          .child(
            v_flex()
              .gap(2)
              .pb(NOTIFICATION_SPACE)
              .children(items.map((item) => this.listRow(t, state, item, false, gone(item)))),
          ),
      )
    }

    return page
      .p(PANEL_INSET)
      .gap(INLINE_GAP)
      .child(
        h_flex()
          .flex_none()
          .child(
            button("attention-back", "Back to the list")
              .flex_row()
              .gap(INLINE_GAP_TIGHT)
              .items_center()
              .px(INLINE_GAP)
              .py(INLINE_GAP_TIGHT)
              .rounded(RADIUS)
              .cursor_pointer()
              .text_size(META)
              .text_color(t.muted)
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => {
                this.selection.selected = null
                cx.notify()
              })
              .child(svg(icon("chevron-left")).size(INLINE_ICON))
              .child("Back"),
          ),
      )
      .child(
        h_flex()
          .flex_1()
          .min_h(0)
          .items_start()
          .child(this.detail(t, state, group, chosen, gone(chosen))),
      )
  }

  automation(t: Theme, data: HubView, state: VibestState, groups: readonly ProjectGroup[]): Element[] {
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
        .gap(SECTION_GAP * 2)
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
                          tile: group === null ? null : this.tiles.tile(group, null, t.background),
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
                  tile: chosenGroup && this.tiles.tile(chosenGroup, null, t.background),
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

  content(t: Theme, page: HubPage, data: HubView | null, state: VibestState): Element[] {
    if (data === null) return [this.quiet(t, "Loading…")]

    const groups = projectGroups(state)

    if (!checking()) this.tiles.find(groups)

    if (page === "attention") return this.attention(t, data, state, groups)

    return this.automation(t, data, state, groups)
  }

  render(): Element {
    const t = themeColors()

    if (this.panel) return this.projectAttention(t)

    const page = hubPage()

    if (page === "attention") this.on = true
    else this.leave()

    const copy = PAGE_COPY.get(page ?? "attention")!
    const state = this.feed.state

    const heading = div()
      .flex_1()
      .min_w(0)
      .truncate()
      .text_size(TITLE)
      .font_semibold()
      .text_color(t.foreground)
      .child(copy.title)

    const blurb = div().flex_none().text_size(BODY).text_color(t.dim).child(copy.description)

    const body = h_flex()
      .flex_1()
      .min_h(0)
      .justify_center()
      .px(PAGE_X)
      .pt(PAGE_TOP)
      .child(
        v_flex()
          .w_full()
          .h_full()
          .gap(SECTION_GAP * 2)
          .child(blurb)
          .children(page ? this.content(t, page, hubData(), state) : []),
      )

    const sidebarHidden = Boolean(findNode(liveLayout(), "sidebar")?.hidden)
    const inset = barInset(sidebarHidden)

    return v_flex()
      .size_full()
      .bg(t.background)
      .child(
        h_flex()
          .flex_none()
          .h(BAR_HEIGHT)
          .pl(inset > 0 ? inset : PAGE_X)
          .pr(EDGE)
          .pt(BAR_PAD)
          .items_center()
          .gap(INLINE_GAP * 2)
          .when(sidebarHidden, (el) => el.child(showSidebarButton(t, "hub-toggle-sidebar")))
          .child(heading)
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
