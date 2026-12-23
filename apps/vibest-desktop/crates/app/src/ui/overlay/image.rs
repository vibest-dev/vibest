//! An image over the whole window: zoomed with the buttons, the wheel, a pinch or a double-click, and moved by dragging.

use std::sync::Arc;

use gpui_kit::base::{ElementExt as _, TestSupportExt as _};
use gpui_kit::component::dialog::DialogEntrance;
use gpui_kit::component::{WindowExt as _, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    App, AppContext as _, Bounds, Context, Image, InteractiveElement as _, IntoElement, MouseButton, MouseDownEvent,
    MouseMoveEvent, ParentElement as _, PinchEvent, Pixels, Render, ScrollEvent, SharedString,
    StatefulInteractiveElement as _, Styled as _, Window, div, img, px,
};
use vibest_state::zoom::{Canvas, FIT, Point, Size, Zoomed, fit_in};

use crate::glass;
use crate::style::{BODY, META, RADIUS_SMALL, color, palette, scaled};
use crate::ui::parts::{icon_button, tip};

/// How much of the window stays around it.
const MARGIN: Pixels = px(24.);
const BORDERS: Pixels = px(2.);
/// What a click on a button does.
const STEP: f32 = 1.5;
const DOUBLE_CLICK: f32 = 2.5;
/// For one pixel of the wheel.
const WHEEL: f32 = 0.005;

struct Drag {
    from: gpui_kit::Point<Pixels>,
    view: Zoomed,
}

pub struct ImageWindow {
    image: Arc<Image>,
    title: SharedString,
    view: Zoomed,
    /// Where the image is drawn.
    bounds: Bounds<Pixels>,
    /// The size of the image itself.
    natural: Size,
    drag: Option<Drag>,
}

/// Shows the image until it is closed.
pub fn open(image: Arc<Image>, title: impl Into<SharedString>, window: &mut Window, cx: &mut App) {
    let shown = cx.new(|_| ImageWindow::new(image, title));
    window.open_dialog(cx, move |dialog, window, cx| {
        let room = window.viewport_size();
        glass::surface(dialog, cx)
            .entrance(DialogEntrance::FadeSlide)
            .w(room.width - MARGIN * 2.)
            .margin_top(MARGIN)
            .close_button(false)
            .p_0()
            .child(div().h(room.height - MARGIN * 2. - BORDERS).child(shown.clone()))
    });
}

impl ImageWindow {
    fn new(image: Arc<Image>, title: impl Into<SharedString>) -> ImageWindow {
        ImageWindow {
            image,
            title: title.into(),
            view: FIT,
            bounds: Bounds::default(),
            natural: Size { width: 0., height: 0. },
            drag: None,
        }
    }

    fn canvas(&self) -> Canvas {
        let size = self.bounds.size;
        let window = Size {
            width: size.width.into(),
            height: size.height.into(),
        };
        fit_in(window, self.natural)
    }

    /// A place in the window as a place on the canvas.
    fn local(&self, position: gpui_kit::Point<Pixels>) -> Point {
        let at = position - self.bounds.origin;
        Point {
            x: at.x.into(),
            y: at.y.into(),
        }
    }

    fn show(&mut self, view: Zoomed, cx: &mut Context<Self>) {
        self.view = view;
        cx.notify();
    }

    fn zoom(&mut self, factor: f32, at: Option<Point>, cx: &mut Context<Self>) {
        self.show(self.view.zoom_by(factor, self.canvas(), at), cx);
    }

    fn move_by(&mut self, from: Zoomed, x: Pixels, y: Pixels, cx: &mut Context<Self>) {
        let to = Point {
            x: from.x + f32::from(x),
            y: from.y + f32::from(y),
        };
        self.show(from.pan_to(to, self.canvas()), cx);
    }

    fn placed(&mut self, bounds: Bounds<Pixels>, cx: &mut Context<Self>) {
        if self.bounds != bounds {
            self.bounds = bounds;
            self.move_by(self.view, px(0.), px(0.), cx);
        }
    }

