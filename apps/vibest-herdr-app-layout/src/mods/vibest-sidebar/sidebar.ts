import type { ProjectGroup } from "@vibest/state/project-groups"
import type { SidebarRows } from "@vibest/state/sidebar-rows"
import { type ScrollHandle, v_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"
import { spaces } from "herdr"

import { openProject, selectSpace, viewMode } from "../../shared/session-ui.ts"
import { SIDEBAR_GAP } from "../../shared/sidebar-row.ts"
import { switchProjects, takeProjectSwitch } from "../../shared/switcher-signal.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { switchChoice } from "../../shared/view-state-slots.ts"
import { sidebarRevealIndex } from "./sidebar-reveal.ts"
import type { SpaceList } from "./spaces.js"

const BOTTOM = 16
const HUB_TOP = 8
const LIST_TOP = 8
const PINNED_TOP = 13
const PINNED_MAX = "45%"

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

export interface Reveal {
  readonly key: string | null
  readonly pinned: boolean
  readonly index: number
}

export const listReveal = ({ pinned, projects }: SidebarRows, linkCount: number, spaceActiveAt: number): Reveal => {
  const rows = [...pinned, ...projects]
  const active = rows.findIndex((row) => row.active)
  const inPinned = active >= 0 && active < pinned.length
  const space = viewMode() === "space" ? spaceActiveAt : -1

  return {
    key: active >= 0 ? `${inPinned}:${rows[active]!.key}` : space < 0 ? null : `space:${space}`,
    pinned: inPinned,
    index: inPinned ? 1 + active : sidebarRevealIndex(projects.length, linkCount, active - pinned.length, space),
  }
}

export interface SidebarScroll {
  readonly pinned: ScrollHandle
  readonly lists: ScrollHandle
}

export const revealed = (scroll: SidebarScroll, shownKey: string | null, reveal: Reveal): string | null => {
  if (reveal.key !== shownKey && reveal.index >= 0)
    (reveal.pinned ? scroll.pinned : scroll.lists).scroll_to_item(reveal.index)

  return reveal.key
}

export class SidebarView {
  constructor(readonly t: Theme) {}

  render(
    hubRows: readonly Element[],
    list: { readonly pinned: readonly Element[]; readonly projects: readonly Element[] },
    spaceList: SpaceList,
    scroll: SidebarScroll,
    onResize: (height: number, cx: Context) => void,
    watchCtrl: (held: boolean, cx: Context) => void,
    hover: (on: boolean) => void,
  ): Element {
    const t = this.t

    const lists = v_flex()
      .id("sidebar-lists")
      .flex_1()
      .min_h(0)
      .gap(SIDEBAR_GAP)
      .pt(LIST_TOP)
      .overflow_y_scroll()
      .track_scroll(scroll.lists)
      .on_size_change((size, cx) => onResize(size.height, cx))
      .on_mouse_up("left", (_e, cx) => spaceList.clearPress(cx))
      .on_window_mouse_move((e, cx) => watchCtrl(e.modifiers.control, cx))
      .children(list.projects)
      .child(spaceList.header)
      .children(spaceList.items)
      .child(div().flex_none().h(BOTTOM))

    return v_flex()
      .id("sidebar")
      .on_hover(hover)
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .gap(SIDEBAR_GAP)
      .child(v_flex().flex_none().pt(HUB_TOP).gap(SIDEBAR_GAP).children(hubRows))
      .when(list.pinned.length > 0, (el) =>
        el.child(
          v_flex()
            .id("sidebar-pinned")
            .flex_none()
            .max_h(PINNED_MAX)
            .mt(PINNED_TOP)
            .gap(SIDEBAR_GAP)
            .overflow_y_scroll()
            .track_scroll(scroll.pinned)
            .children(list.pinned),
        ),
      )
      .child(lists)
  }
}
