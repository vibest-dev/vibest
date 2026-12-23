//! The projects in the sidebar, each an app-icon tile with its status word and a card with more beside it.

use std::time::Duration;

use gpui_kit::base::{HoverCard, TestSupportExt as _};
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::{
    Anchor, AnyElement, App, Div, Entity, InteractiveElement, IntoElement, ParentElement, Stateful,
    StatefulInteractiveElement, Styled, div,
};
use vibest_state::groups::ProjectGroup;
use vibest_state::project_card;

use super::{row, title};
use crate::glass;
use crate::live::now;
use crate::model::ago;
use crate::store::{Page, Store};
use crate::style::{META, RADIUS, palette, scaled};
use crate::ui::parts::{color, group_status, id, machine_icon, status_word, tile};

const TILE: f32 = 22.;
const CARD_WIDTH: f32 = 280.;
const CARD_DELAY: Duration = Duration::from_millis(500);

/// What the card beside a project says: its machines and folders, its agents, and when one was last active.
fn project_card(store: &Store, group: &ProjectGroup, cx: &App) -> Stateful<Div> {
    let p = palette(cx);
    let state = &store.snapshot().state;
    let card = project_card::project_card(group, &std::env::var("HOME").unwrap_or_default());
    let active = card.last_active.map(|at| format!("Active {}", ago(at as i64, now())));
    let places = group.members.iter().zip(card.places).map(|(member, place)| {
        h_flex()
            .gap(scaled(8.))
            .text_size(scaled(META))
            .child(machine_icon(state, &member.place.environment_id).text_color(color(p.dim)))
            .child(div().flex_none().text_color(color(p.foreground)).child(place.machine))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(color(p.dim))
                    .child(place.folder),
            )
    });
    glass::surface(v_flex(), cx)
        .id(id(format!("project-card-{}", group.key)))
        .w(scaled(CARD_WIDTH))
        .p(scaled(10.))
        .gap(scaled(8.))
        .rounded(scaled(RADIUS))
        .border_1()
        .border_color(color(p.border))
        .shadow_md()
        .child(
            h_flex()
                .gap(scaled(8.))
                .child(tile(&group.label, store.favicon(group), TILE))
                .child(title(group.label.clone(), cx))
                .children(status_word(group_status(group), cx)),
        )
        .children(places)
        .child(
            div()
                .pt(scaled(8.))
                .border_t_1()
                .border_color(color(p.border))
                .text_size(scaled(META))
                .text_color(color(p.dim))
                .child(
                    [Some(card.agents), active]
                        .into_iter()
                        .flatten()
                        .collect::<Vec<_>>()
                        .join(" · "),
                ),
        )
}

/// A project; `on` while it is the one on screen.
pub fn project_row(store: &Entity<Store>, group: &ProjectGroup, on: bool, cx: &App) -> AnyElement {
    let key = group.key.clone();
    let row = row(format!("project-{key}"), on, cx)
        .child(tile(&group.label, store.read(cx).favicon(group), TILE))
        .child(title(group.label.clone(), cx))
        .children(status_word(group_status(group), cx))
        .on_click(Store::on(store, {
            let key = key.clone();
            move |store, cx| store.open(Page::Project(key.clone()), cx)
        }));
    let store = store.clone();
    HoverCard::new(id(format!("project-hover-{key}")))
        .anchor(Anchor::LeftCenter)
        .open_delay(CARD_DELAY)
        .close_delay(Duration::ZERO)
        .trigger(row.test_support())
        .content(move |_, _, cx| {
            let store = store.read(cx);
            match store.group_of(&key) {
                Some(group) => project_card(store, group, cx),
                None => div().id("project-gone"),
            }
        })
        .into_any_element()
}
