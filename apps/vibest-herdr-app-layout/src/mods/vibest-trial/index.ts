import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, View } from "gpui-kit"
import { closeOverlay, hc, openOverlay, pickFolder, props, run } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { BODY, META, TITLE } from "../../shared/text-size.ts"
import { themeColors } from "../../shared/theme-colors.ts"

interface TrialProps {
  readonly overlay?: string
  readonly bar?: boolean
}

type Way = "dialog" | "peek" | "window"

const ASK =
  'echo "Update would run here."; printf "Type a word and press Enter: "; read -r word; echo "Got $word"; sleep 2'

const given = (): TrialProps => props() ?? {}

export default class Trial extends View {
  folder = "none yet"
  terminal = "none yet"
  clicks = 0
  tall = false
  cx: AsyncContext

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.cx = cx
    this.folder = "none yet"
    this.terminal = "none yet"
    this.clicks = 0
    this.tall = false
  }

  choose(): void {
    this.cx.spawn(async (task) => {
      this.folder = "asking"
      task.notify()
      this.folder = await pickFolder({ prompt: "Choose" }).then(
        (folder) => folder ?? "canceled",
        (error: Error) => `failed: ${error.message}`,
      )
      task.notify()
    })
  }

  show(way: Way): void {
    this.cx.spawn(async (task) => {
      try {
        const started = await hc(["run", "--bg", "--rm", "--no-parent", "--no-notify", "--json", "--", "sh", "-c", ASK])

        if (started.code !== 0) throw new Error(started.stderr)

        const { address: terminal }: { readonly address: string } = JSON.parse(started.stdout)

        this.terminal = `${way} ${terminal}`

        if (way === "peek") run("terminal.peek", { terminal })
        else
          openOverlay({
            kind: way,
            ...(way === "dialog" && { modal: true }),
            width: 640,
            height: 360,
            layout: {
              type: "column",
              background: "background",
              children: [
                { type: "block", size: { px: 34 }, content: { mod: "vibest-trial", props: { bar: true } } },
                { type: "block", content: { terminal } },
              ],
            },
          })
      } catch (error) {
        this.terminal = `failed: ${error instanceof Error ? error.message : String(error)}`
      }

      task.notify()
    })
  }

  dismiss(): void {
    const { overlay } = given()

    if (overlay) closeOverlay(overlay)
  }

  render(): Element {
    const t = themeColors()

    const pill = (id: string, label: string, onClick: (cx: Context) => void) =>
      actionPill(t, id, label, label, false, false, onClick)

    if (given().bar)
      return h_flex()
        .size_full()
        .px(12)
        .items_center()
        .justify_between()
        .bg(t.background)
        .text_color(t.foreground)
        .text_size(BODY)
        .child("Terminal above the popup")
        .child(pill("trial-bar-close", "Close", () => this.dismiss()))

    return v_flex()
      .id("vibest-trial")
      .w_full()
      .p(20)
      .gap(8)
      .bg(t.popover)
      .text_color(t.foreground)
      .text_size(BODY)
      .child(div().text_size(TITLE).child("Trial of the first start"))
      .child(pill("trial-folder", "Choose folder", () => this.choose()))
      .child(div().text_size(META).child(`Folder: ${this.folder}`))
      .child(
        h_flex()
          .gap(8)
          .child(pill("trial-dialog", "Terminal A: dialog", () => this.show("dialog")))
          .child(pill("trial-peek", "Terminal B: peek", () => this.show("peek")))
          .child(pill("trial-window", "Terminal C: window", () => this.show("window"))),
      )
      .child(div().text_size(META).child(`Terminal: ${this.terminal}`))
      .child(
        h_flex()
          .gap(8)
          .child(
            pill("trial-count", `Clicked ${this.clicks}`, (cx) => {
              this.clicks += 1
              cx.notify()
            }),
          )
          .child(
            pill("trial-tall", "Taller or shorter", (cx) => {
              this.tall = !this.tall
              cx.notify()
            }),
          )
          .child(pill("trial-close", "Close", () => this.dismiss())),
      )
      .when(this.tall, (el) => el.child(div().h(200).rounded(8).bg(t.hover)))
  }
}
