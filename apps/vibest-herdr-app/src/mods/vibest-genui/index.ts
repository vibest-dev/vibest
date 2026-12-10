import { h_flex, TextView, Textarea, TextareaState, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, View } from "gpui-kit"
import { checking, closeOverlay, props } from "herdr"

import { SMALL, TEXT } from "../../shared/text-size.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_INSET_Y,
  CONTROL_INSET_X,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  RADIUS,
  SECTION_GAP,
} from "../../shared/tokens.ts"
import { a2ui, pill } from "./a2ui.ts"
import { open, type Opened } from "./engine.ts"
import { samples } from "./samples.ts"

const PAD = 16
const DRAFT_HEIGHT = 96

type Shown = "none" | "source" | "prompt"

export default class GenUi extends View {
  at: number
  opened: Opened | null
  draft: TextareaState
  sent: string[]
  shown: Shown

  init(_props: Record<string, never>, _cx: AsyncContext): void {
    this.sent = []
    this.shown = "none"
    this.opened = null
    this.draft = TextareaState.new({ placeholder: "Pick an exit above, or type your own reply…" })
    this.load(0)
  }

  load(at: number): void {
    this.opened?.mounted?.release()

    const { ui, errors } = samples[at]

    this.at = at
    this.draft.set_value("")
    this.opened =
      errors.length > 0
        ? { errors, mounted: null }
        : open(a2ui, `genui-${at}`, ui.source, {
            reply: (message) => {
              this.draft.set_value(message)
              this.draft.focus()
            },
          })
  }

  send(cx: Context): void {
    const message = this.draft.value().trim()

    if (message === "") return

    this.sent.unshift(message)
    this.draft.set_value("")
    cx.notify()
  }

  close(): void {
    this.opened?.mounted?.release()
    this.draft.release()
  }

  render(): Element {
    const t = themeColors()
    const sample = samples[this.at]
    const label = (text: string) => div().text_size(SMALL()).font_medium().text_color(t.muted).child(text)
    const note = (text: string) => div().text_size(SMALL()).text_color(t.blocked).child(text)

    const block = (id: string, language: string, text: string) =>
      div()
        .text_size(SMALL())
        .child(TextView.markdown(id, `\`\`\`${language}\n${text}\n\`\`\``).selectable(true))

    const show = (id: string, name: Shown, on: string) =>
      pill(t, id, on, this.shown === name ? "on" : "plain", (cx) => {
        this.shown = this.shown === name ? "none" : name
        cx.notify()
      })

    return v_flex()
      .id("genui")
      .size_full()
      .bg(t.surface)
      .text_color(t.foreground)
      .child(
        h_flex()
          .flex_none()
          .gap(INLINE_GAP)
          .px(PAD)
          .py(INLINE_GAP)
          .items_center()
          .flex_wrap()
          .border_b(1)
          .border_color(t.border)
          .children(
            samples.map((each, i) =>
              pill(t, `genui-tab-${i}`, each.name, i === this.at ? "on" : "plain", (cx) => {
                this.load(i)
                cx.notify()
              }),
            ),
          )
          .child(div().flex_1())
          .child(show("genui-source", "source", "Source"))
          .child(show("genui-prompt", "prompt", "Skill"))
          .when(!checking(), (el) =>
            el.child(pill(t, "genui-close", "Close", "plain", () => closeOverlay(props().overlay))),
          ),
      )
      .child(
        v_flex()
          .id("genui-body")
          .flex_1()
          .min_h(0)
          .p(PAD)
          .gap(PAD)
          .overflow_y_scrollbar()
          .child(
            v_flex()
              .gap(SECTION_GAP)
              .px(CARD_INSET_X)
              .py(CARD_INSET_X)
              .rounded(RADIUS)
              .border(1)
              .border_color(t.border)
              .bg(t.selected)
              .child(
                h_flex()
                  .gap(INLINE_GAP)
                  .items_center()
                  .child(div().flex_1().min_w(0).text_size(TEXT()).font_semibold().child(sample.summary))
                  .child(div().text_size(SMALL()).text_color(t.dim).child(sample.ui.engine)),
              )
              .when(this.opened?.mounted != null, (el) => el.child(this.opened.mounted.render(t)))
              .children((this.opened?.errors ?? []).map((error) => note(error))),
          )
          .child(
            v_flex()
              .gap(INLINE_GAP_TIGHT)
              .child(label("Reply to the agent (edit before sending)"))
              .child(
                div()
                  .h(DRAFT_HEIGHT)
                  .px(CONTROL_INSET_X)
                  .py(CARD_INSET_Y)
                  .rounded(RADIUS)
                  .border(1)
                  .border_color(t.input)
                  .bg(t.background)
                  .text_size(TEXT())
                  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                  .child(Textarea.new(this.draft).size_full()),
              )
              .child(
                h_flex()
                  .gap(INLINE_GAP)
                  .child(pill(t, "genui-send", "Send", "primary", (cx) => this.send(cx))),
              ),
          )
          .when(this.sent.length > 0, (el) =>
            el.child(
              v_flex()
                .gap(INLINE_GAP_TIGHT)
                .child(label("What the agent received (newest first)"))
                .children(
                  this.sent.map((message, i) =>
                    div()
                      .px(CARD_INSET_X)
                      .py(CARD_INSET_Y)
                      .rounded(RADIUS)
                      .bg(t.hover)
                      .child(block(`genui-sent-${this.sent.length - i}`, "", message)),
                  ),
                ),
            ),
          )
          .when(this.shown === "source", (el) =>
            el.child(
              v_flex()
                .gap(INLINE_GAP_TIGHT)
                .child(label(`What the agent wrote: A2UI Express, ${sample.express.length} chars`))
                .child(block(`genui-express-${this.at}`, "", sample.express))
                .child(label(`What this client received: A2UI JSON, ${sample.ui.source.length} chars`))
                .child(block(`genui-source-${this.at}`, "json", sample.ui.source)),
            ),
          )
          .when(this.shown === "prompt", (el) =>
            el.child(
              v_flex()
                .gap(INLINE_GAP_TIGHT)
                .child(label(`The skill the agent reads before writing a card: ${a2ui.prompt().length} chars`))
                .child(block(`genui-prompt-${sample.ui.engine}`, "", a2ui.prompt())),
            ),
          ),
      )
  }
}
