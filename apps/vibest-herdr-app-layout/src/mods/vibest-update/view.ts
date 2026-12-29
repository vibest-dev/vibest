import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element, type FocusHandle, svg } from "gpui-kit"

import { actionPill } from "../../shared/card.ts"
import { icon, INLINE_ICON } from "../../shared/icon-button.ts"
import { BODY, META, monoFont, TITLE } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CARD_INSET_X, CLEAR, INLINE_GAP, raisedSurface, SECTION_GAP } from "../../shared/tokens.ts"
import { UPGRADE_COMMAND } from "../../shared/vibest-shell.ts"
import { updateFailureText } from "../../shared/vibest-update.ts"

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
  name: string,
  primary: boolean,
  disabled: boolean,
  content: Element | string,
  onClick: (cx: Context) => void,
): Element =>
  actionPill(t, id, name, content, primary, disabled, (cx) => {
    cx.stop_propagation()
    onClick(cx)
  })
    .h(BUTTON_HEIGHT)
    .px(BUTTON_PAD_X)
    .gap(INLINE_GAP)
    .border_color(CLEAR)
    .text_size(BODY)
    .font_medium()
    .when(primary, (el) =>
      el
        .bg(t.solid)
        .text_color(t.solid_foreground)
        .when(disabled, (s) => s.opacity(0.64)),
    )
    .when(!primary, (el) => el.bg(CLEAR))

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
                .child(
                  actionPill(
                    t,
                    "update-copy-upgrade",
                    "Copy command",
                    copied ? "Copied" : "Copy",
                    false,
                    false,
                    (cx) => {
                      cx.stop_propagation()
                      onCopy(cx)
                    },
                  ),
                ),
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
