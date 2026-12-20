import type { VibestAttention } from "@vibest/state/project-focus"
import { type ProjectGroup, projectGroups } from "@vibest/state/project-groups"
import { environmentPlace, relativeTime, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, View } from "gpui-kit"
import { checking, notify, run, window } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { controlName, environmentName } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import type { HubAutomation, HubData, HubPage } from "../../shared/hub-data.ts"
import { HubFeed } from "../../shared/hub-feed.ts"
import { iconButton } from "../../shared/icon-button.ts"
import { findNode } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { EDGE } from "../../shared/metrics.ts"
import { ProjectTiles } from "../../shared/project-tile.ts"
import { followView, hubPage, openSessionOrStart } from "../../shared/session-ui.ts"
import { BAR_HEIGHT, BAR_PAD, barInset, showSidebarButton } from "../../shared/sidebar-toggle.ts"
import { BODY, META, SECTION, TITLE } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_PART_GAP,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  raisedSurface,
  SECTION_GAP,
} from "../../shared/tokens.ts"
import { type AutomationStep, stepAutomation, WatchOwner } from "../../shared/vibest-source.ts"
import {
  actionText,
  attentionTarget,
  groupAttention,
  nextRun,
  projectLabel,
  STATUS_TEXT,
  triggerLabel,
  oneLine,
} from "./hub-format.ts"

const PAGE_WIDTH = 880
const PAGE_TOP = 48
const PAGE_X = 24
const TABLE_ROW = 52
const TABLE_HEAD = 32
const COLUMN_GAP = 12
const TRIGGER_WIDTH = 168
const STATUS_WIDTH = 64
const NEXT_WIDTH = 80
const ACTIONS_WIDTH = 148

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

const ago = (at: number, now: number): string => {
  const text = relativeTime(at, now)

  return text === "now" ? text : `${text} ago`
}

export default class Hub extends View {
  watch: WatchOwner
  hub: HubFeed
  busy: Set<string>
  tiles: ProjectTiles
  cx: AsyncContext

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.watch = new WatchOwner()
    this.hub = new HubFeed()
    this.busy = new Set()
    this.cx = cx
    this.tiles = new ProjectTiles(cx)

