import { h_flex, TextView, v_flex } from "gpui-base"
import type { Element } from "gpui-kit"

import { actionPill } from "../../shared/card.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { INLINE_GAP } from "../../shared/tokens.ts"
import { codeBlocks, plainSource, writtenSource } from "./markdown-text.ts"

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

const view = (id: string, source: string): Element =>
  TextView.markdown(id, source)
    .raw_html(false)
    .selectable(true)
    .on_link_click((url, cx) => cx.open_url(url))

export const plain = (id: string, text: string): Element => view(id, plainSource(text))

export const written = (id: string, text: string): Element => view(id, writtenSource(text))

export const markdown = (t: Theme, shown: ShownBodies, item: string, id: string, text: string): Element => {
  const blocks = shown.blocks(item, id, text)

  if (blocks.length === 0) return view(id, text)

  return v_flex()
    .gap(INLINE_GAP)
    .child(view(id, text))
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
