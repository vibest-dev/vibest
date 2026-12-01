import { type Color, div, type Element } from "gpui-kit"

import { SMALL } from "./text-size.ts"

export const workingText = (color: Color | undefined): Element =>
  div()
    .flex_none()
    .text_size(SMALL())
    .when(color !== undefined, (el) => el.text_color(color!))
    .child("Working")
