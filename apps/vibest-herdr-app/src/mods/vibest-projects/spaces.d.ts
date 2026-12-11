import type { AsyncContext, Context, Element } from "gpui-kit"

export interface SpaceList {
  readonly header: Element
  readonly items: readonly Element[]
  readonly activeAt: number
  clearPress(cx: Context): void
}

export default class Spaces {
  init(props: undefined, cx: AsyncContext): void
  render(): SpaceList
}
