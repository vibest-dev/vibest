import { CONTENT_LIMIT, type ContentHit } from "@vibest/state/content-search"
import { h_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"

import { iconPlace } from "../../shared/card.ts"
import { ROW_X } from "../../shared/metrics.ts"
import { BODY, META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { RADIUS, INLINE_GAP } from "../../shared/tokens.ts"
import { fileTile, TILE_SM } from "../../shared/tool-tile.ts"
import { TREE_ROW_H } from "./rows.ts"
import type { ContentSearch } from "./search.ts"

export type SearchRow =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "path"; readonly path: string }
  | { readonly kind: "hit"; readonly hit: ContentHit; readonly at: number }

export const searchKey = (row: SearchRow): string => (row.kind === "hit" ? `hit-${row.at}` : `${row.kind}-${row.path}`)

export interface Found {
  readonly above: string
  readonly rows: SearchRow[]
  readonly below?: readonly string[]
}

export const takesMark = (row: SearchRow): boolean => row.kind !== "path"

export const hitRows = (search: ContentSearch): Found => {
  const { found, failed } = search

  if (failed !== "") return { above: failed, rows: [] }

  if (found === null) return { above: "Searching files…", rows: [] }

  const { hits, more } = found
  const rows: SearchRow[] = []

  hits.forEach((hit, at) => {
    if (hit.path !== hits[at - 1]?.path) rows.push({ kind: "path", path: hit.path })

    rows.push({ kind: "hit", hit, at })
  })

  if (more)
    return {
      above: hits.length === CONTENT_LIMIT ? `First ${CONTENT_LIMIT} matches` : "Some matches aren’t shown",
      rows,
    }

  return { above: hits.length === 0 ? "No matching lines" : "", rows }
}

export const pathRow = (path: string): Element =>
  h_flex()
    .id(`files-hits-${path}`)
    .h(TREE_ROW_H)
    .flex_none()
    .px(ROW_X)
    .gap(INLINE_GAP)
    .items_center()
    .child(iconPlace(fileTile(path, TILE_SM)))
    .child(div().flex_1().min_w(0).truncate().text_ellipsis_start().child(path))

export const hitRow = (t: Theme, { path, line, before, match, after }: ContentHit, at: number): Element =>
  h_flex()
    .id(`files-hit-${at}`)
    .accessibility_label(`${path}:${line} ${before}${match}${after}`)
    .h(TREE_ROW_H)
    .flex_none()
    .px(ROW_X)
    .items_center()
    .rounded(RADIUS)
    .cursor_pointer()
    .text_size(BODY)
    .tooltip(before + match + after)
    .child(div().flex_none().mr(8).text_size(META).text_color(t.muted).child(String(line)))
    .child(div().min_w(0).truncate().text_ellipsis_start().child(before))
    .child(div().flex_none().font_semibold().bg(t.selection).child(match))
    .child(div().flex_1().min_w(0).truncate().child(after))
