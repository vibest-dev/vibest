import { h_flex, Input, InputState, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, View } from "gpui-kit"
import { closeOverlay, notify, props, setShared } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { BODY, SECTION } from "../../shared/text-size.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { CONTROL_INSET_X, HEADING_HEIGHT, INLINE_GAP, PANEL_INSET, RADIUS } from "../../shared/tokens.ts"
import { createIssue } from "../../shared/vibest-source.ts"
import { SIGNAL } from "../../shared/view-state-slots.ts"

interface NewIssueProps {
  readonly overlay?: string
  readonly projectId?: string
  readonly environmentId?: string
}

const given = (): NewIssueProps => props() ?? {}

export default class NewIssue extends View {
  title: InputState
  creating: boolean
  cx: AsyncContext

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.cx = cx
    this.title = InputState.new({ placeholder: "Title" })
    this.creating = false
    this.title.on("submit", () => this.create())
    this.title.on("change", (_, changed) => changed.notify())
    this.title.focus()
  }

  close(): void {
    this.title.release()
  }

  dismiss(): void {
    const { overlay } = given()

    if (overlay) closeOverlay(overlay)
  }

  create(): void {
    const title = this.title.value().trim()
    const { projectId, environmentId } = given()

    if (!title || this.creating || projectId === undefined || environmentId === undefined) return
    this.creating = true
    this.cx.spawn(async (task) => {
      const issue = await createIssue(projectId, environmentId, title).catch((): null => null)

      this.creating = false

      if (!issue) notify({ title: "Couldn't create the issue", level: "error" })
      else {
        setShared(SIGNAL.panelIssue, issue.issueId)
        this.dismiss()
      }

      task.notify()
    })
  }

  render(_cx: Context): Element {
    const t = themeColors()

    return v_flex()
      .size_full()
      .p(PANEL_INSET)
      .gap(INLINE_GAP)
      .bg(t.background)
      .text_color(t.foreground)
      .child(div().font_semibold().text_size(SECTION).child("New issue"))
      .child(
        h_flex()
          .h(HEADING_HEIGHT)
          .flex_none()
          .px(CONTROL_INSET_X)
          .items_center()
          .rounded(RADIUS)
          .border(1)
          .border_color(t.input)
          .child(Input.new(this.title).accessibility_label("Title").flex_1().min_w(0).h_full().text_size(BODY)),
      )
      .child(
        h_flex()
          .justify_end()
          .gap(INLINE_GAP)
          .child(actionPill(t, "issue-cancel", "Cancel", "Cancel", false, false, () => this.dismiss()))
          .child(
            actionPill(t, "issue-create", "Create", "Create", true, this.title.value().trim() === "", () =>
              this.create(),
            ),
          ),
      )
  }
}
