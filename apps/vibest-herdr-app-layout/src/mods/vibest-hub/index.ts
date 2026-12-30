import { projectFinder } from "@vibest/state/attention"
import {
  archivedSessionSummaries,
  automationSections,
  type HubAutomation,
  matchSession,
  resolveAutomationSessions,
  type ResolvedSession,
  titleOf,
  UNKNOWN_SESSION,
} from "@vibest/state/automations"
import { confirmTitle } from "@vibest/state/confirm-text"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { sessionKey, type SessionRef, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, ScrollHandle, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, type FocusHandle, View } from "gpui-kit"
import { checking, nextCommand, notify, openOverlay, run, settings, window } from "herdr"

import { NOTIFICATION_SPACE } from "../../shared/agent-questions.ts"
import { emptyState } from "../../shared/card.ts"
import { readable } from "../../shared/controls.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import type { HubPage, HubView } from "../../shared/hub-data.ts"
import { iconButton } from "../../shared/icon-button.ts"
import { InlineAttention } from "../../shared/inline-attention.ts"
import { findNode } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { EDGE } from "../../shared/metrics.ts"
import { ProjectTiles } from "../../shared/project-tile.ts"
import { hubPage } from "../../shared/session-ui.ts"
import { asks } from "../../shared/shared-asks.ts"
import { BAR_HEIGHT, BAR_PAD, barInset, showSidebarButton } from "../../shared/sidebar-toggle.ts"
import { BODY, TITLE } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { CARD_INSET_X, DIALOG_WIDTH, INLINE_GAP, SECTION_GAP } from "../../shared/tokens.ts"
import {
  type AutomationStep,
  linkedSession,
  removeAutomation,
  SharedVibestState,
  stepAutomation,
} from "../../shared/vibest-source.ts"
import { hubData } from "../../shared/view-state.ts"
import { autoDetail } from "./automation-detail.ts"
import { automationRow, automationSection } from "./automation-list.ts"
import { HubEvidenceViewer, type HubTarget } from "./hub-evidence.ts"

const PAGE_X = 16
const LIST_WIDTH = 320
const PROJECT_TILE = 22
const READ_MAX = 760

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
  ["automation", { title: "Automation", description: "Scheduled and event-driven runs in every project." }],
])

type HubStep = AutomationStep | "remove"

const STEP_VERB = new Map<HubStep, string>([
  ["pause", "pause"],
  ["resume", "resume"],
  ["run", "run"],
  ["remove", "remove"],
])

interface HubEvidenceEntry {
  readonly ownerKey: string
  readonly groupKey: string | null
  readonly target: HubTarget
}

export default class Hub extends View {
  feed: SharedVibestState
  on: boolean
  inlineAttention: InlineAttention
  evidence: HubEvidenceViewer
  hubStack: HubEvidenceEntry[]
  attentionWidth: number
  attentionScroll: ScrollHandle
  attentionFocus: FocusHandle
  busy: Set<string>
  tiles: ProjectTiles
  cx: AsyncContext
  card: FocusHandle
  selectedAutomation: string | null
  pendingRemove: HubAutomation | null
  opened: Set<string>
  sessions: Map<string, ResolvedSession>
  pastEvents: VibestState["pastSessionEvents"]

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.feed = new SharedVibestState()
    this.busy = new Set()
    this.cx = cx
    this.card = cx.focus_handle()
    this.attentionFocus = cx.focus_handle()
    this.attentionScroll = ScrollHandle.new()
    this.on = false
    this.evidence = new HubEvidenceViewer(cx)
    this.evidence.init()
    this.hubStack = []
    this.attentionWidth = READ_MAX
    this.inlineAttention = new InlineAttention(cx, this.feed, {
      isPage: true,
      onRowFocus: () => this.attentionFocus.focus(),
      evidence: {
        openEvidence: (ownerKey, group, environmentId, projectId, ev, clickCx) => {
          if (ev.kind.kind !== "pull" && ev.kind.artifact) {
            const folderKey = `${environmentId}:${projectId}`
            const existing = asks.folders.peek(folderKey)

            if (existing !== undefined && !existing.loading && existing.value === null) asks.folders.forget(folderKey)
          }

          this.inlineAttention.inputs.release()
          this.hubStack = [
            {
              ownerKey,
              groupKey: group?.key ?? null,
              target: { kind: "evidence", evidence: ev, environmentId, projectId },
            },
          ]
          this.attentionFocus.focus()
          clickCx.notify()
        },
        onOwnerClosed: (ownerKey) => {
          if (this.hubStack.some((entry) => entry.ownerKey === ownerKey)) {
            this.hubStack = []
            this.evidence.reset()
          }
        },
      },
    })
    this.tiles = new ProjectTiles(cx)
    this.selectedAutomation = null
    this.pendingRemove = null
    this.opened = new Set()
    this.sessions = new Map()
    this.pastEvents = undefined

