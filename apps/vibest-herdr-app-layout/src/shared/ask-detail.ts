import { hasForm, layout } from "@vibest/a2ui/surface"
import { ago } from "@vibest/state/automations"
import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { SessionOrStart } from "@vibest/state/project-page"
import { lastActiveProjectTab } from "@vibest/state/project-tabs"
import { cannotWatch, environmentPlace, isDisconnected, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"

import { scrolledDetail } from "./agent-questions.ts"
import { drawnUi, type ShownUi } from "./attention-card.ts"
import { askKey, asksForm, showAttentionIssue } from "./attention-selection.ts"
import { actionPill } from "./card.ts"
import { controlName, environmentName } from "./control-name.ts"
import { button } from "./controls.ts"
import { harnessVisual } from "./harness-visual.ts"
import { iconButton } from "./icon-button.ts"
import type { Inputs } from "./inputs.ts"
import { showPanelIssue } from "./panel-tabs.ts"
import { part } from "./part.ts"
import { readProjectTabs } from "./project-tabs-store.ts"
import { markdown, plain, type ShownBodies } from "./selectable-text.ts"
import { openSessionOrStart, openTop, showProjectHome } from "./session-ui.ts"
import type { AskContext, AskIssue } from "./shared-asks.ts"
import { BODY, META, TITLE } from "./text-size.ts"
import { destructiveColor, type Theme } from "./theme-colors.ts"
import { CARD_INSET_X, INLINE_GAP, raisedSurface, SECTION_GAP } from "./tokens.ts"

export interface AskDetailView {
  readonly group: ProjectGroup | null
  readonly tile: Element | null
  readonly item: VibestAttention
  readonly closed: boolean
  readonly issue: AskIssue | null | "loading"
  readonly context: AskContext | null
  readonly target: SessionOrStart | null
  readonly shown: ShownUi | null | undefined
  readonly sending: boolean
  readonly isBeside: boolean
  readonly bodies: ShownBodies
  readonly inputs: Inputs
  retry(cx: Context): void
  send(message: string, cx: Context): void
}

const askerPart = (
  t: Theme,
  item: VibestAttention,
  context: AskContext | null,
  open: Element | null,
  withForm: boolean,
  prose: (id: string, text: string) => Element,
): Element | null => {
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

export const dismissOrResolveButton = (t: Theme, item: VibestAttention, onPress: (cx: Context) => void): Element => {
  const dismiss = asksForm(item)
  const verb = dismiss ? "Dismiss" : "Resolve"

  return iconButton(
    t,
    `attention-resolve-${item.attentionId}`,
    dismiss ? "x" : "check",
    controlName(verb, item.summary),
    onPress,
  ).tooltip(verb)
}

export const askDetail = (t: Theme, state: VibestState, view: AskDetailView): Element => {
  const { group, tile, item, closed, issue, context, target, shown, sending, isBeside } = view
  const machine = environmentName(environmentPlace(state, item.environmentId))
  const disconnected = isDisconnected(state, item.environmentId)

  const issueLine =
    issue === null || issue === "loading"
      ? null
      : `I-${issue.number} · ${issue.title} · ${issue.status.replaceAll("_", " ")}`

  const key = askKey(item)
  const tree = shown?.state === "drawn" ? layout(shown.surface, shown.data) : null
  const withForm = hasForm(shown?.state ?? null, tree)

  const away = disconnected
    ? `${cannotWatch(state.note) ? state.note : `${machine} is disconnected`}. Answer when it is back.`
    : null

  const prose = (id: string, text: string): Element =>
    div()
      .text_size(BODY)
      .text_color(t.foreground)
      .child(markdown(t, view.bodies, item.attentionId, id, text))

  const open =
    group === null || !target?.session || isBeside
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

  const asker = askerPart(t, item, context, open, withForm, prose)

  const parts =
    shown?.state === "drawn" && tree
      ? drawnUi(t, item, shown, tree, {
          sending,
          closed,
          away: !closed && disconnected,
          bodies: view.bodies,
          inputs: view.inputs,
          answer: (message, cx) => view.send(message, cx),
        })
      : null

  const answer = parts
    ? parts.body
    : away === null && shown?.state === "failed"
      ? h_flex()
          .gap(INLINE_GAP)
          .items_center()
          .child(
            div()
              .flex_1()
              .min_w(0)
              .text_size(BODY)
              .text_color(destructiveColor(t))
              .child(plain("attention-failed-" + key, "Couldn't load the form: " + shown.why)),
          )
          .child(actionPill(t, "attention-retry", "Try again", "Try again", false, false, (cx) => view.retry(cx)))
      : away === null && shown?.state === "loading"
        ? div().text_size(BODY).text_color(t.muted).child("Loading the form…")
        : h_flex()
            .gap(INLINE_GAP)
            .items_center()
            .child(
              div()
                .flex_1()
                .text_size(BODY)
                .text_color(t.muted)
                .child(
                  away ??
                    (item.sessionId === null
                      ? "No session asked this, so there is no one to answer. Resolve it when it is done."
                      : "No form for this one. Answer in the session, in your own words."),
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
            .text_color(t.muted)
            .when(tile !== null, (el) => el.child(tile!))
            .child(`${group?.label ?? "Unknown project"} · ${machine} · ${ago(item.updatedAt, Date.now())}`),
        )
        .child(
          div()
            .text_size(TITLE)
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
        div().flex_none().text_size(BODY).text_color(t.blocked).child("Closed elsewhere. Your answer was not sent."),
      ),
    )
    .when(!closed && parts !== null && away !== null, (el) =>
      el.child(div().flex_none().text_size(BODY).text_color(t.blocked).child(away!)),
    )
    .when(!!parts?.dock, (el) => el.child(v_flex().flex_none().child(parts.dock)))
}

export const askInlineBody = (t: Theme, state: VibestState, view: AskDetailView): Element => {
  const { group, item, closed, context, target, shown, sending, isBeside } = view
  const machine = environmentName(environmentPlace(state, item.environmentId))
  const disconnected = isDisconnected(state, item.environmentId)
  const key = askKey(item)
  const tree = shown?.state === "drawn" ? layout(shown.surface, shown.data) : null
  const withForm = hasForm(shown?.state ?? null, tree)

  const away = disconnected
    ? `${cannotWatch(state.note) ? state.note : `${machine} is disconnected`}. Answer when it is back.`
    : null

  const taskProse =
    !withForm && context?.task
      ? part(
          t,
          "Working on",
          div()
            .text_size(BODY)
            .text_color(t.foreground)
            .child(markdown(t, view.bodies, item.attentionId, `attention-task-${item.attentionId}`, context.task)),
        )
      : null

  const parts =
    shown?.state === "drawn" && tree
      ? drawnUi(t, item, shown, tree, {
          sending,
          closed,
          away: !closed && disconnected,
          bodies: view.bodies,
          inputs: view.inputs,
          answer: (message, cx) => view.send(message, cx),
        })
      : null

  const openSession =
    group === null || !target?.session || isBeside || parts !== null
      ? null
      : actionPill(
          t,
          `attention-answer-open-${item.attentionId}`,
          controlName("Open session for", item.summary),
          "Open session",
          false,
          false,
          (cx) => openSessionOrStart(group, target, cx),
        )

  const fallback =
    away === null && shown?.state === "failed"
      ? h_flex()
          .gap(INLINE_GAP)
          .items_center()
          .child(
            div()
              .flex_1()
              .min_w(0)
              .text_size(BODY)
              .text_color(destructiveColor(t))
              .child(plain("attention-failed-" + key, "Couldn't load the form: " + shown.why)),
          )
          .child(actionPill(t, "attention-retry", "Try again", "Try again", false, false, (cx) => view.retry(cx)))
      : away === null && shown?.state === "loading"
        ? div().text_size(BODY).text_color(t.muted).child("Loading the form…")
        : h_flex()
            .flex_wrap()
            .gap(INLINE_GAP)
            .items_center()
            .justify_between()
            .child(
              div()
                .flex_1()
                .min_w(0)
                .whitespace_normal()
                .text_size(BODY)
                .text_color(t.muted)
                .child(
                  away ??
                    (item.sessionId === null
                      ? "No session asked this, so there is no one to answer. Resolve it when it is done."
                      : "No form for this one. Answer in the session, in your own words."),
                ),
            )
            .when(openSession !== null, (el) => el.child(openSession!))

  return v_flex()
    .w_full()
    .gap(12)
    .when(taskProse !== null, (el) => el.child(taskProse!))
    .child(parts ? parts.body : fallback)
    .when(closed, (el) =>
      el.child(
        div().flex_none().text_size(BODY).text_color(t.blocked).child("Closed elsewhere. Your answer was not sent."),
      ),
    )
    .when(!closed && parts !== null && away !== null, (el) =>
      el.child(div().flex_none().text_size(BODY).text_color(t.blocked).child(away!)),
    )
    .when(!!parts?.dock, (el) => el.child(v_flex().flex_none().child(parts.dock)))
}
