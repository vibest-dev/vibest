import { Input, InputState, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, View } from "gpui-kit"
import { closeOverlay, notify, props, setShared } from "herdr"

import { dialogButton, dialogFooter } from "../../shared/dialog-footer.ts"
import { BODY, TITLE } from "../../shared/text-size.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { BUTTON_HEIGHT, CARD_RADIUS, DIALOG_HEADER_PAD_B, DIALOG_PAD, DIALOG_PANEL_PAD_T } from "../../shared/tokens.ts"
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
      .id("vibest-new-issue")
      .w_full()
      .min_h(0)
      .text_color(t.foreground)
      .child(
        div()
          .flex_none()
          .px(DIALOG_PAD)
          .pt(DIALOG_PAD)
          .pb(DIALOG_HEADER_PAD_B)
          .font_semibold()
          .text_size(TITLE)
          .child("New issue"),
      )
      .child(
        v_flex()
          .id("new-issue-body")
          .w_full()
          .min_h(0)
          .overflow_y_scroll()
          .px(DIALOG_PAD)
          .pt(DIALOG_PANEL_PAD_T)
          .pb(DIALOG_PAD)
          .child(
            Input.new(this.title)
              .accessibility_label("Title")
              .h(BUTTON_HEIGHT)
              .flex_none()
              .px(12)
              .rounded(CARD_RADIUS)
              .border(1)
              .border_color(t.input)
              .text_size(BODY),
          ),
      )
      .child(
        dialogFooter(t, {
          trailing: [
            dialogButton(t, "issue-cancel", "Cancel", "Cancel", false, false, () => this.dismiss()),
            dialogButton(
              t,
              "issue-create",
              "Create",
              "Create",
              true,
              this.creating || this.title.value().trim() === "",
              () => this.create(),
            ),
          ],
        }),
      )
  }
}
