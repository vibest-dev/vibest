import { type Color, div, type Element, svg } from "gpui-kit"

const TURN_MS = 1000
const FRAME_MS = 16
const TICKS = ["\u200b", "\u200b\u200b"]

export const spinner = (color: Color | undefined, size: number): Element =>
  div()
    .relative()
    .size(size)
    .flex_none()
    .when(color !== undefined, (el) => el.text_color(color!))
    .child(svg("mods/workspace-chrome/spinner.svg").size(size).spin(TURN_MS))
    .child(div().absolute().size(0).overflow_hidden().frames(TICKS, FRAME_MS))
