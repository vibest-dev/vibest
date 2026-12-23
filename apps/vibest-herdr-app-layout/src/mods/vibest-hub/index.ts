import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { environmentPlace, isDisconnected, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, TextView, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, View } from "gpui-kit"
import { checking, notify, run, window } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { controlName, environmentName } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import type { HubAutomation, HubData, HubPage } from "../../shared/hub-data.ts"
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
  CLEAR,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  RADIUS,
  raisedSurface,
  SECTION_GAP,
} from "../../shared/tokens.ts"
import {
  attentionUi,
  type AutomationStep,
  issueOf,
  replyAttention,
  resolveAttention,
  sessionResult,
  SharedVibestState,
  stepAutomation,
} from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import { drawnUi, mountUi, releaseUi, type ShownUi } from "./attention-card.ts"
import { layout, type Surface, surfaceOf } from "./attention-ui.ts"
import {
  actionText,
  ago,
  attentionTarget,
  automationMeta,
  automationsInOrder,
  chosenAttention,
  type Creator,
  creatorOf,
  fenced,
  groupByProject,
  issueUpdate,
  lastReplyId,
  nextRun,
  oneLine,
  type ProjectSection,
  runCounts,
  STATUS_TEXT,
  targetText,
  triggerLabel,
} from "./hub-format.ts"

const PAGE_TOP = 2
const PAGE_X = 16
const LIST_WIDTH = 320
const LIST_ROW_Y = 8
const LIST_TITLE_MAX = 40
const REPLY_MAX = 240
const CODE_MAX = 420

interface AskContext {
  readonly title: string
  readonly harness: string
  readonly task: string
  readonly reply: string | null
}

interface AskIssue {
  readonly number: number
  readonly title: string
  readonly status: string
}

interface AskedContext {
  readonly key: string
  readonly replyId: string | null
  context: AskContext | null | "loading"
}

interface AskedIssue {
  readonly key: string
  value: AskIssue | null | "loading"
}

const askKey = (item: VibestAttention): string => `${item.environmentId}:${item.attentionId}`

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

const hubData = (): HubData | null => {
  const stored = viewState.hub.get()

  return stored === null ? null : { ...stored, attention: viewState.attention.get() }
}

