import type { Color } from "gpui-kit"

export const chosenColor = (background: Color, selected: Color, light: boolean): Color => {
  if (selected.toLowerCase() !== background.toLowerCase()) return selected

  return light ? "#0000000f" : "#ffffff14"
}
