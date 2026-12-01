import { type Color, svg, type Element } from "gpui-kit"

export const spinner = (color: Color | undefined, size: number): Element =>
  svg("mods/workspace-chrome/spinner.svg")
    .size(size)
    .flex_none()
    .when(color !== undefined, (el) => el.text_color(color!))
