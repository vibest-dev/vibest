import type { Waiting } from "@vibest/state/asked"
import { groupByProject, issueUpdate, oneLine, projectFinder, type ProjectSection } from "@vibest/state/attention"
import {
  ago,
  automationSections,
  type Creator,
  creatorOf,
  fenced,
  type HubAutomation,
  nextRun,
  runCounts,
  STATUS_TEXT,
  targetText,
  triggerWithZone,
} from "@vibest/state/automations"
import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { lastActiveProjectTab } from "@vibest/state/project-tabs"
import {
  environmentPlace,
  cannotWatch,
  isDisconnected,
  sessionKey,
  type VibestSession,
  type VibestState,
} from "@vibest/state/vibest-model"
import { h_flex, TextView, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, View } from "gpui-kit"
import { checking, notify, run, window } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { controlName, environmentName } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import type { HubView, HubPage } from "../../shared/hub-data.ts"
import { iconButton } from "../../shared/icon-button.ts"
import { findNode } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { EDGE } from "../../shared/metrics.ts"
import { showPanelIssue } from "../../shared/panel-tabs.ts"
import { readProjectTabs } from "../../shared/project-tabs-store.ts"
import { ProjectTiles } from "../../shared/project-tile.ts"
import {
  followView,
  hubPage,
  openSessionOrStart,
  openTop,
  showProjectHome,
  takeHubItem,
} from "../../shared/session-ui.ts"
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
  linkedSession,
  replyAttention,
  resolveAttention,
  SharedVibestState,
  stepAutomation,
} from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import { agentDetail, AgentQuestions, NOTIFICATION_SPACE, scrolledDetail } from "./agent-questions.ts"
import { drawnUi, filledIn, mountUi, releaseUi, type ShownUi } from "./attention-card.ts"
import { answerFor, askKey, AttentionSelection, showAttentionIssue } from "./attention-selection.ts"
import { hasForm, layout, surfaceOf } from "./attention-ui.ts"
import { automationRow, automationSection, LIST_ROW_Y } from "./automation-list.ts"
import { markdown, plain, ShownBodies } from "./selectable-text.ts"

const PAGE_TOP = 2
const PAGE_X = 16
const LIST_WIDTH = 320
const LIST_TITLE_MAX = 40
const CODE_MAX = 420

type AskContext = Pick<VibestSession["session"], "title" | "harness" | "task">

interface AskIssue {
  readonly number: number
  readonly title: string
  readonly status: string
}