    if (!checking()) this.watch.start(cx)
  }

  close(): void {
    this.watch.release()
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
      this.hub.refresh(task, this.watch.state)
      task.notify()
    })
  }

  quiet(t: Theme, text: string): Element {
    return readable("hub-quiet", text).py(24).text_size(BODY).text_color(t.dim)
  }

  attentionRow(t: Theme, state: VibestState, group: ProjectGroup | null, item: VibestAttention, index: number) {
    const machine = environmentName(environmentPlace(state, item.environmentId), "This machine")

    return button(`attention-${item.attentionId}`, controlName("Open", item.summary))
      .flex_col()
      .items_stretch()
      .justify_center()
      .h(TABLE_ROW)
      .px(CARD_INSET_X)
      .gap(2)
      .when(index > 0, (el) => el.border_t(1).border_color(t.border))
      .when(group !== null, (el) =>
        el
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            const target = attentionTarget(group!, item)

            openSessionOrStart(group!, target.session, target.environmentId, cx)
          }),
      )
      .child(div().truncate().text_size(BODY).text_color(t.foreground).child(oneLine(item.summary)))
      .child(
        div()
          .truncate()
          .text_size(META)
          .text_color(t.dim)
          .child(`${machine} · ${ago(item.updatedAt, Date.now())}`),
      )
  }

  attention(t: Theme, data: HubData, state: VibestState, groups: readonly ProjectGroup[]): Element[] {
    const sections = groupAttention(data.attention, groups)

    if (sections.length === 0) return [this.quiet(t, "Nothing needs you right now.")]

    return sections.map((section) =>
      v_flex()
        .gap(INLINE_GAP)
        .child(
          h_flex()
            .gap(INLINE_GAP)
            .items_center()
            .px(INLINE_GAP_TIGHT)
            .when(section.group !== null, (el) => el.child(this.tiles.tile(section.group!, null, t.background)))
            .child(
              div()
                .text_size(SECTION)
                .font_semibold()
                .text_color(t.muted)
                .child(section.group?.label ?? "Unknown project"),
            ),
        )
        .child(
          raisedSurface(t, v_flex().overflow_hidden()).children(
            section.items.map((item, index) => this.attentionRow(t, state, section.group, item, index)),
          ),
        ),
    )
  }

  automationRow(t: Theme, automation: HubAutomation, groups: readonly ProjectGroup[], index: number): Element {
    const id = `${automation.environmentId}-${automation.automationId}`
    const busy = this.busy.has(`${automation.environmentId}:${automation.automationId}`)
    const paused = automation.status === "paused"

    const toggle: { label: string; step: AutomationStep } = paused
      ? { label: "Resume", step: "resume" }
      : { label: "Pause", step: "pause" }

    const project = projectLabel(automation.projectId, automation.environmentId, groups)

    return h_flex()
      .id(`automation-${id}`)
      .h(TABLE_ROW)
      .px(CARD_INSET_X)
      .gap(COLUMN_GAP)
      .items_center()
      .text_size(META)
      .when(index > 0, (el) => el.border_t(1).border_color(t.border))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(2)
          .child(div().truncate().text_size(BODY).text_color(t.foreground).child(automation.name))
          .child(
            div()
              .truncate()
              .text_color(t.dim)
              .child(`${project} · ${actionText(automation)}`),
          ),
      )
      .child(div().w(TRIGGER_WIDTH).flex_none().truncate().text_color(t.muted).child(triggerLabel(automation.trigger)))
      .child(
        div()
          .w(STATUS_WIDTH)
          .flex_none()
          .text_color(automation.status === "active" ? t.foreground : t.dim)
          .child(STATUS_TEXT.get(automation.status) ?? automation.status),
      )
      .child(div().w(NEXT_WIDTH).flex_none().text_color(t.muted).child(nextRun(automation, Date.now())))
      .child(
        h_flex()
          .w(ACTIONS_WIDTH)
          .flex_none()
          .gap(INLINE_GAP_TIGHT)
          .justify_end()
          .when(automation.status !== "done", (el) =>
            el.child(
              actionPill(
                t,
                `automation-toggle-${id}`,
                controlName(toggle.label, automation.name),
                toggle.label,
                false,
                busy,
                (cx) => this.step(toggle.step, automation, cx),
              ),
            ),
          )
          .child(
            actionPill(
              t,
              `automation-run-${id}`,
              controlName("Run now", automation.name),
              "Run now",
              false,
              busy || automation.status === "done",
              (cx) => this.step("run", automation, cx),
            ),
          ),
      )
  }

  automation(t: Theme, data: HubData, groups: readonly ProjectGroup[]): Element[] {
    if (data.automations.length === 0)
      return [this.quiet(t, "No automations yet. Agents create them with vibest automation.")]

    const head = h_flex()
      .h(TABLE_HEAD)
      .px(CARD_INSET_X)
      .gap(COLUMN_GAP)
      .items_center()
      .text_size(META)
      .text_color(t.dim)
      .border_b(1)
      .border_color(t.border)
      .child(div().flex_1().min_w(0).child("Title"))
      .child(div().w(TRIGGER_WIDTH).flex_none().child("Trigger"))
      .child(div().w(STATUS_WIDTH).flex_none().child("Status"))
      .child(div().w(NEXT_WIDTH).flex_none().child("Next run"))
      .child(div().w(ACTIONS_WIDTH).flex_none())

    return [
      raisedSurface(t, v_flex().overflow_hidden())
        .child(head)
        .children(data.automations.map((automation, index) => this.automationRow(t, automation, groups, index))),
    ]
  }

  content(t: Theme, page: HubPage, data: HubData | null, state: VibestState): Element[] {
    if (data === null) return [this.quiet(t, "Loading…")]

    const groups = projectGroups(state)

    if (!checking()) this.tiles.find(groups)

    if (page === "attention") return this.attention(t, data, state, groups)

    return this.automation(t, data, groups)
  }

  render(): Element {
    const t = themeColors()
    const page = hubPage() ?? "attention"
    const copy = PAGE_COPY.get(page)!
    const state = this.watch.state

    if (!checking()) {
      followView()

      if (this.hub.data === null) this.hub.refresh(this.cx, state)
    }

    const body = v_flex()
      .id("hub-page")
      .flex_1()
      .min_h(0)
      .overflow_y_scroll()
      .child(
        h_flex()
          .w_full()
          .flex_none()
          .justify_center()
          .px(PAGE_X)
          .pt(PAGE_TOP)
          .pb(PAGE_TOP)
          .child(
            v_flex()
              .w_full()
              .max_w(PAGE_WIDTH)
              .gap(SECTION_GAP * 2)
              .child(
                v_flex()
                  .gap(CARD_PART_GAP)
                  .child(div().text_size(TITLE).font_semibold().text_color(t.foreground).child(copy.title))
                  .child(div().text_size(BODY).text_color(t.dim).child(copy.description)),
              )
              .children(this.content(t, page, this.hub.data, state)),
          ),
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
          .pl(inset > 0 ? inset : EDGE)
          .pr(EDGE)
          .pt(BAR_PAD)
          .items_center()
          .when(sidebarHidden, (el) => el.child(showSidebarButton(t, "hub-toggle-sidebar")))
          .child(div().flex_1().h_full())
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