export default class Hub extends View {
  feed: SharedVibestState
  busy: Set<string>
  tiles: ProjectTiles
  cx: AsyncContext
  uis: Map<string, ShownUi>
  asked: AskedContext | null
  issue: AskedIssue | null
  selected: string | null
  selectedAutomation: string | null
  hovered: string | null

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.feed = new SharedVibestState()
    this.busy = new Set()
    this.cx = cx
    this.tiles = new ProjectTiles(cx)
    this.uis = new Map()
    this.asked = null
    this.issue = null
    this.selected = null
    this.selectedAutomation = null
    this.hovered = null
  }

  close(): void {
    for (const shown of this.uis.values()) releaseUi(shown)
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

    const key = `${item.environmentId}:${item.attentionId}`
    const known = this.uis.get(key)

    if (known) return known

    const loading: ShownUi = { state: "loading" }

    this.uis.set(key, loading)
    this.cx.spawn(async (task) => {
      const surface = await attentionUi(item.projectId, item.environmentId, item.attentionId).then(
        (answer): Surface | null => (answer === null ? null : surfaceOf(answer.messages)),
        (): Surface | null => null,
      )

      if (this.uis.get(key) !== loading) return

      this.uis.set(key, surface === null ? { state: "summary" } : mountUi(surface))
      task.notify()
    })

    return loading
  }

  forgetUis(open: readonly VibestAttention[]): void {
    const kept = new Set(open.map((item) => `${item.environmentId}:${item.attentionId}`))

    for (const [key, shown] of this.uis) {
      if (kept.has(key)) continue

      releaseUi(shown)
      this.uis.delete(key)
    }
  }

  answer(item: VibestAttention, message: string, cx: Context): void {
    const key = `${item.environmentId}:${item.attentionId}`

    if (this.busy.has(key)) return

    this.busy.add(key)
    cx.notify()
    this.cx.spawn(async (task) => {
      await replyAttention(item.projectId, item.environmentId, item.attentionId, message).then(
        () => {
          const shown = this.uis.get(key)

          if (shown?.state === "drawn") this.uis.set(key, { ...shown, answered: true })
        },
        () => notify({ title: `Couldn't answer ${oneLine(item.summary)}`, level: "error" }),
      )
      this.busy.delete(key)
      task.notify()
    })
  }

  quiet(t: Theme, text: string): Element {
    return readable("hub-quiet", text).py(24).text_size(BODY).text_color(t.dim)
  }

  contextOf(item: VibestAttention, disconnected: boolean): AskContext | null | "loading" {
    if (item.sessionId === null || checking()) return null

    const key = askKey(item)

    const replyId = lastReplyId(this.feed.replies, {
      sessionId: item.sessionId,
      environmentId: item.environmentId,
    })

    const known = this.asked?.key === key ? this.asked : null

    if (known?.replyId === replyId) return known.context

    if (disconnected) return known?.context ?? null

    const asked: AskedContext = { key, replyId, context: known === null ? "loading" : known.context }

    this.asked = asked
    this.cx.spawn(async (task) => {
      const found = await sessionResult({ sessionId: item.sessionId!, environmentId: item.environmentId }).then(
        (result): AskContext | null =>
          result === null
            ? null
            : {
                title: result.session.title,
                harness: result.session.harness,
                task: result.session.task,
                reply: result.reply?.text ?? null,
              },
        (): AskContext | null => null,
      )

      if (this.asked !== asked) return

      asked.context = found
      task.notify()
    })

    return asked.context
  }

  issueOfItem(item: VibestAttention, disconnected: boolean): AskIssue | null | "loading" {
    if (item.issueId === null || checking()) return null

    const update = issueUpdate(this.feed.issues, item)

    if (update !== null) return { number: update.number, title: update.title, status: update.status }

    const key = askKey(item)

    if (this.issue?.key === key) return this.issue.value

    if (disconnected) return null

    const pending: AskedIssue = { key, value: "loading" }

    this.issue = pending
    this.cx.spawn(async (task) => {
      const found = await issueOf(item.projectId, item.environmentId, item.issueId!).then(
        (issue): AskIssue | null =>
          issue === null ? null : { number: issue.number, title: issue.title, status: issue.status },
        (): AskIssue | null => null,
      )

      if (this.issue !== pending) return

      pending.value = found
      task.notify()
    })

    return "loading"
  }

  listRow(t: Theme, state: VibestState, item: VibestAttention, on: boolean): Element {
    const disconnected = isDisconnected(state, item.environmentId)
    const machine = environmentPlace(state, item.environmentId).label
    const key = askKey(item)
    const busy = this.busy.has(key)

    const facts = [
      ...(disconnected ? ["disconnected"] : []),
      ...(item.ui ? ["Form"] : []),
      ago(item.updatedAt, Date.now()),
      ...(machine === null ? [] : [machine]),
    ]

    return button(`attention-${item.attentionId}`, controlName("Show", item.summary))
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
        this.selected = key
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
      .when((on || this.hovered === key) && !busy && !disconnected, (el) =>
        el.child(
          iconButton(t, `attention-resolve-${item.attentionId}`, "check", controlName("Resolve", item.summary), (cx) =>
            this.resolve(item, cx),
          ),
        ),
      )
  }

  resolve(item: VibestAttention, cx: Context): void {
    const key = askKey(item)

    if (this.busy.has(key)) return

    this.busy.add(key)
    cx.notify()
    this.cx.spawn(async (task) => {
      await resolveAttention(item.projectId, item.environmentId, item.attentionId).catch(() => {
        notify({ title: `Couldn't resolve ${oneLine(item.summary)}`, level: "error" })
      })
      this.busy.delete(key)
      task.notify()
    })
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
                    .child(section.group?.label ?? "Unknown project"),
                )
                .child(div().text_size(META).text_color(t.dim).child(String(section.items.length))),
            )
            .children(section.items.map(row)),
        ),
      )
  }

  part(t: Theme, label: string, body: Element): Element {
    return v_flex()
      .gap(INLINE_GAP)
      .child(div().text_size(META).font_semibold().text_color(t.dim).child(label))
      .child(body)
  }

  askerPart(
    t: Theme,
    item: VibestAttention,
    context: AskContext | null | "loading",
    open: Element | null,
    prose: (id: string, text: string) => Element,
  ): Element | null {
    if (context === null) return null

    if (context === "loading") return div().text_size(META).text_color(t.dim).child("Loading the session…")

    return v_flex()
      .gap(SECTION_GAP)
      .child(
        this.part(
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
      .when(context.task !== "", (el) =>
        el.child(this.part(t, "Working on", prose(`attention-task-${item.attentionId}`, context.task))),
      )
      .when(context.reply !== null && context.reply !== "", (el) =>
        el.child(
          this.part(
            t,
            "Last message",
            v_flex()
              .id(`attention-reply-${item.attentionId}`)
              .max_h(REPLY_MAX)
              .overflow_y_scroll()
              .child(prose(`attention-reply-text-${item.attentionId}`, context.reply!)),
          ),
        ),
      )
  }

  askDetail(t: Theme, state: VibestState, group: ProjectGroup | null, item: VibestAttention): Element {
    const machine = environmentName(environmentPlace(state, item.environmentId), "This machine")
    const disconnected = isDisconnected(state, item.environmentId)
    const context = this.contextOf(item, disconnected)
    const issue = this.issueOfItem(item, disconnected)

    const issueLine =
      issue === null || issue === "loading"
        ? null
        : `I-${issue.number} · ${issue.title} · ${issue.status.replaceAll("_", " ")}`

    const shown = disconnected ? null : this.uiOf(item)
    const tree = shown?.state === "drawn" ? layout(shown.surface, shown.data) : null
    const sending = this.busy.has(askKey(item))

    const prose = (id: string, text: string): Element =>
      div().text_size(BODY).text_color(t.foreground).child(TextView.markdown(id, text).raw_html(false).selectable(true))

    const target = group === null ? null : attentionTarget(group, item)

    const open =
      group === null || target === null || (disconnected && target.session === null)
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

    const asker = this.askerPart(t, item, context, open, prose)

    const answer =
      shown?.state === "drawn" && tree !== null
        ? drawnUi(t, item, shown, tree, { sending, answer: (message, cx) => this.answer(item, message, cx) })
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
                      ? `${machine} is disconnected. Answer when it is back.`
                      : "No form for this one. Answer in the session, in your own words.",
                  ),
              )
              .when(open !== null && context === null, (el) => el.child(open!))

    return raisedSurface(t, v_flex().flex_1().min_w(0))
      .p(CARD_INSET_X * 2)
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
              .child(item.summary),
          ),
      )
      .when(issueLine !== null, (el) =>
        el.child(this.part(t, "Issue", div().text_size(BODY).text_color(t.foreground).child(issueLine!))),
      )
      .when(asker !== null, (el) => el.child(asker!))
      .child(this.part(t, "Your answer", answer))
  }

  attention(t: Theme, data: HubData, state: VibestState, groups: readonly ProjectGroup[]): Element[] {
    const sections = groupByProject(data.attention, groups)

    if (!checking()) this.forgetUis(data.attention)

    if (sections.length === 0) return [this.quiet(t, "Nothing needs you right now.")]

    const items = sections.flatMap((section) => section.items.map((item) => ({ item, group: section.group })))

    this.selected = chosenAttention(
      items.map(({ item }) => askKey(item)),
      this.selected,
    )

    const chosen = items.find(({ item }) => askKey(item) === this.selected)!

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
            .pb(PAGE_X)
            .child(
              this.sectionList(t, sections, (item) =>
                this.listRow(t, state, item, askKey(item) === askKey(chosen.item)),
              ),
            ),
        )
        .child(
          v_flex()
            .id("attention-detail")
            .flex_1()
            .min_w(0)
            .h_full()
            .overflow_y_scroll()
            .pb(PAGE_X)
            .child(this.askDetail(t, state, chosen.group, chosen.item)),
        ),
    ]
  }

  autoRow(t: Theme, state: VibestState, automation: HubAutomation, on: boolean, wide: boolean): Element {
    const disconnected = isDisconnected(state, automation.environmentId)
    const machine = environmentPlace(state, automation.environmentId).label

    const name = div()
      .truncate()
      .text_size(BODY)
      .text_color(disconnected ? t.dim : automation.status === "done" ? t.muted : t.foreground)
      .child(automation.name)

    const facts = [
      disconnected ? `disconnected · ${triggerLabel(automation.trigger)}` : automationMeta(automation, Date.now()),
      ...(machine === null ? [] : [machine]),
    ]

    const meta = div().truncate().text_size(META).text_color(t.dim).child(facts.join(" · "))

    return button(`automation-${automation.automationId}`, controlName(on ? "Close" : "Show", automation.name))
      .w_full()
      .px(CARD_INSET_X)
      .py(LIST_ROW_Y)
      .rounded(RADIUS)
      .border(1)
      .border_color(on ? t.border : CLEAR)
      .cursor_pointer()
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => {
        this.selectedAutomation = on ? null : autoKey(automation)
        cx.notify()
      })
      .when(!wide, (el) => el.flex_col().items_start().gap(2).child(name).child(meta))
      .when(wide, (el) =>
        el
          .flex_row()
          .items_center()
          .gap(CARD_INSET_X)
          .child(name.w(LIST_WIDTH).flex_none())
          .child(div().flex_1().min_w(0).truncate().text_size(META).text_color(t.dim).child(actionText(automation)))
          .child(meta.flex_none()),
      )
  }

  autoActions(
    t: Theme,
    automation: HubAutomation,
    group: ProjectGroup | null,
    creator: Creator | null,
    disconnected: boolean,
  ): Element {
    const blocked = disconnected || this.busy.has(autoKey(automation))
    const paused = automation.status === "paused"
    const opens = creator?.opens ?? null

    const toggle: { label: string; step: AutomationStep } = paused
      ? { label: "Resume", step: "resume" }
      : { label: "Pause", step: "pause" }

    return h_flex()
      .gap(INLINE_GAP_TIGHT)
      .when(automation.status !== "done", (el) =>
        el.child(
          actionPill(
            t,
            `automation-toggle-${automation.automationId}`,
            controlName(toggle.label, automation.name),
            toggle.label,
            false,
            blocked,
            (cx) => this.step(toggle.step, automation, cx),
          ),
        ),
      )
      .child(
        actionPill(
          t,
          `automation-run-${automation.automationId}`,
          controlName("Run now", automation.name),
          "Run now",
          false,
          blocked || automation.status === "done",
          (cx) => this.step("run", automation, cx),
        ),
      )
      .when(group !== null && opens !== null, (el) =>
        el.child(
          actionPill(
            t,
            `automation-open-${automation.automationId}`,
            controlName("Open the session that created", automation.name),
            "Open creator session",
            false,
            false,
            (cx) => openSessionOrStart(group!, opens!, cx),
          ),
        ),
      )
  }

  autoDetail(t: Theme, state: VibestState, group: ProjectGroup | null, automation: HubAutomation): Element {
    const now = Date.now()
    const machine = environmentName(environmentPlace(state, automation.environmentId), "This machine")
    const disconnected = isDisconnected(state, automation.environmentId)
    const status = disconnected ? "disconnected" : (STATUS_TEXT.get(automation.status) ?? automation.status)
    const id = automation.automationId
    const action = automation.action
    const creator = creatorOf(automation, group)
    const target = targetText(automation, creator)

    const prose = (key: string, text: string): Element =>
      div()
        .text_size(BODY)
        .text_color(t.foreground)
        .child(TextView.markdown(key, text).raw_html(false).selectable(true))

    const block = (key: string, text: string, language = ""): Element =>
      v_flex()
        .id(`${key}-scroll`)
        .max_h(CODE_MAX)
        .overflow_y_scroll()
        .child(prose(key, fenced(text, language)))

    const line = (text: string): Element => div().text_size(BODY).text_color(t.foreground).child(text)
    const note = (text: string): Element => div().text_size(META).text_color(t.dim).child(text)

    const when = [
      `${triggerLabel(automation.trigger)} · ${automation.timeZone}`,
      automation.trigger.type === "cron" ? `Cron ${automation.trigger.cron}` : null,
      automation.status === "active" && !disconnected
        ? `${automation.retryAt === undefined ? "Next run" : "Next retry"} ${nextRun(automation, now)}`
        : null,
      automation.expiresAt === undefined ? null : `Ends ${new Date(automation.expiresAt).toLocaleString()}`,
    ].filter((part) => part !== null)

    const lastRun =
      automation.lastRunAt === undefined
        ? "Hasn't run yet"
        : `${ago(automation.lastRunAt, now)}${automation.lastOutcome ? ` · ${automation.lastOutcome}` : ""}`

    const whatItDoes =
      action.type === "prompt"
        ? this.part(t, "Prompt", prose(`automation-prompt-${id}`, action.prompt))
        : this.part(
            t,
            "Code",
            v_flex()
              .gap(INLINE_GAP)
              .when(action.codeFile !== undefined, (el) => el.child(note(action.codeFile!)))
              .child(block(`automation-code-${id}`, action.code, "js"))
              .when(action.codeArgs !== undefined, (el) =>
                el
                  .child(note("Arguments"))
                  .child(block(`automation-args-${id}`, JSON.stringify(action.codeArgs, null, 2), "json")),
              ),
          )

    return raisedSurface(t, v_flex().flex_1().min_w(0))
      .p(CARD_INSET_X * 2)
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
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .child(`${group?.label ?? "Unknown project"} · ${machine} · ${status}`),
              )
              .child(
                iconButton(t, "automation-close", "x", "Close details", (cx) => {
                  this.selectedAutomation = null
                  cx.notify()
                }),
              ),
          )
          .child(
            div()
              .text_size(SECTION)
              .font_semibold()
              .text_color(disconnected ? t.dim : t.foreground)
              .child(automation.name),
          )
          .child(this.autoActions(t, automation, group, creator, disconnected)),
      )
      .child(this.part(t, "When", v_flex().gap(2).children(when.map(line))))
      .when(target !== null, (el) => el.child(this.part(t, "Where", line(target!))))
      .child(whatItDoes)
      .child(
        this.part(
          t,
          "Last run",
          v_flex()
            .gap(INLINE_GAP)
            .child(line(lastRun))
            .child(note(runCounts(automation)))
            .when(automation.lastOutput !== undefined && automation.lastOutput !== "", (el) =>
              el.child(block(`automation-output-${id}`, automation.lastOutput!)),
            ),
        ),
      )
      .when(automation.state !== undefined, (el) =>
        el.child(
          this.part(
            t,
            "Saved state",
            block(`automation-state-${id}`, JSON.stringify(automation.state, null, 2), "json"),
          ),
        ),
      )
      .when(creator !== null && creator.opens === null, (el) =>
        el.child(this.part(t, "Created by", line(`${creator!.name} · can't be opened`))),
      )
      .child(note(`Created ${ago(automation.createdAt, now)} · ${id}`))
  }

  automation(t: Theme, data: HubData, state: VibestState, groups: readonly ProjectGroup[]): Element[] {
    if (data.automations.length === 0)
      return [this.quiet(t, "No automations yet. Agents create them with vibest automation.")]

    const sections = groupByProject(automationsInOrder(data.automations), groups)
    const items = sections.flatMap((section) => section.items.map((item) => ({ item, group: section.group })))

    const chosen = items.find(({ item }) => autoKey(item) === this.selectedAutomation) ?? null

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
              this.sectionList(t, sections, (item) =>
                this.autoRow(t, state, item, item === chosen?.item, chosen === null),
              ),
            ),
        )
        .when(chosen !== null, (el) =>
          el.child(
            v_flex()
              .id("automation-detail")
              .flex_1()
              .min_w(0)
              .h_full()
              .overflow_y_scroll()
              .pb(PAGE_X)
              .child(this.autoDetail(t, state, chosen!.group, chosen!.item)),
          ),
        ),
    ]
  }

  content(t: Theme, page: HubPage, data: HubData | null, state: VibestState): Element[] {
    if (data === null) return [this.quiet(t, "Loading…")]

    const groups = projectGroups(state)

    if (!checking()) this.tiles.find(groups)

    if (page === "attention") return this.attention(t, data, state, groups)

    return this.automation(t, data, state, groups)
  }

  render(): Element {
    const t = themeColors()
    const page = hubPage() ?? "attention"
    const copy = PAGE_COPY.get(page)!
    const state = this.feed.state

    if (!checking()) followView()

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
          .children(this.content(t, page, hubData(), state)),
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
