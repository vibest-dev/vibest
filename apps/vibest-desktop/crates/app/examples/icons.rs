//! The icon sheet: every app and some projects' letters at 16, 20, 24, 32 and 64 points, alone and with a badge, on a
//! light and a dark ground; and below, in the window's own appearance, a tile that bounces when a click makes it wait
//! for the person.
//! `printf 'wait 1500\nscreenshot /tmp/icons.png\nquit\n' | GPUI_KIT_DRIVER=stdin cargo run --example icons --features driver`
//! With `-- 2` it is drawn as on a 2x screen, whatever the screen is.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    App, AppContext, Bounds, Context, InteractiveElement, IntoElement, ParentElement, Render,
    StatefulInteractiveElement, Styled, TitlebarOptions, Window, WindowBounds, WindowOptions, div, img, point, px,
    size,
};
use vibest_desktop::assets::AppAssets;
use vibest_desktop::icons::{Face, PLACEHOLDER, ROOM, ROWS, Tile, badge, picture, row_of};
use vibest_desktop::style::{self, META, color, hex, palette};
use vibest_desktop::theme::{DARK, LIGHT, Palette};
use vibest_state::mark::COLORS;

const COLUMN: f32 = 82.;
const SIZE: (f32, f32) = (23. * COLUMN + 24., 710.);
const LETTERS: [&str; 6] = ["AP", "SP", "MV", "TL", "WM", "IL"];

fn ground(dark: bool) -> &'static Palette {
    if dark { &DARK } else { &LIGHT }
}

fn icon(face: &Face, points: f32, dark: bool, badged: bool) -> impl IntoElement {
    let p = ground(dark);
    let face = face.clone();
    let picture =
        img(move |window: &mut Window, cx: &mut App| Some(Ok(picture(&face, points, window.scale_factor(), dark, cx))));
    div()
        .relative()
        .flex_none()
        .size(px(points))
        .child(
            picture
                .absolute()
                .top(px(-ROOM))
                .left(px(-ROOM))
                .size(px(points + 2. * ROOM)),
        )
        .when(badged, |el| el.child(badge(color(p.blocked), color(p.background))))
}

fn half(dark: bool) -> impl IntoElement {
    let p = ground(dark);
    let apps = ROWS.iter().chain([&PLACEHOLDER]);
    let apps = apps.map(|app| (app.name, Face::App(app)));
    let letters = LETTERS
        .iter()
        .zip(COLORS)
        .map(|(text, fill)| (*text, Face::Letters((*text).into(), hex(fill))));
    h_flex()
        .p(px(12.))
        .bg(color(p.background))
        .text_color(color(p.foreground))
        .children(apps.chain(letters).map(|(name, face)| {
            let pair = |points: f32| {
                h_flex()
                    .gap(px(12.))
                    .child(icon(&face, points, dark, false))
                    .child(icon(&face, points, dark, true))
            };
            v_flex()
                .w(px(COLUMN))
                .gap(px(10.))
                .child(name)
                .children([16., 20., 24., 32.].map(pair))
                .child(icon(&face, 64., dark, false))
                .child(icon(&face, 64., dark, true))
        }))
}

struct Sheet {
    waits: bool,
}

impl Render for Sheet {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let state = color(if self.waits { p.blocked } else { p.working });
        v_flex()
            .size_full()
            .text_size(px(META))
            .bg(color(p.background))
            .child(half(false))
            .child(half(true))
            .child(
                div()
                    .id("bounce")
                    .m(px(12.))
                    .size(px(32.))
                    .child(Tile {
                        app: row_of("claude"),
                        size: 32.,
                        badge: Some(state),
                        ring: color(p.background),
                    })
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.waits = !this.waits;
                        cx.notify();
                    }))
                    .test_support(),
            )
    }
}

fn main() {
    let scale: Option<f32> = std::env::args().nth(1).and_then(|arg| arg.parse().ok());
    gpui_kit::application().with_assets(AppAssets).run(move |cx| {
        gpui_kit::init(cx);
        let zoom = scale.unwrap_or(1.);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds::new(
                point(px(0.), px(0.)),
                size(px(SIZE.0 * zoom), px(SIZE.1 * zoom)),
            ))),
            // The system fits a resizable window to the screen.
            is_resizable: false,
            titlebar: Some(TitlebarOptions {
                appears_transparent: true,
                ..Default::default()
            }),
            ..Default::default()
        };
        cx.activate(true);
        gpui_kit::open_window(options, cx, move |window, cx| {
            style::apply(window, cx);
            cx.new(|cx| {
                if let Some(scale) = scale {
                    window.set_scale_factor(scale);
                    // The window goes back to its screen's scale when it moves.
                    cx.observe_window_bounds(window, move |_, window, _| window.set_scale_factor(scale))
                        .detach();
                }
                Sheet { waits: false }
            })
        })
        .detach();
        cx.on_window_closed(|cx, _| cx.quit()).detach();
    });
}
