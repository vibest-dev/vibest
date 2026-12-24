//! The pages that go over every project (herdr-app vibest-hub): Attention and Automation.

pub mod attention;
pub mod automation;
mod form;

use gpui_kit::component::text::TextView;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, Div, Entity, FontWeight, InteractiveElement, IntoElement, ParentElement,
    StatefulInteractiveElement, Styled, div,
};
use vibest_state::Watched;
use vibest_state::groups::ProjectGroup;
use vibest_state::panel_data::LOADING;
use vibest_state::watch::{List, is_reading, unread_lines};

use super::parts::{color, id, pane, raised, tile};
use super::shell::first_bar;
use crate::store::Store;
use crate::style::{BODY, CARD_INSET_X, INLINE_GAP, META, SECTION_GAP, TITLE, palette, scaled};
use crate::theme::Palette;

const PAGE_X: f32 = 16.;
const LIST_WIDTH: f32 = 320.;

/// The page's pane: its title level with the traffic lights, its one-line description, which machines could not say
/// their part of its list, then its body.
fn page(
    store: &Entity<Store>,
    title: &'static str,
    description: &'static str,
    list: &List,
    body: AnyElement,
    cx: &App,
) -> Div {
    let p = palette(cx);
    let unread = unread_lines(&store.read(cx).snapshot().state, list);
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
                .children(unread.into_iter().map(|line| note(line, p)))
                .child(body),
        )
}

/// What stands in place of a list without items. The page says which machines could not say theirs.
fn empty(state: &Watched, list: &List, nothing: &'static str, p: &Palette) -> AnyElement {
    let text = match (is_reading(state, list), unread_lines(state, list).is_empty()) {
        (true, _) => LOADING,
        (false, true) => nothing,
        (false, false) => "",
    };
    quiet(text, p)
}

fn quiet(text: &'static str, p: &Palette) -> AnyElement {
    div()
        .py(scaled(24.))
        .text_size(scaled(BODY))
        .text_color(color(p.dim))
        .child(text)
        .into_any_element()
}

/// A list beside the item chosen from it; the list has the whole page while none is.
fn list_and_detail(
    name: &str,
    list: impl IntoIterator<Item = AnyElement>,
    detail: Option<impl IntoElement>,
) -> AnyElement {
    let column = |part: &str| {
        v_flex()
            .id(id(format!("{name}-{part}")))
            .h_full()
            .overflow_y_scroll()
            .pb(scaled(PAGE_X))
    };
    let list = column("list").gap(scaled(SECTION_GAP)).children(list);
    h_flex()
        .flex_1()
        .min_h_0()
        .items_start()
        .gap(scaled(SECTION_GAP * 2.))
        .child(match detail {
            None => list.flex_1().min_w_0(),
            Some(_) => list.flex_none().w(scaled(LIST_WIDTH)),
        })
        .when_some(detail, |el, detail| {
            el.child(column("detail").flex_1().min_w_0().child(detail))
        })
        .into_any_element()
}

/// The surface of the chosen item.
fn sheet(p: &Palette) -> Div {
    raised(v_flex(), p)
        .flex_1()
        .min_w_0()
        .p(scaled(CARD_INSET_X * 2.))
        .gap(scaled(SECTION_GAP * 2.))
}

/// The first line of a sheet: the project of the item, and what else places it.
fn heading(store: &Store, group: Option<&ProjectGroup>, facts: &str, p: &Palette) -> Div {
    let project = group.map_or("Unknown project", |group| &group.label);
    h_flex()
        .gap(scaled(INLINE_GAP))
        .items_center()
        .text_size(scaled(META + 1.))
        .text_color(color(p.dim))
        .children(group.map(|group| tile(group, store, 22.)))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .child(format!("{project} · {facts}")),
        )
}

fn part(label: &'static str, body: impl IntoElement, p: &Palette) -> Div {
    v_flex()
        .gap(scaled(INLINE_GAP))
        .child(
            div()
                .text_size(scaled(META))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(color(p.dim))
                .child(label),
        )
        .child(body)
}

fn line(text: String, p: &Palette) -> Div {
    div()
        .text_size(scaled(BODY))
        .text_color(color(p.foreground))
        .child(text)
}

fn note(text: String, p: &Palette) -> Div {
    div().text_size(scaled(META)).text_color(color(p.dim)).child(text)
}

/// Markdown whose text can be selected.
fn prose(name: String, text: String, p: &Palette) -> Div {
    div()
        .text_size(scaled(BODY))
        .text_color(color(p.foreground))
        .child(TextView::markdown(id(name), text).selectable(true))
}

/// Markdown that scrolls past this height.
fn scrolled(name: String, text: String, height: f32, p: &Palette) -> AnyElement {
    div()
        .id(id(name.clone()))
        .max_h(scaled(height))
        .overflow_y_scroll()
        .child(prose(format!("{name}-text"), text, p))
        .into_any_element()
}
