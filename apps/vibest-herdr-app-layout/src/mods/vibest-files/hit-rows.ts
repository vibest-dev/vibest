import { CONTENT_LIMIT, type ContentHit } from "@vibest/state/content-search"
import { h_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"

import { button, readable } from "../../shared/controls.ts"
import { fileGlyph } from "../../shared/file-badge.ts"
import { ROW_X, ROW_Y } from "../../shared/metrics.ts"
import { META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { RADIUS } from "../../shared/tokens.ts"
import { TREE_ROW_H } from "./rows.ts"
import type { ContentSearch } from "./search.ts"

export const hitRows = (
  t: Theme,
  search: ContentSearch,
  open: (hit: ContentHit, cx: Context, keep: boolean) => void,
): Element[] => {
  const { found, failed } = search

  const note = (text: string) =>
    readable("files-search-note", text).px(ROW_X).py(ROW_Y).text_size(META).text_color(t.dim)

  if (failed !== "") return [note(failed)]

  if (found === null) return [note("Searching files…")]

  const { hits, more } = found
  const rows: Element[] = []

  if (more)
    rows.push(note(hits.length === CONTENT_LIMIT ? `First ${CONTENT_LIMIT} matches` : "Some matches aren’t shown"))
  else if (hits.length === 0) rows.push(note("No matching lines"))

  hits.forEach((hit, at) => {
    const { path, line, before, match, after } = hit

    if (path !== hits[at - 1]?.path)
      rows.push(
        h_flex()
          .id(`files-hits-${path}`)
          .h(TREE_ROW_H)
          .flex_none()
          .px(ROW_X)
          .gap(6)
          .items_center()
          .child(fileGlyph(t, path))
          .child(div().flex_1().min_w(0).truncate().text_ellipsis_start().child(path)),
      )

    rows.push(
      button(`files-hit-${at}`, `${path}:${line} ${before}${match}${after}`)
        .h(TREE_ROW_H)
        .flex_none()
        .px(ROW_X)
        .items_center()
        .rounded(RADIUS)
        .cursor_pointer()
        .text_size(META)
        .tooltip(before + match + after)
        .hover((s) => s.bg(t.hover))
        .on_click((event, cx) => open(hit, cx, event.click_count === 2))
        .child(div().flex_none().mr(8).text_color(t.muted).child(String(line)))
        .child(div().min_w(0).truncate().text_ellipsis_start().child(before))
        .child(div().flex_none().font_semibold().bg(t.selection).child(match))
        .child(div().flex_1().min_w(0).truncate().child(after)),
    )
  })

  return rows
}
