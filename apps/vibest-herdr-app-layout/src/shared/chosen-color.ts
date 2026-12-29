import type { Color } from "gpui-kit"

export const chosenColor = (background: Color, selected: Color, isLight: boolean): Color => {
  if (selected.toLowerCase() !== background.toLowerCase()) return selected

  return isLight ? "#0000000f" : "#ffffff14"
}
