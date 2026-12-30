import {
  ago,
  creatorOf,
  fenced,
  type HubAutomation,
  lastRunText,
  nextRun,
  outputOf,
  recipientOf,
  runCounts,
  sessionToOpen,
  STATUS_TEXT,
  targetSessionRef,
  targetText,
  triggerWithZone,
} from "@vibest/state/automations"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { SessionOrStart } from "@vibest/state/project-page"
import { environmentPlace, isDisconnected, type SessionRef, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, TextView, v_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"

import { actionPill, pageCard } from "../../shared/card.ts"
import { controlName, environmentName } from "../../shared/control-name.ts"
import { inlineIconButton } from "../../shared/icon-button.ts"
import { part } from "../../shared/part.ts"
import { openSessionOrStart } from "../../shared/session-ui.ts"
import { BODY, META, TITLE } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { INLINE_GAP, SECTION_GAP } from "../../shared/tokens.ts"
import type { AutomationStep } from "../../shared/vibest-source.ts"

const CODE_MAX = 420

export interface AutomationView {
  readonly automation: HubAutomation
  readonly group: ProjectGroup | null
  readonly tile: Element | null
  readonly busy: boolean
  nameOf(ref: SessionRef): string | null
  isArchived(ref: SessionRef): boolean
  step(step: AutomationStep, cx: Context): void
  remove(cx: Context): void
  close(cx: Context): void
}

const autoActions = (
  t: Theme,
  view: AutomationView,
  opens: SessionOrStart | null,
  disconnected: boolean,
  targetArchived: boolean,
): Element => {
  const { automation, group } = view
  const blocked = disconnected || view.busy
  const active = automation.status === "active"
  const paused = automation.status === "paused"
  const done = automation.status === "done"
  const showToggle = active || (paused && !targetArchived)
  const showRun = !done && !targetArchived
  const showRemove = done || paused || targetArchived

  const toggle: { label: string; step: AutomationStep } = paused
    ? { label: "Resume", step: "resume" }
    : { label: "Pause", step: "pause" }

  return h_flex()
    .flex_wrap()
    .gap(INLINE_GAP)
    .when(showToggle, (el) =>
      el.child(
        actionPill(
          t,
          `automation-toggle-${automation.automationId}`,
          controlName(toggle.label, automation.name),
          toggle.label,
          false,
          blocked,
          (cx) => view.step(toggle.step, cx),
        ),
      ),
    )
    .when(showRun, (el) =>
      el.child(
        actionPill(
          t,
          `automation-run-${automation.automationId}`,
          controlName("Run now", automation.name),
          "Run now",
          false,
          blocked,
          (cx) => view.step("run", cx),
        ),
      ),
    )
    .when(group !== null && opens !== null, (el) =>
      el.child(
        actionPill(
          t,
          `automation-open-${automation.automationId}`,
          controlName("Open session for", automation.name),
          "Open session",
          false,
          false,
          (cx) => openSessionOrStart(group!, opens!, cx),
        ),
      ),
    )
    .when(showRemove, (el) =>
      el.child(
        actionPill(
          t,
          `automation-remove-${automation.automationId}`,
          controlName("Remove", automation.name),
          "Remove",
          false,
          blocked,
          (cx) => view.remove(cx),
        ),
      ),
    )
}

export const autoDetail = (t: Theme, state: VibestState, view: AutomationView): Element => {
  const { automation, group, tile } = view
  const now = Date.now()
  const machine = environmentName(environmentPlace(state, automation.environmentId))
  const disconnected = isDisconnected(state, automation.environmentId)
  const status = disconnected ? "disconnected" : (STATUS_TEXT.get(automation.status) ?? automation.status)
  const id = automation.automationId
  const action = automation.action

  const creatorRef =
    automation.actor.type === "session"
      ? { environmentId: automation.environmentId, sessionId: automation.actor.sessionId }
      : null

  const creator = creatorOf(
    automation,
    group,
    (ref) => view.nameOf(ref),
    creatorRef !== null && view.isArchived(creatorRef),
  )

  const opens = sessionToOpen(automation, group, creator)
  const recipient = recipientOf(automation)

  const target = targetText(
    automation,
    recipient && view.nameOf(recipient),
    creator,
    recipient !== null && view.isArchived(recipient),
  )

  const targetRef = targetSessionRef(automation)
  const targetArchived = targetRef !== null && view.isArchived(targetRef)
  const output = outputOf(automation)

  const prose = (key: string, text: string): Element =>
    div().text_size(BODY).text_color(t.foreground).child(TextView.markdown(key, text).raw_html(false).selectable(true))

  const block = (key: string, text: string, language = ""): Element =>
    v_flex()
      .id(`${key}-scroll`)
      .max_h(CODE_MAX)
      .overflow_y_scroll()
      .child(prose(key, fenced(text, language)))

  const line = (text: string): Element => div().text_size(BODY).text_color(t.foreground).child(text)
  const note = (text: string): Element => div().whitespace_normal().text_size(META).text_color(t.muted).child(text)

  const when = [
    triggerWithZone(automation),
    automation.trigger.type === "cron" ? `Cron ${automation.trigger.cron}` : null,
    automation.status === "active" && !disconnected
      ? `${automation.retryAt === undefined ? "Next run" : "Next retry"} ${nextRun(automation, now)}`
      : null,
    automation.expiresAt === undefined ? null : `Ends ${new Date(automation.expiresAt).toLocaleString()}`,
  ].filter((part) => part !== null)

  const lastRun = lastRunText(automation, now)
  const hasCounts = automation.runCount > 0 || automation.failures > 0

  const whatItDoes =
    action.type === "prompt"
      ? part(t, "Prompt", prose(`automation-prompt-${id}`, action.prompt))
      : part(
          t,
          "Code",
          v_flex()
            .gap(INLINE_GAP)
            .when(action.codeFile !== undefined, (el) => el.child(note(action.codeFile!)))
            .child(block(`automation-code-${id}`, action.code, "js"))
            .when(action.codeArgs !== undefined, (el) =>
              el.child(
                part(t, "Arguments", block(`automation-args-${id}`, JSON.stringify(action.codeArgs, null, 2), "json")),
              ),
            ),
        )

  return pageCard(t, v_flex().flex_1().min_w(0))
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
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .child(`${group?.label ?? "Unknown project"} · ${machine} · ${status}`),
            )
            .child(inlineIconButton(t, "automation-close", "x", "Close details", (cx) => view.close(cx))),
        )
        .child(
          div()
            .text_size(TITLE)
            .font_semibold()
            .text_color(disconnected ? t.dim : t.foreground)
            .child(automation.name),
        )
        .child(autoActions(t, view, opens, disconnected, targetArchived)),
    )
    .child(part(t, "When", v_flex().gap(2).children(when.map(line))))
    .when(target !== null, (el) => el.child(part(t, "Where", line(target!))))
    .child(whatItDoes)
    .child(
      part(
        t,
        "Last run",
        v_flex()
          .gap(INLINE_GAP)
          .child(line(lastRun))
          .when(hasCounts, (el) => el.child(note(runCounts(automation))))
          .when(output !== null, (el) => el.child(block(`automation-output-${id}`, output!))),
      ),
    )
    .when(automation.state !== undefined, (el) =>
      el.child(
        part(t, "Saved state", block(`automation-state-${id}`, JSON.stringify(automation.state, null, 2), "json")),
      ),
    )
    .when(creator !== null && creator.opens === null, (el) =>
      el.child(part(t, "Created by", line(`${creator!.name} · can't be opened`))),
    )
    .child(note(`Created ${ago(automation.createdAt, now)}`))
}
