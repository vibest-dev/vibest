import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element, type FocusHandle, svg } from "gpui-kit"

import { button } from "../../shared/controls.ts"
import { icon, INLINE_ICON } from "../../shared/icon-button.ts"
import { BODY, META, monoFont, TITLE } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CLEAR,
  CONTROL_INSET_X,
  INLINE_GAP,
  RADIUS,
  raisedSurface,
  SECTION_GAP,
} from "../../shared/tokens.ts"
import { UPGRADE_COMMAND, updateFailureText } from "../../shared/vibest-update.ts"

const DIALOG_INSET = 20
const DIALOG_GAP = 16
const BUTTON_HEIGHT = 32
const BUTTON_PAD_X = 14
const SPINNER_MS = 900

export interface UpdateDialogShown {
  readonly handle: FocusHandle
  readonly title: string
  readonly canWait: boolean
  readonly running: boolean
  readonly failure: string | null
  readonly copied: boolean
  readonly onUpdate: (cx: Context) => void
  readonly onLater: () => void
  readonly onCopy: (cx: Context) => void
}

const dialogButton = (
  t: Theme,
  id: string,
  label: string,
  primary: boolean,
  disabled: boolean,
  content: Element | string,
  onClick: (cx: Context) => void,
): Element =>
  button(id, label)
    .disabled(disabled)
    .h(BUTTON_HEIGHT)
    .px(BUTTON_PAD_X)
    .gap(INLINE_GAP)
    .items_center()
    .justify_center()
    .rounded(RADIUS)
    .flex_none()
    .text_size(BODY)
    .font_medium()
    .when(primary, (el) =>
      el
        .border(1)
        .border_color(CLEAR)
        .bg(t.solid)
        .text_color(t.solid_foreground)
        .when(disabled, (s) => s.opacity(0.64)),
    )
    .when(!primary, (el) =>
      el
        .border(1)
        .border_color(CLEAR)
        .bg(CLEAR)
        .text_color(t.foreground)
        .when(!disabled, (s) => s.hover((h) => h.bg(t.hover))),
    )
    .when(!disabled, (el) =>
      el.cursor_pointer().on_click((_e, cx) => {
        cx.stop_propagation()
        onClick(cx)
      }),
    )
    .child(content)

const copyButton = (t: Theme, copied: boolean, onCopy: (cx: Context) => void): Element =>
  button("update-copy-upgrade", "Copy command")
    .h(26)
    .px(CONTROL_INSET_X)
    .items_center()
    .justify_center()
    .rounded(RADIUS)
    .flex_none()
    .border(1)
    .border_color(t.border)
    .bg(t.background)
    .text_size(META)
    .text_color(t.foreground)
    .cursor_pointer()
    .hover((h) => h.bg(t.hover))
    .on_click((_e, cx) => {
      cx.stop_propagation()
      onCopy(cx)
    })
    .child(copied ? "Copied" : "Copy")

export const updateDialogView = (t: Theme, shown: UpdateDialogShown): Element => {
  const { handle, title, canWait, running, failure, copied, onUpdate, onLater, onCopy } = shown

  const updateLabel: Element | string = running
    ? h_flex()
        .items_center()
        .gap(INLINE_GAP)
        .child(svg(icon("refresh-cw")).size(INLINE_ICON).flex_none().text_color(t.solid_foreground).spin(SPINNER_MS))
        .child("Updating…")
    : "Update"

  return v_flex()
    .id("vibest-update-dialog")
    .track_focus(handle)
    .w_full()
    .p(DIALOG_INSET)
    .gap(DIALOG_GAP)
    .bg(t.popover)
    .text_size(BODY)
    .text_color(t.foreground)
    .on_key_down((e, cx) => {
      if (e.keystroke !== "enter" || running) return

      cx.stop_propagation()
      onUpdate(cx)
    })
    .child(
      v_flex()
        .w_full()
        .gap(SECTION_GAP)
        .child(
          div()
            .w_full()
            .min_w(0)
            .whitespace_normal()
            .text_size(TITLE)
            .font_semibold()
            .text_color(t.foreground)
            .child(title),
        )
        .when(failure !== null, (el) =>
          el
            .child(
              div()
                .id("update-failure")
                .w_full()
                .min_w(0)
                .whitespace_normal()
                .text_size(BODY)
                .text_color(t.muted)
                .child(updateFailureText(failure!)),
            )
            .child(
              h_flex()
                .w_full()
                .items_center()
                .gap(INLINE_GAP)
                .child(
                  raisedSurface(t, div().flex_1().min_w(0).px(CARD_INSET_X).py(6))
                    .font_family(monoFont())
                    .text_size(META)
                    .text_color(t.foreground)
                    .child(UPGRADE_COMMAND),
                )
                .child(copyButton(t, copied, onCopy)),
            ),
        ),
    )
    .child(
      h_flex()
        .w_full()
        .justify_end()
        .gap(INLINE_GAP)
        .when(canWait && !running, (el) =>
          el.child(dialogButton(t, "update-vibest-later", "Later", false, false, "Later", onLater)),
        )
        .child(
          dialogButton(t, "update-vibest", running ? "Updating…" : "Update", true, running, updateLabel, onUpdate),
        ),
    )
}