interface AskedIssue {
  readonly key: string
  value: AskIssue | null | "loading"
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
  busy: Set<string>
  tiles: ProjectTiles
  cx: AsyncContext
  questions: AgentQuestions
  uis: Map<string, ShownUi>
  selection: AttentionSelection
  issue: AskedIssue | null
  asker: { key: string; session: AskContext | null } | null
  bodies: ShownBodies
  selectedAutomation: string | null
  hovered: string | null
  opened: Set<string>

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.feed = new SharedVibestState()
    this.busy = new Set()
    this.cx = cx
    this.tiles = new ProjectTiles(cx)
    this.questions = new AgentQuestions()
    this.uis = new Map()
    this.selection = new AttentionSelection()
    this.issue = null
    this.asker = null
    this.bodies = new ShownBodies()
    this.selectedAutomation = null
    this.hovered = null
    this.opened = new Set()
  }

  close(): void {
    this.questions.forget(new Set())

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

    const key = askKey(item)
    const known = this.uis.get(key)

    if (known) return known

    const loading: ShownUi = { state: "loading" }

    this.uis.set(key, loading)
    this.cx.spawn(async (task) => {
      const result = await attentionUi(item.projectId, item.environmentId, item.attentionId).then(
        (answer): ShownUi => {
          if (answer === null) return { state: "failed", why: "No response from vibest." }
          const surface = surfaceOf(answer.messages)

          return surface === null ? { state: "summary" } : mountUi(surface)
        },
        (cause: unknown): ShownUi => ({ state: "failed", why: cause instanceof Error ? cause.message : String(cause) }),
      )

      if (this.uis.get(key) !== loading) return releaseUi(result)

      this.uis.set(key, result)
      task.notify()
    })

    return loading
  }

  forgetUis(open: readonly Waiting[]): void {
    const kept = new Set(open.map(askKey))

    if (this.selection.last !== null) kept.add(askKey(this.selection.last))
    this.questions.forget(kept)

    for (const [key, shown] of this.uis) {
      if (kept.has(key)) continue

      releaseUi(shown)
      this.uis.delete(key)
    }
  }

  send(item: VibestAttention, message: string | null, cx: Context): void {
    const key = askKey(item)

    if (this.busy.has(key)) return

    this.busy.add(key)
    cx.notify()
    this.cx.spawn(async (task) => {
      try {
        if (message === null) await resolveAttention(item.projectId, item.environmentId, item.attentionId)
        else await replyAttention(item.projectId, item.environmentId, item.attentionId, message)

        const shown = this.uis.get(key)

        if (shown) releaseUi(shown)
        this.uis.set(key, { state: "summary" })
      } catch {
        notify({
          title: `Couldn't ${message === null ? "resolve" : "answer"} ${oneLine(item.summary)}`,
          level: "error",
        })
      }

      this.busy.delete(key)
      task.notify()
    })
  }

  quiet(t: Theme, text: string): Element {
    return readable("hub-quiet", text).py(24).text_size(BODY).text_color(t.dim)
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

  listRow(t: Theme, state: VibestState, item: Waiting, on: boolean): Element {
    const disconnected = isDisconnected(state, item.environmentId)
    const machine = environmentPlace(state, item.environmentId).label
    const key = askKey(item)
    const busy = this.busy.has(key)

    const facts = [
      ...(disconnected ? ["disconnected"] : []),
      ...("agent" in item ? [item.agent.session.title] : item.ui ? ["Form"] : []),
      ago(item.updatedAt, Date.now()),
      ...(machine === null ? [] : [machine]),
    ]

    const resolve = "agent" in item ? null : item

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

        if ("agent" in item) this.questions.retry(item.agent.session)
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

  linkedAsker({ environmentId, sessionId }: VibestAttention): AskContext | null {
    if (sessionId === null || checking()) return null
    const ref = { environmentId, sessionId }
    const key = sessionKey(ref)

    if (this.asker?.key === key) return this.asker.session

    this.asker = { key, session: null }
    this.cx.spawn(async (task) => {
      const session = await linkedSession(ref).catch((): null => null)

      if (!session || this.asker?.key !== key) return

      this.asker.session = session
      task.notify()
    })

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

    if (withForm) return asked

    return asked.when(!!context.task, (el) =>
      el.child(this.part(t, "Working on", prose(`attention-task-${item.attentionId}`, context.task))),
    )
  }

  askDetail(t: Theme, state: VibestState, group: ProjectGroup | null, item: VibestAttention, kept: boolean): Element {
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
    const shown = kept ? this.uis.get(key) : canAnswer ? this.uiOf(item) : null
    const tree = shown?.state === "drawn" ? layout(shown.surface, shown.data) : null
    const withForm = hasForm(shown?.state ?? null, tree)
    const sending = this.busy.has(key)
    const closed = kept && !sending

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
                this.uis.delete(key)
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
          this.part(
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
      .child(this.part(t, "Your answer", answer))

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

  attention(t: Theme, data: HubView, state: VibestState, groups: readonly ProjectGroup[]): Element[] {
    const requested = checking() ? null : takeHubItem()

    if (requested) this.selection.selected = askKey(requested)
    const sections = groupByProject(this.questions.rows(state, data, this.cx), groups)
    const items = sections.flatMap((section) => section.items)

    const chosen = this.selection.follow(
      items,
      (key) => this.questions.drafts.get(key)?.filled || filledIn(this.uis.get(key)),
    )

    if (!checking()) this.forgetUis(items)

    if (!chosen) return [this.quiet(t, "Nothing needs you right now.")]
    const group = projectFinder(groups)(chosen)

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
          "agent" in chosen
            ? agentDetail(
                t,
                group,
                chosen,
                this.questions.drafts.get(askKey(chosen)),
                this.selection.closed,
                this.questions.status(state, chosen.agent.session),
                this.cx,
                this.bodies,
              )
            : this.askDetail(t, state, group, chosen, this.selection.closed),
        ),
    ]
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
    const machine = environmentName(environmentPlace(state, automation.environmentId))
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
      triggerWithZone(automation),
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

  automation(t: Theme, data: HubView, state: VibestState, groups: readonly ProjectGroup[]): Element[] {
    if (data.automations.length === 0)
      return [this.quiet(t, "No automations yet. Agents create them with vibest automation.")]

    const now = Date.now()
    const projectOf = projectFinder(groups)
    const chosen = data.automations.find((item) => autoKey(item) === this.selectedAutomation) ?? null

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
              .flex_1()
              .min_w(0)
              .h_full()
              .overflow_y_scroll()
              .pb(PAGE_X)
              .child(this.autoDetail(t, state, projectOf(chosen!), chosen!)),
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
    const page = hubPage()

    if (page !== "attention") {
      this.selection.leave()
      this.questions.retry()
    }

    const copy = PAGE_COPY.get(page ?? "attention")!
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
