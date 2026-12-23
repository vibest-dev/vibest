//! The sidebar (herdr-app vibest-sidebar-header, vibest-sidebar, vibest-sidebar-footer): the traffic lights and the
//! sidebar toggle; Attention and Automation with their counts; Projects, each an app-icon tile with its status word and
//! a card with more beside it; the machines that are not connected; Spaces; and the settings button at the bottom.

use std::path::Path;
use std::time::Duration;

use gpui_kit::base::{ElementExt as _, HoverCard, TestSupportExt as _};
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    Anchor, AnyElement, App, ClipboardItem, Context, Div, FontWeight, InteractiveElement, IntoElement, ParentElement,
    SharedString, Stateful, StatefulInteractiveElement, Styled, div, px, transparent_black,
};
use vibest_state::groups::ProjectGroup;
use vibest_state::machine_links::{MachineLink, machine_links};
use vibest_state::project_card;

use super::parts::{
    bar, color, drag_area, group_status, icon, icon_button, id, machine_icon, pill, status_word, tile, tip,
};
use super::{Desktop, Page, Tab};
use crate::glass;
use crate::live::now;
use crate::model::ago;
use crate::style::{
    BAR_TOP, BODY, CARD_BORDER, CHROME_ICON, HIT_BOX, LIGHTS_INSET, META, RADIUS, SECTION, palette, toggle_mode,
};

/// layouts/vibest.json: the sidebar's width, and the heights of its header and footer.
const WIDTH: f32 = 256.;
const HEADER: f32 = 41.;
const FOOTER: f32 = 32.;
/// projects-view.ts and sidebar.ts.
const ROW: f32 = 32.;
const TILE: f32 = 22.;
const CARD_WIDTH: f32 = 280.;
const CARD_DELAY: Duration = Duration::from_millis(500);
const LINK_ROW: f32 = 44.;
const HEADING: f32 = 32.;
const HUB_TOP: f32 = 8.;
const BOTTOM: f32 = 16.;

fn row(name: impl Into<String>, on: bool, cx: &Context<Desktop>) -> Stateful<Div> {
    let p = palette(cx);
    let hover = color(p.hover);
    h_flex()
        .id(id(name))
        .flex_none()
        .h(px(ROW))
        .mx(px(4.))
        .px(px(8.))
        .gap(px(8.))
        .rounded(px(RADIUS))
        .border_1()
        .border_color(if on { color(p.border) } else { transparent_black() })
        .when(on, |el| el.bg(color(p.selected)).shadow_xs())
        .when(!on, |el| el.hover(move |s| s.bg(hover)))
        .cursor_pointer()
}

fn title(text: impl Into<SharedString>, cx: &App) -> Div {
    div()
        .flex_1()
        .min_w_0()
        .truncate()
        .text_size(px(BODY))
        .font_weight(FontWeight::MEDIUM)
        .text_color(color(palette(cx).foreground))
        .child(text.into())
}

fn hub_row(
    page: Page,
    label: &'static str,
    count: usize,
    loud: bool,
    current: &Page,
    cx: &mut Context<Desktop>,
) -> AnyElement {
    let p = palette(cx);
    let on = *current == page;
    let name = match page {
        Page::Attention => "attention",
        _ => "automation",
    };
    row(name, on, cx)
        .child(
            icon(&format!("mods/vibest-sidebar/{name}.svg"), CHROME_ICON).text_color(color(if on {
                p.foreground
            } else {
                p.muted
            })),
        )
        .child(title(label, cx))
        .when(count > 0, |el| {
            el.child(
                div()
                    .flex_none()
                    .text_size(px(META))
                    .text_color(color(if loud { p.foreground } else { p.dim }))
                    .when(loud, |s| s.font_weight(FontWeight::MEDIUM))
                    .child(count.to_string()),
            )
        })
        .on_click(cx.listener(move |this, _, _, cx| this.open(page.clone(), cx)))
        .test_support()
        .into_any_element()
}

