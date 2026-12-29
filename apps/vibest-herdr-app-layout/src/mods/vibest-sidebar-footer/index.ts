import { LAYOUT_TOO_OLD } from "@vibest/state/vibest-model"
import { h_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, View } from "gpui-kit"
import { appHome, exec, readTextFile, run, updates, writeTextFile } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { HIT_BOX, iconButton } from "../../shared/icon-button.ts"
import { LAYOUT_VERSION } from "../../shared/layout-version.ts"
import { SIDEBAR_TILE } from "../../shared/mark-tile.ts"
import { EDGE } from "../../shared/metrics.ts"
import { SIDEBAR_GAP, SIDEBAR_INSET, SIDEBAR_PAD } from "../../shared/sidebar-row.ts"
import { BODY } from "../../shared/text-size.ts"
import { themeColors } from "../../shared/theme-colors.ts"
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
        div()
          .id("mods-update-error")
          .flex_1()
          .min_w(0)
          .truncate()
          .text_right()
          .text_size(BODY)
          .text_color(t.blocked)
          .when(shown && step === "failed", (el) => el.tooltip(error).child(error)),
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
