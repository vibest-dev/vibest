//! The pages that go over every project (herdr-app vibest-hub): Attention and Automation.

pub mod attention;
pub mod automation;
mod form;

use gpui_kit::component::v_flex;
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{AnyElement, App, Div, Entity, FontWeight, IntoElement, ParentElement, Styled, div};

use super::parts::{color, pane};
use super::shell::first_bar;
use crate::store::Store;
use crate::style::{BODY, INLINE_GAP, SECTION_GAP, TITLE, palette, scaled};
use crate::theme::Palette;

const PAGE_X: f32 = 16.;

/// The page's pane: its title level with the traffic lights, its one-line description, then its body.
fn page(store: &Entity<Store>, title: &'static str, description: &'static str, body: AnyElement, cx: &App) -> Div {
    let p = palette(cx);
    pane(cx)
        .flex_1()
        .child(
            first_bar(store, cx)
                .when(store.read(cx).sidebar_open(), |bar| bar.pl(scaled(PAGE_X)))
                .gap(scaled(INLINE_GAP * 2.))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_size(scaled(TITLE))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(color(p.foreground))
                        .child(title),
                ),
        )
        .child(
            v_flex()
                .flex_1()
                .min_h_0()
                .px(scaled(PAGE_X))
                .pt(scaled(2.))
                .gap(scaled(SECTION_GAP * 2.))
                .child(
                    div()
                        .flex_none()
                        .text_size(scaled(BODY))
                        .text_color(color(p.dim))
                        .child(description),
                )
                .child(body),
        )
}

fn quiet(text: &'static str, p: &Palette) -> AnyElement {
    div()
        .py(scaled(24.))
        .text_size(scaled(BODY))
        .text_color(color(p.dim))
        .child(text)
        .into_any_element()
}
