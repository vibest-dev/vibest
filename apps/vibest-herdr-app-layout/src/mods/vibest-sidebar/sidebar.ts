import type { ProjectGroup } from "@vibest/state/project-groups"
import { type ScrollHandle, v_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"
import { spaces } from "herdr"

import { openProject, selectSpace, viewMode } from "../../shared/session-ui.ts"
import { sidebarPart } from "../../shared/sidebar-toggle.ts"
import { switchProjects, takeProjectSwitch } from "../../shared/switcher-signal.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { switchChoice } from "../../shared/view-state-slots.ts"
import { sidebarRevealIndex } from "./sidebar-reveal.ts"
import type { SpaceList } from "./spaces.js"

const BOTTOM = 16
const HUB_TOP = 8

export const sidebarCommand = (name: string): boolean => {
  if (name === "switch") {
    switchProjects(1)

    return true
  }

  if (name === "switch-back") {
    switchProjects(-1)

    return true
  }

  return false
}

export const followSwitch = (groups: readonly ProjectGroup[], cx: Context): void => {
  const key = takeProjectSwitch()

  if (key === null) return

  const choice = switchChoice(
    key,
    groups.map((g) => g.key),
    spaces().map((s) => s.id),
  )

  if (choice === "project") {
    const group = groups.find((g) => g.key === key)

    if (group) openProject(group, cx)

    return
  }

  if (choice === "space") selectSpace(key)
}

export const listRevealIndex = (
  projectCount: number,
  linkCount: number,
  projectIndex: number,
  spaceActiveAt: number,
): number => sidebarRevealIndex(projectCount, linkCount, projectIndex, viewMode() === "space" ? spaceActiveAt : -1)

export const revealed = (scroll: ScrollHandle, revealedAt: number, revealIndex: number): number => {
  if (revealIndex === revealedAt) return revealedAt

  if (revealIndex >= 0) scroll.scroll_to_item(revealIndex)

  return revealIndex
}

export class SidebarView {
  constructor(readonly t: Theme) {}

  render(
    hubRows: readonly Element[],
    header: Element,
    projectRows: readonly Element[],
    links: readonly Element[],
    spaceList: SpaceList,
    scroll: ScrollHandle,
    onResize: (height: number, cx: Context) => void,
    watchCtrl: (held: boolean, cx: Context) => void,
  ): Element {
    const t = this.t

    const lists = v_flex()
      .id("sidebar-lists")
      .flex_1()
      .min_h(0)
      .gap(4)
      .overflow_y_scroll()
      .track_scroll(scroll)
      .on_size_change((size, cx) => onResize(size.height, cx))
      .on_mouse_up("left", (_e, cx) => spaceList.clearPress(cx))
      .on_window_mouse_move((e, cx) => watchCtrl(e.modifiers.control, cx))
      .child(header)
      .children(projectRows)
      .children(links)
      .child(spaceList.header)
      .children(spaceList.items)
      .child(div().flex_none().h(BOTTOM))

    return sidebarPart(t, v_flex().size_full().min_h(0))
      .gap(4)
      .child(v_flex().flex_none().pt(HUB_TOP).gap(4).children(hubRows))
      .child(lists)
  }
}
