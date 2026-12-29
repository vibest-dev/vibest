import type { Color } from "gpui-kit"

import dark from "../themes/vibest-dark.json"
import light from "../themes/vibest-light.json"

export const chosenColor = (background: Color, selected: Color, isLight: boolean): Color => {
  if (selected.toLowerCase() !== background.toLowerCase()) return selected

  return `#${(isLight ? light : dark).colors.selected.slice(1)}`
}
