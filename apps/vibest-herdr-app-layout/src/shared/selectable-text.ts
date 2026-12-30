import { h_flex, TextView, type TextViewElement, v_flex } from "gpui-base"
import type { Context, Element } from "gpui-kit"

import { actionPill } from "./card.ts"
import { codeBlocks, plainSource } from "./markdown-text.ts"
import type { Theme } from "./theme-colors.ts"
import { INLINE_GAP } from "./tokens.ts"

interface Body {
  readonly text: string
  readonly blocks: readonly string[]
}

export class ShownBodies {
  readonly bodies = new Map<string, Body>()
  item = ""
  copied: string | null = null

  blocks(item: string, id: string, text: string): readonly string[] {
    if (this.item !== item) {
      this.item = item
      this.copied = null
      this.bodies.clear()
    }

    const known = this.bodies.get(id)

    if (known?.text === text) return known.blocks

    const blocks = codeBlocks(text)
    this.bodies.set(id, { text, blocks })

    return blocks
  }
}

const view = (id: string, source: string, onLinkClick?: (url: string, cx: Context) => void): TextViewElement =>
  TextView.markdown(id, source)
    .raw_html(false)
    .selectable(true)
    .on_link_click((url, cx) => {
      if (onLinkClick) onLinkClick(url, cx)
      else cx.open_url(url)
    })

export const plain = (id: string, text: string): TextViewElement => view(id, plainSource(text))

export const markdown = (
  t: Theme,
  shown: ShownBodies,
  item: string,
  id: string,
  text: string,
  onLinkClick?: (url: string, cx: Context) => void,
): Element => {
  const blocks = shown.blocks(item, id, text)

  if (blocks.length === 0) return view(id, text, onLinkClick)

  return v_flex()
    .gap(INLINE_GAP)
    .child(view(id, text, onLinkClick))
    .child(
      h_flex()
        .flex_wrap()
        .gap(INLINE_GAP)
        .children(
          blocks.map((code, i) => {
            const name = blocks.length === 1 ? "Copy code" : `Copy code ${i + 1}`

            return actionPill(
              t,
              `${id}-copy-${i}`,
              name,
              shown.copied === code ? "✓ Copied" : name,
              false,
              false,
              (cx) => {
                cx.write_to_clipboard(code)
                shown.copied = code
                cx.notify()
              },
            )
          }),
        ),
    )
}