    if (!checking()) {
      cx.spawn(async (task) => {
        for (;;) {
          if ((await nextCommand()) === "confirm-remove") {
            const target = this.pendingRemove

            this.pendingRemove = null

            if (target !== null) this.step("remove", target, task)
          }
        }
      })
    }
  }

  close(): void {
    this.evidence.close()
    this.inlineAttention.close()
    this.attentionScroll.release()
    this.attentionFocus.release()
    this.card.release()
  }

  enterAttention(): void {
    if (this.on) return

    this.on = true

    if (checking()) return

    this.cx.spawn(async (task) => {
      await task.sleep(0)

      if (this.on) this.attentionFocus.focus()
    })
  }

  leave(): void {
    if (!this.on) return

    this.on = false
    this.hubStack = []
    this.evidence.reset()
    this.inlineAttention.leave()
  }

  popEvidence(cx: Context): void {
    if (this.hubStack.length === 0) return

    this.hubStack = this.hubStack.slice(0, -1)

    if (this.hubStack.length === 0) {
      this.evidence.reset()
      this.inlineAttention.revealOpen()
    }

    this.attentionFocus.focus()
    cx.notify()
  }

  syncPastSessions(state: VibestState): void {
    if (state.pastSessionEvents === this.pastEvents) return

    for (const [changedKey, event] of Object.entries(state.pastSessionEvents ?? {})) {
      if (this.pastEvents?.[changedKey] === event) continue

      for (const cachedKey of this.sessions.keys()) {
        if (changedKey === cachedKey || changedKey.startsWith(cachedKey)) this.sessions.delete(cachedKey)
      }
    }

    this.pastEvents = state.pastSessionEvents
  }

  resolveSession(state: VibestState, ref: SessionRef): ResolvedSession {
    const live = matchSession(
      state.sessions.map(({ session }) => session),
      ref,
    )

    if (live.kind === "one") return { id: live.value.sessionId, name: titleOf(live.value), archived: false }

    if (live.kind === "ambiguous") return UNKNOWN_SESSION

    const archived = matchSession(archivedSessionSummaries(state.archivedTitles), ref)

    if (archived.kind === "one") return { id: archived.value.sessionId, name: titleOf(archived.value), archived: true }

    if (archived.kind === "ambiguous") return UNKNOWN_SESSION

    const key = sessionKey(ref)
    const cached = this.sessions.get(key)

    if (checking() || cached !== undefined) return cached ?? UNKNOWN_SESSION

    this.sessions.set(key, UNKNOWN_SESSION)
    this.cx.spawn(async (task) => {
      const session = await linkedSession(ref).catch((): undefined => undefined)

      if (session === undefined) return

      this.sessions.set(key, {
        id: session.sessionId,
        name: titleOf(session),
        archived: session.state === "archived",
      })
      task.notify()
    })

    return UNKNOWN_SESSION
  }

  step(step: HubStep, automation: HubAutomation, cx: Context): void {
    const key = autoKey(automation)

    if (this.busy.has(key)) return

    this.busy.add(key)
    cx.notify()
    this.cx.spawn(async (task) => {
      const work = step === "remove" ? removeAutomation(automation) : stepAutomation(step, automation)

      await work.then(
        () => {
          if (step === "remove" && this.selectedAutomation === key) this.selectedAutomation = null
        },
        () => {
          notify({ title: `Couldn't ${STEP_VERB.get(step)} ${automation.name}`, level: "error" })
        },
      )
      this.busy.delete(key)
      task.notify()
    })
  }

  askRemove(automation: HubAutomation, cx: Context): void {
    if (this.busy.has(autoKey(automation))) return

    this.pendingRemove = automation
    openOverlay({
      mod: "confirm",
      kind: "dialog",
      width: DIALOG_WIDTH,
      height: 185,
      props: {
        title: confirmTitle("Remove", automation.name),
        detail: "It leaves the list and cannot be restored.",
        command: { name: "vibest-hub.confirm-remove" },
      },
    })
    cx.notify()
  }

  quiet(t: Theme, text: string): Element {
    return readable("hub-quiet", text).py(24).text_size(BODY).text_color(t.muted)
  }

  attention(t: Theme, data: HubView, state: VibestState, groups: readonly ProjectGroup[]): readonly Element[] {
    const active = this.hubStack.at(-1)

    if (active !== undefined) {
      const group = active.groupKey === null ? null : (groups.find((each) => each.key === active.groupKey) ?? null)

      return [
        v_flex()
          .id("attention-evidence")
          .w_full()
          .flex_1()
          .min_h(0)
          .track_focus(this.attentionFocus)
          .tab_index(0)
          .on_key_down((e, cx) => {
            if (
              e.key !== "escape" ||
              this.evidence.focused ||
              e.modifiers.control ||
              e.modifiers.alt ||
              e.modifiers.shift ||
              e.modifiers.platform
            ) {
              return
            }

            cx.stop_propagation()
            this.popEvidence(cx)
          })
          .child(
            this.evidence.render(
              t,
              state,
              groups,
              group,
              this.feed.issues,
              active.target,
              (cx) => this.popEvidence(cx),
              (next, cx) => {
                this.hubStack = [
                  ...this.hubStack,
                  { ownerKey: active.ownerKey, groupKey: active.groupKey, target: next },
                ]
                cx?.notify()
              },
            ),
          ),
      ]
    }

    const rendered = this.inlineAttention.renderPage(t, data, state, groups, Date.now(), this.attentionWidth)

    if (rendered.empty) return [emptyState(t, "hub-quiet", "Nothing needs you right now.")]

    if (rendered.scrollTarget !== null) this.attentionScroll.scroll_to_item(rendered.scrollTarget)

    return [
      v_flex()
        .id("attention-body")
        .w_full()
        .flex_1()
        .min_h(0)
        .on_size_change((size, cx) => {
          const room = size.width / Number(settings().zoom ?? 1)

          if (Math.abs(room - this.attentionWidth) < 1) return

          this.attentionWidth = room
          cx.notify()
        })
        .track_focus(this.attentionFocus)
        .tab_index(0)
        .on_key_down((e, cx) => {
          this.inlineAttention.onKeyDown(e, cx, this.attentionFocus.is_focused())
        })
        .child(
          v_flex()
            .id("attention-list")
            .size_full()
            .px(PAGE_X)
            .pb(NOTIFICATION_SPACE)
            .overflow_y_scrollbar()
            .track_scroll(this.attentionScroll)
            .children(rendered.elements),
        ),
    ]
  }

  automation(t: Theme, data: HubView, state: VibestState, groups: readonly ProjectGroup[]): readonly Element[] {
    this.syncPastSessions(state)

    if (data.automations.length === 0) {
      return [emptyState(t, "hub-quiet", "No automations yet.", "Create one with vibest automation.")]
    }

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

                        const targetArchived =
                          resolveAutomationSessions(item, (ref) => this.resolveSession(state, ref)).target?.archived ??
                          false

                        return automationRow(t, state, {
                          automation: item,
                          group,
                          tile:
                            group === null ? null : this.tiles.tile(group, null, t.background, undefined, PROJECT_TILE),
                          on,
                          now,
                          targetArchived,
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
                      resolve: (ref) => this.resolveSession(state, ref),
                      step: (step, cx) => this.step(step, chosen!, cx),
                      remove: (cx) => this.askRemove(chosen!, cx),
                      close: (cx) => {
                        this.selectedAutomation = null
                        cx.notify()
                      },
                    }).track_focus(this.card),
                  ),
              ),
          ),
        ),
    ]
  }

  content(t: Theme, page: HubPage, data: HubView | null, state: VibestState): readonly Element[] {
    if (data === null) return [this.quiet(t, "Loading…").px(PAGE_X)]

    const groups = projectGroups(state)

    if (!checking()) this.tiles.find(groups)

    if (page === "attention") return this.attention(t, data, state, groups)

    return this.automation(t, data, state, groups)
  }

  render(): Element {
    const t = themeColors()
    const page = hubPage()

    if (page === "attention") this.enterAttention()
    else this.leave()

    const copy = PAGE_COPY.get(page ?? "attention")!
    const state = this.feed.state
    const shown = page ? this.content(t, page, hubData(), state) : []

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
      .children(shown)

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
