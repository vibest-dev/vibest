import { connectionLine, type ConnectionLine, machineLinkRows } from "@vibest/state/machine-links"
import { LAYOUT_TOO_OLD } from "@vibest/state/vibest-model"
import { h_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, View } from "gpui-kit"
import { appHome, checking, exec, readTextFile, run, updates, writeTextFile } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { openEnvironmentMenu } from "../../shared/context-menu.ts"
import { button, oneLine } from "../../shared/controls.ts"
import { firstStartNow, inTheMiddle } from "../../shared/first-start-now.ts"
import { noteLeadsToPage, pageSaysNote } from "../../shared/first-start.ts"
import { HIT_BOX, iconButton } from "../../shared/icon-button.ts"
import { LAYOUT_VERSION } from "../../shared/layout-version.ts"
import { SIDEBAR_TILE } from "../../shared/mark-tile.ts"
import { EDGE } from "../../shared/metrics.ts"
import { askStartVibest } from "../../shared/session-ui.ts"
import { SIDEBAR_GAP, SIDEBAR_INSET, SIDEBAR_PAD } from "../../shared/sidebar-row.ts"
import { BODY, META } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { SharedVibestState } from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import { type ModsUpdate, updateMods, updateOffer } from "./update-mods.ts"

const MODS_BUTTON = new Map<ModsUpdate["step"], string>([
  ["idle", "Update layout"],
  ["running", "Updating layout…"],
  ["done", "Layout updated"],
  ["failed", "Update layout"],
])

export default class SidebarFooter extends View {
  feed: SharedVibestState
  modsUpdate: ModsUpdate
  cx: AsyncContext

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.feed = new SharedVibestState()
    this.modsUpdate = { step: "idle", error: "" }
    this.cx = cx
  }

  updateMods(cx: Context): void {
    this.modsUpdate = { step: "running", error: "" }
    cx.notify()
    this.cx.spawn(async (task) => {
      this.modsUpdate = await updateMods({ exec, readTextFile, writeTextFile, appHome }, viewState.vibestdVersion.get())
      task.notify()
    })
  }

  connection(t: Theme): Element | null {
    const state = this.feed.state

    const connected = state.note === ""
    const start = connected || checking() ? null : firstStartNow(state, inTheMiddle())
    const note = start && pageSaysNote(start) ? "" : state.note
    const environments = connected && !checking() ? state.environments : []

    const line: ConnectionLine | null = note
      ? { before: "", name: note, after: "", needsPerson: false }
      : connectionLine(environments)

    if (line === null) return null

    const whole = `${line.before}${line.name}${line.after}`

    const press = () => {
      if (start !== null && noteLeadsToPage(start)) return askStartVibest()

      if (!openEnvironmentMenu(machineLinkRows(environments))) run("app.settings", { section: "machines" })
    }

    const words = (text: string) => div().flex_none().child(text.trim())

    return button("connection", whole)
      .flex_1()
      .min_w(0)
      .items_center()
      .text_size(META)
      .text_color(line.needsPerson ? t.foreground : t.muted)
      .cursor_pointer()
      .tooltip(whole)
      .on_click(press)
      .when(line.before !== "", (el) => el.child(words(line.before).mr(3)))
      .child(oneLine(line.name))
      .child(words(line.after).when(line.after.startsWith(" "), (el) => el.ml(3)))
  }

  render(): Element {
    const t = themeColors()
    const { step, error } = this.modsUpdate
    const refused = this.feed.state.note === LAYOUT_TOO_OLD
    const { shown, versions } = updateOffer(refused, LAYOUT_VERSION, viewState.vibestdVersion.get())

    const edge = SIDEBAR_INSET + SIDEBAR_PAD - (HIT_BOX - SIDEBAR_TILE) / 2

    return h_flex()
      .size_full()
      .bg(t.chrome)
      .px(edge)
      .pt(SIDEBAR_GAP)
      .pb(EDGE + edge)
      .gap(8)
      .items_center()
      .child(
        div()
          .relative()
          .flex_none()
          .child(iconButton(t, "settings", "settings", "Settings", () => run("app.settings")))
          .when(Boolean(updates().app.ready), (el) =>
            el.child(div().absolute().top(2).right(2).size(8).rounded_full().bg(t.accent)),
          ),
      )
      .child(
        shown && step === "failed"
          ? div()
              .id("mods-update-error")
              .flex_1()
              .min_w(0)
              .truncate()
              .text_right()
              .text_size(BODY)
              .text_color(t.blocked)
              .tooltip(error)
              .child(error)
          : (this.connection(t) ?? div().flex_1()),
      )
      .when(shown, (el) =>
        el.child(
          actionPill(
            t,
            "update-mods",
            MODS_BUTTON.get("idle")!,
            MODS_BUTTON.get(step)!,
            true,
            step === "running" || step === "done",
            (cx) => this.updateMods(cx),
          ).when(versions !== null, (pill) => pill.tooltip(versions!)),
        ),
      )
  }
}