    fn wheel(&mut self, event: &ScrollEvent, window: &mut Window, cx: &mut Context<Self>) {
        let delta = event.delta.pixel_delta(window.line_height());
        if event.modifiers.platform || event.modifiers.control {
            let factor = (f32::from(delta.y) * WHEEL).exp();
            self.zoom(factor, Some(self.local(event.position)), cx);
        } else {
            self.move_by(self.view, delta.x, delta.y, cx);
        }
    }

    fn press(&mut self, event: &MouseDownEvent, cx: &mut Context<Self>) {
        if event.click_count != 2 {
            self.drag = Some(Drag {
                from: event.position,
                view: self.view,
            });
        } else if self.view.zoom > 1. {
            self.show(FIT, cx);
        } else {
            self.zoom(DOUBLE_CLICK, Some(self.local(event.position)), cx);
        }
    }

    fn drag(&mut self, event: &MouseMoveEvent, cx: &mut Context<Self>) {
        match &self.drag {
            Some(drag) if event.dragging() => {
                let by = event.position - drag.from;
                self.move_by(drag.view, by.x, by.y, cx);
            }
            _ => self.drag = None,
        }
    }

    fn toolbar(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let (hover, foreground) = (color(p.hover), color(p.foreground));
        let zoom = format!("{}%", (self.view.zoom * 100.).round());
        let percent = div()
            .id("image-fit")
            .aria_label(zoom.clone())
            .w(scaled(52.))
            .flex()
            .flex_none()
            .justify_center()
            .rounded(scaled(RADIUS_SMALL))
            .text_size(scaled(META))
            .text_color(color(p.muted))
            .cursor_pointer()
            .hover(move |button| button.bg(hover).text_color(foreground))
            .on_click(cx.listener(|this, _, _, cx| this.show(FIT, cx)))
            .child(zoom);
        h_flex()
            .h(scaled(44.))
            .w_full()
            .flex_none()
            .px(scaled(12.))
            .gap(scaled(4.))
            .border_b_1()
            .border_color(color(p.border))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_size(scaled(BODY))
                    .child(self.title.clone()),
            )
            .child(
                icon_button("image-zoom-out", "minus", "Zoom out", false, cx)
                    .on_click(cx.listener(|this, _, _, cx| this.zoom(1. / STEP, None, cx)))
                    .test_support(),
            )
            .child(tip(percent, "Fit the window").test_support())
            .child(
                icon_button("image-zoom-in", "plus", "Zoom in", false, cx)
                    .on_click(cx.listener(|this, _, _, cx| this.zoom(STEP, None, cx)))
                    .test_support(),
            )
            .child(
                icon_button("image-close", "x", "Close", false, cx)
                    .on_click(|_, window, cx| window.close_dialog(cx))
                    .test_support(),
            )
    }
}

impl Render for ImageWindow {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if let Some(drawn) = self.image.clone().use_render_image(window, cx) {
            let size = drawn.size(0);
            self.natural = Size {
                width: size.width.0 as f32,
                height: size.height.0 as f32,
            };
        }
        let Zoomed { zoom, x, y } = self.view;
        let Canvas { window: room, fitted } = self.canvas();
        let (width, height) = (fitted.width * zoom, fitted.height * zoom);
        let this = cx.entity();
        v_flex().size_full().child(self.toolbar(cx)).child(
            div()
                .id("image-canvas")
                .relative()
                .flex_1()
                .min_h_0()
                .w_full()
                .overflow_hidden()
                .when(zoom > 1., |canvas| canvas.cursor_grab())
                .on_prepaint(move |bounds, _, cx| this.update(cx, |this, cx| this.placed(bounds, cx)))
                .on_scroll(cx.listener(|this, event, window, cx| this.wheel(event, window, cx)))
                .on_pinch(cx.listener(|this, event: &PinchEvent, _, cx| {
                    this.zoom(1. + event.delta, Some(this.local(event.position)), cx);
                }))
                .on_mouse_down(
                    MouseButton::Left,
                    cx.listener(|this, event, _, cx| this.press(event, cx)),
                )
                .on_mouse_move(cx.listener(|this, event, _, cx| this.drag(event, cx)))
                .child(
                    img(self.image.clone())
                        .absolute()
                        .left(px((room.width - width) / 2. + x))
                        .top(px((room.height - height) / 2. + y))
                        .w(px(width))
                        .h(px(height)),
                ),
        )
    }
}
