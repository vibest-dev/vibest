import { TextView, v_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"

import { iconButton } from "../../shared/icon-button.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { escaped, markdownParts } from "./markdown-parts.ts"

const KEEP_GAP_BELOW = "\n\n[vibest-code-gap]: #"
const COPY_INSET = 4
const HEADING_GAP = 16

interface Pointer {
  over: string | null
  copied: string | null
}

const pointer: Pointer = { over: null, copied: null }

const view = (id: string, source: string) =>
  TextView.markdown(id, source)
    .raw_html(false)
    .selectable(true)
    .on_link_click((url, cx) => cx.open_url(url))

export const plain = (id: string, text: string): Element => view(id, escaped(text))

export const markdown = (t: Theme, id: string, text: string): Element => {
  const parts = markdownParts(text)

  if (!parts.some(({ code }) => code !== null)) return view(id, text)

  return v_flex().children(
    parts.map(({ source, code }, i) => {
      const key = `${id}-${i}`
      const drawn = view(key, i + 1 < parts.length ? source + KEEP_GAP_BELOW : source)

      if (code === null) return i > 0 && /^\s*#{1,6} /.test(source) ? div().pt(HEADING_GAP).child(drawn) : drawn

      const copied = pointer.copied === key

      return div()
        .id(`${key}-code`)
        .relative()
        .on_hover((hovered, cx) => {
          if (!hovered && pointer.over !== key) return
          pointer.over = hovered ? key : null
          pointer.copied = null
          cx.notify()
        })
        .child(drawn)
        .when(pointer.over === key, (el) =>
          el.child(
            iconButton(
              t,
              `${key}-copy`,
              copied ? "check" : "mods/vibest-hub/copy.svg",
              copied ? "Copied" : "Copy code",
              (cx) => {
                cx.write_to_clipboard(code)
                pointer.copied = key
                cx.notify()
              },
            )
              .absolute()
              .top(COPY_INSET)
              .right(COPY_INSET)
              .bg(t.background),
          ),
        )
    }),
  )
}