/// What the card beside a project says: its machines and folders, its agents, and when one was last active.
fn project_card(desktop: &Desktop, group: &ProjectGroup, cx: &App) -> Stateful<Div> {
    let p = palette(cx);
    let state = &desktop.snapshot.state;
    let card = project_card::project_card(group, &std::env::var("HOME").unwrap_or_default());
    let active = card.last_active.map(|at| format!("Active {}", ago(at, now())));
    let places = card.places.into_iter().map(|place| {
        h_flex()
            .gap(px(8.))
            .text_size(px(META))
            .child(machine_icon(state, &place.environment_id).text_color(color(p.dim)))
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
        .w(px(CARD_WIDTH))
        .p(px(10.))
        .gap(px(8.))
        .rounded(px(RADIUS))
        .border_1()
        .border_color(color(p.border))
        .shadow_md()
        .child(
            h_flex()
                .gap(px(8.))
                .child(tile(&group.label, desktop.favicon(group), TILE))
                .child(title(group.label.clone(), cx))
                .children(status_word(group_status(group), cx)),
        )
        .children(places)
        .child(
            div()
                .pt(px(8.))
                .border_t_1()
                .border_color(color(p.border))
                .text_size(px(META))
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

fn project_row(group: &ProjectGroup, favicon: Option<&Path>, on: bool, cx: &mut Context<Desktop>) -> AnyElement {
    let key = group.key.clone();
    let row = row(format!("project-{key}"), on, cx)
        .child(tile(&group.label, favicon, TILE))
        .child(title(group.label.clone(), cx))
        .children(status_word(group_status(group), cx))
        .on_click(cx.listener({
            let key = key.clone();
            move |this, _, _, cx| {
                this.open(
                    Page::Project {
                        key: key.clone(),
                        tab: Tab::Overview,
                    },
                    cx,
                )
            }
        }));
    let desktop = cx.entity();
    HoverCard::new(id(format!("project-hover-{key}")))
        .anchor(Anchor::LeftCenter)
        .open_delay(CARD_DELAY)
        .close_delay(Duration::ZERO)
        .trigger(row.test_support())
        .content(move |_, _, cx| {
            let desktop = desktop.read(cx);
            match desktop.groups.iter().find(|group| group.key == key) {
                Some(group) => project_card(desktop, group, cx),
                None => div().id("project-gone"),
            }
        })
        .into_any_element()
}

/// A machine that is not connected: what it needs, and the command that logs in.
fn machine_row(desktop: &Desktop, link: MachineLink, cx: &mut Context<Desktop>) -> AnyElement {
    let p = palette(cx);
    let about = match &link.login {
        Some(login) => format!("{} needs a login: run {login}", link.name),
        None if link.why.is_empty() => format!("{} · {}", link.name, link.note),
        None => format!("{} · {}", link.name, link.why),
    };
    let copy = link.login.map(|login| {
        let label = match desktop.copied_login.as_ref() == Some(&login) {
            true => "Copied",
            false => "Copy login",
        };
        pill(
            format!("machine-login-copy-{}", link.environment_id),
            label,
            false,
            false,
            cx,
        )
        .on_click(cx.listener(move |this, _, _, cx| {
            cx.write_to_clipboard(ClipboardItem::new_string(login.clone()));
            this.copied_login = Some(login.clone());
            cx.notify();
        }))
        .test_support()
    });
    let row = h_flex()
        .id(id(format!("machine-link-{}", link.environment_id)))
        .flex_none()
        .h(px(LINK_ROW))
        .mx(px(4.))
        .px(px(8.))
        .gap(px(8.))
        .text_size(px(META))
        .child(machine_icon(&desktop.snapshot.state, &link.environment_id).text_color(color(p.dim)))
        .child(
            v_flex()
                .flex_1()
                .min_w_0()
                .child(div().truncate().text_color(color(p.muted)).child(link.name))
                .child(div().truncate().text_color(color(p.dim)).child(link.note)),
        )
        .children(copy);
    tip(row, about).test_support().into_any_element()
}

/// A section's heading with its note and its add button (projects-view.ts section header).
fn heading(text: &'static str, note: String, add: Stateful<Div>, cx: &Context<Desktop>) -> impl IntoElement {
    let p = palette(cx);
    h_flex()
        .flex_none()
        .h(px(HEADING))
        .pl(px(12.))
        .pr(px(8.))
        .gap(px(8.))
        .text_size(px(META))
        .text_color(color(p.dim))
        .child(
            div()
                .flex_none()
                .text_size(px(SECTION))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(color(p.muted))
                .child(text),
        )
        .child(div().flex_1().min_w_0().truncate().text_right().child(note))
        .child(add)
}

/// The title-bar row: the traffic lights' room and the button that hides the sidebar.
fn header(cx: &mut Context<Desktop>) -> impl IntoElement {
    let hide = "mods/vibest-sidebar-header/panel-left-close.svg";
    drag_area()
        .flex()
        .flex_none()
        .items_center()
        .h(px(HEADER))
        .pl(px(LIGHTS_INSET))
        .pr(px(16.))
        .pt(px(BAR_TOP))
        .child(toggle(hide, "Hide sidebar", cx))
}

fn toggle(glyph: &str, label: &str, cx: &mut Context<Desktop>) -> impl IntoElement {
    icon_button("toggle-sidebar", glyph, label, false, cx)
        .on_click(cx.listener(|this, _, _, cx| this.toggle_sidebar(cx)))
        .test_support()
}

/// A page's first bar. With the sidebar hidden it has the button that shows it again, and leaves room for the traffic
/// lights, unless they stand over the banner above it.
pub fn bar_beside_lights(desktop: &Desktop, inset: f32, glyph: &str, cx: &mut Context<Desktop>) -> Div {
    match desktop.sidebar_open {
        true => bar(),
        false => bar()
            .when(desktop.snapshot.problem.is_none(), |bar| bar.pl(px(inset)))
            .child(toggle(glyph, "Show sidebar", cx)),
    }
}

/// The first bar of the conversation, a hub page and an empty page (sidebar-toggle.ts).
pub fn first_bar(desktop: &Desktop, cx: &mut Context<Desktop>) -> Div {
    bar_beside_lights(
        desktop,
        LIGHTS_INSET - CARD_BORDER,
        "mods/vibest-topbar/panel-left-open.svg",
        cx,
    )
}

/// The settings button.
fn footer(cx: &mut Context<Desktop>) -> impl IntoElement {
    h_flex()
        .flex_none()
        .h(px(FOOTER))
        .px(px(4. + (HIT_BOX - CHROME_ICON) / 2.))
        .gap(px(8.))
        .child(
            icon_button("settings", "settings", "Switch between light and dark", false, cx)
                .on_click(cx.listener(|_, _, window, cx| toggle_mode(window, cx)))
                .test_support(),
        )
}

pub fn sidebar(desktop: &mut Desktop, cx: &mut Context<Desktop>) -> AnyElement {
    let open = desktop.current().map(|(group, _)| group.key.clone());
    let open = open.and_then(|key| Some((desktop.groups.iter().position(|group| group.key == key)?, key)));
    // The projects follow their heading in the list.
    desktop
        .sidebar_lists
        .show(open.as_ref().map(|(at, key)| (key.clone(), at + 1)));
    let desktop: &Desktop = desktop;
    let state = &desktop.snapshot.state;
    let hubs = [
        hub_row(Page::Attention, "Attention", desktop.open, true, &desktop.page, cx),
        hub_row(
            Page::Automation,
            "Automation",
            desktop.automations,
            false,
            &desktop.page,
            cx,
        ),
    ];
    let empty = desktop.groups.is_empty().then(|| {
        div()
            .mx(px(4.))
            .px(px(8.))
            .pt(px(8.))
            .text_size(px(BODY))
            .text_color(color(palette(cx).muted))
            .child("No vibest projects yet.")
    });
    let projects: Vec<AnyElement> = desktop
        .groups
        .iter()
        .map(|group| {
            let on = open.as_ref().is_some_and(|(_, key)| *key == group.key);
            project_row(group, desktop.favicon(group), on, cx)
        })
        .collect();
    let links = match state.note.is_empty() {
        true => machine_links(&state.environments),
        false => vec![],
    };
    let links: Vec<AnyElement> = links.into_iter().map(|link| machine_row(desktop, link, cx)).collect();
    let add_project = icon_button(
        "add-project",
        "plus",
        "Add a project from a terminal: vibest project add <folder>",
        false,
        cx,
    );
    let add_space = icon_button(
        "add-space",
        "plus",
        "Spaces are herdr-app terminals; open them in herdr-app",
        false,
        cx,
    );
    v_flex()
        .w(px(WIDTH))
        .h_full()
        .flex_none()
        .child(header(cx))
        .child(
            v_flex()
                .flex_1()
                .min_h_0()
                .gap(px(4.))
                .child(v_flex().flex_none().pt(px(HUB_TOP)).gap(px(4.)).children(hubs))
                .child(
                    v_flex()
                        .id("sidebar-lists")
                        .flex_1()
                        .min_h_0()
                        .gap(px(4.))
                        .overflow_y_scroll()
                        .track_scroll(&desktop.sidebar_lists.scroll)
                        .child(heading("Projects", state.note.clone(), add_project, cx))
                        .children(empty)
                        .children(projects)
                        .children(links)
                        .child(heading("Spaces", String::new(), add_space, cx))
                        .child(div().flex_none().h(px(BOTTOM))),
                )
                .on_prepaint(desktop.sidebar_lists.measure(|size| size.height, cx)),
        )
        .child(footer(cx))
        .into_any_element()
}
