//! Every kind of floating surface over text and over colour, and a sidebar over the desktop: the app itself has only
//! tooltips so far. With the driver, the buttons' centres are at x = 700 in a window of 1200x640:
//! `GPUI_KIT_DRIVER=stdin GPUI_KIT_DRIVER_SIZE=1200x640 cargo run --example glass --features driver`
//! With `-- plain` the page is white on the left and black on the right of x = 700, to look at a surface's edge. With
//! `-- popover` the popover is open from the start, to measure an idle window without the driver, which has a cost of
//! its own.

use gpui_kit::component::button::Button;
use gpui_kit::component::menu::{DropdownMenu as _, PopupMenuItem};
use gpui_kit::component::notification::Notification;
use gpui_kit::component::popover::Popover;
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::component::{WindowExt as _, h_flex, v_flex};
use gpui_kit::{
    AppContext, Context, InteractiveElement, IntoElement, ParentElement, Render, StatefulInteractiveElement, Styled,
    TitlebarOptions, Window, WindowOptions, black, blue, div, green, px, red, white, yellow,
};
use vibest_desktop::assets::AppAssets;
use vibest_desktop::glass;
use vibest_desktop::style::{self, color, palette};

const TEXT: &str = "Sessions keep running while you read this line of text behind the glass. ";

struct Gallery {
    plain: bool,
    popover: bool,
}

impl Render for Gallery {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let stripes = [red(), yellow(), green(), blue(), white(), black()];
        let half = || v_flex().w_1_2().h_full().overflow_hidden();
        let backdrop = h_flex().size_full().children(match self.plain {
            true => [half().bg(white()), half().bg(black())],
            false => [
                half().child(TEXT.repeat(60)),
                half().children(stripes.map(|fill| div().flex_1().bg(fill).child(TEXT))),
            ],
        });
        let button = |id: &'static str| Button::new(id).label(id).w(px(240.));
        let surfaces = v_flex()
            .absolute()
            .top(px(40.))
            .left_1_2()
            .ml(px(-120.))
            .gap(px(28.))
            .child(button("menu").h(px(32.)).dropdown_menu(|menu, _, _| {
                menu.label("Session")
                    .item(PopupMenuItem::new("Open"))
                    .item(PopupMenuItem::new("Rename"))
                    .separator()
                    .item(PopupMenuItem::new("Archive"))
            }))
            .child(
                Popover::new("popover")
                    .default_open(self.popover)
                    .trigger(button("popover").h(px(32.)))
                    .content(|_, _, cx| {
                        v_flex()
                            .w(px(320.))
                            .gap(px(8.))
                            .child("A popover")
                            .child(div().text_color(color(palette(cx).muted)).child(TEXT))
                    }),
            )
            .child(
                div()
                    .id("tooltip")
                    .w(px(240.))
                    .h(px(32.))
                    .bg(color(p.background))
                    .child("tooltip (hover)")
                    .tooltip(|window, cx| Tooltip::new("A tooltip over text and over colour").build(window, cx)),
            )
            .child(button("notification").h(px(32.)).on_click(|_, window, cx| {
                let note = Notification::info(TEXT).title("A notification").autohide(false);
                window.push_notification(note, cx);
            }))
            .child(button("dialog").h(px(32.)).on_click(|_, window, cx| {
                window.open_dialog(cx, |dialog, _, cx| {
                    glass::surface(dialog.title("A dialog").child(TEXT.repeat(3)), cx)
                });
            }));
        h_flex()
            .size_full()
            .bg(glass::chrome(cx))
            .text_color(color(p.foreground))
            .child(
                v_flex()
                    .w(px(200.))
                    .h_full()
                    .p(px(16.))
                    // Room for the traffic lights.
                    .pt(px(48.))
                    .gap(px(8.))
                    .child("Sidebar")
                    .child(div().text_color(color(p.muted)).child("Muted text on the sidebar")),
            )
            .child(
                div()
                    .relative()
                    .flex_1()
                    .min_w_0()
                    .h_full()
                    .bg(color(p.background))
                    .child(backdrop)
                    .child(surfaces),
            )
    }
}

fn main() {
    let has = |name: &str| std::env::args().any(|arg| arg == name);
    let (plain, popover) = (has("plain"), has("popover"));
    gpui_kit::application().with_assets(AppAssets).run(move |cx| {
        gpui_kit::init(cx);
        // The app's title bar is transparent too: the window's own is always in the system's light or dark.
        let options = WindowOptions {
            titlebar: Some(TitlebarOptions {
                appears_transparent: true,
                ..Default::default()
            }),
            ..Default::default()
        };
        cx.activate(true);
        gpui_kit::open_window(options, cx, move |window, cx| {
            style::apply(window, cx);
            cx.new(|_| Gallery { plain, popover })
        })
        .detach();
        cx.on_window_closed(|cx, _| cx.quit()).detach();
    });
}
