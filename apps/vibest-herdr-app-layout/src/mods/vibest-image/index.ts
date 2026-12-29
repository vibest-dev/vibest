import { type Canvas, FIT, fitIn, panTo, zoomBy, type Zoomed } from "@vibest/state/zoom"
import { h_flex, v_flex } from "gpui-base"
import {
  type AsyncContext,
  type Context,
  div,
  type Element,
  image,
  type MouseButtonEvent,
  type MouseMoveEvent,
  type PinchEvent,
  type Point,
  type ScrollWheelEvent,
  type Size,
  View,
} from "gpui-kit"
import { closeOverlay, props, settings } from "herdr"

import { button } from "../../shared/controls.ts"
import { iconButton } from "../../shared/icon-button.ts"
import { BODY } from "../../shared/text-size.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { RADIUS_SMALL } from "../../shared/tokens.ts"

interface ImageProps {
  readonly overlay?: string
  readonly image?: string
  readonly title?: string
}

interface Drag {
  readonly from: Point
  readonly view: Zoomed
}

const STEP = 1.5
const DOUBLE_CLICK = 2.5
const WHEEL = 0.005
const TOOLBAR_H = 44

const given = (): ImageProps => props() ?? {}

const scaled = ({ x, y }: Point): Point => {
  const scale = Number(settings().zoom ?? 1)

  return { x: x / scale, y: y / scale }
}

const EMPTY: Size = { width: 0, height: 0 }

export default class ImageView extends View {
  view: Zoomed = FIT
  box: Size = EMPTY
  natural: Size = EMPTY
  drag: Drag | null = null

  init(_props: Record<string, never>, _cx: AsyncContext): void {
    this.view = FIT
    this.box = EMPTY
    this.natural = EMPTY
    this.drag = null
  }

  canvas(): Canvas {
    return fitIn(this.box, this.natural)
  }

  show(view: Zoomed, cx: Context): void {
    this.view = view
    cx.notify()
  }

  zoom(factor: number, cx: Context, at?: Point): void {
    this.show(zoomBy(this.view, factor, this.canvas(), at ? scaled(at) : undefined), cx)
  }

  resize(size: Size, cx: Context): void {
    const { x, y } = scaled({ x: size.width, y: size.height })

    this.box = { width: x, height: y }
    this.show(panTo(this.view, this.view.x, this.view.y, this.canvas()), cx)
  }

  measured(natural: Size, cx: Context): void {
    this.natural = natural
    this.show(panTo(this.view, this.view.x, this.view.y, this.canvas()), cx)
  }

  wheel(e: ScrollWheelEvent, cx: Context): void {
    const delta = scaled(e.delta)

    if (e.modifiers.platform || e.modifiers.control) return this.zoom(Math.exp(delta.y * WHEEL), cx, e.local_position)

    this.show(panTo(this.view, this.view.x + delta.x, this.view.y + delta.y, this.canvas()), cx)
  }

  press(e: MouseButtonEvent, cx: Context): void {
    if (e.click_count === 2) {
      this.drag = null

      if (this.view.zoom > 1) return this.show(FIT, cx)

      return this.zoom(DOUBLE_CLICK, cx, e.local_position)
    }

    this.drag = { from: scaled(e.position), view: this.view }
  }

  move(e: MouseMoveEvent, cx: Context): void {
    if (this.drag === null) return

    if (e.pressed_button !== "left") {
      this.drag = null

      return
    }

    const { from, view } = this.drag
    const to = scaled(e.position)

    this.show(panTo(view, view.x + to.x - from.x, view.y + to.y - from.y, this.canvas()), cx)
  }

  toolbar(title: string, overlay: string | undefined): Element {
    const t = themeColors()

    return h_flex()
      .h(TOOLBAR_H)
      .w_full()
      .flex_none()
      .px(12)
      .gap(4)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(BODY).text_color(t.foreground).child(title))
      .child(iconButton(t, "image-zoom-out", "minus", "Zoom out", (cx) => this.zoom(1 / STEP, cx)))
      .child(
        button("image-fit", "Fit the window")
          .w(60)
          .flex_none()
          .justify_center()
          .rounded(RADIUS_SMALL)
          .text_size(BODY)
          .font_medium()
          .text_color(t.muted)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.show(FIT, cx))
          .child(`${Math.round(this.view.zoom * 100)}%`),
      )
      .child(iconButton(t, "image-zoom-in", "plus", "Zoom in", (cx) => this.zoom(STEP, cx)))
      .child(
        iconButton(t, "image-close", "x", "Close", () => {
          if (overlay) closeOverlay(overlay)
        }),
      )
  }

  render(): Element {
    const { overlay, image: path, title = "" } = given()
    const { zoom, x, y } = this.view
    const { fitted } = this.canvas()
    const width = fitted.width * zoom
    const height = fitted.height * zoom

    return v_flex()
      .size_full()
      .bg(themeColors().background)
      .child(this.toolbar(title, overlay))
      .child(
        div()
          .id("image-canvas")
          .relative()
          .flex_1()
          .min_h(0)
          .w_full()
          .overflow_hidden()
          .when(zoom > 1, (el) => el.cursor_grab())
          .on_size_change((size, cx) => this.resize(size, cx))
          .on_scroll_wheel((e, cx) => this.wheel(e, cx))
          .on_pinch((e: PinchEvent, cx) => this.zoom(1 + e.delta, cx, e.local_position))
          .on_mouse_down("left", (e, cx) => this.press(e, cx))
          .on_window_mouse_move((e, cx) => this.move(e, cx))
          .when(Boolean(path) && width > 0, (el) =>
            el
              .child(
                div()
                  .id("image-natural-size")
                  .absolute()
                  .invisible()
                  .on_size_change((size, cx) => this.measured(size, cx))
                  .child(image(path ?? "")),
              )
              .child(
                image(path ?? "")
                  .absolute()
                  .left((this.box.width - width) / 2 + x)
                  .top((this.box.height - height) / 2 + y)
                  .w(width)
                  .h(height),
              ),
          ),
      )
  }
}
